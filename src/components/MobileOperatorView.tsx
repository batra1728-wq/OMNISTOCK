import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import { InventoryItem } from '../types';

interface MobileOperatorViewProps {
  initialSessionId: string | null;
  inventory: InventoryItem[];
  onBackToPC: () => void;
  onInventoryUpdatedFromMobile?: (item: InventoryItem) => void;
  onProductAddedFromMobile?: (product: InventoryItem) => void;
}

type MobileStage = 'qr_scan' | 'verify_code' | 'scanner';
type ScanMode = 'add' | 'deduct' | 'set';

interface RecentMobileScanItem {
  id: string;
  sku: string;
  barcode: string;
  itemName: string;
  delta: number;
  newStock: number;
  unit: string;
  timestamp: number;
}

let sharedAudioCtx: AudioContext | null = null;
function playBeep(success: boolean = true) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    const ctx = sharedAudioCtx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = success ? 'sine' : 'triangle';
    if (success) {
      osc.frequency.setValueAtTime(987.77, ctx.currentTime);
      osc.frequency.setValueAtTime(1318.51, ctx.currentTime + 0.08);
    } else {
      osc.frequency.setValueAtTime(320, ctx.currentTime);
      osc.frequency.setValueAtTime(240, ctx.currentTime + 0.1);
    }
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // Ignore audio context blocks
  }
}

function extractSessionIdFromQr(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (/^PAIR-[A-Z0-9]+$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  try {
    const parsed = new URL(trimmed);
    const sid = parsed.searchParams.get('sid') || parsed.searchParams.get('session');
    if (sid) return sid.trim().toUpperCase();
  } catch {
    const match = trimmed.match(/sid=([A-Za-z0-9_-]+)/i);
    if (match && match[1]) return match[1].trim().toUpperCase();
  }
  return null;
}

export const MobileOperatorView: React.FC<MobileOperatorViewProps> = ({
  initialSessionId,
  inventory,
  onBackToPC,
  onInventoryUpdatedFromMobile,
  onProductAddedFromMobile,
}) => {
  const normalizedInitialSid = initialSessionId ? initialSessionId.trim().toUpperCase() : null;

  const [sessionId, setSessionId] = useState<string>(() => {
    if (normalizedInitialSid) return normalizedInitialSid;
    try {
      const saved = sessionStorage.getItem('omnistock_mobile_session_id');
      if (saved) return saved.trim().toUpperCase();
    } catch {}
    return '';
  });

  const [deviceToken, setDeviceToken] = useState<string>(() => {
    try {
      const savedSid = sessionStorage.getItem('omnistock_mobile_session_id')?.trim().toUpperCase();
      const savedToken = sessionStorage.getItem('omnistock_mobile_device_token') || '';
      // Never reuse an old session token when a brand-new QR session ID was scanned
      if (normalizedInitialSid && savedSid !== normalizedInitialSid) {
        sessionStorage.removeItem('omnistock_mobile_device_token');
        sessionStorage.setItem('omnistock_mobile_session_id', normalizedInitialSid);
        return '';
      }
      return savedToken;
    } catch {
      return '';
    }
  });

  const [deviceName, setDeviceName] = useState<string>(() => {
    try {
      return sessionStorage.getItem('omnistock_mobile_device_name') || 'Mobile Barcode Scanner';
    } catch {
      return 'Mobile Barcode Scanner';
    }
  });

  const [stage, setStage] = useState<MobileStage>(() => {
    try {
      const savedSid = sessionStorage.getItem('omnistock_mobile_session_id')?.trim().toUpperCase();
      const savedToken = sessionStorage.getItem('omnistock_mobile_device_token') || '';
      const hasMatchingToken = Boolean(
        savedToken && (!normalizedInitialSid || savedSid === normalizedInitialSid)
      );
      if (hasMatchingToken && (normalizedInitialSid || savedSid)) return 'scanner';
    } catch {}
    if (normalizedInitialSid || sessionId) return 'verify_code';
    return 'qr_scan';
  });

  // Stage 1: Manual Session ID input
  const [manualSid, setManualSid] = useState<string>(normalizedInitialSid || '');

  // Stage 2: 6-digit OTP serial code inputs
  const [codeDigits, setCodeDigits] = useState<string[]>(['', '', '', '', '', '']);
  const digitInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);

  // Stage 3: Live Barcode Scanner state
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [cameraActive, setCameraActive] = useState<boolean>(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchEnabled, setTorchEnabled] = useState<boolean>(false);
  const [scanMode, setScanMode] = useState<ScanMode>('add');
  const [scanQuantity, setScanQuantity] = useState<number>(1);
  const [manualBarcode, setManualBarcode] = useState<string>('');
  const [isSubmittingScan, setIsSubmittingScan] = useState<boolean>(false);
  const [liveStatusToast, setLiveStatusToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [recentScans, setRecentScans] = useState<RecentMobileScanItem[]>([]);
  const [liveCatalog, setLiveCatalog] = useState<InventoryItem[]>(inventory);
  const [catalogSearch, setCatalogSearch] = useState<string>('');

  // Quick Register Sheet for unknown barcode
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [newProdName, setNewProdName] = useState<string>('');
  const [newProdCategory, setNewProdCategory] = useState<InventoryItem['category']>('Pantry');
  const [newProdStock, setNewProdStock] = useState<number>(20);
  const [newProdUnit, setNewProdUnit] = useState<string>('units');
  const [newProdPrice, setNewProdPrice] = useState<number>(199);

  // Camera refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastDecodedRef = useRef<{ value: string; time: number }>({ value: '', time: 0 });
  const zxingControlsRef = useRef<IScannerControls | null>(null);
  const scanLoopTimerRef = useRef<number | null>(null);
  const onDetectedRef = useRef<(val: string) => void>(() => {});

  useEffect(() => {
    setLiveCatalog(inventory);
  }, [inventory]);

  const notifyQrScannedOnServer = useCallback(async (sid: string) => {
    if (!sid) return;
    try {
      const res = await fetch(`/api/mobile/session/${encodeURIComponent(sid)}/qr-scanned`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok) {
        setSessionExpired(res.status === 404 || res.status === 410);
        setVerifyError(data.error || 'Session not found on PC. Scan a fresh QR code from the PC.');
      } else {
        setSessionExpired(false);
        if (data.status === 'paired' && deviceToken) {
          setStage('scanner');
        }
      }
    } catch {
      // Ignore transient network error
    }
  }, [deviceToken]);

  // Notify PC immediately when mobile opens from scanned QR link, or validate restored paired session
  useEffect(() => {
    if (!sessionId) return;
    if (stage === 'verify_code') {
      notifyQrScannedOnServer(sessionId);
      return;
    }
    if (stage === 'scanner') {
      fetch(`/api/mobile/session/${encodeURIComponent(sessionId)}`)
        .then(async (res) => ({ ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) }))
        .then(({ ok, status, data }) => {
          if (!ok || data.status !== 'paired') {
            try {
              sessionStorage.removeItem('omnistock_mobile_device_token');
            } catch {}
            setDeviceToken('');
            setSessionExpired(status === 404 || status === 410);
            setVerifyError(
              data?.error ||
                'Pairing session was refreshed or unpaired on PC. Enter the current 6-digit code.'
            );
            setStage(status === 404 || status === 410 ? 'qr_scan' : 'verify_code');
          }
        })
        .catch(() => {});
    }
  }, [sessionId, stage, notifyQrScannedOnServer]);

  // Keep WebSocket subscribed while mobile screen is active
  useEffect(() => {
    if (!sessionId) return;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let unmounted = false;

    const connectWs = () => {
      if (unmounted) return;
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        ws.onopen = () => {
          setWsConnected(true);
          ws?.send(
            JSON.stringify({
              type: 'subscribe',
              sessionId,
              role: 'mobile',
              deviceToken: deviceToken || undefined,
            })
          );
          if (deviceToken) {
            fetch(`/api/mobile/inventory?sessionId=${encodeURIComponent(sessionId)}`, {
              headers: { 'X-Mobile-Token': deviceToken },
            })
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => {
                if (!unmounted && Array.isArray(d?.inventory)) {
                  setLiveCatalog(d.inventory);
                }
              })
              .catch(() => {});
          }
        };
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'session:unpaired' || msg.type === 'session:reset') {
              try {
                sessionStorage.removeItem('omnistock_mobile_device_token');
              } catch {}
              setDeviceToken('');
              setCodeDigits(['', '', '', '', '', '']);
              setStage('verify_code');
              setVerifyError('PC regenerated pairing code. Enter the new 6-digit code shown on PC.');
            } else if (msg.type === 'inventory:scanned' && msg.item) {
              setLiveCatalog((prev) =>
                prev.map((it) => (it.sku === msg.item.sku ? { ...it, ...msg.item } : it))
              );
            } else if (msg.type === 'inventory:product_added' && msg.product) {
              setLiveCatalog((prev) =>
                prev.some((it) => it.sku === msg.product.sku) ? prev : [msg.product, ...prev]
              );
            }
          } catch {}
        };
        ws.onclose = () => {
          setWsConnected(false);
          if (!unmounted) {
            reconnectTimer = window.setTimeout(connectWs, 2500);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    connectWs();

    return () => {
      unmounted = true;
      setWsConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [sessionId, deviceToken]);

  const showMobileToast = (type: 'success' | 'error', text: string) => {
    setLiveStatusToast({ type, text });
    window.setTimeout(() => {
      setLiveStatusToast((cur) => (cur?.text === text ? null : cur));
    }, 3200);
  };

  // Submit 6-digit verification code to server
  const handleVerifyCode = useCallback(
    async (explicitCode?: string) => {
      const code = (explicitCode || codeDigits.join('')).replace(/\D/g, '');
      if (!sessionId) {
        setVerifyError('Missing PC pairing session. Scan the QR code from the PC first.');
        return;
      }
      if (code.length !== 6) {
        setVerifyError('Enter all 6 digits shown on the main PC screen.');
        return;
      }

      setIsVerifying(true);
      setVerifyError(null);

      try {
        const res = await fetch('/api/mobile/session/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            code,
            deviceName: deviceName.trim() || 'Mobile Barcode Scanner',
          }),
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
          playBeep(false);
          try {
            navigator.vibrate?.([80, 50, 80]);
          } catch {}
          setVerifyError(data.error || '6-digit code does not match the PC screen.');
          setCodeDigits(['', '', '', '', '', '']);
          digitInputRefs.current[0]?.focus();
          return;
        }

        // Exact match! Transform mobile phone into live barcode scanner
        playBeep(true);
        try {
          navigator.vibrate?.(100);
          sessionStorage.setItem('omnistock_mobile_session_id', data.sessionId);
          sessionStorage.setItem('omnistock_mobile_device_token', data.deviceToken);
          sessionStorage.setItem('omnistock_mobile_device_name', data.deviceName || deviceName);
        } catch {}

        setDeviceToken(data.deviceToken);
        if (Array.isArray(data.inventory)) {
          setLiveCatalog(data.inventory);
        }
        setStage('scanner');
        setCameraActive(true);
        showMobileToast('success', 'Verified! Mobile phone is now a live barcode scanner.');
      } catch {
        setVerifyError('Network error while verifying code. Check connection to PC server.');
      } finally {
        setIsVerifying(false);
      }
    },
    [codeDigits, sessionId, deviceName]
  );

  // Process barcode scan against live server inventory
  const handleSubmitBarcodeScan = useCallback(
    async (rawBarcode: string, overrideMode?: ScanMode, overrideQty?: number) => {
      const clean = rawBarcode.trim();
      if (!clean || !sessionId || !deviceToken) return;

      setIsSubmittingScan(true);
      try {
        const res = await fetch('/api/mobile/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            deviceToken,
            barcode: clean,
            quantity: overrideQty ?? scanQuantity,
            mode: overrideMode ?? scanMode,
          }),
        });

        const data = await res.json();
        if (res.status === 401) {
          playBeep(false);
          setDeviceToken('');
          setStage('verify_code');
          setVerifyError(data.error || 'Session expired. Re-enter the 6-digit code shown on PC.');
          return;
        }

        if (!res.ok) {
          playBeep(false);
          showMobileToast('error', data.error || 'Scan failed');
          return;
        }

        if (data.notFound) {
          playBeep(false);
          setUnknownBarcode(clean);
          setNewProdName('');
          setNewProdStock(Math.max(1, scanQuantity));
          return;
        }

        if (data.item && data.scan) {
          playBeep(true);
          try {
            navigator.vibrate?.(75);
          } catch {}
          setLiveCatalog((prev) =>
            prev.map((it) => (it.sku === data.item.sku ? { ...it, ...data.item } : it))
          );
          setRecentScans((prev) => [data.scan, ...prev].slice(0, 25));
          setManualBarcode('');
          onInventoryUpdatedFromMobile?.(data.item);
          showMobileToast(
            'success',
            `${data.scan.delta >= 0 ? `+${data.scan.delta}` : data.scan.delta} ${data.item.unit} · ${data.item.name} (Stock: ${data.item.currentStock})`
          );
        }
      } catch {
        playBeep(false);
        showMobileToast('error', 'Failed to sync scan with main PC server');
      } finally {
        setIsSubmittingScan(false);
      }
    },
    [sessionId, deviceToken, scanQuantity, scanMode, onInventoryUpdatedFromMobile]
  );

  // Handle detected code from camera (Stage 1 QR OR Stage 3 Product Barcode)
  const handleCameraDetectedValue = useCallback(
    (rawValue: string) => {
      const value = rawValue.trim();
      if (!value) return;

      const now = Date.now();
      if (lastDecodedRef.current.value === value && now - lastDecodedRef.current.time < 2000) {
        return;
      }
      lastDecodedRef.current = { value, time: now };

      if (stage === 'qr_scan') {
        const extractedSid = extractSessionIdFromQr(value);
        if (extractedSid) {
          playBeep(true);
          try {
            navigator.vibrate?.(80);
          } catch {}
          setSessionId(extractedSid);
          try {
            sessionStorage.setItem('omnistock_mobile_session_id', extractedSid);
          } catch {}
          setVerifyError(null);
          setCodeDigits(['', '', '', '', '', '']);
          setStage('verify_code');
          notifyQrScannedOnServer(extractedSid);
        } else {
          playBeep(false);
          showMobileToast('error', 'QR scanned, but it is not an OmniStock PC pairing code.');
        }
      } else if (stage === 'scanner' && !isSubmittingScan && !unknownBarcode) {
        handleSubmitBarcodeScan(value);
      }
    },
    [stage, isSubmittingScan, unknownBarcode, notifyQrScannedOnServer, handleSubmitBarcodeScan]
  );

  useEffect(() => {
    onDetectedRef.current = handleCameraDetectedValue;
  }, [handleCameraDetectedValue]);

  // Manage live camera stream + decoding (BarcodeDetector + ZXing fallback)
  useEffect(() => {
    const shouldRunCamera =
      cameraActive && (stage === 'qr_scan' || (stage === 'scanner' && !unknownBarcode));

    const stopCamera = () => {
      if (scanLoopTimerRef.current) {
        window.clearInterval(scanLoopTimerRef.current);
        scanLoopTimerRef.current = null;
      }
      if (zxingControlsRef.current) {
        try {
          zxingControlsRef.current.stop();
        } catch {}
        zxingControlsRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };

    if (!shouldRunCamera) {
      stopCamera();
      return;
    }

    let cancelled = false;

    const startCamera = async () => {
      setCameraError(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Camera access is not supported in this browser. Use manual entry below.');
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          // Graceful fallback for laptops / devices without rear camera constraints
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];
        const caps = videoTrack?.getCapabilities?.() as { torch?: boolean } | undefined;
        setTorchSupported(Boolean(caps?.torch));
        setTorchEnabled(false);

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        // Verify native BarcodeDetector actually supports the needed formats on this browser
        const BarcodeDetectorCtor = (window as any).BarcodeDetector;
        let useNativeDetector = false;
        if (BarcodeDetectorCtor) {
          try {
            const supported: string[] =
              typeof BarcodeDetectorCtor.getSupportedFormats === 'function'
                ? await BarcodeDetectorCtor.getSupportedFormats()
                : ['qr_code'];
            if (stage === 'qr_scan') {
              useNativeDetector = supported.includes('qr_code');
            } else {
              useNativeDetector =
                supported.includes('ean_13') && supported.includes('code_128');
            }
          } catch {
            useNativeDetector = false;
          }
        }

        if (useNativeDetector && BarcodeDetectorCtor) {
          const detector = new BarcodeDetectorCtor({
            formats:
              stage === 'qr_scan'
                ? ['qr_code']
                : [
                    'qr_code',
                    'ean_13',
                    'ean_8',
                    'upc_a',
                    'upc_e',
                    'code_128',
                    'code_39',
                    'itf',
                  ],
          });

          scanLoopTimerRef.current = window.setInterval(async () => {
            if (cancelled || !videoRef.current || videoRef.current.readyState < 2) return;
            try {
              const codes = await detector.detect(videoRef.current);
              if (codes && codes.length > 0 && codes[0].rawValue) {
                onDetectedRef.current(codes[0].rawValue);
              }
            } catch {
              // Ignore single-frame detection errors
            }
          }, 200);
        } else if (videoRef.current) {
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromVideoElement(videoRef.current, (result) => {
            if (!cancelled && result && result.getText()) {
              onDetectedRef.current(result.getText());
            }
          });
          if (cancelled) {
            controls.stop();
          } else {
            zxingControlsRef.current = controls;
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setTorchSupported(false);
          setTorchEnabled(false);
          setCameraError(
            err?.name === 'NotAllowedError'
              ? 'Camera permission denied. Allow camera access or use manual barcode entry below.'
              : 'Camera unavailable on this device. Use manual entry below.'
          );
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      setTorchSupported(false);
      setTorchEnabled(false);
      stopCamera();
    };
  }, [cameraActive, stage, unknownBarcode]);

  const handleToggleTorch = async () => {
    try {
      const track = streamRef.current?.getVideoTracks?.()[0];
      if (!track) return;
      const next = !torchEnabled;
      await track.applyConstraints({ advanced: [{ torch: next } as any] });
      setTorchEnabled(next);
    } catch {
      showMobileToast('error', 'Flashlight control is unavailable on this browser.');
    }
  };

  const handleDigitChange = (index: number, rawVal: string) => {
    const cleaned = rawVal.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...codeDigits];
      next[index] = '';
      setCodeDigits(next);
      return;
    }

    // Handle full 6-digit paste
    if (cleaned.length >= 6) {
      const six = cleaned.slice(0, 6).split('');
      setCodeDigits(six);
      setVerifyError(null);
      digitInputRefs.current[5]?.focus();
      handleVerifyCode(six.join(''));
      return;
    }

    const char = cleaned.slice(-1);
    const next = [...codeDigits];
    next[index] = char;
    setCodeDigits(next);
    setVerifyError(null);

    if (index < 5) {
      digitInputRefs.current[index + 1]?.focus();
    } else if (next.every((d) => d.length === 1)) {
      handleVerifyCode(next.join(''));
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !codeDigits[index] && index > 0) {
      digitInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'Enter') {
      handleVerifyCode();
    }
  };

  const handleKeypadTap = (val: string) => {
    if (val === 'DEL') {
      const lastFilled = [...codeDigits].reverse().findIndex((d) => d !== '');
      if (lastFilled !== -1) {
        const idx = 5 - lastFilled;
        const next = [...codeDigits];
        next[idx] = '';
        setCodeDigits(next);
        digitInputRefs.current[idx]?.focus();
      }
      return;
    }
    const firstEmpty = codeDigits.findIndex((d) => d === '');
    if (firstEmpty === -1) return;
    const next = [...codeDigits];
    next[firstEmpty] = val;
    setCodeDigits(next);
    setVerifyError(null);
    if (firstEmpty === 5) {
      handleVerifyCode(next.join(''));
    } else {
      digitInputRefs.current[firstEmpty + 1]?.focus();
    }
  };

  const handleDisconnect = async () => {
    try {
      await fetch('/api/mobile/session/unpair', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(deviceToken ? { 'X-Mobile-Token': deviceToken } : {}),
        },
        body: JSON.stringify({ sessionId, deviceToken }),
      });
    } catch {}
    try {
      sessionStorage.removeItem('omnistock_mobile_device_token');
    } catch {}
    setDeviceToken('');
    setCodeDigits(['', '', '', '', '', '']);
    setStage('qr_scan');
  };

  const handleAddUnknownProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unknownBarcode || !newProdName.trim()) return;
    setIsSubmittingScan(true);
    try {
      const res = await fetch('/api/mobile/products/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          deviceToken,
          name: newProdName.trim(),
          barcode: unknownBarcode,
          sku: unknownBarcode.toUpperCase(),
          category: newProdCategory,
          currentStock: newProdStock,
          maxStock: Math.max(100, newProdStock * 2),
          unit: newProdUnit || 'units',
          price: newProdPrice,
        }),
      });
      const data = await res.json();
      if (res.ok && data.product) {
        playBeep(true);
        setLiveCatalog((prev) => [data.product, ...prev]);
        onProductAddedFromMobile?.(data.product);
        setRecentScans((prev) => [
          {
            id: `add-${Date.now()}`,
            sku: data.product.sku,
            barcode: data.product.barcode || data.product.sku,
            itemName: data.product.name,
            delta: data.product.currentStock,
            newStock: data.product.currentStock,
            unit: data.product.unit,
            timestamp: Date.now(),
          },
          ...prev,
        ]);
        showMobileToast('success', `Added "${data.product.name}" live to PC inventory!`);
        setUnknownBarcode(null);
      } else {
        showMobileToast('error', data.error || 'Could not register item');
      }
    } catch {
      showMobileToast('error', 'Network error while adding product');
    } finally {
      setIsSubmittingScan(false);
    }
  };

  const filteredCatalog = liveCatalog.filter((item) => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.sku.toLowerCase().includes(q) ||
      (item.barcode && item.barcode.toLowerCase().includes(q))
    );
  });

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Compact Sticky Mobile Top Bar */}
      <header className="sticky top-0 z-30 h-14 px-4 bg-white/95 backdrop-blur-md border-b border-slate-200 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToPC}
          className="min-h-[44px] px-2.5 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]">arrow_back</span>
          <span>Dashboard</span>
        </button>

        <div className="text-center min-w-0">
          <p className="text-sm font-bold text-slate-900 truncate">
            {stage === 'qr_scan'
              ? 'Scan PC QR Code'
              : stage === 'verify_code'
              ? 'Enter 6-Digit PC Serial'
              : 'Live Barcode Scanner'}
          </p>
        </div>

        {stage === 'scanner' ? (
          <button
            type="button"
            onClick={handleDisconnect}
            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            Unpair
          </button>
        ) : (
          <div className="w-16 shrink-0" />
        )}
      </header>

      {/* Live Feedback Banner */}
      {liveStatusToast && (
        <div
          className={`mx-4 mt-3 px-4 py-3 rounded-xl border text-xs font-medium flex items-center gap-2 shadow-sm ${
            liveStatusToast.type === 'success'
              ? 'bg-emerald-900 text-white border-emerald-700'
              : 'bg-rose-900 text-white border-rose-700'
          }`}
        >
          <span className="material-symbols-outlined text-[18px] shrink-0">
            {liveStatusToast.type === 'success' ? 'check_circle' : 'error'}
          </span>
          <span className="flex-1">{liveStatusToast.text}</span>
        </div>
      )}

      {/* MAIN CONTENT */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 md:p-6">
        {/* =================================================================== */}
        {/* STAGE 1: SCAN PC QR CODE                                            */}
        {/* =================================================================== */}
        {stage === 'qr_scan' && (
          <div className="max-w-lg mx-auto space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div>
                <h1 className="text-lg font-bold text-slate-900">
                  Scan QR Code on Main PC
                </h1>
                <p className="text-xs text-slate-600 mt-1">
                  Point your mobile camera at the QR code shown on the PC screen. After scanning, a 6-digit serial verification screen will pop up automatically.
                </p>
              </div>

              {/* Camera QR Viewport */}
              <div className="relative aspect-[4/3] w-full bg-slate-950 rounded-2xl overflow-hidden border border-slate-300 flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                {/* Clean viewfinder brackets */}
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                  <div className="w-48 h-48 relative">
                    <div className="absolute top-0 left-0 w-7 h-7 border-t-3 border-l-3 border-emerald-400 rounded-tl-lg" />
                    <div className="absolute top-0 right-0 w-7 h-7 border-t-3 border-r-3 border-emerald-400 rounded-tr-lg" />
                    <div className="absolute bottom-0 left-0 w-7 h-7 border-b-3 border-l-3 border-emerald-400 rounded-bl-lg" />
                    <div className="absolute bottom-0 right-0 w-7 h-7 border-b-3 border-r-3 border-emerald-400 rounded-br-lg" />
                  </div>
                </div>
                {cameraError && (
                  <div className="absolute inset-0 bg-slate-950/90 p-6 flex flex-col items-center justify-center text-center text-white space-y-2">
                    <span className="material-symbols-outlined text-3xl text-amber-400">videocam_off</span>
                    <p className="text-xs text-slate-200 max-w-xs">{cameraError}</p>
                  </div>
                )}
              </div>

              {/* Manual Session Entry fallback */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const sid = extractSessionIdFromQr(manualSid);
                  if (sid) {
                    setSessionId(sid);
                    try {
                      sessionStorage.setItem('omnistock_mobile_session_id', sid);
                    } catch {}
                    setVerifyError(null);
                    setCodeDigits(['', '', '', '', '', '']);
                    setStage('verify_code');
                    notifyQrScannedOnServer(sid);
                  }
                }}
                className="pt-2 border-t border-slate-100 space-y-2"
              >
                <label className="block text-xs font-medium text-slate-600">
                  Or enter Session ID from PC manually
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="e.g. PAIR-A1B2C3"
                    value={manualSid}
                    onChange={(e) => setManualSid(e.target.value)}
                    className="flex-1 min-h-[44px] px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono uppercase text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-emerald-600"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Continue
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* STAGE 2: 6-DIGIT SERIAL VERIFICATION SCREEN (POP-OUT AFTER QR SCAN) */}
        {/* =================================================================== */}
        {stage === 'verify_code' && (
          <div className="max-w-md mx-auto space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs">
              <div className="text-center space-y-2">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[24px]">pin</span>
                </div>
                <p className="text-xs font-mono text-slate-500">
                  QR Verified · Session {sessionId}
                </p>
                <h1 className="text-xl font-bold text-slate-900">
                  Enter 6-Digit PC Serial Code
                </h1>
                <p className="text-xs text-slate-600">
                  Type the exact 6-digit serial number shown on your main PC screen to activate this phone as a live barcode scanner.
                </p>
              </div>

              {/* 6-Digit Code Inputs */}
              <div className="grid grid-cols-6 gap-2">
                {codeDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      digitInputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={digit}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                    aria-label={`Digit ${idx + 1}`}
                    className={`h-14 w-full text-center font-mono tabular-nums text-2xl font-bold rounded-xl border transition-all focus:outline-hidden ${
                      verifyError
                        ? 'bg-rose-50 border-rose-400 text-rose-800 focus:ring-2 focus:ring-rose-500'
                        : digit
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-900 focus:ring-2 focus:ring-emerald-600'
                        : 'bg-slate-50 border-slate-300 text-slate-900 focus:ring-2 focus:ring-slate-900'
                    }`}
                  />
                ))}
              </div>

              {verifyError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium space-y-2">
                  <div className="flex items-start gap-2">
                    <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5">error</span>
                    <span>{verifyError}</span>
                  </div>
                  {sessionExpired && (
                    <button
                      type="button"
                      onClick={() => {
                        setSessionExpired(false);
                        setVerifyError(null);
                        setStage('qr_scan');
                      }}
                      className="w-full min-h-[40px] bg-rose-700 hover:bg-rose-800 text-white rounded-lg text-xs font-semibold cursor-pointer"
                    >
                      Scan Fresh PC QR Code
                    </button>
                  )}
                </div>
              )}

              {/* Operator Device Label */}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Scanner Device Label
                </label>
                <input
                  type="text"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  placeholder="e.g. Receiving Bay Phone"
                  className="w-full min-h-[44px] px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              {/* Touch Numeric Keypad for 1-handed mobile entry */}
              <div className="grid grid-cols-3 gap-2 pt-1">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLR', '0', 'DEL'].map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (key === 'CLR') {
                        setCodeDigits(['', '', '', '', '', '']);
                        setVerifyError(null);
                        digitInputRefs.current[0]?.focus();
                      } else {
                        handleKeypadTap(key);
                      }
                    }}
                    className="min-h-[48px] rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-[0.97] font-mono tabular-nums text-base font-bold text-slate-900 flex items-center justify-center transition-all cursor-pointer"
                  >
                    {key === 'DEL' ? (
                      <span className="material-symbols-outlined text-[20px]">backspace</span>
                    ) : (
                      key
                    )}
                  </button>
                ))}
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setStage('qr_scan')}
                  className="min-h-[48px] px-4 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  Re-Scan QR
                </button>
                <button
                  type="button"
                  disabled={isVerifying || codeDigits.some((d) => !d)}
                  onClick={() => handleVerifyCode()}
                  className="flex-1 min-h-[48px] bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{isVerifying ? 'Verifying...' : 'Verify & Unlock Scanner'}</span>
                  <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* STAGE 3: LIVE MOBILE BARCODE SCANNER                                */}
        {/* =================================================================== */}
        {stage === 'scanner' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left / Top: Camera Scanner + Thumb Mode Controls */}
            <div className="lg:col-span-6 space-y-4">
              {/* Connection Bar */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div
                    className={`flex items-center gap-2 text-xs font-mono font-bold ${
                      wsConnected ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        wsConnected ? 'bg-emerald-600' : 'bg-amber-500 animate-pulse'
                      }`}
                    />
                    <span>{wsConnected ? 'LIVE SYNC CONNECTED' : 'RECONNECTING SYNC...'}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600">{sessionId}</span>
                  </div>
                  <p className="text-sm font-bold text-slate-900 truncate mt-0.5">{deviceName}</p>
                </div>

                <div className="text-right font-mono tabular-nums shrink-0">
                  <p className="text-lg font-bold text-slate-900">{recentScans.length}</p>
                  <p className="text-[11px] text-slate-500">Scans</p>
                </div>
              </div>

              {/* Camera Barcode Viewport */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 truncate">
                    Camera Product Barcode Reader
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {torchSupported && cameraActive && (
                      <button
                        type="button"
                        onClick={handleToggleTorch}
                        className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                          torchEnabled
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {torchEnabled ? 'flashlight_on' : 'flashlight_off'}
                        </span>
                        <span>Light</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCameraActive((prev) => !prev)}
                      className="min-h-[44px] px-3 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        {cameraActive ? 'pause_circle' : 'play_circle'}
                      </span>
                      <span>{cameraActive ? 'Pause' : 'Resume'}</span>
                    </button>
                  </div>
                </div>

                <div className="relative aspect-[16/10] w-full bg-slate-950 rounded-2xl overflow-hidden border border-slate-300 flex items-center justify-center">
                  {cameraActive ? (
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center text-slate-300 space-y-1">
                      <span className="material-symbols-outlined text-3xl">videocam_off</span>
                      <p className="text-xs">Camera Paused</p>
                    </div>
                  )}

                  {/* Barcode aiming reticle */}
                  {cameraActive && !cameraError && (
                    <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                      <div className="w-64 h-28 relative">
                        <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-emerald-400 rounded-tl-md" />
                        <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-emerald-400 rounded-tr-md" />
                        <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-emerald-400 rounded-bl-md" />
                        <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-emerald-400 rounded-br-md" />
                        <div className="absolute inset-x-3 top-1/2 h-0.5 bg-emerald-400/70" />
                      </div>
                    </div>
                  )}

                  {cameraError && cameraActive && (
                    <div className="absolute inset-0 bg-slate-950/90 p-5 flex flex-col items-center justify-center text-center text-white space-y-2">
                      <span className="material-symbols-outlined text-3xl text-amber-400">photo_camera</span>
                      <p className="text-xs text-slate-200 max-w-xs">{cameraError}</p>
                    </div>
                  )}
                </div>

                {/* Mode & Quantity Stepper Controls */}
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                    {[
                      { id: 'add' as ScanMode, label: '+ Restock' },
                      { id: 'deduct' as ScanMode, label: '- Deduct' },
                      { id: 'set' as ScanMode, label: '= Set Count' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setScanMode(opt.id)}
                        className={`min-h-[44px] rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                          scanMode === opt.id
                            ? 'bg-slate-900 text-white shadow-2xs'
                            : 'text-slate-700 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setScanQuantity((q) => Math.max(1, q - 1))}
                        className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 font-mono text-lg font-bold flex items-center justify-center cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min={1}
                        value={scanQuantity}
                        onChange={(e) => setScanQuantity(Math.max(1, Number(e.target.value) || 1))}
                        className="w-16 h-11 text-center bg-slate-50 border border-slate-300 rounded-xl font-mono tabular-nums text-base font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => setScanQuantity((q) => q + 1)}
                        className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 font-mono text-lg font-bold flex items-center justify-center cursor-pointer"
                        aria-label="Increase quantity"
                      >
                        +
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {[1, 5, 10, 25].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setScanQuantity(preset)}
                          className={`min-h-[44px] px-3 rounded-xl font-mono tabular-nums text-xs font-bold border cursor-pointer ${
                            scanQuantity === preset
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Manual Barcode / SKU Input */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSubmitBarcodeScan(manualBarcode);
                  }}
                  className="pt-2 border-t border-slate-100 flex gap-2"
                >
                  <input
                    type="text"
                    placeholder="Enter barcode or SKU (e.g. 8901058851014)"
                    value={manualBarcode}
                    onChange={(e) => setManualBarcode(e.target.value)}
                    className="flex-1 min-h-[44px] px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-emerald-600"
                  />
                  <button
                    type="submit"
                    disabled={isSubmittingScan || !manualBarcode.trim()}
                    className="min-h-[44px] px-4 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[16px]">barcode_reader</span>
                    <span>Scan</span>
                  </button>
                </form>
              </div>
            </div>

            {/* Right / Bottom: Quick Tap Catalog + Live Scan Log */}
            <div className="lg:col-span-6 space-y-4">
              {/* Recent Scans */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">
                    Synced Scans Sent to PC
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {recentScans.length} total
                  </span>
                </div>

                {recentScans.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
                    Aim camera at any product barcode to update inventory on the Main PC automatically.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                    {recentScans.map((sc) => (
                      <div key={sc.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{sc.itemName}</p>
                          <p className="text-slate-500 font-mono truncate">
                            {sc.sku} · Barcode {sc.barcode}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <p className={`font-bold ${sc.delta >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {sc.delta >= 0 ? `+${sc.delta}` : sc.delta} {sc.unit}
                          </p>
                          <p className="text-[11px] text-slate-500">Stock: {sc.newStock}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Warehouse Catalog Tap-to-Scan List */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900">
                    Warehouse Barcodes ({filteredCatalog.length})
                  </h2>
                  <input
                    type="text"
                    placeholder="Filter SKU or name..."
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    className="w-44 min-h-[38px] px-3 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {filteredCatalog.slice(0, 15).map((item) => (
                    <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 truncate">{item.name}</p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {item.barcode || item.sku} · {item.currentStock}/{item.maxStock} {item.unit}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isSubmittingScan}
                        onClick={() => handleSubmitBarcodeScan(item.barcode || item.sku)}
                        className="min-h-[44px] px-3.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {scanMode === 'add'
                          ? `+${scanQuantity}`
                          : scanMode === 'deduct'
                          ? `-${scanQuantity}`
                          : `=${scanQuantity}`}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Bottom Sheet: Quick Register Unknown Barcode */}
      {unknownBarcode && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleAddUnknownProduct}
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xl"
          >
            <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Unknown Barcode Scanned</h3>
                <p className="text-xs font-mono text-slate-500">Barcode: {unknownBarcode}</p>
              </div>
              <button
                type="button"
                onClick={() => setUnknownBarcode(null)}
                className="w-10 h-10 rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newProdName}
                  onChange={(e) => setNewProdName(e.target.value)}
                  placeholder="e.g. Organic Honey 500g"
                  className="w-full min-h-[44px] px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
                  <select
                    value={newProdCategory}
                    onChange={(e) => setNewProdCategory(e.target.value as InventoryItem['category'])}
                    className="w-full min-h-[44px] px-3 bg-slate-50 border border-slate-300 rounded-xl text-sm"
                  >
                    <option value="Pantry">Pantry</option>
                    <option value="Dry Goods">Dry Goods</option>
                    <option value="Dairy">Dairy</option>
                    <option value="Spices">Spices</option>
                    <option value="Equipment">Equipment</option>
                    <option value="Refrigerated">Refrigerated</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Initial Qty</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={newProdStock}
                    onChange={(e) => setNewProdStock(Math.max(0, Number(e.target.value)))}
                    className="w-full min-h-[44px] px-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Unit</label>
                  <input
                    type="text"
                    value={newProdUnit}
                    onChange={(e) => setNewProdUnit(e.target.value)}
                    className="w-full min-h-[44px] px-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Unit Price (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={newProdPrice}
                    onChange={(e) => setNewProdPrice(Math.max(0, Number(e.target.value)))}
                    className="w-full min-h-[44px] px-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setUnknownBarcode(null)}
                className="flex-1 min-h-[48px] border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmittingScan}
                className="flex-1 min-h-[48px] bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold cursor-pointer"
              >
                Add &amp; Sync Live
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
