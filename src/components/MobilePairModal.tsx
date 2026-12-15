import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import QRCode from 'qrcode';

export interface PairedDeviceSessionInfo {
  sessionId: string;
  pairingCode: string;
  status: 'waiting_qr' | 'qr_scanned' | 'paired';
  qrUrl: string;
  sharedUrl: string;
  activeBaseUrl?: string;
  sharedBaseUrl?: string;
  isDevPreview?: boolean;
  sharedReachable?: boolean;
  expiresAt: number;
  deviceName?: string;
  scansCount: number;
  lastScan?: {
    id: string;
    sku: string;
    barcode: string;
    itemName: string;
    delta: number;
    previousStock: number;
    newStock: number;
    unit: string;
    deviceName: string;
    timestamp: number;
  };
}

interface MobilePairModalProps {
  isOpen: boolean;
  onClose: () => void;
  onMinimizeToBar?: () => void;
  session: PairedDeviceSessionInfo | null;
  recentMobileScans: Array<{
    id: string;
    sku: string;
    barcode: string;
    itemName: string;
    delta: number;
    newStock: number;
    unit: string;
    deviceName: string;
    timestamp: number;
  }>;
  onCreateOrRefreshSession: () => Promise<void>;
  onRefreshReachability?: () => Promise<void>;
  onRegenerateCode: () => Promise<void>;
  onDisconnectMobile: () => Promise<void>;
  onOpenMobileOperatorLocal: (sessionId: string) => void;
}

type UrlMode = 'active' | 'shared' | 'custom';

export const MobilePairModal: React.FC<MobilePairModalProps> = ({
  isOpen,
  onClose,
  onMinimizeToBar,
  session,
  recentMobileScans,
  onCreateOrRefreshSession,
  onRefreshReachability,
  onRegenerateCode,
  onDisconnectMobile,
  onOpenMobileOperatorLocal,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [urlMode, setUrlMode] = useState<UrlMode>('active');
  const [customOrigin, setCustomOrigin] = useState<string>(() => {
    try {
      return localStorage.getItem('omnistock_custom_qr_origin') || '';
    } catch {
      return '';
    }
  });
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [isCheckingReachability, setIsCheckingReachability] = useState<boolean>(false);

  const isDevPreview = Boolean(
    session?.isDevPreview ||
      (typeof window !== 'undefined' && window.location.hostname.startsWith('ais-dev-'))
  );

  const hasSharedDifference = Boolean(
    session && session.sharedUrl && session.sharedUrl !== session.qrUrl
  );

  const normalizedCustomOrigin = customOrigin.trim().replace(/\/+$/, '');
  const hasValidCustomOrigin = /^https?:\/\/.+/i.test(normalizedCustomOrigin);

  const activeUrl = (() => {
    if (!session) return '';
    if (urlMode === 'custom' && hasValidCustomOrigin) {
      return `${normalizedCustomOrigin}/?mobile_pair=1&sid=${encodeURIComponent(session.sessionId)}`;
    }
    if (urlMode === 'shared' && session.sharedUrl) {
      return session.sharedUrl;
    }
    return session.qrUrl;
  })();

  const phoneAccessible =
    (urlMode === 'custom' && hasValidCustomOrigin) ||
    (!isDevPreview && urlMode === 'active');

  useEffect(() => {
    try {
      if (customOrigin) {
        localStorage.setItem('omnistock_custom_qr_origin', customOrigin);
      } else {
        localStorage.removeItem('omnistock_custom_qr_origin');
      }
    } catch {}
  }, [customOrigin]);

  useEffect(() => {
    if (!isOpen) return;
    if (!session) {
      onCreateOrRefreshSession();
    }
  }, [isOpen, session, onCreateOrRefreshSession]);

  // Periodically check whether the published ais-pre-* URL went live while modal is open in preview
  useEffect(() => {
    if (!isOpen || !isDevPreview || session?.sharedReachable || !onRefreshReachability) return;
    const timer = window.setInterval(() => {
      onRefreshReachability();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [isOpen, isDevPreview, session?.sharedReachable, onRefreshReachability]);

  useEffect(() => {
    if (!activeUrl) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(activeUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [activeUrl]);

  if (!isOpen) return null;

  const digits = (session?.pairingCode || '------').split('');

  const handleCopyUrl = () => {
    if (!activeUrl) return;
    navigator.clipboard?.writeText(activeUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  const handleRegenerate = async () => {
    setIsBusy(true);
    try {
      await onRegenerateCode();
    } finally {
      setIsBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setIsBusy(true);
    try {
      await onDisconnectMobile();
    } finally {
      setIsBusy(false);
    }
  };

  const handleManualReachabilityCheck = async () => {
    if (!onRefreshReachability) return;
    setIsCheckingReachability(true);
    try {
      await onRefreshReachability();
    } finally {
      setIsCheckingReachability(false);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 10 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="bg-white text-slate-900 w-full max-w-3xl rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        >
          {/* Top Modal Header */}
          <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">qr_code_2</span>
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">
                  Connect Mobile Phone Barcode Scanner
                </h2>
                <p className="text-xs text-slate-600 truncate">
                  Scan QR on mobile, enter the 6-digit PC serial code, and update inventory live.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onMinimizeToBar && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onMinimizeToBar();
                  }}
                  className="h-10 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  title="Keep live mobile scanner monitor open while viewing PC inventory"
                >
                  <span className="material-symbols-outlined text-[16px]">dock_to_bottom</span>
                  <span className="hidden sm:inline">Live Bar Mode</span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="w-10 h-10 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
          </div>

          {/* Environment Connectivity Banner (Prevents Google 403 & 404 surprises on real phones) */}
          {isDevPreview && (
            <div className="px-6 pt-4">
              {session?.sharedReachable && session.sharedBaseUrl ? (
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="material-symbols-outlined text-emerald-700 text-[20px] shrink-0 mt-0.5">
                      public
                    </span>
                    <div className="text-xs text-emerald-950 min-w-0">
                      <p className="font-bold">
                        Published App is Live — Open It on PC Before Scanning with Phone
                      </p>
                      <p className="text-emerald-800 mt-0.5">
                        This editor preview (<span className="font-mono">ais-dev-</span>) shows Google 403 on phones. Open the live published app on PC so both PC &amp; phone share the same server.
                      </p>
                    </div>
                  </div>
                  <a
                    href={session.sharedBaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-10 px-4 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                  >
                    <span>Open Live PC App</span>
                    <span className="material-symbols-outlined text-[16px]">open_in_new</span>
                  </a>
                </div>
              ) : (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="material-symbols-outlined text-amber-800 text-[20px] shrink-0 mt-0.5">
                      lock
                    </span>
                    <div className="text-xs text-amber-950 min-w-0">
                      <p className="font-bold">
                        Why Phones Show Google 403 in Preview Mode
                      </p>
                      <p className="text-amber-900 mt-0.5">
                        Private <span className="font-mono">ais-dev-</span> preview URLs block external phones with <strong>Google 403</strong>, and the public URL stays <strong>404</strong> until published. Click <strong>Publish</strong> in AI Studio first, then open the published URL on PC &amp; scan — or test locally below.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {onRefreshReachability && (
                      <button
                        type="button"
                        onClick={handleManualReachabilityCheck}
                        disabled={isCheckingReachability}
                        className="h-9 px-3 bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[15px]">
                          {isCheckingReachability ? 'hourglass_top' : 'refresh'}
                        </span>
                        <span>{isCheckingReachability ? 'Checking...' : 'Re-check Status'}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Modal Body */}
          <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* Left Side: QR Code & Live URL Selector */}
            <div className="md:col-span-5 flex flex-col items-center text-center space-y-3.5">
              <div className="w-full p-5 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col items-center">
                <div className="w-full flex items-center justify-between mb-3 gap-2">
                  <span className="text-xs font-mono font-semibold text-slate-500">
                    Step 1 · Mobile QR
                  </span>
                  <span
                    className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md border ${
                      phoneAccessible
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {phoneAccessible ? 'Phone Ready' : isDevPreview ? 'Preview Only' : 'Check Link'}
                  </span>
                </div>

                <div className="w-52 h-52 bg-white border border-slate-200 rounded-xl p-2 flex items-center justify-center shadow-2xs">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="Mobile Pairing QR Code"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <div className="text-xs font-mono text-slate-400">Generating QR...</div>
                  )}
                </div>

                {session && (
                  <p className="mt-3 text-xs font-mono text-slate-500">
                    Session {session.sessionId}
                  </p>
                )}

                {/* Link Target Switcher */}
                <div className="mt-3 flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-full">
                  <button
                    type="button"
                    onClick={() => setUrlMode('active')}
                    className={`flex-1 py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      urlMode === 'active'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Active PC URL
                  </button>
                  {hasSharedDifference && (
                    <button
                      type="button"
                      onClick={() => setUrlMode('shared')}
                      className={`flex-1 py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        urlMode === 'shared'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Public Link
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setUrlMode('custom')}
                    className={`flex-1 py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      urlMode === 'custom'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Custom URL
                  </button>
                </div>

                {urlMode === 'custom' && (
                  <div className="mt-2.5 w-full text-left">
                    <input
                      type="url"
                      placeholder="https://your-public-host-or-tunnel"
                      value={customOrigin}
                      onChange={(e) => setCustomOrigin(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-[11px] font-mono text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                )}

                {urlMode === 'shared' && hasSharedDifference && session?.sharedReachable === false && (
                  <div className="mt-2.5 p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-[11px] text-rose-900 text-left">
                    Not published yet (returns 404). Publish this app in AI Studio first, then open the published URL on PC.
                  </div>
                )}

                {urlMode === 'shared' && hasSharedDifference && session?.sharedReachable === true && isDevPreview && (
                  <div className="mt-2.5 p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 text-left">
                    This PC tab is still on <span className="font-mono">ais-dev-</span>. Click <strong>Open Live PC App</strong> above so the PC and phone connect to the same live server.
                  </div>
                )}

                {activeUrl && (
                  <p className="mt-2.5 w-full text-[10px] font-mono text-slate-500 break-all text-left bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                    {activeUrl}
                  </p>
                )}
              </div>

              {/* Helper actions */}
              <div className="w-full flex flex-col gap-2">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    disabled={!activeUrl}
                    className="flex-1 py-2.5 px-3 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {copiedUrl ? 'check' : 'content_copy'}
                    </span>
                    <span>{copiedUrl ? 'Link Copied' : 'Copy Link'}</span>
                  </button>

                  {activeUrl && (
                    <a
                      href={activeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 py-2.5 px-3 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[16px]">open_in_new</span>
                      <span>New Tab</span>
                    </a>
                  )}
                </div>

                {session && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenMobileOperatorLocal(session.sessionId);
                    }}
                    className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[16px]">smartphone</span>
                    <span>Open Mobile Scanner Screen Here</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right Side: 6-Digit Serial Verification & Live Connection Status */}
            <div className="md:col-span-7 space-y-5">
              {/* 6-Digit Serial Display */}
              <div className="p-5 bg-white border border-slate-200 rounded-2xl space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-mono font-semibold text-slate-500">
                      Step 2 · 6-Digit Pairing Serial Number
                    </p>
                    <h3 className="text-sm font-bold text-slate-900 mt-0.5">
                      Enter this code on the mobile screen
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={handleRegenerate}
                    disabled={isBusy || !session}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <span className="material-symbols-outlined text-[15px]">refresh</span>
                    <span>New Code</span>
                  </button>
                </div>

                <div className="grid grid-cols-6 gap-2">
                  {digits.map((digit, idx) => (
                    <div
                      key={idx}
                      className={`h-14 rounded-xl border flex items-center justify-center font-mono tabular-nums text-2xl sm:text-3xl font-bold transition-colors ${
                        session?.status === 'paired'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : session?.status === 'qr_scanned'
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-slate-50 border-slate-300 text-slate-900'
                      }`}
                    >
                      {digit}
                    </div>
                  ))}
                </div>

                {/* Live Pairing State Readout */}
                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                    session?.status === 'paired'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : session?.status === 'qr_scanned'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">
                    {session?.status === 'paired'
                      ? 'verified'
                      : session?.status === 'qr_scanned'
                      ? 'password'
                      : 'hourglass_top'}
                  </span>
                  <div className="flex-1 min-w-0">
                    {session?.status === 'paired' ? (
                      <>
                        <p className="font-bold">
                          Paired Live · {session.deviceName || 'Mobile Barcode Scanner'}
                        </p>
                        <p className="text-emerald-800 mt-0.5">
                          Mobile camera scans are updating PC inventory live ({session.scansCount} scans).
                        </p>
                      </>
                    ) : session?.status === 'qr_scanned' ? (
                      <>
                        <p className="font-bold">QR Scanned on Mobile Screen</p>
                        <p className="mt-0.5">
                          Waiting for the operator to enter the 6-digit code shown above to unlock the barcode scanner.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="font-bold">Waiting for QR Scan</p>
                        <p className="text-slate-600 mt-0.5">
                          Once scanned, the mobile screen pops open and asks for this 6-digit serial number.
                        </p>
                      </>
                    )}
                  </div>

                  {session?.status === 'paired' && (
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      disabled={isBusy}
                      className="px-3 py-1.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              </div>

              {/* Live Barcode Scans Stream */}
              <div className="p-5 bg-white border border-slate-200 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">
                    Live Mobile Scan Feed
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {recentMobileScans.length} recent
                  </span>
                </div>

                {recentMobileScans.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                    Barcodes scanned on the paired mobile phone will appear here and update stock immediately.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                    {recentMobileScans.slice(0, 8).map((sc) => (
                      <div key={sc.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{sc.itemName}</p>
                          <p className="text-slate-500 font-mono truncate">
                            {sc.sku} · Barcode {sc.barcode}
                          </p>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <p className={`font-bold ${sc.delta >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {sc.delta >= 0 ? `+${sc.delta}` : sc.delta} {sc.unit}
                          </p>
                          <p className="text-[11px] text-slate-500">Now {sc.newStock}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
