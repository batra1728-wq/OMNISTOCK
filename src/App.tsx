import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ScreenId,
  UserProfile,
  InventoryItem,
  ActivityLog,
  SystemAlert,
  PurchaseOrder,
  BatchRecommendation,
  LanguageCode,
  BootstrapStatus,
} from './types';
import {
  INITIAL_USER,
  INITIAL_INVENTORY,
  INITIAL_ACTIVITIES,
  INITIAL_ALERTS,
  INITIAL_PURCHASE_ORDERS,
  INITIAL_BATCH_RECOMMENDATIONS,
} from './data/mockData';
import { Header } from './components/Header';
import { Navigation } from './components/Navigation';
import { SignInScreen } from './components/SignInScreen';
import { DashboardScreen } from './components/DashboardScreen';
import { InventoryScreen } from './components/InventoryScreen';
import { ReorderingScreen } from './components/ReorderingScreen';
import { AnalyticsScreen } from './components/AnalyticsScreen';
import { AlertsModal } from './components/AlertsModal';
import { AddStockModal } from './components/AddStockModal';
import { EditStockModal } from './components/EditStockModal';
import { ExportReportModal } from './components/ExportReportModal';
import { AIAssistantModal } from './components/AIAssistantModal';
import { WarehouseGuideModal } from './components/WarehouseGuideModal';
import { AccountSwitcherModal } from './components/AccountSwitcherModal';
import { DeleteAccountModal } from './components/DeleteAccountModal';
import { SettingsModal, SettingsTabId } from './components/SettingsModal';
import { DesktopAlertBanner } from './components/DesktopAlertBanner';
import { MobilePairModal, PairedDeviceSessionInfo } from './components/MobilePairModal';
import { MobileOperatorView } from './components/MobileOperatorView';
import { useLanguageAutoTranslate } from './utils/i18n';
import {
  dispatchStockThresholdAlert,
  getReorderPoint,
  isBelowReorderPoint,
} from './utils/desktopNotification';

let actGlobalCounter = 0;
export const generateActivityId = (prefix = 'act') => {
  actGlobalCounter = (actGlobalCounter + 1) % 1000000;
  const rand = Math.random().toString(36).substring(2, 8);
  return `${prefix}-${Date.now()}-${actGlobalCounter}-${rand}`;
};

export default function App() {
  // Always open on the verified Sign-In & OTP gate on every fresh load/refresh
  const [currentScreen, setCurrentScreen] = useState<ScreenId>('signin');

  // Strict in-memory authentication state (token is NEVER written to localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const authTokenRef = useRef<string | null>(null);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus>({
    needsAdminSetup: false,
    hasEnvAdminPasscode: false,
  });
  const [preselectedIdentifier, setPreselectedIdentifier] = useState<string | null>(null);
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const [idleTimeoutMinutes, setIdleTimeoutMinutes] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('omnistock_idle_lock_minutes');
      if (saved !== null) {
        const parsed = Number(saved);
        if (!isNaN(parsed) && parsed >= 0) return parsed;
      }
    } catch {}
    return 15;
  });

  useEffect(() => {
    try {
      localStorage.setItem('omnistock_idle_lock_minutes', String(idleTimeoutMinutes));
    } catch {}
  }, [idleTimeoutMinutes]);

  const refreshBootstrapStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/bootstrap-status');
      const data = await res.json();
      if (res.ok && data) {
        setBootstrapStatus({
          needsAdminSetup: Boolean(data.needsAdminSetup),
          hasEnvAdminPasscode: Boolean(data.hasEnvAdminPasscode),
          panicLockdown: Boolean(data.panicLockdown),
          lockdownReason: data.lockdownReason,
        });
      }
    } catch {
      // Keep default state if server temporarily unreachable
    }
  }, []);

  useEffect(() => {
    refreshBootstrapStatus();
  }, [refreshBootstrapStatus]);

  // Language State (22 Indian Languages + English)
  const [language, setLanguage] = useState<LanguageCode>(() => {
    try {
      const saved = localStorage.getItem('omnistock_lang');
      if (saved) return saved as LanguageCode;
    } catch {}
    return 'en';
  });

  // Activate Universal Automatic Language Translation across every page & DOM word
  useLanguageAutoTranslate(language);

  // Sync language to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('omnistock_lang', language);
    } catch {}
  }, [language]);

  // Non-sensitive remembered operator hints (never bypasses password + OTP verification)
  const [accounts, setAccounts] = useState<UserProfile[]>(() => {
    try {
      const saved = localStorage.getItem('omnistock_saved_accounts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch {}
    return [];
  });

  const [user, setUser] = useState<UserProfile>(INITIAL_USER);

  // Sync non-sensitive operator display hints to localStorage
  useEffect(() => {
    try {
      const sanitizedHints = accounts.map((a) => ({
        id: a.id,
        name: a.name,
        email: a.email,
        staffId: a.staffId,
        role: a.role,
        roleKey: a.roleKey,
        isAdmin: a.isAdmin,
        hasSecurityPin: a.hasSecurityPin,
        pinImmutable: a.pinImmutable,
        twoFactorEnabled: a.twoFactorEnabled,
        strictDualFactor: a.strictDualFactor,
        avatar: a.avatar,
      }));
      localStorage.setItem('omnistock_saved_accounts', JSON.stringify(sanitizedHints));
    } catch {}
  }, [accounts]);

  // Application Data States with LocalStorage Persistence
  const [inventory, setInventory] = useState<InventoryItem[]>(() => {
    try {
      const saved = localStorage.getItem('omnistock_saved_inventory');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {}
    return INITIAL_INVENTORY;
  });

  // Guaranteed Unique & Deduplicated Activity Logs (Sanitizes any duplicate keys from legacy storage)
  const [activities, setActivities] = useState<ActivityLog[]>(() => {
    try {
      const saved = localStorage.getItem('omnistock_saved_activities');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const seenIds = new Set<string>();
          const deduped: ActivityLog[] = [];
          for (const item of parsed) {
            if (item && item.id && !seenIds.has(item.id)) {
              seenIds.add(item.id);
              deduped.push(item);
            } else if (item) {
              const uniqueId = generateActivityId('act-sanitized');
              seenIds.add(uniqueId);
              deduped.push({ ...item, id: uniqueId });
            }
          }
          return deduped;
        }
      }
    } catch {}
    return INITIAL_ACTIVITIES;
  });

  // Helper to safely append activity logs with guaranteed unique IDs and collision prevention
  const addActivityLog = (newLog: ActivityLog) => {
    setActivities((prev) => {
      let finalId = newLog.id || generateActivityId('act');
      if (prev.some((a) => a.id === finalId)) {
        finalId = `${finalId}-${Math.random().toString(36).substring(2, 6)}`;
      }
      const entry: ActivityLog = { ...newLog, id: finalId };
      return [entry, ...prev.filter((a) => a.id !== entry.id)];
    });
  };

  const hasHydratedServerRef = useRef<boolean>(false);
  const skipNextServerSyncRef = useRef<boolean>(false);

  // Modal & Search States (Declared early so lock/auth callbacks can close modals cleanly)
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isAIAssistantOpen, setIsAIAssistantOpen] = useState<boolean>(false);
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>('language');
  const [isAlertsOpen, setIsAlertsOpen] = useState<boolean>(false);
  const [isAddStockOpen, setIsAddStockOpen] = useState<boolean>(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isAccountSwitcherOpen, setIsAccountSwitcherOpen] = useState<boolean>(false);
  const [accountToDelete, setAccountToDelete] = useState<UserProfile | null>(null);
  const [isMobilePairOpen, setIsMobilePairOpen] = useState<boolean>(false);

  const lockAndReturnToSignIn = useCallback((reason?: string, preselectId?: string | null) => {
    const tokenToRevoke = authTokenRef.current;
    authTokenRef.current = null;
    setAuthToken(null);
    hasHydratedServerRef.current = false;

    if (tokenToRevoke) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenToRevoke}` },
      }).catch(() => {});
    }

    setIsSettingsOpen(false);
    setIsAIAssistantOpen(false);
    setIsAccountSwitcherOpen(false);
    setAccountToDelete(null);
    setIsMobilePairOpen(false);
    setIsAlertsOpen(false);
    setIsAddStockOpen(false);
    setEditingItem(null);
    setIsExportOpen(false);
    setIsGuideOpen(false);

    if (preselectId !== undefined) {
      setPreselectedIdentifier(preselectId);
    }
    setLockMessage(reason || null);
    setCurrentScreen('signin');
  }, []);

  const authFetch = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const token = authTokenRef.current;
      const headers = new Headers(init?.headers || {});
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      const res = await fetch(input, { ...init, headers });
      if (res.status === 401 && authTokenRef.current) {
        lockAndReturnToSignIn('Session expired or locked. Please verify your 2-Step Security Code again.');
      }
      if (res.status === 423 && authTokenRef.current) {
        refreshBootstrapStatus();
        lockAndReturnToSignIn('Emergency Administrator Lockdown is active. Only an Administrator can unlock the workspace.');
      }
      return res;
    },
    [lockAndReturnToSignIn]
  );

  // Idle Auto-Lock Timer when authenticated
  useEffect(() => {
    if (!authToken || currentScreen === 'signin' || idleTimeoutMinutes <= 0) return;
    let timerId: number | null = null;
    const timeoutMs = idleTimeoutMinutes * 60 * 1000;

    const resetTimer = () => {
      if (timerId) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        lockAndReturnToSignIn(
          `Workspace auto-locked after ${idleTimeoutMinutes} minute(s) of inactivity.`
        );
      }, timeoutMs);
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      if (timerId) window.clearTimeout(timerId);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [authToken, currentScreen, idleTimeoutMinutes, lockAndReturnToSignIn]);

  // Persistent storage sync for inventory (requires verified auth session)
  useEffect(() => {
    try {
      localStorage.setItem('omnistock_saved_inventory', JSON.stringify(inventory));
    } catch {}
    if (!authTokenRef.current || !hasHydratedServerRef.current) return;
    if (skipNextServerSyncRef.current) {
      skipNextServerSyncRef.current = false;
      return;
    }
    authFetch('/api/inventory/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inventory }),
    }).catch(() => {});
  }, [inventory, authFetch]);

  // Persistent storage sync for activities
  useEffect(() => {
    try {
      localStorage.setItem('omnistock_saved_activities', JSON.stringify(activities));
    } catch {}
  }, [activities]);

  // Fetch authoritative server inventory & staff accounts once signed in
  useEffect(() => {
    if (!authToken) {
      hasHydratedServerRef.current = false;
      return;
    }

    let cancelled = false;
    authFetch('/api/inventory')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data && Array.isArray(data.inventory) && data.inventory.length > 0) {
          skipNextServerSyncRef.current = true;
          setInventory((prev) => {
            const map = new Map<string, InventoryItem>();
            for (const it of prev) {
              map.set(it.sku.toUpperCase(), it);
            }
            for (const sItem of data.inventory) {
              const existing = map.get(sItem.sku.toUpperCase());
              if (!existing) {
                map.set(sItem.sku.toUpperCase(), sItem);
              } else {
                map.set(sItem.sku.toUpperCase(), {
                  ...existing,
                  ...sItem,
                  barcode: existing.barcode || sItem.barcode,
                });
              }
            }
            const merged = Array.from(map.values());
            try {
              localStorage.setItem('omnistock_saved_inventory', JSON.stringify(merged));
            } catch {}
            return merged;
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) hasHydratedServerRef.current = true;
      });

    return () => {
      cancelled = true;
    };
  }, [authToken, authFetch]);

  const [alerts, setAlerts] = useState<SystemAlert[]>(INITIAL_ALERTS);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>(INITIAL_PURCHASE_ORDERS);
  const [batchRecs, setBatchRecs] = useState<BatchRecommendation[]>(INITIAL_BATCH_RECOMMENDATIONS);

  // Recently updated SKU for spotlighting & live highlight animation
  const [recentlyUpdatedSku, setRecentlyUpdatedSku] = useState<string | null>(null);
  const recentlyUpdatedTimeoutRef = useRef<any>(null);
  const processedEventIdsRef = useRef<Set<string>>(new Set());

  const triggerRecentUpdate = (sku: string) => {
    setRecentlyUpdatedSku(sku);
    if (recentlyUpdatedTimeoutRef.current) {
      clearTimeout(recentlyUpdatedTimeoutRef.current);
    }
    recentlyUpdatedTimeoutRef.current = setTimeout(() => {
      setRecentlyUpdatedSku(null);
    }, 6000);
  };

  // Mobile Pairing & Live Barcode Scanner States
  const [initialMobileSid] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const sid = params.get('sid') || params.get('session');
      if (sid) return sid.trim().toUpperCase();
      const pathMatch = window.location.pathname.match(/\/(?:scan|mobile)\/([A-Za-z0-9_-]+)/i);
      return pathMatch && pathMatch[1] ? pathMatch[1].trim().toUpperCase() : null;
    } catch {
      return null;
    }
  });
  const [isMobileOperatorMode, setIsMobileOperatorMode] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const pathLower = window.location.pathname.toLowerCase();
      return (
        params.get('mobile_pair') === '1' ||
        Boolean(params.get('sid')) ||
        pathLower === '/scan' ||
        pathLower.startsWith('/scan/') ||
        pathLower === '/mobile' ||
        pathLower.startsWith('/mobile/')
      );
    } catch {
      return false;
    }
  });
  const [mobileOperatorSessionId, setMobileOperatorSessionId] = useState<string | null>(initialMobileSid);
  const [isPairMonitorDocked, setIsPairMonitorDocked] = useState<boolean>(false);
  const [pairSession, setPairSession] = useState<PairedDeviceSessionInfo | null>(null);
  const [recentMobileScans, setRecentMobileScans] = useState<
    Array<{
      id: string;
      sku: string;
      barcode: string;
      itemName: string;
      delta: number;
      newStock: number;
      unit: string;
      deviceName: string;
      timestamp: number;
    }>
  >([]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  };

  const createOrRefreshPairSession = useCallback(async () => {
    try {
      const res = await authFetch('/api/mobile/session/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: window.location.origin }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setPairSession({
          sessionId: data.sessionId,
          pairingCode: data.pairingCode,
          status: data.status,
          qrUrl: data.qrUrl,
          sharedUrl: data.sharedUrl,
          activeBaseUrl: data.activeBaseUrl,
          sharedBaseUrl: data.sharedBaseUrl,
          isDevPreview: Boolean(data.isDevPreview),
          sharedReachable: Boolean(data.sharedReachable),
          expiresAt: data.expiresAt,
          scansCount: 0,
        });
      }
    } catch {
      showToast('Unable to reach server to create pairing QR.');
    }
  }, [authFetch]);

  const refreshPairReachability = useCallback(async () => {
    try {
      const res = await authFetch(
        `/api/mobile/reachability?origin=${encodeURIComponent(window.location.origin)}`
      );
      const data = await res.json();
      if (res.ok && data.success) {
        setPairSession((prev) =>
          prev
            ? {
                ...prev,
                isDevPreview: Boolean(data.isDevPreview),
                sharedBaseUrl: data.sharedBaseUrl || prev.sharedBaseUrl,
                activeBaseUrl: data.activeBaseUrl || prev.activeBaseUrl,
                sharedReachable: Boolean(data.sharedReachable),
              }
            : prev
        );
      }
    } catch {
      // Ignore transient probe errors
    }
  }, [authFetch]);

  const regeneratePairCode = useCallback(async () => {
    if (!pairSession?.sessionId) {
      await createOrRefreshPairSession();
      return;
    }
    try {
      const res = await authFetch(`/api/mobile/session/${encodeURIComponent(pairSession.sessionId)}/regenerate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setPairSession((prev) =>
          prev
            ? {
                ...prev,
                pairingCode: data.pairingCode,
                status: data.status,
                expiresAt: data.expiresAt,
                deviceName: undefined,
              }
            : null
        );
        showToast(`Generated new 6-digit pairing code: ${data.pairingCode}`);
      } else {
        await createOrRefreshPairSession();
      }
    } catch {
      showToast('Failed to regenerate 6-digit pairing code.');
    }
  }, [pairSession?.sessionId, createOrRefreshPairSession, authFetch]);

  const disconnectPairedMobile = useCallback(async () => {
    if (!pairSession?.sessionId) return;
    try {
      await authFetch('/api/mobile/session/unpair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: pairSession.sessionId }),
      });
    } catch {}
    await createOrRefreshPairSession();
    showToast('Mobile barcode scanner disconnected');
  }, [pairSession?.sessionId, createOrRefreshPairSession, authFetch]);

  // Verified Authentication & Account Handlers
  const handleAuthSuccess = async (signedInUser: UserProfile, token: string, isNewUser?: boolean) => {
    authTokenRef.current = token;
    setAuthToken(token);
    setUser(signedInUser);
    setLockMessage(null);
    setPreselectedIdentifier(null);

    setAccounts((prev) => {
      const idx = prev.findIndex(
        (a) => a.id === signedInUser.id || a.email.toLowerCase() === signedInUser.email.toLowerCase()
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = signedInUser;
        return copy;
      }
      return [...prev, signedInUser];
    });

    if (signedInUser.isAdmin) {
      try {
        const accRes = await fetch('/api/auth/accounts', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (accRes.ok) {
          const accData = await accRes.json();
          if (Array.isArray(accData.accounts) && accData.accounts.length > 0) {
            setAccounts(accData.accounts);
          }
        }
      } catch {}
    }

    if (isNewUser) {
      setInventory([]);
      setActivities([
        {
          id: generateActivityId('act-acc'),
          activity: `Verified Account Registered (${signedInUser.name})`,
          reference: `#ACC-${Math.floor(1000 + Math.random() * 9000)}`,
          user: signedInUser.name,
          time: 'Just now',
          icon: 'person_add',
          type: 'new_sku',
        },
      ]);
      setPurchaseOrders([]);
      setCurrentScreen('inventory');
      setIsGuideOpen(true);
      showToast(`Welcome to OmniStock, ${signedInUser.name}! Verified workspace ready.`);
    } else {
      setCurrentScreen('dashboard');
      showToast(`Signed in securely as ${signedInUser.name}`);
    }
  };

  const handleSwitchAccount = (targetUser: UserProfile) => {
    // Switching accounts always requires fresh password + 2-Step Security Code verification
    lockAndReturnToSignIn(
      `Enter password and 6-digit Security Code to switch operator to ${targetUser.name}.`,
      targetUser.email || targetUser.staffId
    );
  };

  const handleAddAccount = (newUser: UserProfile) => {
    setAccounts((prev) => {
      if (prev.some((a) => a.id === newUser.id)) return prev;
      return [...prev, newUser];
    });
    showToast(`Staff account provisioned for ${newUser.name} (${newUser.staffId})`);
  };

  const handleRequestDeleteAccount = (targetUser: UserProfile) => {
    setAccountToDelete(targetUser);
  };

  const handleConfirmDeleteAccount = async () => {
    if (!accountToDelete) return;

    const deletingTarget = accountToDelete;
    const isCurrentActive = deletingTarget.id === user.id;

    const res = await authFetch(`/api/auth/accounts/${encodeURIComponent(deletingTarget.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to delete account.');
    }

    setAccounts((prev) => prev.filter((a) => a.id !== deletingTarget.id));
    setAccountToDelete(null);
    setIsAccountSwitcherOpen(false);

    if (isCurrentActive) {
      lockAndReturnToSignIn(`Account for ${deletingTarget.name} was deleted.`);
    } else {
      showToast(`Account for ${deletingTarget.name} has been removed.`);
    }
  };

  const handleSignOut = () => {
    lockAndReturnToSignIn('You signed out and locked your workstation.');
    showToast('Signed out securely');
  };

  const handleLoadSampleCatalog = () => {
    setInventory(INITIAL_INVENTORY);
    setActivities(INITIAL_ACTIVITIES);
    setPurchaseOrders(INITIAL_PURCHASE_ORDERS);
    showToast('Loaded standard culinary catalog (15 SKUs)');
  };

  // Reordering Quick PO Creator
  const handleQuickReorder = (item: InventoryItem) => {
    const poNumber = `PO-2024-${Math.floor(800 + Math.random() * 199)}`;
    const newPO: PurchaseOrder = {
      id: `po-${Date.now()}`,
      poNumber,
      supplier: item.category === 'Dairy' ? 'FreshCo Dairy & Produce' : 'Global Grain & Supply',
      itemsSummary: `1 SKU (${item.name})`,
      totalValue: item.price * Math.max(1, item.maxStock - item.currentStock),
      skuCount: 1,
      status: 'pending',
      isAiGenerated: true,
      category: item.category,
    };
    setPurchaseOrders((prev) => [newPO, ...prev]);
    setCurrentScreen('reordering');
    showToast(`Draft Purchase Order ${poNumber} created for ${item.name}`);
  };

  // Automated Desktop Alert Watcher on Stock Threshold Breach
  const checkAndNotifyStockThreshold = (
    item: InventoryItem,
    options?: { force?: boolean }
  ) => {
    try {
      const disabled = localStorage.getItem('omnistock_desktop_alerts_enabled') === 'false';
      if (disabled && !options?.force) return;
    } catch {}

    const threshold = getReorderPoint(item);
    if (item.currentStock <= threshold || options?.force) {
      const alertPayload = dispatchStockThresholdAlert(item, {
        force: options?.force,
        onNotificationClick: () => {
          handleQuickReorder(item);
        },
      });

      if (alertPayload) {
        const isCritical = item.currentStock === 0;
        const alertTitle = isCritical
          ? `Stock Out: ${item.name} (${item.sku})`
          : `Par Limit: ${item.name} (${item.sku}) Below Reorder Point`;

        const alertDesc = isCritical
          ? `Stock has depleted to 0 ${item.unit}. Par reorder threshold is ${threshold} ${item.unit}. Immediate purchase order required.`
          : `Stock (${item.currentStock} ${item.unit}) has dropped below defined reorder point (${threshold} ${item.unit}). Deficit of ${alertPayload.deficit} ${item.unit}.`;

        const newSystemAlert: SystemAlert = {
          id: `alert-reorder-${item.sku}-${Date.now()}`,
          title: alertTitle,
          description: alertDesc,
          time: 'Just now',
          severity: isCritical ? 'critical' : 'warning',
          icon: isCritical ? 'report' : 'notification_important',
          read: false,
          actionPrimary: 'Generate PO',
          actionSecondary: 'View Inventory',
        };

        setAlerts((prev) => {
          const deduped = prev.filter((a) => !a.id.startsWith(`alert-reorder-${item.sku}`));
          return [newSystemAlert, ...deduped];
        });
      }
    }
  };

  // Automated background threshold watcher: fires desktop alert when stock decreases to/below reorder point
  const prevStockMapRef = useRef<Map<string, number>>(new Map());
  const isInitialCatalogLoadedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!inventory || inventory.length === 0) return;

    if (!isInitialCatalogLoadedRef.current) {
      isInitialCatalogLoadedRef.current = true;
      for (const item of inventory) {
        prevStockMapRef.current.set(item.sku, item.currentStock);
      }
      return;
    }

    for (const item of inventory) {
      const prevStock = prevStockMapRef.current.get(item.sku);
      if (prevStock !== undefined && item.currentStock < prevStock) {
        if (isBelowReorderPoint(item)) {
          checkAndNotifyStockThreshold(item);
        }
      }
      prevStockMapRef.current.set(item.sku, item.currentStock);
    }
  }, [inventory]);

  // Inventory Handlers
  const handleRefillQuantity = (sku: string, addedQty: number) => {
    triggerRecentUpdate(sku);
    let updatedItem: InventoryItem | null = null;

    setInventory((prev) =>
      prev.map((item) => {
        if (item.sku === sku) {
          const newStock = Math.max(0, item.currentStock + addedQty);
          let newStatus = item.status;
          if (newStock >= item.maxStock) newStatus = 'FULL';
          else if (newStock > item.maxStock * 0.4) newStatus = 'OPTIMAL';
          else if (newStock > item.maxStock * 0.2) newStatus = 'REORDER';
          else newStatus = 'LOW';
          updatedItem = {
            ...item,
            currentStock: newStock,
            status: newStatus,
          };
          return updatedItem;
        }
        return item;
      })
    );

    if (updatedItem) {
      checkAndNotifyStockThreshold(updatedItem);
    }

    // Record in activity log
    const target = inventory.find((i) => i.sku === sku);
    addActivityLog({
      id: generateActivityId('act-adj'),
      activity: addedQty >= 0 ? `Restocked ${target?.name || sku}` : `Corrected Stock for ${target?.name || sku}`,
      reference: `#R-${Math.floor(100 + Math.random() * 900)}`,
      user: user.name,
      time: 'Just now',
      icon: addedQty >= 0 ? 'download' : 'sync',
      type: 'shipment',
    });
    showToast(`${addedQty >= 0 ? 'Restocked' : 'Adjusted'} ${Math.abs(addedQty)} units of ${target?.name || sku}`);

    // Cross-tab BroadcastChannel propagation
    const eventId = `desk-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    processedEventIdsRef.current.add(eventId);

    const syncPayload = {
      type: 'stock_updated',
      event: {
        id: eventId,
        sku,
        itemName: target?.name || sku,
        unit: target?.unit || 'units',
        addedQty,
        newStock: updatedItem ? (updatedItem as InventoryItem).currentStock : undefined,
        device: `${user.name} (Dashboard)`,
        timestamp: Date.now(),
      },
    };

    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('omnistock_realtime');
        bc.postMessage(syncPayload);
        bc.close();
      }
    } catch {}

    // Server API update (Authenticated)
    authFetch('/api/inventory/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku,
        addedQty,
        device: `${user.name} (Dashboard)`,
      }),
    }).catch(() => {});
  };

  // Real-Time Cross-Tab Background Synchronization for Inventory Changes
  useEffect(() => {
    const processIncomingEvent = (data: any) => {
      if (!data) return;

      if (data.type === 'stock_updated' && data.event) {
        const ev = data.event;
        if (ev.id) {
          if (processedEventIdsRef.current.has(ev.id)) return;
          processedEventIdsRef.current.add(ev.id);
        }
        triggerRecentUpdate(ev.sku);
        setInventory((prev) =>
          prev.map((item) => {
            if (item.sku === ev.sku) {
              const newStock =
                ev.newStock !== undefined && !isNaN(ev.newStock)
                  ? Math.max(0, ev.newStock)
                  : Math.max(0, item.currentStock + (Number(ev.addedQty) || 0));
              let newStatus = item.status;
              if (newStock >= item.maxStock) newStatus = 'FULL';
              else if (newStock > item.maxStock * 0.4) newStatus = 'OPTIMAL';
              else if (newStock > item.maxStock * 0.2) newStatus = 'REORDER';
              else newStatus = 'LOW';
              return { ...item, currentStock: newStock, status: newStatus };
            }
            return item;
          })
        );
        return;
      }

      if (data.type === 'product_added' && data.product) {
        const prod: InventoryItem = data.product;
        const eventId = data.event?.id || `new-prod-${prod.sku}`;
        if (processedEventIdsRef.current.has(eventId)) return;
        processedEventIdsRef.current.add(eventId);
        triggerRecentUpdate(prod.sku);
        setInventory((prev) => {
          if (prev.some((i) => i.sku === prod.sku)) {
            return prev.map((i) => (i.sku === prod.sku ? { ...i, ...prod } : i));
          }
          return [prod, ...prev];
        });
        return;
      }

      if (data.type === 'item_deleted' && (data.sku || data.id)) {
        const targetSku = data.sku;
        const targetId = data.id;
        const eventId = data.eventId || (data.event && data.event.id) || `del-${targetSku || targetId}-${data.timestamp || ''}`;
        if (processedEventIdsRef.current.has(eventId)) return;
        processedEventIdsRef.current.add(eventId);

        setInventory((prev) =>
          prev.filter((i) => (!targetSku || i.sku !== targetSku) && (!targetId || i.id !== targetId))
        );
        addActivityLog({
          id: generateActivityId('act-del'),
          activity: `Item Removed: ${data.itemName || targetSku}`,
          reference: `#SKU-${targetSku || targetId}`,
          user: data.device || 'Commercial Operator',
          time: 'Just now',
          icon: 'delete',
          type: 'removal',
        });
        showToast(`Removed "${data.itemName || targetSku}" from inventory`);
        return;
      }

      if (data.type === 'items_batch_deleted' && (Array.isArray(data.skus) || Array.isArray(data.ids))) {
        const eventId = data.eventId || (data.event && data.event.id) || `bdel-${(data.skus || []).join('-')}-${data.timestamp || ''}`;
        if (processedEventIdsRef.current.has(eventId)) return;
        processedEventIdsRef.current.add(eventId);

        const skusSet = new Set((data.skus || []).map((s: string) => String(s).toUpperCase()));
        const idsSet = new Set(data.ids || []);
        setInventory((prev) => prev.filter((i) => !skusSet.has(i.sku.toUpperCase()) && !idsSet.has(i.id)));
        addActivityLog({
          id: generateActivityId('act-bdel'),
          activity: `Batch Removal (${data.count || skusSet.size} SKUs)`,
          reference: `#DEL-${Math.floor(100 + Math.random() * 900)}`,
          user: data.device || 'Commercial Operator',
          time: 'Just now',
          icon: 'delete_sweep',
          type: 'removal',
        });
        showToast(`Removed ${data.count || skusSet.size} items from inventory`);
        return;
      }
    };

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        bc = new BroadcastChannel('omnistock_realtime');
        bc.onmessage = (e) => {
          processIncomingEvent(e.data);
        };
      }
    } catch {}

    const handleStorageChange = (e: StorageEvent) => {
      try {
        if (e.key === 'omnistock_live_product' && e.newValue) {
          const parsed = JSON.parse(e.newValue);
          processIncomingEvent(parsed);
        } else if (e.key === 'omnistock_live_deleted' && e.newValue) {
          const parsed = JSON.parse(e.newValue);
          processIncomingEvent({ type: 'item_deleted', ...parsed });
        } else if (e.key === 'omnistock_live_batch_deleted' && e.newValue) {
          const parsed = JSON.parse(e.newValue);
          processIncomingEvent({ type: 'items_batch_deleted', ...parsed });
        }
      } catch {}
    };
    window.addEventListener('storage', handleStorageChange);

    return () => {
      if (bc) bc.close();
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  // PC WebSocket Live Subscription for Mobile Pairing & Real-Time Barcode Scans (Authenticated)
  useEffect(() => {
    if (isMobileOperatorMode || !authToken) return;

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let unmounted = false;

    const connectWs = () => {
      if (unmounted) return;
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        ws.onopen = () => {
          ws?.send(
            JSON.stringify({
              type: 'subscribe',
              sessionId: pairSession?.sessionId,
              role: 'pc',
              token: authToken,
            })
          );
        };
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (!msg || !msg.type) return;

            if (msg.type === 'ws:unauthorized') {
              unmounted = true;
              lockAndReturnToSignIn('Live connection requires sign-in verification.');
              return;
            }

            if (msg.type === 'session:qr_scanned') {
              setPairSession((prev) =>
                prev && (!msg.sessionId || prev.sessionId === msg.sessionId)
                  ? { ...prev, status: prev.status === 'paired' ? 'paired' : 'qr_scanned' }
                  : prev
              );
              showToast('QR scanned on mobile — awaiting 6-digit PC serial confirmation');
              return;
            }

            if (msg.type === 'session:paired') {
              setPairSession((prev) =>
                prev && (!msg.sessionId || prev.sessionId === msg.sessionId)
                  ? {
                      ...prev,
                      status: 'paired',
                      deviceName: msg.deviceName || 'Mobile Barcode Scanner',
                    }
                  : prev
              );
              showToast(`${msg.deviceName || 'Mobile Phone'} connected as live barcode scanner!`);
              return;
            }

            if (msg.type === 'session:unpaired' || msg.type === 'session:reset') {
              setPairSession((prev) =>
                prev && (!msg.sessionId || prev.sessionId === msg.sessionId)
                  ? { ...prev, status: 'waiting_qr', deviceName: undefined }
                  : prev
              );
              return;
            }

            if (msg.type === 'inventory:scanned' && msg.item) {
              const evId = msg.eventId || msg.scan?.id;
              if (evId) {
                if (processedEventIdsRef.current.has(evId)) return;
                processedEventIdsRef.current.add(evId);
              }
              const updatedItem: InventoryItem = msg.item;
              triggerRecentUpdate(updatedItem.sku);
              skipNextServerSyncRef.current = true;

              setInventory((prev) => {
                const exists = prev.some((it) => it.sku === updatedItem.sku);
                if (!exists) return [updatedItem, ...prev];
                return prev.map((it) =>
                  it.sku === updatedItem.sku ? { ...it, ...updatedItem } : it
                );
              });

              checkAndNotifyStockThreshold(updatedItem);

              if (msg.scan) {
                setRecentMobileScans((prev) => [msg.scan, ...prev].slice(0, 30));
                const deltaText =
                  msg.scan.delta >= 0 ? `+${msg.scan.delta}` : `${msg.scan.delta}`;
                addActivityLog({
                  id: generateActivityId('act-mscan'),
                  activity: `Mobile Scan (${deltaText} ${updatedItem.unit}) · ${updatedItem.name}`,
                  reference: `#${updatedItem.sku}`,
                  user: msg.scan.deviceName || 'Mobile Scanner',
                  time: 'Just now',
                  icon: 'barcode_scanner',
                  type: msg.scan.delta >= 0 ? 'shipment' : 'picklist',
                });
                showToast(
                  `Mobile Scan: ${updatedItem.name} (${deltaText} -> ${updatedItem.currentStock} ${updatedItem.unit})`
                );
              }

              setPairSession((prev) =>
                prev && (!msg.sessionId || prev.sessionId === msg.sessionId)
                  ? {
                      ...prev,
                      scansCount: msg.scansCount ?? prev.scansCount + 1,
                      lastScan: msg.scan || prev.lastScan,
                    }
                  : prev
              );
              return;
            }

            if (msg.type === 'inventory:product_added' && msg.product) {
              const evId = msg.eventId || `ws-prod-${msg.product.sku}`;
              if (processedEventIdsRef.current.has(evId)) return;
              processedEventIdsRef.current.add(evId);

              const prod: InventoryItem = msg.product;
              triggerRecentUpdate(prod.sku);
              skipNextServerSyncRef.current = true;
              setInventory((prev) => {
                if (prev.some((it) => it.sku === prod.sku)) {
                  return prev.map((it) => (it.sku === prod.sku ? { ...it, ...prod } : it));
                }
                return [prod, ...prev];
              });

              addActivityLog({
                id: generateActivityId('act-mprod'),
                activity: `Mobile Registered SKU (${prod.sku})`,
                reference: `#${prod.sku}`,
                user: msg.deviceName || 'Mobile Scanner',
                time: 'Just now',
                icon: 'add_box',
                type: 'new_sku',
              });
              showToast(`New item scanned & added from mobile: ${prod.name}`);
            }
          } catch {}
        };
        ws.onclose = () => {
          if (!unmounted) {
            reconnectTimer = window.setTimeout(connectWs, 2500);
          }
        };
      } catch {}
    };

    connectWs();

    return () => {
      unmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [isMobileOperatorMode, pairSession?.sessionId, authToken, lockAndReturnToSignIn]);

  const handleBatchRefill = (items: Array<{ sku: string; quantity: number }>) => {
    if (!items || items.length === 0) return;

    const qtyMap = new Map<string, number>();
    for (const it of items) {
      qtyMap.set(it.sku, (qtyMap.get(it.sku) || 0) + it.quantity);
      triggerRecentUpdate(it.sku);
    }

    setInventory((prev) =>
      prev.map((item) => {
        const added = qtyMap.get(item.sku);
        if (added !== undefined && added !== 0) {
          const newStock = Math.max(0, item.currentStock + added);
          let newStatus = item.status;
          if (newStock >= item.maxStock) newStatus = 'FULL';
          else if (newStock > item.maxStock * 0.4) newStatus = 'OPTIMAL';
          else if (newStock > item.maxStock * 0.2) newStatus = 'REORDER';
          else newStatus = 'LOW';
          return {
            ...item,
            currentStock: newStock,
            status: newStatus,
          };
        }
        return item;
      })
    );

    addActivityLog({
      id: generateActivityId('act-br'),
      activity: `Batch Restock (${items.length} SKUs)`,
      reference: `#BR-${Math.floor(100 + Math.random() * 900)}`,
      user: user.name,
      time: 'Just now',
      icon: 'inventory_2',
      type: 'shipment',
    });
    showToast(`Batch restocked ${items.length} items successfully`);

    // Sync to server and broadcast to mobile devices
    authFetch('/api/inventory/batch-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items,
        device: `${user.name} (Dashboard Batch)`,
      }),
    }).catch(() => {});
  };

  const handleAddItem = (newItemData: Omit<InventoryItem, 'id'>) => {
    const newItem: InventoryItem = {
      ...newItemData,
      id: `item-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    };
    triggerRecentUpdate(newItem.sku);
    setInventory((prev) => [newItem, ...prev]);

    // Record activity
    addActivityLog({
      id: generateActivityId('act-reg'),
      activity: `New SKU Registered (${newItem.sku})`,
      reference: `#N-${Math.floor(10 + Math.random() * 89)}`,
      user: user.name,
      time: 'Just now',
      icon: 'add_box',
      type: 'new_sku',
    });
    showToast(`Registered SKU: ${newItem.name}`);

    // Sync to server and broadcast
    authFetch('/api/products/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        product: newItem,
        device: `${user.name} (Dashboard)`,
      }),
    }).catch(() => {});

    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('omnistock_realtime');
        bc.postMessage({ type: 'product_added', product: newItem, device: `${user.name} (Dashboard)` });
        bc.close();
      }
      localStorage.setItem('omnistock_live_product', JSON.stringify({ product: newItem, t: Date.now() }));
    } catch {}

    checkAndNotifyStockThreshold(newItem);
  };

  const handleUpdateItem = (updated: InventoryItem) => {
    triggerRecentUpdate(updated.sku);
    setInventory((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    checkAndNotifyStockThreshold(updated);

    addActivityLog({
      id: generateActivityId('act-cor'),
      activity: `Stock Correction (${updated.sku})`,
      reference: `#${Math.floor(100 + Math.random() * 900)}A`,
      user: user.name,
      time: 'Just now',
      icon: 'history',
      type: 'correction',
    });
    showToast(`Updated stock details for ${updated.name}`);

    // Sync to server
    authFetch('/api/inventory/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: updated.sku,
        newStock: updated.currentStock,
        mode: 'set',
        device: `${user.name} (Dashboard Edit)`,
      }),
    }).catch(() => {});
  };

  const handleDeleteItem = async (itemToDelete: InventoryItem) => {
    // Generate unique eventId and register to prevent echoing duplicates
    const eventId = `del-${itemToDelete.sku}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    processedEventIdsRef.current.add(eventId);

    // 1. Remove from local inventory state
    setInventory((prev) => prev.filter((item) => item.id !== itemToDelete.id && item.sku !== itemToDelete.sku));

    // Clear recently updated if it matched
    if (recentlyUpdatedSku === itemToDelete.sku) {
      setRecentlyUpdatedSku(null);
    }

    // 2. Record activity log safely
    addActivityLog({
      id: generateActivityId('act-del'),
      activity: `Item Removed: ${itemToDelete.name}`,
      reference: `#SKU-${itemToDelete.sku}`,
      user: user.name,
      time: 'Just now',
      icon: 'delete',
      type: 'removal',
    });
    showToast(`Removed "${itemToDelete.name}" (${itemToDelete.sku}) from inventory`);

    // 3. Sync deletion to backend with eventId
    try {
      await authFetch('/api/inventory/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId,
          sku: itemToDelete.sku,
          id: itemToDelete.id,
          device: `${user.name} (Dashboard)`,
        }),
      });
    } catch {}

    // 4. Local cross-tab broadcast & localStorage notification with eventId
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('omnistock_realtime');
        bc.postMessage({
          type: 'item_deleted',
          eventId,
          sku: itemToDelete.sku,
          id: itemToDelete.id,
          itemName: itemToDelete.name,
          timestamp: Date.now(),
        });
        bc.close();
      }
      localStorage.setItem(
        'omnistock_live_deleted',
        JSON.stringify({ eventId, sku: itemToDelete.sku, id: itemToDelete.id, itemName: itemToDelete.name, t: Date.now() })
      );
    } catch {}
  };

  const handleBatchDeleteItems = async (itemsToDelete: InventoryItem[]) => {
    if (!itemsToDelete || itemsToDelete.length === 0) return;

    const eventId = `bdel-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    processedEventIdsRef.current.add(eventId);

    const idsToDelete = new Set(itemsToDelete.map((i) => i.id));
    const skusToDelete = new Set(itemsToDelete.map((i) => i.sku));

    // 1. Remove from local inventory
    setInventory((prev) => prev.filter((item) => !idsToDelete.has(item.id) && !skusToDelete.has(item.sku)));

    // 2. Activity log safely
    addActivityLog({
      id: generateActivityId('act-bdel'),
      activity: `Batch Removal (${itemsToDelete.length} SKUs)`,
      reference: `#DEL-${Math.floor(100 + Math.random() * 900)}`,
      user: user.name,
      time: 'Just now',
      icon: 'delete_sweep',
      type: 'removal',
    });
    showToast(`Successfully removed ${itemsToDelete.length} items from warehouse catalog`);

    // 3. Sync to backend with eventId
    try {
      await authFetch('/api/inventory/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId,
          skus: itemsToDelete.map((i) => i.sku),
          ids: itemsToDelete.map((i) => i.id),
          device: `${user.name} (Dashboard Batch)`,
        }),
      });
    } catch {}

    // 4. Broadcast with eventId
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('omnistock_realtime');
        bc.postMessage({
          type: 'items_batch_deleted',
          eventId,
          skus: itemsToDelete.map((i) => i.sku),
          ids: itemsToDelete.map((i) => i.id),
          count: itemsToDelete.length,
          timestamp: Date.now(),
        });
        bc.close();
      }
      localStorage.setItem(
        'omnistock_live_batch_deleted',
        JSON.stringify({ eventId, skus: itemsToDelete.map((i) => i.sku), count: itemsToDelete.length, t: Date.now() })
      );
    } catch {}
  };

  // Reordering Approval & PO Creation Handlers
  const handleApprovePO = (poId: string) => {
    setPurchaseOrders((prev) =>
      prev.map((po) => (po.id === poId ? { ...po, status: 'approved' } : po))
    );
    const approvedPO = purchaseOrders.find((p) => p.id === poId);

    addActivityLog({
      id: generateActivityId('act-po'),
      activity: `Dispatch Scheduled (${approvedPO?.poNumber || 'PO'})`,
      reference: `#${Math.floor(500 + Math.random() * 499)}`,
      user: user.name,
      time: 'Just now',
      icon: 'local_shipping',
      type: 'dispatch',
    });
    showToast(`Purchase Order approved and dispatched to supplier`);
  };

  const handleAddBatchToDraft = (batchId: string) => {
    const batch = batchRecs.find((b) => b.id === batchId);
    if (!batch) return;

    setBatchRecs((prev) =>
      prev.map((b) => (b.id === batchId ? { ...b, addedToDraft: true } : b))
    );

    const newPO: PurchaseOrder = {
      id: `po-${Date.now()}`,
      poNumber: `PO-2024-${Math.floor(900 + Math.random() * 99)}`,
      supplier: 'Consolidated Pantry & Spice Co.',
      itemsSummary: `${batch.name} (${batch.reorderQty} ${batch.unit})`,
      totalValue: batch.reorderQty * 4.5,
      skuCount: 1,
      status: 'pending',
      isAiGenerated: true,
      category: 'Batch Replenishment',
    };
    setPurchaseOrders((prev) => [newPO, ...prev]);
    showToast(`Added ${batch.name} to Draft Orders`);
  };

  const handleCreateCustomPO = () => {
    const newPO: PurchaseOrder = {
      id: `po-${Date.now()}`,
      poNumber: `PO-2024-${Math.floor(700 + Math.random() * 299)}`,
      supplier: 'Artisan Kitchen & Bakery Supplies',
      itemsSummary: 'Custom Restock Order (3 SKUs)',
      totalValue: 3450.0,
      skuCount: 3,
      status: 'pending',
      isAiGenerated: false,
      category: 'Custom Restock',
    };
    setPurchaseOrders((prev) => [newPO, ...prev]);
    showToast(`Created Custom PO: ${newPO.poNumber}`);
  };

  // Alerts Handlers
  const handleMarkAllAlertsRead = () => {
    setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    showToast('All system alerts marked as read');
  };

  const handleToggleAlertRead = (alertId: string) => {
    setAlerts((prev) =>
      prev.map((a) => (a.id === alertId ? { ...a, read: !a.read } : a))
    );
  };

  const handleDismissAlert = (alertId: string) => {
    setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    showToast('Alert dismissed');
  };

  const handleClearReadAlerts = () => {
    setAlerts((prev) => prev.filter((a) => !a.read));
    showToast('Cleared read alerts');
  };

  const handleTriggerSimulatedAlert = () => {
    const timestamp = 'Just now';
    const sampleSimulations: SystemAlert[] = [
      {
        id: `alt-${Date.now()}`,
        title: 'Sensor: Humidity Level Spike',
        description: 'Zone D-04 dry store relative humidity reached 68% (threshold: 55%). Check ventilation unit 2.',
        time: timestamp,
        severity: 'warning',
        icon: 'humidity_percentage',
        read: false,
        actionPrimary: 'Check Ventilation',
        actionSecondary: 'Dismiss',
      },
      {
        id: `alt-${Date.now() + 1}`,
        title: 'Cold Storage #2 Defrost Cycle',
        description: 'Cold storage unit #2 has completed scheduled defrost cycle. Temperature stabilized at 2.4°C.',
        time: timestamp,
        severity: 'success',
        icon: 'thermostat',
        read: false,
        actionPrimary: 'Acknowledge',
      },
      {
        id: `alt-${Date.now() + 2}`,
        title: 'Critical Par Limit: Butter (DY-BTR-500)',
        description: 'Stock dropped below emergency reorder threshold (45 / 150 units). Immediate replenishment suggested.',
        time: timestamp,
        severity: 'critical',
        icon: 'warning',
        read: false,
        actionPrimary: 'Generate PO',
        actionSecondary: 'Acknowledge',
      },
    ];

    const randomAlert = sampleSimulations[Math.floor(Math.random() * sampleSimulations.length)];
    setAlerts((prev) => [randomAlert, ...prev]);

    if (randomAlert.severity === 'critical' || randomAlert.title.includes('Par Limit')) {
      const matchItem = inventory.find((i) => i.sku === 'BT-GF-SLT') || inventory[0];
      if (matchItem) {
        dispatchStockThresholdAlert(
          {
            ...matchItem,
            currentStock: Math.min(matchItem.currentStock, getReorderPoint(matchItem)),
          },
          { force: true }
        );
      }
    }

    showToast(`New alert triggered: ${randomAlert.title}`);
  };

  const handleAlertAction = (alertId: string, actionType: string) => {
    setAlerts((prev) => prev.map((a) => (a.id === alertId ? { ...a, read: true } : a)));

    if (actionType === 'Generate PO' || actionType === 'Purchase Order Generated') {
      handleCreateCustomPO();
      setCurrentScreen('reordering');
      setIsAlertsOpen(false);
      showToast('Generated Purchase Order and navigated to Orders');
    } else if (actionType === 'Dispatch Technician' || actionType === 'Check Ventilation') {
      const ticketId = `TKT-${Math.floor(1000 + Math.random() * 9000)}`;
      showToast(`Work order #${ticketId} dispatched to Facility Maintenance.`);
    } else if (actionType === 'View Inventory' || actionType === 'Inspect Zone') {
      setCurrentScreen('inventory');
      setIsAlertsOpen(false);
      showToast('Navigated to Inventory Screen');
    } else {
      showToast(`Alert updated: ${actionType}`);
    }
  };

  const unreadAlertsCount = alerts.filter((a) => !a.read).length;
  const pairedMobileDevice =
    pairSession?.status === 'paired' ? pairSession.deviceName || 'Mobile Barcode Scanner' : null;

  if (isMobileOperatorMode) {
    return (
      <MobileOperatorView
        initialSessionId={mobileOperatorSessionId}
        inventory={inventory}
        onBackToPC={() => {
          setIsMobileOperatorMode(false);
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete('mobile_pair');
            url.searchParams.delete('sid');
            url.searchParams.delete('session');
            const cleanPath = /^\/(?:scan|mobile)/i.test(url.pathname) ? '/' : url.pathname;
            window.history.replaceState({}, '', cleanPath + url.search);
          } catch {}
        }}
        onInventoryUpdatedFromMobile={(updatedItem) => {
          triggerRecentUpdate(updatedItem.sku);
          setInventory((prev) => {
            if (!prev.some((it) => it.sku === updatedItem.sku)) return [updatedItem, ...prev];
            return prev.map((it) => (it.sku === updatedItem.sku ? { ...it, ...updatedItem } : it));
          });
          checkAndNotifyStockThreshold(updatedItem);
        }}
        onProductAddedFromMobile={(prod) => {
          triggerRecentUpdate(prod.sku);
          setInventory((prev) => {
            if (prev.some((it) => it.sku === prod.sku)) {
              return prev.map((it) => (it.sku === prod.sku ? { ...it, ...prod } : it));
            }
            return [prod, ...prev];
          });
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans selection:bg-emerald-200 selection:text-emerald-950">
      {/* GLOBAL TOAST NOTIFICATION */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -16, scale: 0.95 }}
            transition={{ type: 'spring', damping: 25, stiffness: 350 }}
            className="fixed top-4 right-4 z-[80] bg-slate-900 text-white px-4 py-2.5 rounded-2xl shadow-xl border border-slate-700/60 font-mono text-xs flex items-center gap-2.5 backdrop-blur-xs"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* RENDER ACTIVE SCREEN */}
      <AnimatePresence mode="wait" initial={false}>
        {currentScreen === 'signin' || !authToken ? (
          <motion.div
            key="screen-signin"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="w-full flex-1 flex flex-col"
          >
            <SignInScreen
              bootstrapStatus={bootstrapStatus}
              onBootstrapComplete={refreshBootstrapStatus}
              onAuthSuccess={handleAuthSuccess}
              rememberedProfiles={accounts}
              onRemoveRemembered={(id) =>
                setAccounts((prev) => prev.filter((acc) => acc.id !== id))
              }
              preselectedIdentifier={preselectedIdentifier}
              lockMessage={lockMessage}
              currentLang={language}
              onLanguageChange={setLanguage}
              onOpenMobileScanner={() => setIsMobileOperatorMode(true)}
            />
          </motion.div>
        ) : (
          <motion.div
            key="screen-authenticated"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="w-full flex-1 flex flex-col min-h-screen"
          >
            {/* Top Sticky Header */}
            <Header
              currentScreen={currentScreen}
              onNavigate={(screen) => {
                setCurrentScreen(screen);
                try {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                } catch {
                  // Ignore iframe scroll restrictions
                }
              }}
              user={user}
              accounts={accounts}
              unreadAlertsCount={unreadAlertsCount}
              currentLang={language}
              onLanguageChange={setLanguage}
              onOpenSettings={() => {
                setSettingsInitialTab('language');
                setIsSettingsOpen(true);
              }}
              onOpenSecuritySettings={() => {
                setSettingsInitialTab('security');
                setIsSettingsOpen(true);
              }}
              onOpenAlerts={() => setIsAlertsOpen(true)}
              onOpenAIAssistant={() => setIsAIAssistantOpen(true)}
              onOpenGuide={() => setIsGuideOpen(true)}
              onSignOut={handleSignOut}
              onSwitchAccount={handleSwitchAccount}
              onOpenAccountSwitcher={() => setIsAccountSwitcherOpen(true)}
              onOpenDeleteAccount={() => handleRequestDeleteAccount(user)}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onOpenMobilePair={() => setIsMobilePairOpen(true)}
              pairedMobileDevice={pairedMobileDevice}
            />

            {/* Main Content Area */}
            <main className="flex-1 pb-20 md:pb-8">
              <AnimatePresence mode="wait" initial={false}>
                {currentScreen === 'dashboard' && (
                  <motion.div
                    key="dashboard"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <DashboardScreen
                      onNavigate={(screen) => {
                        setCurrentScreen(screen);
                        try {
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        } catch {
                          // Ignore iframe scroll restrictions
                        }
                      }}
                      inventory={inventory}
                      activities={activities}
                      currentLang={language}
                      onOpenAlerts={() => setIsAlertsOpen(true)}
                      onQuickReorder={handleQuickReorder}
                      onOpenAddStock={() => setIsAddStockOpen(true)}
                      onOpenGuide={() => setIsGuideOpen(true)}
                      onLoadSampleCatalog={handleLoadSampleCatalog}
                      recentlyUpdatedSku={recentlyUpdatedSku}
                      onOpenMobilePair={() => setIsMobilePairOpen(true)}
                      pairedMobileDevice={pairedMobileDevice}
                    />
                  </motion.div>
                )}

                {currentScreen === 'inventory' && (
                  <motion.div
                    key="inventory"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <InventoryScreen
                      inventory={inventory}
                      searchQuery={searchQuery}
                      onSearchChange={setSearchQuery}
                      currentLang={language}
                      recentlyUpdatedSku={recentlyUpdatedSku}
                      onEditItem={(item) => setEditingItem(item)}
                      onAddToDraft={(item) => handleQuickReorder(item)}
                      onOpenAddStock={() => setIsAddStockOpen(true)}
                      onOpenExport={() => setIsExportOpen(true)}
                      onOpenGuide={() => setIsGuideOpen(true)}
                      onLoadSampleCatalog={handleLoadSampleCatalog}
                      onRefillQuantity={handleRefillQuantity}
                      onBatchAddToDraft={(items) => {
                        items.forEach((item) => handleQuickReorder(item));
                        showToast(`Batch added ${items.length} items to purchase order draft`);
                      }}
                      onDeleteItem={handleDeleteItem}
                      onBatchDelete={handleBatchDeleteItems}
                    />
                  </motion.div>
                )}

                {currentScreen === 'reordering' && (
                  <motion.div
                    key="reordering"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <ReorderingScreen
                      purchaseOrders={purchaseOrders}
                      batchRecs={batchRecs}
                      currentLang={language}
                      onApprovePO={handleApprovePO}
                      onAddBatchToDraft={handleAddBatchToDraft}
                      onCreateCustomPO={handleCreateCustomPO}
                    />
                  </motion.div>
                )}

                {currentScreen === 'analytics' && (
                  <motion.div
                    key="analytics"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <AnalyticsScreen
                      onNavigate={(screen) => {
                        setCurrentScreen(screen);
                        try {
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        } catch {
                          // Ignore iframe scroll restrictions
                        }
                      }}
                      onOpenExportModal={() => setIsExportOpen(true)}
                      currentLang={language}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </main>

            {/* FLOATING LIVE MOBILE MONITOR STRIP (When docked for simultaneous PC + mobile workflow) */}
            {isPairMonitorDocked && pairSession && !isMobilePairOpen && (
              <div className="fixed bottom-20 md:bottom-6 left-4 sm:left-6 z-40 max-w-sm bg-white/95 backdrop-blur-md border border-slate-300 rounded-2xl shadow-xl px-4 py-3 flex items-center gap-3">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    pairSession.status === 'paired'
                      ? 'bg-emerald-100 text-emerald-800'
                      : pairSession.status === 'qr_scanned'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-800'
                  }`}
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {pairSession.status === 'paired' ? 'barcode_scanner' : 'qr_code_2'}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900 truncate">
                    {pairSession.status === 'paired'
                      ? `${pairSession.deviceName || 'Mobile Scanner'} · ${pairSession.scansCount} scans`
                      : pairSession.status === 'qr_scanned'
                      ? `QR Scanned · Code ${pairSession.pairingCode}`
                      : `Waiting QR · Code ${pairSession.pairingCode}`}
                  </p>
                  <p className="text-[11px] font-mono text-slate-600 truncate tabular-nums">
                    {pairSession.lastScan
                      ? `${pairSession.lastScan.itemName} (${pairSession.lastScan.delta >= 0 ? `+${pairSession.lastScan.delta}` : pairSession.lastScan.delta} -> ${pairSession.lastScan.newStock})`
                      : `Session ${pairSession.sessionId}`}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsMobilePairOpen(true)}
                    className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPairMonitorDocked(false)}
                    aria-label="Hide live monitor bar"
                    className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">close</span>
                  </button>
                </div>
              </div>
            )}

            {/* FLOATING ACTION DOCK (AI COPILOT) */}
            <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-40 flex items-center gap-2.5 sm:gap-3 pointer-events-auto">
              {/* AI Copilot Floating Button */}
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => setIsAIAssistantOpen(true)}
                aria-label="AI Copilot Assistant"
                title="Open AI Inventory Copilot (Voice & Natural Language)"
                className="group relative flex items-center gap-2.5 px-3.5 py-2.5 sm:px-4 sm:py-3 bg-gradient-to-r from-emerald-700 via-emerald-600 to-teal-600 text-white rounded-full shadow-lg hover:shadow-xl transition-all cursor-pointer border border-emerald-400/40"
              >
                <div className="relative">
                  <span className="material-symbols-outlined text-[20px] sm:text-[22px] group-hover:rotate-12 transition-transform">
                    smart_toy
                  </span>
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-400 rounded-full border-2 border-emerald-800 animate-ping"></span>
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-400 rounded-full border-2 border-emerald-800"></span>
                </div>
                <div className="flex flex-col items-start leading-none pr-1">
                  <span className="text-[9px] font-mono uppercase tracking-wider text-emerald-200 font-semibold">
                    AI Copilot
                  </span>
                  <span className="text-xs font-bold font-sans">
                    Ask or Refill
                  </span>
                </div>
              </motion.button>
            </div>

            {/* Mobile Bottom Navigation */}
            <Navigation
              currentScreen={currentScreen}
              onNavigate={(screen) => {
                setCurrentScreen(screen);
                try {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                } catch {
                  // Ignore iframe scroll restrictions
                }
              }}
              unreadAlertsCount={unreadAlertsCount}
              currentLang={language}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* MODALS & OVERLAYS */}
      <WarehouseGuideModal
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
        onOpenAddStock={() => setIsAddStockOpen(true)}
        onOpenAIAssistant={() => setIsAIAssistantOpen(true)}
        currentLang={language}
      />

      <AIAssistantModal
        isOpen={isAIAssistantOpen}
        onClose={() => setIsAIAssistantOpen(false)}
        inventory={inventory}
        onRefillQuantity={handleRefillQuantity}
        onBatchRefill={handleBatchRefill}
        onNavigateToItem={(sku) => {
          setCurrentScreen('inventory');
          setSearchQuery(sku);
        }}
        authToken={authToken}
        onUnauthorized={() => lockAndReturnToSignIn('Session expired. Please verify your 2-Step Security Code again.')}
        currentLang={language}
      />

      <AlertsModal
        isOpen={isAlertsOpen}
        onClose={() => setIsAlertsOpen(false)}
        alerts={alerts}
        onMarkAllRead={handleMarkAllAlertsRead}
        onToggleRead={handleToggleAlertRead}
        onDismissAlert={handleDismissAlert}
        onClearReadAlerts={handleClearReadAlerts}
        onTriggerTestAlert={handleTriggerSimulatedAlert}
        onAction={handleAlertAction}
        currentLang={language}
      />

      <AddStockModal
        isOpen={isAddStockOpen}
        onClose={() => setIsAddStockOpen(false)}
        onAddItem={handleAddItem}
        currentLang={language}
      />

      <EditStockModal
        item={editingItem}
        isOpen={!!editingItem}
        onClose={() => setEditingItem(null)}
        onUpdateItem={handleUpdateItem}
        onDeleteItem={handleDeleteItem}
        currentLang={language}
      />

      <ExportReportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        inventory={inventory}
        currentLang={language}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        initialTab={settingsInitialTab}
        currentLang={language}
        onLanguageChange={(lang) => {
          setLanguage(lang);
          showToast(`Language set to ${lang}`);
        }}
        user={user}
        accounts={accounts}
        onOpenGuide={() => {
          setIsSettingsOpen(false);
          setIsGuideOpen(true);
        }}
        onOpenAccountSwitcher={() => {
          setIsSettingsOpen(false);
          setIsAccountSwitcherOpen(true);
        }}
        onOpenDeleteAccount={() => {
          setIsSettingsOpen(false);
          handleRequestDeleteAccount(user);
        }}
        onSignOut={() => {
          setIsSettingsOpen(false);
          handleSignOut();
        }}
        onShowToast={showToast}
        authFetch={authFetch}
        idleTimeoutMinutes={idleTimeoutMinutes}
        onIdleTimeoutChange={setIdleTimeoutMinutes}
        onUserUpdated={(updatedUser) => {
          setUser(updatedUser);
          setAccounts((prev) => prev.map((a) => (a.id === updatedUser.id ? updatedUser : a)));
        }}
        panicLockdown={Boolean(bootstrapStatus.panicLockdown)}
        onLockdownChanged={refreshBootstrapStatus}
      />

      <AccountSwitcherModal
        isOpen={isAccountSwitcherOpen}
        onClose={() => setIsAccountSwitcherOpen(false)}
        currentUser={user}
        accounts={accounts}
        onSwitchAccount={handleSwitchAccount}
        onAddAccount={handleAddAccount}
        onRequestDeleteAccount={handleRequestDeleteAccount}
        authFetch={authFetch}
        currentLang={language}
      />

      <DeleteAccountModal
        isOpen={!!accountToDelete}
        onClose={() => setAccountToDelete(null)}
        targetUser={accountToDelete}
        onConfirmDelete={handleConfirmDeleteAccount}
        allAccountsCount={accounts.length}
        currentLang={language}
      />

      <MobilePairModal
        isOpen={isMobilePairOpen}
        onClose={() => setIsMobilePairOpen(false)}
        onMinimizeToBar={() => setIsPairMonitorDocked(true)}
        session={pairSession}
        recentMobileScans={recentMobileScans}
        onCreateOrRefreshSession={createOrRefreshPairSession}
        onRefreshReachability={refreshPairReachability}
        onRegenerateCode={regeneratePairCode}
        onDisconnectMobile={disconnectPairedMobile}
        onOpenMobileOperatorLocal={(sid) => {
          setMobileOperatorSessionId(sid);
          setIsMobileOperatorMode(true);
        }}
      />

      {/* Automated Desktop Reorder Alert Banner */}
      <DesktopAlertBanner
        onQuickReorder={(sku) => {
          const target = inventory.find((i) => i.sku === sku);
          if (target) {
            handleQuickReorder(target);
          }
        }}
        onInspectItem={(sku) => {
          setCurrentScreen('inventory');
          setSearchQuery(sku);
        }}
        currentLang={language}
      />
    </div>
  );
}
