import React, { useState, useEffect, useCallback } from 'react';
import { motion } from 'motion/react';
import QRCode from 'qrcode';
import { UserProfile, LanguageCode, ActiveSessionInfo, SecurityAuditEntry } from '../types';
import { INDIAN_LANGUAGES } from '../utils/i18n';
import {
  evaluatePasswordStrength,
  validateSecurityPinClient,
  generateStrongPinClient,
} from '../utils/passwordStrength';
import { OmniStockLogo } from './OmniStockLogo';
import {
  getDesktopNotificationPermission,
  requestDesktopNotificationPermission,
  dispatchStockThresholdAlert,
} from '../utils/desktopNotification';

export type SettingsTabId = 'language' | 'warehouse' | 'notifications' | 'security' | 'account';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: SettingsTabId;
  user: UserProfile;
  accounts: UserProfile[];
  currentLang: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  onOpenGuide: () => void;
  onOpenAccountSwitcher?: () => void;
  onOpenDeleteAccount?: () => void;
  onSignOut: () => void;
  onClearCache?: () => void;
  onShowToast: (msg: string) => void;
  authFetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  idleTimeoutMinutes?: number;
  onIdleTimeoutChange?: (mins: number) => void;
  onUserUpdated?: (updatedUser: UserProfile) => void;
  panicLockdown?: boolean;
  onLockdownChanged?: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'language',
  user,
  accounts,
  currentLang,
  onLanguageChange,
  onOpenGuide,
  onOpenAccountSwitcher,
  onOpenDeleteAccount,
  onSignOut,
  onShowToast,
  authFetch,
  idleTimeoutMinutes = 15,
  onIdleTimeoutChange,
  onUserUpdated,
  panicLockdown = false,
  onLockdownChanged,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [langSearch, setLangSearch] = useState('');
  const [currencySymbol, setCurrencySymbol] = useState(() => {
    try {
      return localStorage.getItem('omnistock_currency') || '₹';
    } catch {
      return '₹';
    }
  });
  const [lowStockThreshold, setLowStockThreshold] = useState(() => {
    try {
      return localStorage.getItem('omnistock_low_threshold') || '15';
    } catch {
      return '15';
    }
  });
  const [enableSoundAlerts, setEnableSoundAlerts] = useState(() => {
    try {
      return localStorage.getItem('omnistock_sound_alerts') !== 'false';
    } catch {
      return true;
    }
  });
  const [enableAutoReorderDrafts, setEnableAutoReorderDrafts] = useState(() => {
    try {
      return localStorage.getItem('omnistock_auto_drafts') !== 'false';
    } catch {
      return true;
    }
  });
  const [desktopPermission, setDesktopPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getDesktopNotificationPermission()
  );
  const [enableDesktopAlerts, setEnableDesktopAlerts] = useState(() => {
    try {
      return localStorage.getItem('omnistock_desktop_alerts_enabled') !== 'false';
    } catch {
      return true;
    }
  });

  // Security & Auth states
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [isSettingUpTotp, setIsSettingUpTotp] = useState(false);
  const [showDisableTotp, setShowDisableTotp] = useState(false);
  const [disableTotpPassword, setDisableTotpPassword] = useState('');
  const [disableTotpCode, setDisableTotpCode] = useState('');
  const [totpError, setTotpError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditEntry[]>([]);
  const [isLoadingSecurityData, setIsLoadingSecurityData] = useState(false);

  // Unresettable 6-Digit PIN Management
  const [showPinDrawer, setShowPinDrawer] = useState(false);
  const [pinPassword, setPinPassword] = useState('');
  const [pinRecoveryCode, setPinRecoveryCode] = useState('');
  const [pinNewValue, setPinNewValue] = useState('');
  const [pinKeepImmutable, setPinKeepImmutable] = useState(true);
  const [pinFeedback, setPinFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [isSavingPin, setIsSavingPin] = useState(false);

  // Strict Dual-Factor Mode
  const [showStrictDrawer, setShowStrictDrawer] = useState(false);
  const [strictPassword, setStrictPassword] = useState('');
  const [strictFeedback, setStrictFeedback] = useState<string | null>(null);
  const [isUpdatingStrict, setIsUpdatingStrict] = useState(false);

  // Emergency Recovery Codes Regeneration
  const [showRecoveryDrawer, setShowRecoveryDrawer] = useState(false);
  const [regenPassword, setRegenPassword] = useState('');
  const [regenVerifyCode, setRegenVerifyCode] = useState('');
  const [regenError, setRegenError] = useState<string | null>(null);
  const [freshRecoveryCodes, setFreshRecoveryCodes] = useState<string[] | null>(null);
  const [isRegeneratingRecovery, setIsRegeneratingRecovery] = useState(false);

  // Admin Emergency Panic Lockdown
  const [showLockdownDrawer, setShowLockdownDrawer] = useState(false);
  const [lockdownActive, setLockdownActive] = useState(panicLockdown);
  const [lockdownPassword, setLockdownPassword] = useState('');
  const [lockdownReasonInput, setLockdownReasonInput] = useState('');
  const [lockdownError, setLockdownError] = useState<string | null>(null);
  const [isTogglingLockdown, setIsTogglingLockdown] = useState(false);

  const loadSecurityData = useCallback(async () => {
    const fetcher = authFetch || fetch;
    setIsLoadingSecurityData(true);
    try {
      const [meRes, logRes] = await Promise.all([
        fetcher('/api/auth/me'),
        fetcher('/api/auth/security-log'),
      ]);
      if (meRes.ok) {
        const meData = await meRes.json();
        if (Array.isArray(meData.sessions)) {
          setSessions(meData.sessions);
        }
        if (meData.user) {
          onUserUpdated?.(meData.user);
        }
        if (typeof meData.panicLockdown === 'boolean') {
          setLockdownActive(meData.panicLockdown);
        }
      }
      if (logRes.ok) {
        const logData = await logRes.json();
        if (Array.isArray(logData.logs)) {
          setAuditLogs(logData.logs);
        }
      }
    } catch {
      // Ignore transient errors
    } finally {
      setIsLoadingSecurityData(false);
    }
  }, [authFetch, onUserUpdated]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setPasswordFeedback(null);
      setTotpError(null);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (isOpen && activeTab === 'security') {
      loadSecurityData();
    }
  }, [isOpen, activeTab, loadSecurityData]);

  if (!isOpen) return null;

  const newPasswordCheck = evaluatePasswordStrength(newPassword);

  const handlePasswordChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!currentPassword || !newPassword) {
      setPasswordFeedback({ type: 'error', text: 'Enter both your current and new passwords.' });
      return;
    }
    if (!newPasswordCheck.isStrong) {
      setPasswordFeedback({
        type: 'error',
        text: 'New password must be 8+ characters with upper, lower, digit, and symbol.',
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({ type: 'error', text: 'New password confirmation does not match.' });
      return;
    }

    setIsUpdatingPassword(true);
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPasswordFeedback({ type: 'error', text: data.error || 'Failed to update password.' });
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordFeedback({
        type: 'success',
        text: `Password updated! ${data.revokedOtherSessions || 0} other session(s) signed out.`,
      });
      onShowToast('Password updated and other sessions revoked');
      loadSecurityData();
    } catch {
      setPasswordFeedback({ type: 'error', text: 'Unable to reach authentication server.' });
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleStartTotpSetup = async () => {
    setTotpError(null);
    setIsSettingUpTotp(true);
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher('/api/auth/2fa/setup', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.otpauthUri) {
        setTotpError(data.error || 'Unable to start Authenticator setup.');
        return;
      }
      const qrDataUrl = await QRCode.toDataURL(data.otpauthUri, {
        width: 180,
        margin: 1,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      setTotpSecret(data.secret);
      setTotpQrDataUrl(qrDataUrl);
      setTotpVerifyCode('');
    } catch {
      setTotpError('Failed to generate 2FA authenticator QR.');
    } finally {
      setIsSettingUpTotp(false);
    }
  };

  const handleEnableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpError(null);
    if (!/^\d{6}$/.test(totpVerifyCode.trim())) {
      setTotpError('Enter the 6-digit code from your Authenticator app.');
      return;
    }
    setIsSettingUpTotp(true);
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher('/api/auth/2fa/enable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: totpVerifyCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTotpError(data.error || 'Invalid 6-digit code.');
        return;
      }
      setTotpSecret(null);
      setTotpQrDataUrl(null);
      setTotpVerifyCode('');
      if (data.user) onUserUpdated?.(data.user);
      onShowToast('Authenticator App 2FA enabled!');
      loadSecurityData();
    } catch {
      setTotpError('Unable to verify 2FA code.');
    } finally {
      setIsSettingUpTotp(false);
    }
  };

  const handleDisableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTotpError(null);
    setIsSettingUpTotp(true);
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher('/api/auth/2fa/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: disableTotpPassword,
          code: disableTotpCode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTotpError(data.error || 'Could not disable 2FA.');
        return;
      }
      setShowDisableTotp(false);
      setDisableTotpPassword('');
      setDisableTotpCode('');
      if (data.user) onUserUpdated?.(data.user);
      onShowToast('Authenticator 2FA disabled (6-Digit Security Code remains active)');
      loadSecurityData();
    } catch {
      setTotpError('Unable to reach server.');
    } finally {
      setIsSettingUpTotp(false);
    }
  };

  const handleSaveSecurityPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinFeedback(null);
    const pinCheck = validateSecurityPinClient(pinNewValue);
    if (!pinCheck.isValid) {
      setPinFeedback({ type: 'error', text: pinCheck.message });
      return;
    }
    if (!pinPassword) {
      setPinFeedback({ type: 'error', text: 'Current account password is required.' });
      return;
    }
    if (user.hasSecurityPin && user.pinImmutable && !pinRecoveryCode.trim()) {
      setPinFeedback({
        type: 'error',
        text: 'This code is locked as Unresettable. Provide a single-use Emergency Recovery Code to authorize replacement.',
      });
      return;
    }
    setIsSavingPin(true);
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher('/api/auth/2fa/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: pinPassword,
          newPin: pinCheck.cleanPin,
          recoveryCode: pinRecoveryCode.trim() || undefined,
          immutable: pinKeepImmutable,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPinFeedback({ type: 'error', text: data.error || 'Could not save 6-digit Security Code.' });
        return;
      }
      if (data.user) onUserUpdated?.(data.user);
      setPinPassword('');
      setPinRecoveryCode('');
      setPinNewValue('');
      setShowPinDrawer(false);
      setPinFeedback({ type: 'success', text: '6-Digit Security Code locked to your profile.' });
      onShowToast('Unresettable 6-Digit Security Code configured');
      loadSecurityData();
    } catch {
      setPinFeedback({ type: 'error', text: 'Unable to reach server.' });
    } finally {
      setIsSavingPin(false);
    }
  };

  const handleToggleStrictDualFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    setStrictFeedback(null);
    setIsUpdatingStrict(true);
    try {
      const fetcher = authFetch || fetch;
      const nextState = !user.strictDualFactor;
      const res = await fetcher('/api/auth/2fa/strict-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextState, password: strictPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStrictFeedback(data.error || 'Could not update Dual-Factor setting.');
        return;
      }
      if (data.user) onUserUpdated?.(data.user);
      setStrictPassword('');
      setShowStrictDrawer(false);
      onShowToast(
        nextState ? 'Strict Dual-Factor Mode activated!' : 'Switched back to flexible 2SV mode'
      );
      loadSecurityData();
    } catch {
      setStrictFeedback('Unable to reach server.');
    } finally {
      setIsUpdatingStrict(false);
    }
  };

  const handleRegenerateRecoveryCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegenError(null);
    setIsRegeneratingRecovery(true);
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher('/api/auth/recovery-codes/regenerate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: regenPassword,
          verificationCode: regenVerifyCode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.recoveryCodes)) {
        setRegenError(data.error || 'Failed to regenerate recovery codes.');
        return;
      }
      if (data.user) onUserUpdated?.(data.user);
      setFreshRecoveryCodes(data.recoveryCodes);
      setRegenPassword('');
      setRegenVerifyCode('');
      setShowRecoveryDrawer(false);
      onShowToast('Generated 8 fresh single-use recovery codes');
      loadSecurityData();
    } catch {
      setRegenError('Unable to reach server.');
    } finally {
      setIsRegeneratingRecovery(false);
    }
  };

  const handleRevokeTrustedDevice = async (deviceId: string) => {
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher(`/api/auth/trusted-devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.user) {
        onUserUpdated?.(data.user);
        onShowToast('Workstation trust revoked');
        loadSecurityData();
      }
    } catch {
      onShowToast('Could not remove trusted device');
    }
  };

  const handleTogglePanicLockdown = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockdownError(null);
    setIsTogglingLockdown(true);
    try {
      const fetcher = authFetch || fetch;
      const targetEnabled = !lockdownActive;
      const res = await fetcher('/api/auth/panic-lockdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: targetEnabled,
          password: lockdownPassword,
          reason: lockdownReasonInput.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLockdownError(data.error || 'Failed to update Emergency Lockdown.');
        return;
      }
      setLockdownActive(Boolean(data.panicLockdown));
      setLockdownPassword('');
      setLockdownReasonInput('');
      setShowLockdownDrawer(false);
      onLockdownChanged?.();
      onShowToast(
        data.panicLockdown
          ? `Emergency Lockdown engaged (${data.revokedSessions || 0} staff sessions signed out)`
          : 'Emergency Lockdown lifted'
      );
      loadSecurityData();
    } catch {
      setLockdownError('Unable to reach server.');
    } finally {
      setIsTogglingLockdown(false);
    }
  };

  const handleRevokeOtherSessions = async () => {
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher('/api/auth/sessions/revoke-others', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        if (Array.isArray(data.sessions)) setSessions(data.sessions);
        onShowToast(`Signed out ${data.revokedCount || 0} other active session(s)`);
        loadSecurityData();
      }
    } catch {
      onShowToast('Failed to revoke other sessions');
    }
  };

  const filteredLanguages = INDIAN_LANGUAGES.filter(
    (l) =>
      l.name.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.nativeName.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.code.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.region.toLowerCase().includes(langSearch.toLowerCase())
  );

  const handleRequestPermission = async () => {
    const res = await requestDesktopNotificationPermission();
    setDesktopPermission(res);
    if (res === 'granted') {
      onShowToast('Desktop notifications successfully enabled!');
    } else if (res === 'denied') {
      onShowToast('Desktop notifications were denied by browser.');
    } else {
      onShowToast('Browser notification requested.');
    }
  };

  const handleTestAlert = () => {
    dispatchStockThresholdAlert(
      {
        id: 'test-item',
        sku: 'OO-EV-100',
        name: 'Extra Virgin Olive Oil',
        currentStock: 12,
        maxStock: 100,
        reorderPoint: 25,
        unit: 'bottles (750ml)',
        imageUrl: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&q=80&w=300&h=300',
      },
      { force: true }
    );
    onShowToast('🔔 Dispatched test desktop alert and acoustic chime!');
  };

  const handleSaveWarehousePrefs = () => {
    try {
      localStorage.setItem('omnistock_currency', currencySymbol);
      localStorage.setItem('omnistock_low_threshold', lowStockThreshold);
      localStorage.setItem('omnistock_sound_alerts', String(enableSoundAlerts));
      localStorage.setItem('omnistock_auto_drafts', String(enableAutoReorderDrafts));
      localStorage.setItem('omnistock_desktop_alerts_enabled', String(enableDesktopAlerts));
      onShowToast('Settings saved successfully!');
    } catch {
      onShowToast('Settings saved.');
    }
  };

  const currentLangObj = INDIAN_LANGUAGES.find((l) => l.code === currentLang) || INDIAN_LANGUAGES[0];

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 15 }}
        className="bg-white border border-slate-200 rounded-3xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-3.5 border-b border-slate-200 bg-slate-50/80">
          <div className="flex items-center gap-3">
            <OmniStockLogo variant="horizontal" size="sm" showTagline={false} />
            <div className="h-6 w-px bg-slate-300 mx-1 hidden sm:block" />
            <span className="text-xs font-mono font-bold text-slate-600 uppercase tracking-wider hidden sm:inline">
              Settings &amp; Preferences
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Content Body with Left Tabs & Right Panel */}
        <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
          {/* Navigation Sidebar */}
          <div className="w-full md:w-56 p-3 bg-slate-50/60 border-b md:border-b-0 md:border-r border-slate-200 flex md:flex-col gap-1 overflow-x-auto md:overflow-x-visible">
            <button
              onClick={() => setActiveTab('language')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold font-mono transition-all text-left whitespace-nowrap cursor-pointer ${
                activeTab === 'language'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">translate</span>
              <span>Languages (22)</span>
            </button>

            <button
              onClick={() => setActiveTab('warehouse')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold font-mono transition-all text-left whitespace-nowrap cursor-pointer ${
                activeTab === 'warehouse'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">warehouse</span>
              <span>Warehouse Prefs</span>
            </button>

            <button
              onClick={() => setActiveTab('notifications')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold font-mono transition-all text-left whitespace-nowrap cursor-pointer ${
                activeTab === 'notifications'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">notifications</span>
              <span>Alerts &amp; Sound</span>
            </button>

            <button
              onClick={() => setActiveTab('security')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold font-mono transition-all text-left whitespace-nowrap cursor-pointer ${
                activeTab === 'security'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">shield_lock</span>
              <span>Security &amp; 2FA</span>
            </button>

            <button
              onClick={() => setActiveTab('account')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold font-mono transition-all text-left whitespace-nowrap cursor-pointer ${
                activeTab === 'account'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">person</span>
              <span>Account &amp; Staff</span>
            </button>
          </div>

          {/* Tab Content Panel */}
          <div className="flex-1 p-6 overflow-y-auto bg-white">
            {/* TAB 1: 22 INDIAN LANGUAGES */}
            {activeTab === 'language' && (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span className="material-symbols-outlined text-[20px] text-emerald-700">language</span>
                      <span>22 Official Languages of India</span>
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Current: <strong className="text-emerald-800 font-bold">{currentLangObj.name} ({currentLangObj.nativeName})</strong>
                    </p>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="Search language..."
                      value={langSearch}
                      onChange={(e) => setLangSearch(e.target.value)}
                      className="w-full sm:w-52 pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-xl font-mono focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 text-slate-900"
                    />
                    <span className="material-symbols-outlined absolute left-2.5 top-2 text-[16px] text-slate-400">
                      search
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
                  {filteredLanguages.map((lang) => {
                    const isSelected = lang.code === currentLang;
                    return (
                      <button
                        key={lang.code}
                        onClick={() => {
                          onLanguageChange(lang.code);
                          onShowToast(`Language set to ${lang.name} (${lang.nativeName})`);
                        }}
                        className={`p-3 rounded-2xl border text-left flex items-center justify-between transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs'
                            : 'bg-slate-50/70 hover:bg-slate-100 border-slate-200 text-slate-800'
                        }`}
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-xs text-slate-900">{lang.name}</span>
                            <span className="text-[10px] font-mono uppercase bg-slate-200 text-slate-700 px-1.5 py-0.2 rounded font-semibold">
                              {lang.code}
                            </span>
                          </div>
                          <p className="text-xs font-semibold text-emerald-800 mt-0.5">{lang.nativeName}</p>
                          <p className="text-[10px] text-slate-600 font-mono">{lang.region}</p>
                        </div>
                        {isSelected && (
                          <span className="material-symbols-outlined text-emerald-700 text-[20px]">
                            check_circle
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 2: WAREHOUSE PREFERENCES */}
            {activeTab === 'warehouse' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Warehouse Operational Rules</h3>
                  <p className="text-xs text-slate-600 mt-0.5">Customize inventory units, currency, and stock safety margins.</p>
                </div>

                <div className="space-y-4">
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                    <label className="block text-xs font-bold font-mono text-slate-800 uppercase tracking-wide">
                      Currency Symbol
                    </label>
                    <div className="flex items-center gap-3">
                      {['₹', '$', '€', '£', 'AED'].map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => setCurrencySymbol(sym)}
                          className={`w-10 h-10 rounded-xl font-bold font-mono text-sm border flex items-center justify-center transition-all cursor-pointer ${
                            currencySymbol === sym
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {sym}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold font-mono text-slate-800 uppercase tracking-wide">
                        Low Stock Alert Margin (%)
                      </label>
                      <span className="text-xs font-mono font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-md">
                        {lowStockThreshold}% of max capacity
                      </span>
                    </div>
                    <input
                      type="range"
                      min="5"
                      max="40"
                      step="5"
                      value={lowStockThreshold}
                      onChange={(e) => setLowStockThreshold(e.target.value)}
                      className="w-full accent-emerald-600 cursor-pointer"
                    />
                    <p className="text-[11px] text-slate-600">
                      Items falling below {lowStockThreshold}% will automatically show warning badges on the dashboard.
                    </p>
                  </div>

                  <div className="flex items-center justify-between p-4 bg-slate-50 rounded-2xl border border-slate-200">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">Auto-Generate AI Reorder Drafts</h4>
                      <p className="text-[11px] text-slate-600">
                        Create AI-recommended Purchase Orders when stock reaches critical levels.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={enableAutoReorderDrafts}
                      onChange={(e) => setEnableAutoReorderDrafts(e.target.checked)}
                      className="w-4 h-4 accent-emerald-600 cursor-pointer rounded"
                    />
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    onClick={handleSaveWarehousePrefs}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-mono text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer active:scale-95"
                  >
                    Save Preferences
                  </button>
                </div>
              </div>
            )}

            {/* TAB 3: NOTIFICATIONS & SOUND */}
            {activeTab === 'notifications' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Audio &amp; Alert Notifications</h3>
                  <p className="text-xs text-slate-600 mt-0.5">Control sound effects and real-time popups.</p>
                </div>

                <div className="space-y-3">
                  {/* Automated Desktop Reorder Point Alerts */}
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-xl bg-amber-100 flex items-center justify-center text-amber-800 shrink-0 mt-0.5">
                          <span className="material-symbols-outlined text-[20px]">notification_important</span>
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="text-xs font-bold text-slate-900">Automated Reorder Point Desktop Alerts</h4>
                            <span
                              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                                desktopPermission === 'granted'
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                  : desktopPermission === 'denied'
                                  ? 'bg-rose-100 text-rose-800 border-rose-200'
                                  : 'bg-amber-100 text-amber-800 border-amber-200'
                              }`}
                            >
                              {desktopPermission === 'granted'
                                ? 'OS Alerts Active'
                                : desktopPermission === 'denied'
                                ? 'Blocked in Browser'
                                : 'Needs Approval'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                            Sends native OS desktop alerts and acoustic audio chimes whenever an item's stock level falls to or below its defined Reorder Point.
                          </p>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enableDesktopAlerts}
                        onChange={(e) => setEnableDesktopAlerts(e.target.checked)}
                        className="w-4 h-4 accent-emerald-600 cursor-pointer rounded shrink-0 mt-1"
                      />
                    </div>

                    <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        {desktopPermission !== 'granted' && (
                          <button
                            type="button"
                            onClick={handleRequestPermission}
                            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs active:scale-95"
                          >
                            <span className="material-symbols-outlined text-sm">desktop_windows</span>
                            <span>Enable Native Browser Alerts</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleTestAlert}
                          className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-xl text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs active:scale-95"
                        >
                          <span className="material-symbols-outlined text-sm text-emerald-700">play_circle</span>
                          <span>Test Desktop Alert &amp; Chime</span>
                        </button>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400">
                        Works in background &amp; minimizes stockout downtime
                      </span>
                    </div>
                  </div>

                  {/* Sound effects */}
                  <div className="flex items-center justify-between p-4 bg-slate-50 rounded-2xl border border-slate-200">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-800">
                        <span className="material-symbols-outlined text-[20px]">volume_up</span>
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-slate-900">Acoustic Alert Chimes</h4>
                        <p className="text-[11px] text-slate-600">Play threshold warning chime when stock falls below reorder point</p>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enableSoundAlerts}
                      onChange={(e) => setEnableSoundAlerts(e.target.checked)}
                      className="w-4 h-4 accent-emerald-600 cursor-pointer rounded"
                    />
                  </div>

                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                    <h4 className="text-xs font-bold text-slate-900">Warehouse User Manual</h4>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Need help with stocktaking, reorder thresholds, or batch approvals? Open the interactive operational guide anytime.
                    </p>
                    <button
                      onClick={() => {
                        onClose();
                        onOpenGuide();
                      }}
                      className="mt-2 px-3.5 py-1.5 bg-white border border-slate-300 text-slate-800 rounded-xl text-xs font-mono font-bold hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    >
                      <span className="material-symbols-outlined text-[16px] text-emerald-700">menu_book</span>
                      <span>Launch User Guide</span>
                    </button>
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    onClick={handleSaveWarehousePrefs}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-mono text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer active:scale-95"
                  >
                    Save Preferences
                  </button>
                </div>
              </div>
            )}

            {/* TAB 4: SECURITY, UNRESETTABLE 6-DIGIT PIN, STRICT DUAL-FACTOR, RECOVERY VAULT & AUDIT LOG */}
            {activeTab === 'security' && (() => {
              const securityScore =
                20 +
                (user.hasSecurityPin ? 20 : 0) +
                (user.hasSecurityPin && user.pinImmutable ? 15 : 0) +
                ((user.remainingRecoveryCodes || 0) > 0 ? 15 : 0) +
                (user.twoFactorEnabled ? 15 : 0) +
                (user.strictDualFactor ? 10 : 0) +
                (idleTimeoutMinutes > 0 ? 5 : 0);
              const filledSegments = Math.round(securityScore / 10);

              return (
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span className="material-symbols-outlined text-[20px] text-emerald-700">verified_user</span>
                      <span>2-Step Verification &amp; Security Center</span>
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Unresettable 6-digit Security Code, Strict Dual-Factor TOTP, Recovery Vault, and Device Trust.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadSecurityData}
                    disabled={isLoadingSecurityData}
                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-[11px] font-mono font-semibold cursor-pointer flex items-center gap-1"
                  >
                    <span className={`material-symbols-outlined text-[14px] ${isLoadingSecurityData ? 'animate-spin' : ''}`}>
                      refresh
                    </span>
                    <span>Refresh</span>
                  </button>
                </div>

                {/* Security Posture Health Score */}
                <div className="p-4 bg-slate-900 text-white rounded-2xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[10px] font-mono uppercase tracking-wider text-emerald-300 font-bold">
                        Security Posture Score
                      </p>
                      <h4 className="text-sm font-bold mt-0.5">
                        {securityScore >= 90
                          ? 'Maximum Hardened Defense'
                          : securityScore >= 70
                          ? 'Strong 2-Step Protection'
                          : 'Additional Hardening Recommended'}
                      </h4>
                    </div>
                    <span className="text-2xl font-mono font-bold text-emerald-400 tabular-nums">
                      {securityScore}%
                    </span>
                  </div>
                  <div className="grid grid-cols-10 gap-1 h-2">
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((seg) => (
                      <div
                        key={seg}
                        className={`rounded-full ${
                          seg <= filledSegments
                            ? securityScore >= 85
                              ? 'bg-emerald-400'
                              : 'bg-amber-400'
                            : 'bg-slate-700'
                        }`}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-mono pt-0.5">
                    <span className={`px-2 py-0.5 rounded ${user.hasSecurityPin ? 'bg-emerald-500/20 text-emerald-200' : 'bg-slate-800 text-slate-400'}`}>
                      {user.hasSecurityPin ? '✓' : '○'} 6-Digit PIN
                    </span>
                    <span className={`px-2 py-0.5 rounded ${user.pinImmutable ? 'bg-emerald-500/20 text-emerald-200' : 'bg-slate-800 text-slate-400'}`}>
                      {user.pinImmutable ? '✓' : '○'} Unresettable Lock
                    </span>
                    <span className={`px-2 py-0.5 rounded ${(user.remainingRecoveryCodes || 0) > 0 ? 'bg-emerald-500/20 text-emerald-200' : 'bg-slate-800 text-slate-400'}`}>
                      {user.remainingRecoveryCodes || 0}/8 Recovery Codes
                    </span>
                    <span className={`px-2 py-0.5 rounded ${user.twoFactorEnabled ? 'bg-emerald-500/20 text-emerald-200' : 'bg-slate-800 text-slate-400'}`}>
                      {user.twoFactorEnabled ? '✓' : '○'} TOTP App
                    </span>
                    <span className={`px-2 py-0.5 rounded ${user.strictDualFactor ? 'bg-emerald-500/20 text-emerald-200' : 'bg-slate-800 text-slate-400'}`}>
                      {user.strictDualFactor ? '✓' : '○'} Strict Dual-Factor
                    </span>
                  </div>
                </div>

                {/* Unresettable 6-Digit Security Code Card */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-xs font-bold text-slate-900">Unresettable 6-Digit Security Code</h4>
                        <span
                          className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                            user.hasSecurityPin
                              ? user.pinImmutable
                                ? 'bg-slate-900 text-emerald-300 border-slate-800'
                                : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                              : 'bg-amber-100 text-amber-800 border-amber-200'
                          }`}
                        >
                          {user.hasSecurityPin
                            ? user.pinImmutable
                              ? 'Permanently Locked'
                              : 'Custom Active'
                            : 'Not Configured'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                        {user.hasSecurityPin && user.pinImmutable
                          ? 'Your 6-digit Security Code is permanently locked against normal password resets. Replacement requires a single-use Emergency Recovery Code.'
                          : 'Set your own custom or auto-generated 6-digit code for instant offline 2-Step Verification.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPinFeedback(null);
                        setShowPinDrawer((p) => !p);
                      }}
                      className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 rounded-xl text-xs font-mono font-bold cursor-pointer shrink-0"
                    >
                      {!user.hasSecurityPin
                        ? 'Set 6-Digit Code'
                        : user.pinImmutable
                        ? 'Rotate via Recovery Code'
                        : 'Configure Code'}
                    </button>
                  </div>

                  {pinFeedback && (
                    <div
                      className={`p-2.5 rounded-xl text-xs font-mono border ${
                        pinFeedback.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {pinFeedback.text}
                    </div>
                  )}

                  {showPinDrawer && (
                    <form onSubmit={handleSaveSecurityPin} className="p-3.5 bg-white border border-slate-200 rounded-2xl space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-800">
                          {user.hasSecurityPin && user.pinImmutable
                            ? 'Authorize New 6-Digit Code with Single-Use Recovery Code'
                            : 'Set & Lock 6-Digit Security Code'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPinNewValue(generateStrongPinClient())}
                          className="px-2 py-0.5 bg-slate-900 text-white rounded text-[10px] font-mono font-bold cursor-pointer"
                        >
                          Auto-Generate
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="password"
                          required
                          placeholder="Account Password"
                          value={pinPassword}
                          onChange={(e) => setPinPassword(e.target.value)}
                          className="px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={6}
                          placeholder="New 6-digit PIN"
                          value={pinNewValue}
                          onChange={(e) => setPinNewValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          className="px-3 py-1.5 text-xs font-mono font-bold tracking-widest bg-slate-50 border border-slate-300 rounded-xl tabular-nums"
                        />
                      </div>
                      {user.hasSecurityPin && user.pinImmutable && (
                        <input
                          type="text"
                          required
                          placeholder="Single-Use Recovery Code (XXXX-XXXX)"
                          value={pinRecoveryCode}
                          onChange={(e) => setPinRecoveryCode(e.target.value.toUpperCase())}
                          className="w-full px-3 py-1.5 text-xs font-mono uppercase bg-slate-50 border border-slate-300 rounded-xl"
                        />
                      )}
                      <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                        <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={pinKeepImmutable}
                            onChange={(e) => setPinKeepImmutable(e.target.checked)}
                            className="w-3.5 h-3.5 accent-emerald-700 rounded"
                          />
                          <span>Keep locked as Unresettable</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowPinDrawer(false)}
                            className="px-3 py-1 text-xs font-mono text-slate-600 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={isSavingPin}
                            className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-mono font-bold cursor-pointer"
                          >
                            {isSavingPin ? 'Locking...' : 'Save & Lock PIN'}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}
                </div>

                {/* Strict Dual-Factor Mode Card */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs font-bold text-slate-900">Strict Dual-Factor Lock (PIN + TOTP)</h4>
                        <span
                          className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                            user.strictDualFactor
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                              : 'bg-slate-200 text-slate-700 border-slate-300'
                          }`}
                        >
                          {user.strictDualFactor ? 'Enforced' : 'Off'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        When enabled, sign-in requires <strong>BOTH</strong> your Unresettable 6-Digit Code and Authenticator TOTP simultaneously.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!user.hasSecurityPin || !user.twoFactorEnabled}
                      onClick={() => {
                        setStrictFeedback(null);
                        setShowStrictDrawer((p) => !p);
                      }}
                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 text-white rounded-xl text-xs font-mono font-bold cursor-pointer disabled:cursor-not-allowed shrink-0"
                    >
                      {user.strictDualFactor ? 'Turn Off' : 'Enable Dual-Factor'}
                    </button>
                  </div>
                  {(!user.hasSecurityPin || !user.twoFactorEnabled) && (
                    <p className="text-[10px] font-mono text-amber-800">
                      Pair your Authenticator App below first to unlock Strict Dual-Factor Mode.
                    </p>
                  )}
                  {showStrictDrawer && (
                    <form onSubmit={handleToggleStrictDualFactor} className="p-3 bg-white border border-slate-200 rounded-2xl space-y-2">
                      {strictFeedback && <p className="text-xs font-mono text-rose-600">{strictFeedback}</p>}
                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          required
                          placeholder="Confirm password"
                          value={strictPassword}
                          onChange={(e) => setStrictPassword(e.target.value)}
                          className="flex-1 px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                        />
                        <button
                          type="submit"
                          disabled={isUpdatingStrict}
                          className="px-3.5 py-1.5 bg-emerald-700 text-white rounded-xl text-xs font-mono font-bold cursor-pointer"
                        >
                          {isUpdatingStrict ? 'Saving...' : 'Confirm'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Idle Auto-Lock Timeout */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">Idle Auto-Lock Screen</h4>
                      <p className="text-[11px] text-slate-600">
                        Automatically revoke session and return to Sign In after inactivity.
                      </p>
                    </div>
                    <select
                      value={idleTimeoutMinutes}
                      onChange={(e) => {
                        const mins = Number(e.target.value);
                        onIdleTimeoutChange?.(mins);
                        onShowToast(
                          mins > 0 ? `Auto-lock set to ${mins} minutes` : 'Idle auto-lock disabled'
                        );
                      }}
                      className="text-xs font-mono font-bold bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-slate-900 cursor-pointer"
                    >
                      <option value={5}>5 Minutes</option>
                      <option value={15}>15 Minutes</option>
                      <option value={30}>30 Minutes</option>
                      <option value={0}>Disabled</option>
                    </select>
                  </div>
                </div>

                {/* Authenticator App 2FA (TOTP) */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs font-bold text-slate-900">Authenticator App (TOTP)</h4>
                        <span
                          className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                            user.twoFactorEnabled
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                              : 'bg-slate-200 text-slate-700 border-slate-300'
                          }`}
                        >
                          {user.twoFactorEnabled ? 'Enabled' : 'Optional'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Pair Google Authenticator or Authy to support TOTP sign-in or Strict Dual-Factor verification.
                      </p>
                    </div>
                    {!user.twoFactorEnabled && !totpQrDataUrl && (
                      <button
                        type="button"
                        onClick={handleStartTotpSetup}
                        disabled={isSettingUpTotp}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-mono font-bold cursor-pointer shrink-0"
                      >
                        {isSettingUpTotp ? 'Preparing...' : 'Set Up 2FA'}
                      </button>
                    )}
                    {user.twoFactorEnabled && !showDisableTotp && (
                      <button
                        type="button"
                        onClick={() => setShowDisableTotp(true)}
                        className="px-3 py-1.5 bg-white border border-rose-300 hover:bg-rose-50 text-rose-700 rounded-xl text-xs font-mono font-bold cursor-pointer shrink-0"
                      >
                        Disable 2FA
                      </button>
                    )}
                  </div>

                  {totpError && (
                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs font-mono text-rose-800">
                      {totpError}
                    </div>
                  )}

                  {totpQrDataUrl && totpSecret && (
                    <form onSubmit={handleEnableTotp} className="p-3.5 bg-white border border-emerald-200 rounded-2xl flex flex-col sm:flex-row items-center gap-4">
                      <img
                        src={totpQrDataUrl}
                        alt="Authenticator QR Code"
                        className="w-36 h-36 rounded-xl border border-slate-200 shrink-0"
                      />
                      <div className="flex-1 space-y-2.5 w-full">
                        <p className="text-xs font-semibold text-slate-800">
                          Scan this QR code in Google Authenticator, then enter the 6-digit code:
                        </p>
                        <div className="p-2 bg-slate-100 rounded-lg font-mono text-[11px] text-slate-800 break-all">
                          Secret Key: <strong className="select-all">{totpSecret}</strong>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            placeholder="6-digit code"
                            value={totpVerifyCode}
                            onChange={(e) => setTotpVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            className="w-36 px-3 py-1.5 text-xs font-mono tracking-widest bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
                          />
                          <button
                            type="submit"
                            disabled={isSettingUpTotp}
                            className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-mono font-bold cursor-pointer"
                          >
                            Verify &amp; Enable
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTotpQrDataUrl(null);
                              setTotpSecret(null);
                            }}
                            className="px-2.5 py-1.5 text-xs font-mono text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </form>
                  )}

                  {showDisableTotp && (
                    <form onSubmit={handleDisableTotp} className="p-3.5 bg-white border border-rose-200 rounded-2xl space-y-2.5">
                      <p className="text-xs font-bold text-rose-800">
                        Confirm password &amp; current 6-digit Authenticator code to disable TOTP:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="password"
                          required
                          placeholder="Account Password"
                          value={disableTotpPassword}
                          onChange={(e) => setDisableTotpPassword(e.target.value)}
                          className="px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                        />
                        <input
                          type="text"
                          required
                          maxLength={6}
                          placeholder="6-digit TOTP code"
                          value={disableTotpCode}
                          onChange={(e) => setDisableTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          className="px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                        />
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowDisableTotp(false)}
                          className="px-3 py-1.5 text-xs font-mono text-slate-600 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isSettingUpTotp}
                          className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-mono font-bold cursor-pointer"
                        >
                          Confirm Disable
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Change Password */}
                <form onSubmit={handlePasswordChangeSubmit} className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                  <h4 className="text-xs font-bold text-slate-900">Rotate Account Password</h4>
                  {passwordFeedback && (
                    <div
                      className={`p-2.5 rounded-xl text-xs font-mono border ${
                        passwordFeedback.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {passwordFeedback.text}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="password"
                      placeholder="Current password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-900"
                    />
                    <input
                      type="password"
                      placeholder="New strong password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-900"
                    />
                    <input
                      type="password"
                      placeholder="Confirm new password"
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      className="px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-900"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className={`text-[11px] font-mono font-semibold ${newPasswordCheck.isStrong ? 'text-emerald-700' : 'text-slate-500'}`}>
                      Strength: {newPassword ? newPasswordCheck.label : '8+ chars, upper, lower, digit & symbol'}
                    </span>
                    <button
                      type="submit"
                      disabled={isUpdatingPassword}
                      className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-mono font-bold cursor-pointer disabled:opacity-50"
                    >
                      {isUpdatingPassword ? 'Updating...' : 'Update Password'}
                    </button>
                  </div>
                </form>

                {/* Emergency Recovery Vault */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs font-bold text-slate-900">Emergency Recovery Vault</h4>
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                          {user.remainingRecoveryCodes ?? 0} / 8 Remaining
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Single-use cryptographic backup codes for emergency login or rotating a locked 6-digit PIN.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRegenError(null);
                        setShowRecoveryDrawer((p) => !p);
                      }}
                      className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 rounded-xl text-xs font-mono font-bold cursor-pointer shrink-0"
                    >
                      Regenerate 8 Codes
                    </button>
                  </div>

                  {showRecoveryDrawer && (
                    <form onSubmit={handleRegenerateRecoveryCodes} className="p-3.5 bg-white border border-slate-200 rounded-2xl space-y-2.5">
                      {regenError && <p className="text-xs font-mono text-rose-600">{regenError}</p>}
                      <p className="text-[11px] text-slate-700">
                        Enter your Password and current 6-digit PIN (or TOTP) to replace all existing recovery codes:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="password"
                          required
                          placeholder="Account Password"
                          value={regenPassword}
                          onChange={(e) => setRegenPassword(e.target.value)}
                          className="px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={6}
                          placeholder="6-Digit PIN or TOTP"
                          value={regenVerifyCode}
                          onChange={(e) => setRegenVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          className="px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => setShowRecoveryDrawer(false)} className="px-3 py-1 text-xs font-mono text-slate-600 cursor-pointer">
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isRegeneratingRecovery}
                          className="px-3.5 py-1.5 bg-slate-900 text-white rounded-xl text-xs font-mono font-bold cursor-pointer"
                        >
                          {isRegeneratingRecovery ? 'Generating...' : 'Generate Fresh 8 Codes'}
                        </button>
                      </div>
                    </form>
                  )}

                  {freshRecoveryCodes && (
                    <div className="p-3.5 bg-slate-900 text-emerald-300 rounded-2xl space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-mono font-bold text-amber-300">
                          Fresh 8 Recovery Codes (Shown Once — Save Offline)
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(freshRecoveryCodes.join('\n')).catch(() => {});
                            onShowToast('Recovery codes copied to clipboard');
                          }}
                          className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-[10px] font-mono font-bold cursor-pointer"
                        >
                          Copy All
                        </button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-xs">
                        {freshRecoveryCodes.map((c) => (
                          <div key={c} className="px-2 py-1 bg-slate-800 rounded text-center font-bold select-all">
                            {c}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Trusted Workstations */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-900">
                      Trusted Workstations ({user.trustedDevices?.length || 0})
                    </h4>
                  </div>
                  {!user.trustedDevices || user.trustedDevices.length === 0 ? (
                    <p className="text-xs font-mono text-slate-500">No workstations registered yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {user.trustedDevices.map((dev) => (
                        <div
                          key={dev.deviceId}
                          className="px-3 py-2 bg-white border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{dev.label}</p>
                            <p className="text-[10px] font-mono text-slate-500 truncate">
                              {dev.ip} · Last seen {new Date(dev.lastSeenAt).toLocaleDateString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRevokeTrustedDevice(dev.deviceId)}
                            className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-lg text-[10px] font-mono font-bold cursor-pointer shrink-0"
                          >
                            Revoke Trust
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Admin Emergency Panic Lockdown */}
                {user.isAdmin && (
                  <div
                    className={`p-4 rounded-2xl border space-y-3 ${
                      lockdownActive
                        ? 'bg-rose-950 text-white border-rose-800'
                        : 'bg-rose-50/70 border-rose-200 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="material-symbols-outlined text-[18px] text-rose-500">gpp_maybe</span>
                          <h4 className="text-xs font-bold">Emergency Panic Lockdown</h4>
                          <span
                            className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full ${
                              lockdownActive ? 'bg-rose-600 text-white' : 'bg-white text-rose-800 border border-rose-200'
                            }`}
                          >
                            {lockdownActive ? 'LOCKDOWN ACTIVE' : 'Standby'}
                          </span>
                        </div>
                        <p className={`text-[11px] mt-0.5 ${lockdownActive ? 'text-rose-200' : 'text-slate-600'}`}>
                          Immediately terminates all active staff sessions and blocks non-admin sign-ins until lifted.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setLockdownError(null);
                          setShowLockdownDrawer((p) => !p);
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold cursor-pointer shrink-0 ${
                          lockdownActive
                            ? 'bg-white text-rose-900 hover:bg-rose-100'
                            : 'bg-rose-700 text-white hover:bg-rose-800'
                        }`}
                      >
                        {lockdownActive ? 'Lift Lockdown' : 'Engage Lockdown'}
                      </button>
                    </div>

                    {showLockdownDrawer && (
                      <form onSubmit={handleTogglePanicLockdown} className="p-3 bg-white text-slate-900 rounded-xl border border-rose-200 space-y-2">
                        {lockdownError && <p className="text-xs font-mono text-rose-600">{lockdownError}</p>}
                        {!lockdownActive && (
                          <input
                            type="text"
                            placeholder="Reason (optional, e.g. Shift Audit)"
                            value={lockdownReasonInput}
                            onChange={(e) => setLockdownReasonInput(e.target.value)}
                            className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                          />
                        )}
                        <div className="flex items-center gap-2">
                          <input
                            type="password"
                            required
                            placeholder="Confirm Administrator Password"
                            value={lockdownPassword}
                            onChange={(e) => setLockdownPassword(e.target.value)}
                            className="flex-1 px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                          />
                          <button
                            type="submit"
                            disabled={isTogglingLockdown}
                            className="px-3.5 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-xs font-mono font-bold cursor-pointer"
                          >
                            {isTogglingLockdown ? 'Applying...' : lockdownActive ? 'Unlock Workspace' : 'Lock Now'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}

                {/* Active Sessions */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-900">
                      Active Verified Sessions ({sessions.length})
                    </h4>
                    {sessions.length > 1 && (
                      <button
                        type="button"
                        onClick={handleRevokeOtherSessions}
                        className="px-3 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-xl text-[11px] font-mono font-bold cursor-pointer"
                      >
                        Revoke Other Sessions
                      </button>
                    )}
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {sessions.map((s) => (
                      <div
                        key={s.sessionId}
                        className="px-3 py-2 bg-white border border-slate-200 rounded-xl flex items-center justify-between text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">{s.deviceLabel}</p>
                          <p className="text-[10px] font-mono text-slate-500">
                            Last active: {new Date(s.lastSeenAt).toLocaleTimeString()}
                          </p>
                        </div>
                        {s.isCurrent ? (
                          <span className="text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                            This Browser
                          </span>
                        ) : (
                          <span className="text-[10px] font-mono text-slate-500">Remote</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Security Audit Log */}
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-900">Recent Security Audit Events</h4>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {auditLogs.length === 0 ? (
                      <p className="text-xs font-mono text-slate-500">No security audit entries recorded yet.</p>
                    ) : (
                      auditLogs.slice(0, 20).map((entry) => (
                        <div
                          key={entry.id}
                          className="px-3 py-2 bg-white border border-slate-200 rounded-xl flex items-start justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold uppercase ${
                                  entry.status === 'success'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : entry.status === 'blocked'
                                    ? 'bg-rose-100 text-rose-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {entry.event}
                              </span>
                              <span className="font-semibold text-slate-900 truncate">{entry.actorName}</span>
                            </div>
                            <p className="text-slate-600 mt-0.5">{entry.detail}</p>
                          </div>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
              );
            })()}

            {/* TAB 5: ACCOUNT & SYSTEM */}
            {activeTab === 'account' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Active Profile &amp; Sessions</h3>
                  <p className="text-xs text-slate-600 mt-0.5">Manage authentication, roles, and warehouse accounts.</p>
                </div>

                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 flex items-center gap-4">
                  <img
                    src={user.avatar}
                    alt={user.name}
                    className="w-12 h-12 rounded-2xl object-cover border border-slate-300"
                  />
                  <div className="overflow-hidden flex-1">
                    <h4 className="text-sm font-bold text-slate-900">{user.name}</h4>
                    <p className="text-xs font-mono font-semibold text-emerald-800">{user.staffId} • {user.role}</p>
                    <p className="text-[11px] text-slate-600 font-mono truncate">{user.email}</p>
                  </div>
                  <span className="text-[10px] font-mono font-bold bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded-full">
                    Active
                  </span>
                </div>

                <div className="space-y-2">
                  {onOpenAccountSwitcher && (
                    <button
                      onClick={() => {
                        onClose();
                        onOpenAccountSwitcher();
                      }}
                      className="w-full p-3 bg-white hover:bg-slate-50 border border-slate-200 rounded-2xl text-left flex items-center justify-between cursor-pointer transition-colors shadow-2xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="material-symbols-outlined text-[20px] text-emerald-700">switch_account</span>
                        <div>
                          <p className="text-xs font-bold text-slate-900">Switch / Add Staff Account</p>
                          <p className="text-[11px] text-slate-600">{accounts.length} profile(s) saved on this workstation</p>
                        </div>
                      </div>
                      <span className="material-symbols-outlined text-[18px] text-slate-400">chevron_right</span>
                    </button>
                  )}

                  <button
                    onClick={() => {
                      onClose();
                      onSignOut();
                    }}
                    className="w-full p-3 bg-white hover:bg-slate-50 border border-slate-200 rounded-2xl text-left flex items-center justify-between cursor-pointer transition-colors shadow-2xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="material-symbols-outlined text-[20px] text-slate-600">logout</span>
                      <div>
                        <p className="text-xs font-bold text-slate-900">Sign Out</p>
                        <p className="text-[11px] text-slate-600">End current shift session safely</p>
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-slate-400">chevron_right</span>
                  </button>

                  {onOpenDeleteAccount && (
                    <button
                      onClick={() => {
                        onClose();
                        onOpenDeleteAccount();
                      }}
                      className="w-full p-3 bg-rose-50/50 hover:bg-rose-50 border border-rose-200 rounded-2xl text-left flex items-center justify-between cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="material-symbols-outlined text-[20px] text-rose-600">person_remove</span>
                        <div>
                          <p className="text-xs font-bold text-rose-700">Delete Account &amp; Profiles</p>
                          <p className="text-[11px] text-rose-600">Permanently erase staff credentials</p>
                        </div>
                      </div>
                      <span className="material-symbols-outlined text-[18px] text-rose-400">chevron_right</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
