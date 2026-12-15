import React, { useState, useEffect, useRef } from 'react';
import { UserProfile, LanguageCode, BootstrapStatus } from '../types';
import { OmniStockLogo } from './OmniStockLogo';
import {
  evaluatePasswordStrength,
  validateSecurityPinClient,
  generateStrongPinClient,
  getOrCreateWorkstationDeviceInfo,
} from '../utils/passwordStrength';

interface SignInScreenProps {
  bootstrapStatus: BootstrapStatus;
  onBootstrapComplete?: () => void;
  onAuthSuccess: (user: UserProfile, token: string, isNewUser?: boolean) => void;
  rememberedProfiles?: UserProfile[];
  onRemoveRemembered?: (id: string) => void;
  preselectedIdentifier?: string | null;
  lockMessage?: string | null;
  currentLang?: LanguageCode;
  onLanguageChange?: (lang: LanguageCode) => void;
  onOpenMobileScanner?: () => void;
}

// Strict Real Email Validator
export function validateRealEmail(email: string): { isValid: boolean; message: string } {
  const trimmed = email.trim();
  if (!trimmed) {
    return { isValid: false, message: 'Email address is mandatory.' };
  }

  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  if (!emailRegex.test(trimmed)) {
    return {
      isValid: false,
      message: 'Please enter a valid real email format (e.g., name@gmail.com, alex@company.com).',
    };
  }

  const parts = trimmed.split('@');
  if (parts.length !== 2) {
    return { isValid: false, message: 'Email must contain exactly one @ symbol.' };
  }

  const [localPart, domain] = parts;
  if (localPart.length < 2) {
    return { isValid: false, message: 'Email username is too short.' };
  }

  const domainParts = domain.split('.');
  if (domainParts.length < 2) {
    return { isValid: false, message: 'Domain must include a valid extension (e.g., .com, .in, .org).' };
  }

  const tld = domainParts[domainParts.length - 1];
  if (tld.length < 2) {
    return { isValid: false, message: 'Domain extension (.tld) is too short.' };
  }

  const blacklisted = [
    'test@test.com',
    'admin@admin.com',
    'fake@fake.com',
    'none@none.com',
    'asdf@asdf.com',
    'abc@abc.com',
    'aaa@aaa.com',
    '123@123.com',
    'user@user.com',
    'dummy@dummy.com',
    'sample@sample.com',
  ];

  if (blacklisted.includes(trimmed.toLowerCase())) {
    return {
      isValid: false,
      message: 'Disposable or dummy email IDs are not allowed. Please enter your real email.',
    };
  }

  if (domain.toLowerCase() === 'test.com' || domain.toLowerCase() === 'example.com' || domain.toLowerCase() === 'dummy.com') {
    return { isValid: false, message: 'Please use an active real email provider domain.' };
  }

  return { isValid: true, message: 'Valid real email address.' };
}

const PasswordStrengthMeter: React.FC<{ password: string }> = ({ password }) => {
  const check = evaluatePasswordStrength(password);
  const barColors = [
    'bg-rose-500',
    'bg-rose-500',
    'bg-amber-500',
    'bg-amber-500',
    'bg-emerald-500',
    'bg-emerald-600',
  ];

  return (
    <div className="mt-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
      <div className="flex items-center justify-between text-[11px] font-mono">
        <span className="text-slate-600 font-medium">Password Strength</span>
        <span
          className={`font-bold ${
            check.isStrong ? 'text-emerald-700' : check.score >= 3 ? 'text-amber-700' : 'text-rose-600'
          }`}
        >
          {check.label}
        </span>
      </div>
      <div className="grid grid-cols-5 gap-1 h-1.5">
        {[1, 2, 3, 4, 5].map((step) => (
          <div
            key={step}
            className={`rounded-full transition-colors ${
              check.score >= step ? barColors[check.score] : 'bg-slate-200'
            }`}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] font-mono">
        <span className={check.minLength ? 'text-emerald-700' : 'text-slate-500'}>
          {check.minLength ? '✓' : '○'} 8+ characters
        </span>
        <span className={check.hasUpper ? 'text-emerald-700' : 'text-slate-500'}>
          {check.hasUpper ? '✓' : '○'} Uppercase (A-Z)
        </span>
        <span className={check.hasLower ? 'text-emerald-700' : 'text-slate-500'}>
          {check.hasLower ? '✓' : '○'} Lowercase (a-z)
        </span>
        <span className={check.hasDigit ? 'text-emerald-700' : 'text-slate-500'}>
          {check.hasDigit ? '✓' : '○'} Number (0-9)
        </span>
        <span className={`col-span-2 ${check.hasSpecial ? 'text-emerald-700' : 'text-slate-500'}`}>
          {check.hasSpecial ? '✓' : '○'} Special symbol (!@#$%^&*)
        </span>
      </div>
    </div>
  );
};

interface PinConfiguratorProps {
  idPrefix: string;
  pin: string;
  onPinChange: (val: string) => void;
  pinImmutable: boolean;
  onImmutableChange: (val: boolean) => void;
  showPin: boolean;
  onToggleShowPin: () => void;
}

const SecurityPinConfigurator: React.FC<PinConfiguratorProps> = ({
  idPrefix,
  pin,
  onPinChange,
  pinImmutable,
  onImmutableChange,
  showPin,
  onToggleShowPin,
}) => {
  const pinCheck = validateSecurityPinClient(pin);
  return (
    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`${idPrefix}-pin`} className="text-xs font-mono font-bold text-slate-800 flex items-center gap-1.5">
          <span className="material-symbols-outlined text-[16px] text-emerald-700">pin</span>
          <span>6-Digit 2-Step Security Code <span className="text-rose-500">*</span></span>
        </label>
        <button
          type="button"
          onClick={() => onPinChange(generateStrongPinClient())}
          className="px-2.5 py-1 bg-slate-900 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-mono font-bold transition-colors cursor-pointer flex items-center gap-1"
        >
          <span className="material-symbols-outlined text-[13px]">casino</span>
          <span>Auto-Generate</span>
        </button>
      </div>

      <div className="relative">
        <input
          id={`${idPrefix}-pin`}
          type={showPin ? 'text' : 'password'}
          inputMode="numeric"
          maxLength={6}
          required
          placeholder="Enter custom 6 digits (e.g. 483926)"
          value={pin}
          onChange={(e) => onPinChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 pr-10 font-mono text-base tracking-[0.35em] font-bold text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none tabular-nums"
        />
        <button
          type="button"
          onClick={onToggleShowPin}
          aria-label="Toggle security PIN visibility"
          className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-700 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[18px]">
            {showPin ? 'visibility_off' : 'visibility'}
          </span>
        </button>
      </div>

      <p
        className={`text-[11px] font-mono ${
          !pin
            ? 'text-slate-500'
            : pinCheck.isValid
            ? 'text-emerald-700 font-semibold'
            : 'text-rose-600 font-semibold'
        }`}
      >
        {pin ? pinCheck.message : 'Used at every login instead of email OTP. Weak codes like 123456 or 000000 are blocked.'}
      </p>

      <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={pinImmutable}
          onChange={(e) => onImmutableChange(e.target.checked)}
          className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
        />
        <span className="text-[11px] text-slate-700 leading-snug">
          <strong className="text-slate-900">Lock as Unresettable 6-Digit Code</strong> — Cannot be reset from login or settings (only editable with a single-use Emergency Recovery Code).
        </span>
      </label>
    </div>
  );
};

export const SignInScreen: React.FC<SignInScreenProps> = ({
  bootstrapStatus,
  onBootstrapComplete,
  onAuthSuccess,
  rememberedProfiles = [],
  onRemoveRemembered,
  preselectedIdentifier,
  lockMessage,
  onOpenMobileScanner,
}) => {
  type AuthMode = 'claim_admin' | 'signin' | 'verify_2sv' | 'signup' | 'recovery_vault';
  type Step2Method = 'pin' | 'totp' | 'recovery';

  const [mode, setMode] = useState<AuthMode>(() =>
    bootstrapStatus.needsAdminSetup ? 'claim_admin' : 'signin'
  );
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sync first-run admin setup state on mount/update (don't pull out of recovery_vault prematurely)
  useEffect(() => {
    if (mode === 'recovery_vault') return;
    if (bootstrapStatus.needsAdminSetup) {
      setMode('claim_admin');
    } else if (mode === 'claim_admin') {
      setMode('signin');
    }
  }, [bootstrapStatus.needsAdminSetup, mode]);

  // Sign In fields
  const [identifier, setIdentifier] = useState(() => preselectedIdentifier || '');
  const [password, setPassword] = useState('');
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (preselectedIdentifier) {
      setIdentifier(preselectedIdentifier);
      setPassword('');
      setMode(bootstrapStatus.needsAdminSetup ? 'claim_admin' : 'signin');
      setTimeout(() => passwordInputRef.current?.focus(), 100);
    }
  }, [preselectedIdentifier, bootstrapStatus.needsAdminSetup]);

  // Lockout countdown timer (seconds)
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);
  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  // Step 2: 2-Step Verification Challenge State
  const [challengeToken, setChallengeToken] = useState('');
  const [step2Method, setStep2Method] = useState<Step2Method>('pin');
  const [pinDigits, setPinDigits] = useState<string[]>(['', '', '', '', '', '']);
  const pinRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [trustDevice, setTrustDevice] = useState(true);
  const [enrollPin, setEnrollPin] = useState('');
  const [enrollPinImmutable, setEnrollPinImmutable] = useState(true);
  const [showEnrollPin, setShowEnrollPin] = useState(false);

  const [challengeMeta, setChallengeMeta] = useState<{
    name: string;
    email: string;
    staffId: string;
    hasSecurityPin: boolean;
    needsPinEnrollment: boolean;
    pinImmutable: boolean;
    totpEnabled: boolean;
    strictDualFactor: boolean;
    remainingRecoveryCodes: number;
    isNewDevice: boolean;
  } | null>(null);
  const [challengeExpirySeconds, setChallengeExpirySeconds] = useState<number>(300);

  useEffect(() => {
    if (mode !== 'verify_2sv') return;
    const timer = window.setInterval(() => {
      setChallengeExpirySeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mode]);

  // Post-Creation Emergency Recovery Vault State
  const [pendingVaultData, setPendingVaultData] = useState<{
    user: UserProfile;
    token: string;
    recoveryCodes: string[];
    isNewUser: boolean;
    hadAdminClaim: boolean;
  } | null>(null);
  const [recoverySavedConfirmed, setRecoverySavedConfirmed] = useState(false);
  const [copiedRecoveryCodes, setCopiedRecoveryCodes] = useState(false);

  // First-Run Admin Claim fields
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminStaffId, setAdminStaffId] = useState('S-1001');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [adminPinImmutable, setAdminPinImmutable] = useState(true);
  const [showAdminPin, setShowAdminPin] = useState(false);
  const [adminEmailTouched, setAdminEmailTouched] = useState(false);

  // Staff Registration fields
  const [fullName, setFullName] = useState('');
  const [staffId, setStaffId] = useState('');
  const [email, setEmail] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [roleKey, setRoleKey] = useState('kitchen_manager');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [signupPin, setSignupPin] = useState('');
  const [signupPinImmutable, setSignupPinImmutable] = useState(true);
  const [showSignupPin, setShowSignupPin] = useState(false);

  // Notification banner
  const [notification, setNotification] = useState<{ type: 'error' | 'success' | 'info'; text: string } | null>(() =>
    lockMessage ? { type: 'info', text: lockMessage } : null
  );

  useEffect(() => {
    if (lockMessage) {
      setNotification({ type: 'info', text: lockMessage });
    }
  }, [lockMessage]);

  const emailValidation = validateRealEmail(email);
  const adminEmailValidation = validateRealEmail(adminEmail);
  const newPasswordCheck = evaluatePasswordStrength(newPassword);
  const adminPasswordCheck = evaluatePasswordStrength(adminPassword);
  const adminPinCheck = validateSecurityPinClient(adminPin);
  const signupPinCheck = validateSecurityPinClient(signupPin);
  const enrollPinCheck = validateSecurityPinClient(enrollPin);

  const enterTwoStepVerification = (data: any) => {
    setChallengeToken(data.challengeToken);
    setPinDigits(['', '', '', '', '', '']);
    setTotpCodeInput('');
    setRecoveryCodeInput('');
    setEnrollPin('');
    setEnrollPinImmutable(true);
    setTrustDevice(true);
    setStep2Method('pin');

    const meta = {
      name: data.userHint?.name || 'Operator',
      email: data.userHint?.email || '',
      staffId: data.userHint?.staffId || '',
      hasSecurityPin: Boolean(data.hasSecurityPin),
      needsPinEnrollment: Boolean(data.needsPinEnrollment),
      pinImmutable: Boolean(data.pinImmutable),
      totpEnabled: Boolean(data.totpEnabled),
      strictDualFactor: Boolean(data.strictDualFactor),
      remainingRecoveryCodes: Number(data.remainingRecoveryCodes || 0),
      isNewDevice: Boolean(data.isNewDevice),
    };
    setChallengeMeta(meta);

    const secs = data.expiresAt
      ? Math.max(30, Math.round((data.expiresAt - Date.now()) / 1000))
      : 300;
    setChallengeExpirySeconds(secs);
    setMode('verify_2sv');

    if (meta.needsPinEnrollment) {
      setNotification({
        type: 'info',
        text: 'Password verified! Create and lock your Unresettable 6-Digit Security Code to complete setup.',
      });
    } else if (meta.strictDualFactor) {
      setNotification({
        type: 'info',
        text: 'Strict Dual-Factor Mode active: verify with BOTH your 6-digit Security Code and Authenticator App.',
      });
      setTimeout(() => pinRefs.current[0]?.focus(), 100);
    } else {
      setNotification({
        type: 'info',
        text: `Password verified for ${meta.name}. Enter your Unresettable 6-Digit Security Code to unlock.`,
      });
      setTimeout(() => pinRefs.current[0]?.focus(), 100);
    }
  };

  const handleSelectRemembered = (acc: UserProfile) => {
    setIdentifier(acc.email || acc.staffId);
    setPassword('');
    setNotification({
      type: 'info',
      text: `Selected ${acc.name} (${acc.staffId}). Enter password, then verify your 6-digit Security Code.`,
    });
    setTimeout(() => passwordInputRef.current?.focus(), 60);
  };

  // 1. Standard Verified Sign In Step 1 -> /api/auth/login -> Mandatory Step 2
  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || lockoutSeconds > 0) return;

    const cleanId = identifier.trim();
    if (!cleanId || !password) {
      setNotification({ type: 'error', text: 'Enter both Staff ID / Email and Password.' });
      return;
    }

    setIsSubmitting(true);
    setNotification(null);
    const { deviceId, deviceLabel } = getOrCreateWorkstationDeviceInfo();
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: cleanId,
          password,
          deviceId,
          deviceLabel,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 429) {
        const secs = Number(data.retryAfterSeconds) || 300;
        setLockoutSeconds(secs);
        setNotification({
          type: 'error',
          text: data.error || 'Too many failed attempts. Account temporarily locked.',
        });
        return;
      }

      if (res.status === 423) {
        setNotification({
          type: 'error',
          text: data.error || 'Emergency Administrator Lockdown is active. Only an Administrator can sign in.',
        });
        return;
      }

      if (!res.ok || !data.success) {
        setNotification({
          type: 'error',
          text: data.error || 'Invalid Staff ID/Email or Password.',
        });
        return;
      }

      setPassword('');
      if (data.challengeToken) {
        enterTwoStepVerification(data);
        return;
      }

      if (data.token && data.user) {
        onAuthSuccess(data.user, data.token, false);
      }
    } catch {
      setNotification({ type: 'error', text: 'Unable to reach authentication server.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 2. Verify Step-2 Challenge (Unresettable 6-Digit PIN / TOTP / Strict Dual-Factor / Recovery Code)
  const submitTwoStepVerification = async (explicitPin?: string) => {
    if (isSubmitting || !challengeMeta) return;
    const { deviceId, deviceLabel } = getOrCreateWorkstationDeviceInfo();
    const cleanPin = (explicitPin ?? pinDigits.join('')).replace(/\D/g, '').trim();
    const cleanTotp = totpCodeInput.replace(/\D/g, '').trim();
    const cleanRecovery = recoveryCodeInput.trim().toUpperCase();

    const payload: Record<string, any> = {
      challengeToken,
      deviceId,
      deviceLabel,
      trustDevice,
    };

    if (challengeMeta.needsPinEnrollment && step2Method !== 'recovery') {
      if (!enrollPinCheck.isValid) {
        setNotification({ type: 'error', text: enrollPinCheck.message });
        return;
      }
      payload.enrollPin = enrollPinCheck.cleanPin;
      payload.enrollPinImmutable = enrollPinImmutable;
    } else if (step2Method === 'recovery') {
      if (cleanRecovery.replace(/[^A-Z0-9]/g, '').length < 6) {
        setNotification({ type: 'error', text: 'Enter one of your single-use Emergency Recovery Codes (XXXX-XXXX).' });
        return;
      }
      payload.recoveryCode = cleanRecovery;
    } else if (challengeMeta.strictDualFactor) {
      if (cleanPin.length !== 6) {
        setNotification({ type: 'error', text: 'Enter all 6 digits of your Unresettable Security Code.' });
        return;
      }
      if (cleanTotp.length !== 6) {
        setNotification({ type: 'error', text: 'Enter the 6-digit code from your Authenticator App.' });
        return;
      }
      payload.pin = cleanPin;
      payload.totpCode = cleanTotp;
    } else if (step2Method === 'totp') {
      if (cleanTotp.length !== 6) {
        setNotification({ type: 'error', text: 'Enter the 6-digit Authenticator App TOTP code.' });
        return;
      }
      payload.totpCode = cleanTotp;
    } else {
      if (cleanPin.length !== 6) {
        setNotification({ type: 'error', text: 'Enter all 6 digits of your Security Code.' });
        return;
      }
      payload.pin = cleanPin;
    }

    setIsSubmitting(true);
    setNotification(null);
    try {
      const res = await fetch('/api/auth/verify-2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.token || !data.user) {
        setNotification({
          type: 'error',
          text: data.error || '2-Step verification failed.',
        });
        if (step2Method === 'pin') {
          setPinDigits(['', '', '', '', '', '']);
          pinRefs.current[0]?.focus();
        }
        if (res.status === 429 || (res.status === 401 && String(data.error || '').toLowerCase().includes('expired'))) {
          setChallengeToken('');
          setChallengeMeta(null);
          setMode('signin');
        }
        return;
      }

      setPinDigits(['', '', '', '', '', '']);
      setTotpCodeInput('');
      setRecoveryCodeInput('');
      setChallengeToken('');
      setChallengeMeta(null);
      onAuthSuccess(data.user, data.token, false);
    } catch {
      setNotification({ type: 'error', text: 'Network error while verifying 2-Step code.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePinDigitChange = (idx: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...pinDigits];
      next[idx] = '';
      setPinDigits(next);
      return;
    }
    if (cleaned.length >= 6) {
      const six = cleaned.slice(0, 6).split('');
      setPinDigits(six);
      pinRefs.current[5]?.focus();
      if (!challengeMeta?.strictDualFactor && step2Method === 'pin') {
        submitTwoStepVerification(six.join(''));
      }
      return;
    }
    const next = [...pinDigits];
    next[idx] = cleaned.slice(-1);
    setPinDigits(next);
    if (idx < 5) {
      pinRefs.current[idx + 1]?.focus();
    } else if (!challengeMeta?.strictDualFactor && step2Method === 'pin' && next.every((d) => d.length === 1)) {
      submitTwoStepVerification(next.join(''));
    }
  };

  const handlePinDigitKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !pinDigits[idx] && idx > 0) {
      pinRefs.current[idx - 1]?.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submitTwoStepVerification();
    }
  };

  // 3. One-Time Initial Admin Claim -> /api/auth/bootstrap-admin -> Recovery Codes Vault
  const handleClaimAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminEmailTouched(true);
    if (isSubmitting) return;

    if (!adminName.trim() || adminName.trim().length < 2) {
      setNotification({ type: 'error', text: 'Enter the primary Administrator full name.' });
      return;
    }
    if (!adminEmailValidation.isValid) {
      setNotification({ type: 'error', text: adminEmailValidation.message });
      return;
    }
    if (!adminPasswordCheck.isStrong) {
      setNotification({
        type: 'error',
        text: 'Admin password must satisfy all 5 strength rules (8+ chars, upper, lower, digit, symbol).',
      });
      return;
    }
    if (adminPassword !== adminConfirmPassword) {
      setNotification({ type: 'error', text: 'Passwords do not match.' });
      return;
    }
    if (!adminPinCheck.isValid) {
      setNotification({ type: 'error', text: adminPinCheck.message });
      return;
    }

    setIsSubmitting(true);
    setNotification(null);
    const { deviceId, deviceLabel } = getOrCreateWorkstationDeviceInfo();
    try {
      const res = await fetch('/api/auth/bootstrap-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: adminName.trim(),
          email: adminEmail.trim(),
          staffId: adminStaffId.trim() || 'S-1001',
          password: adminPassword,
          securityPin: adminPinCheck.cleanPin,
          pinImmutable: adminPinImmutable,
          deviceId,
          deviceLabel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.token || !data.user) {
        setNotification({
          type: 'error',
          text: data.error || 'Failed to initialize Administrator account.',
        });
        if (res.status === 409) {
          onBootstrapComplete?.();
          setMode('signin');
        }
        return;
      }

      setAdminPassword('');
      setAdminConfirmPassword('');
      setAdminPin('');
      onBootstrapComplete?.();

      if (Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
        setPendingVaultData({
          user: data.user,
          token: data.token,
          recoveryCodes: data.recoveryCodes,
          isNewUser: false,
          hadAdminClaim: true,
        });
        setRecoverySavedConfirmed(false);
        setCopiedRecoveryCodes(false);
        setMode('recovery_vault');
        setNotification({
          type: 'success',
          text: 'Administrator created! Save your 8 single-use emergency recovery codes before continuing.',
        });
      } else {
        onAuthSuccess(data.user, data.token, false);
      }
    } catch {
      setNotification({ type: 'error', text: 'Network error while claiming Administrator account.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 4. Register Non-Admin Staff Account -> /api/auth/register -> Recovery Codes Vault
  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailTouched(true);
    if (isSubmitting) return;

    if (!fullName.trim() || fullName.trim().length < 2) {
      setNotification({ type: 'error', text: 'Please provide your Full Name.' });
      return;
    }
    if (!emailValidation.isValid) {
      setNotification({ type: 'error', text: emailValidation.message });
      return;
    }
    if (!newPasswordCheck.isStrong) {
      setNotification({
        type: 'error',
        text: 'Password must include 8+ chars, uppercase, lowercase, number, and special character.',
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setNotification({ type: 'error', text: 'Password confirmation does not match.' });
      return;
    }
    if (!signupPinCheck.isValid) {
      setNotification({ type: 'error', text: signupPinCheck.message });
      return;
    }

    setIsSubmitting(true);
    setNotification(null);
    const { deviceId, deviceLabel } = getOrCreateWorkstationDeviceInfo();
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fullName.trim(),
          email: email.trim(),
          staffId: staffId.trim() || undefined,
          roleKey,
          password: newPassword,
          securityPin: signupPinCheck.cleanPin,
          pinImmutable: signupPinImmutable,
          deviceId,
          deviceLabel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.token || !data.user) {
        setNotification({
          type: 'error',
          text: data.error || 'Registration failed.',
        });
        return;
      }

      setNewPassword('');
      setConfirmNewPassword('');
      setSignupPin('');

      if (Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
        setPendingVaultData({
          user: data.user,
          token: data.token,
          recoveryCodes: data.recoveryCodes,
          isNewUser: true,
          hadAdminClaim: false,
        });
        setRecoverySavedConfirmed(false);
        setCopiedRecoveryCodes(false);
        setMode('recovery_vault');
        setNotification({
          type: 'success',
          text: 'Account created! Save your 8 single-use emergency recovery codes below.',
        });
      } else {
        onAuthSuccess(data.user, data.token, true);
      }
    } catch {
      setNotification({ type: 'error', text: 'Unable to reach registration server.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyRecoveryCodes = () => {
    if (!pendingVaultData) return;
    const text = [
      `OmniStock Emergency Recovery Codes`,
      `Account: ${pendingVaultData.user.name} (${pendingVaultData.user.staffId} / ${pendingVaultData.user.email})`,
      `Generated: ${new Date().toLocaleString()}`,
      ``,
      ...pendingVaultData.recoveryCodes.map((c, idx) => `${idx + 1}. ${c}`),
    ].join('\n');
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedRecoveryCodes(true);
      setTimeout(() => setCopiedRecoveryCodes(false), 2500);
    }).catch(() => {});
  };

  const handleDownloadRecoveryTxt = () => {
    if (!pendingVaultData) return;
    const text = [
      `OMNISTOCK EMERGENCY RECOVERY VAULT (SINGLE-USE CODES)`,
      `====================================================`,
      `Operator: ${pendingVaultData.user.name}`,
      `Staff ID: ${pendingVaultData.user.staffId}`,
      `Email:    ${pendingVaultData.user.email}`,
      `Created:  ${new Date().toISOString()}`,
      ``,
      `Keep these 8 single-use codes offline. Each code works once for`,
      `emergency sign-in or resetting an Unresettable 6-Digit Security Code:`,
      ``,
      ...pendingVaultData.recoveryCodes.map((c, idx) => `  [${idx + 1}]  ${c}`),
      ``,
    ].join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `omnistock-recovery-${pendingVaultData.user.staffId.toLowerCase()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col items-center justify-center p-4 md:p-8">
      {/* Top Security Bar */}
      <div className="mb-4 flex items-center gap-2 bg-white border border-slate-200 px-3.5 py-1.5 rounded-full text-xs text-slate-700 shadow-2xs">
        <span className="material-symbols-outlined text-[15px] text-emerald-700">verified_user</span>
        <span className="font-mono font-semibold">
          {bootstrapStatus.needsAdminSetup
            ? 'First-Run Security Setup · Custom 6-Digit Code'
            : '2-Step Verification · Password + Unresettable 6-Digit Code'}
        </span>
      </div>

      {/* Emergency Administrator Lockdown Banner */}
      {bootstrapStatus.panicLockdown && (
        <div className="mb-4 w-full max-w-[500px] p-3.5 rounded-2xl border bg-rose-950 text-white border-rose-800 text-xs flex items-start gap-2.5 shadow-sm">
          <span className="material-symbols-outlined text-[20px] text-rose-300 shrink-0 mt-0.5">gpp_maybe</span>
          <div className="flex-1">
            <p className="font-mono font-bold uppercase tracking-wider text-rose-200">
              Emergency Administrator Lockdown Active
            </p>
            <p className="mt-0.5 text-rose-100 leading-relaxed">
              {bootstrapStatus.lockdownReason || 'Staff sign-ins are temporarily suspended. Only the Administrator can sign in and lift lockdown.'}
            </p>
          </div>
        </div>
      )}

      {notification && (
        <div
          className={`mb-4 w-full max-w-[500px] p-3.5 rounded-2xl border text-xs font-medium flex items-start gap-2.5 animate-in fade-in duration-200 shadow-2xs ${
            notification.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : notification.type === 'info'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">
            {notification.type === 'error'
              ? 'error'
              : notification.type === 'info'
              ? 'shield_lock'
              : 'check_circle'}
          </span>
          <span className="flex-1 leading-relaxed">{notification.text}</span>
        </div>
      )}

      {/* AUTH CONTAINER */}
      <div className="w-full max-w-[500px] bg-white border border-slate-200 rounded-3xl shadow-sm p-6 sm:p-8 flex flex-col">
        {/* MODE 1: FIRST-RUN CLAIM INITIAL ADMIN ACCOUNT */}
        {mode === 'claim_admin' && (
          <div>
            <div className="flex flex-col items-center text-center mb-5">
              <OmniStockLogo
                variant="full"
                size="lg"
                showTagline={true}
                tagline="Never Runout. Never Overstock"
                className="mb-2"
              />
              <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-mono font-bold">
                <span className="material-symbols-outlined text-[15px]">admin_panel_settings</span>
                <span>Claim Initial Administrator Account</span>
              </div>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                Configure your Administrator password and your personal <strong>Unresettable 6-Digit Security Code</strong> (zero email OTP delays).
              </p>
            </div>

            <form onSubmit={handleClaimAdminSubmit} className="flex flex-col gap-3">
              <div>
                <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="adminName">
                  Administrator Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="adminName"
                  type="text"
                  required
                  placeholder="e.g. Ishan Batra"
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="adminEmail">
                    Administrator Email <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="adminEmail"
                    type="email"
                    required
                    placeholder="admin@company.com"
                    value={adminEmail}
                    onBlur={() => setAdminEmailTouched(true)}
                    onChange={(e) => {
                      setAdminEmail(e.target.value);
                      if (!adminEmailTouched) setAdminEmailTouched(true);
                    }}
                    className={`w-full bg-slate-50 border rounded-xl px-3.5 py-2 text-sm text-slate-900 outline-none ${
                      adminEmailTouched && !adminEmailValidation.isValid
                        ? 'border-rose-400 ring-1 ring-rose-400'
                        : 'border-slate-200 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="adminStaffId">
                    Staff ID
                  </label>
                  <input
                    id="adminStaffId"
                    type="text"
                    value={adminStaffId}
                    onChange={(e) => setAdminStaffId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-mono uppercase text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                  />
                </div>
              </div>
              {adminEmailTouched && !adminEmailValidation.isValid && (
                <p className="text-[11px] font-mono text-rose-600 -mt-1.5">{adminEmailValidation.message}</p>
              )}

              <div>
                <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="adminPassword">
                  Create Strong Admin Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    id="adminPassword"
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="Min 8 chars, mixed case, digit & symbol"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-3.5 pr-10 py-2 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
                <PasswordStrengthMeter password={adminPassword} />
              </div>

              <div>
                <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="adminConfirmPassword">
                  Confirm Admin Password <span className="text-rose-500">*</span>
                </label>
                <input
                  id="adminConfirmPassword"
                  type="password"
                  required
                  placeholder="Re-enter strong password"
                  value={adminConfirmPassword}
                  onChange={(e) => setAdminConfirmPassword(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                />
              </div>

              <SecurityPinConfigurator
                idPrefix="admin"
                pin={adminPin}
                onPinChange={setAdminPin}
                pinImmutable={adminPinImmutable}
                onImmutableChange={setAdminPinImmutable}
                showPin={showAdminPin}
                onToggleShowPin={() => setShowAdminPin((p) => !p)}
              />

              <button
                type="submit"
                disabled={
                  isSubmitting ||
                  !adminPasswordCheck.isStrong ||
                  !adminEmailValidation.isValid ||
                  !adminPinCheck.isValid
                }
                className="mt-1 w-full min-h-[46px] py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 text-white rounded-xl font-mono text-sm font-semibold transition-all flex justify-center items-center gap-2 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">shield_lock</span>
                <span>{isSubmitting ? 'Securing Workspace...' : 'Claim Admin & Lock 6-Digit Code'}</span>
              </button>
            </form>
          </div>
        )}

        {/* MODE 2: VERIFIED SIGN IN (STEP 1 OF 2: PASSWORD) */}
        {mode === 'signin' && (
          <div>
            <div className="flex flex-col items-center text-center mb-6">
              <OmniStockLogo
                variant="full"
                size="lg"
                showTagline={true}
                tagline="Never Runout. Never Overstock"
                className="mb-2"
              />
              <h2 className="text-sm font-bold text-slate-700 mt-2 font-mono uppercase tracking-wider">
                Operator Sign In · Step 1 of 2
              </h2>
            </div>

            {bootstrapStatus.hasEnvAdminPasscode && (
              <div className="mb-4 p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-[11px] text-emerald-900 flex items-start gap-2">
                <span className="material-symbols-outlined text-[16px] text-emerald-700 shrink-0 mt-0.5">vpn_key</span>
                <span>
                  Environment Admin Passcode is configured. Sign in as <strong className="font-mono">admin</strong> or your staff email, then complete Step-2 verification.
                </span>
              </div>
            )}

            {/* Remembered Operators Quick-Select (NEVER skips password or Step-2 PIN!) */}
            {rememberedProfiles.length > 0 && (
              <div className="mb-5 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[15px] text-emerald-600">switch_account</span>
                    <span>Recent Operators ({rememberedProfiles.length})</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">Select to fill ID</span>
                </div>

                <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto pr-1">
                  {rememberedProfiles.map((acc) => (
                    <div
                      key={acc.id}
                      className="group flex items-center justify-between p-2 rounded-xl bg-white border border-slate-200 hover:border-emerald-500 transition-all shadow-2xs"
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectRemembered(acc)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <img
                          src={acc.avatar}
                          alt={acc.name}
                          className="w-7 h-7 rounded-lg object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-bold text-slate-900 group-hover:text-emerald-700 truncate leading-tight">
                              {acc.name}
                            </p>
                            {(acc.strictDualFactor || acc.twoFactorEnabled || acc.hasSecurityPin) && (
                              <span
                                title={acc.strictDualFactor ? 'Strict Dual-Factor 2SV' : '2-Step Verified'}
                                className="material-symbols-outlined text-[13px] text-emerald-700 shrink-0"
                              >
                                verified_user
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] font-mono text-slate-500 truncate">
                            {acc.staffId} • {acc.email}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSelectRemembered(acc)}
                          className="text-[10px] font-mono font-bold bg-slate-900 text-white px-2.5 py-1 rounded-lg hover:bg-emerald-700 transition-colors cursor-pointer"
                        >
                          Select
                        </button>
                        {onRemoveRemembered && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveRemembered(acc.id);
                            }}
                            title="Forget profile shortcut on this browser"
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[15px]">close</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleSignInSubmit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium font-mono text-slate-600" htmlFor="identifier">
                  Staff ID or Email
                </label>
                <div className="relative w-full">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-slate-400">
                    <span className="material-symbols-outlined text-[18px]">badge</span>
                  </span>
                  <input
                    id="identifier"
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="e.g. name@company.com or S-1001"
                    className="w-full pl-10 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 transition-all font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium font-mono text-slate-600" htmlFor="password">
                  Password
                </label>
                <div className="relative w-full">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-slate-400">
                    <span className="material-symbols-outlined text-[18px]">lock</span>
                  </span>
                  <input
                    ref={passwordInputRef}
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter verified password"
                    className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 transition-all font-mono"
                  />
                  <button
                    type="button"
                    aria-label="Toggle password visibility"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-700 focus:outline-none cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-3 mt-2">
                <button
                  type="submit"
                  disabled={isSubmitting || lockoutSeconds > 0}
                  className="w-full min-h-[44px] py-2.5 bg-emerald-700 text-white rounded-xl font-mono text-sm font-semibold hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600 active:scale-[0.99] transition-all flex justify-center items-center gap-2 shadow-xs cursor-pointer"
                >
                  {lockoutSeconds > 0 ? (
                    <span>Locked ({formatTimer(lockoutSeconds)})</span>
                  ) : (
                    <>
                      <span>{isSubmitting ? 'Verifying Credentials...' : 'Continue to 2-Step Verification'}</span>
                      <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                    </>
                  )}
                </button>

                {!bootstrapStatus.panicLockdown && (
                  <div className="text-center pt-1">
                    <span className="text-xs text-slate-500">New staff operator? </span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotification(null);
                        setMode('signup');
                      }}
                      className="text-xs font-mono font-medium text-emerald-700 hover:underline focus:outline-none cursor-pointer"
                    >
                      Create Staff Account
                    </button>
                  </div>
                )}
              </div>
            </form>
          </div>
        )}

        {/* MODE 3: STEP 2 OF 2 — UNRESETTABLE 6-DIGIT PIN / TOTP / DUAL-FACTOR / RECOVERY CODE */}
        {mode === 'verify_2sv' && challengeMeta && (
          <div>
            <div className="text-center mb-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center mx-auto mb-3 text-emerald-700">
                <span className="material-symbols-outlined text-[24px]">
                  {challengeMeta.strictDualFactor ? 'enhanced_encryption' : 'pin'}
                </span>
              </div>
              <p className="text-[11px] font-mono font-bold text-emerald-700 uppercase tracking-wider">
                2-Step Security Verification · Step 2 of 2
              </p>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                {challengeMeta.needsPinEnrollment
                  ? 'Set Your Unresettable 6-Digit Code'
                  : challengeMeta.strictDualFactor
                  ? 'Strict Dual-Factor Verification'
                  : 'Verify 6-Digit Security Code'}
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Signing in as <strong className="text-slate-900">{challengeMeta.name}</strong> ({challengeMeta.staffId})
              </p>
            </div>

            {challengeMeta.isNewDevice && (
              <div className="mb-4 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                <span className="material-symbols-outlined text-[17px] text-amber-700 shrink-0 mt-0.5">devices</span>
                <span>
                  <strong>New Unrecognized Workstation:</strong> First sign-in from this browser. Verification will register this device in your security profile.
                </span>
              </div>
            )}

            {/* Case A: First-time enrollment if legacy/env account lacks a 6-digit Security PIN */}
            {challengeMeta.needsPinEnrollment && step2Method !== 'recovery' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitTwoStepVerification();
                }}
                className="flex flex-col gap-4"
              >
                <SecurityPinConfigurator
                  idPrefix="enroll"
                  pin={enrollPin}
                  onPinChange={setEnrollPin}
                  pinImmutable={enrollPinImmutable}
                  onImmutableChange={setEnrollPinImmutable}
                  showPin={showEnrollPin}
                  onToggleShowPin={() => setShowEnrollPin((p) => !p)}
                />

                <button
                  type="submit"
                  disabled={isSubmitting || !enrollPinCheck.isValid || challengeExpirySeconds <= 0}
                  className="w-full min-h-[46px] bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 text-white font-mono text-sm font-semibold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <span className="material-symbols-outlined text-[18px]">lock</span>
                  <span>{isSubmitting ? 'Locking Code...' : 'Save Code & Enter Dashboard'}</span>
                </button>
              </form>
            ) : (
              <>
                {/* Method Switcher Tabs (when not strictly forced into both, or to allow Recovery Code escape) */}
                {!challengeMeta.strictDualFactor && (
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl mb-4 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => setStep2Method('pin')}
                      className={`py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                        step2Method === 'pin'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      6-Digit PIN
                    </button>
                    <button
                      type="button"
                      disabled={!challengeMeta.totpEnabled}
                      onClick={() => setStep2Method('totp')}
                      className={`py-1.5 rounded-lg font-bold transition-all ${
                        !challengeMeta.totpEnabled
                          ? 'text-slate-400 cursor-not-allowed'
                          : step2Method === 'totp'
                          ? 'bg-white text-slate-900 shadow-2xs cursor-pointer'
                          : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                      }`}
                      title={challengeMeta.totpEnabled ? 'Verify with Authenticator App' : 'Enable Authenticator App in Settings first'}
                    >
                      Authenticator
                    </button>
                    <button
                      type="button"
                      disabled={challengeMeta.remainingRecoveryCodes <= 0}
                      onClick={() => setStep2Method('recovery')}
                      className={`py-1.5 rounded-lg font-bold transition-all ${
                        challengeMeta.remainingRecoveryCodes <= 0
                          ? 'text-slate-400 cursor-not-allowed'
                          : step2Method === 'recovery'
                          ? 'bg-white text-slate-900 shadow-2xs cursor-pointer'
                          : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                      }`}
                    >
                      Recovery
                    </button>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitTwoStepVerification();
                  }}
                  className="flex flex-col gap-4"
                >
                  {/* Unresettable 6-Digit PIN input (shown in 'pin' mode OR in strictDualFactor unless using recovery) */}
                  {(step2Method === 'pin' || (challengeMeta.strictDualFactor && step2Method !== 'recovery')) && (
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-mono font-semibold text-slate-700 flex items-center gap-1.5">
                          <span>
                            {challengeMeta.pinImmutable
                              ? 'Unresettable 6-Digit Security Code'
                              : '6-Digit Security Code'}
                          </span>
                          {challengeMeta.pinImmutable && (
                            <span className="px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-[9px] text-slate-700 font-bold uppercase">
                              Locked
                            </span>
                          )}
                        </label>
                        <span
                          className={`text-[11px] font-mono font-semibold ${
                            challengeExpirySeconds <= 30 ? 'text-rose-600' : 'text-slate-500'
                          }`}
                        >
                          {formatTimer(challengeExpirySeconds)}
                        </span>
                      </div>

                      <div className="grid grid-cols-6 gap-2">
                        {pinDigits.map((digit, idx) => (
                          <input
                            key={idx}
                            ref={(el) => {
                              pinRefs.current[idx] = el;
                            }}
                            type="password"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={digit}
                            onChange={(e) => handlePinDigitChange(idx, e.target.value)}
                            onKeyDown={(e) => handlePinDigitKeyDown(idx, e)}
                            aria-label={`Security PIN digit ${idx + 1}`}
                            className={`h-13 w-full text-center font-mono tabular-nums text-xl font-bold rounded-xl border transition-all focus:outline-none ${
                              digit
                                ? 'bg-emerald-50 border-emerald-500 text-emerald-900 focus:ring-2 focus:ring-emerald-600'
                                : 'bg-slate-50 border-slate-300 text-slate-900 focus:ring-2 focus:ring-emerald-600'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Authenticator App TOTP input (shown in 'totp' mode OR strictDualFactor unless using recovery) */}
                  {(step2Method === 'totp' || (challengeMeta.strictDualFactor && step2Method !== 'recovery')) && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="totp-step2-input" className="text-xs font-mono font-semibold text-slate-700">
                          Authenticator App Code (6 digits)
                        </label>
                        <span className="text-[10px] font-mono text-emerald-700 font-semibold">RFC 6238 TOTP</span>
                      </div>
                      <input
                        id="totp-step2-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="000000"
                        value={totpCodeInput}
                        onChange={(e) => setTotpCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="w-full px-4 py-3 text-center font-mono text-xl tracking-[0.4em] font-bold bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none tabular-nums"
                      />
                    </div>
                  )}

                  {/* Single-Use Emergency Recovery Code input */}
                  {step2Method === 'recovery' && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="recovery-step2-input" className="text-xs font-mono font-semibold text-slate-700">
                          Single-Use Emergency Recovery Code
                        </label>
                        <span className="text-[10px] font-mono text-amber-700 font-bold">
                          {challengeMeta.remainingRecoveryCodes} remaining
                        </span>
                      </div>
                      <input
                        id="recovery-step2-input"
                        type="text"
                        placeholder="XXXX-XXXX"
                        value={recoveryCodeInput}
                        onChange={(e) => setRecoveryCodeInput(e.target.value.toUpperCase())}
                        className="w-full px-4 py-3 text-center font-mono text-lg tracking-[0.2em] font-bold uppercase bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                      />
                      <p className="text-[11px] text-slate-500 mt-1.5">
                        Each recovery code can only be used once and is immediately burned upon sign-in.
                      </p>
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={trustDevice}
                      onChange={(e) => setTrustDevice(e.target.checked)}
                      className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                    />
                    <span>Register this workstation as a trusted browser</span>
                  </label>

                  <button
                    type="submit"
                    disabled={isSubmitting || challengeExpirySeconds <= 0}
                    className="w-full min-h-[46px] bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 text-white font-mono text-sm font-semibold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <span className="material-symbols-outlined text-[18px]">verified_user</span>
                    <span>
                      {isSubmitting
                        ? 'Verifying...'
                        : challengeMeta.strictDualFactor && step2Method !== 'recovery'
                        ? 'Verify Dual-Factor & Unlock'
                        : 'Verify & Open Dashboard'}
                    </span>
                  </button>
                </form>
              </>
            )}

            <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 text-xs font-mono">
              {challengeMeta.strictDualFactor && challengeMeta.remainingRecoveryCodes > 0 ? (
                <button
                  type="button"
                  onClick={() => setStep2Method((prev) => (prev === 'recovery' ? 'pin' : 'recovery'))}
                  className="text-emerald-700 hover:underline font-semibold cursor-pointer"
                >
                  {step2Method === 'recovery' ? '← Back to Dual-Factor' : 'Use Emergency Recovery Code'}
                </button>
              ) : (
                <span className="text-slate-400">
                  {challengeMeta.pinImmutable ? 'Unresettable 6-Digit Lock' : 'Custom 6-Digit Lock'}
                </span>
              )}

              <button
                type="button"
                onClick={() => {
                  setChallengeToken('');
                  setPinDigits(['', '', '', '', '', '']);
                  setTotpCodeInput('');
                  setRecoveryCodeInput('');
                  setChallengeMeta(null);
                  setNotification(null);
                  setMode('signin');
                }}
                className="text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Back to Login
              </button>
            </div>
          </div>
        )}

        {/* MODE 4: STAFF REGISTRATION */}
        {mode === 'signup' && (
          <div>
            <div className="text-center mb-4 flex flex-col items-center">
              <OmniStockLogo variant="full" size="md" showTagline={false} className="mb-2" />
              <h2 className="text-base font-bold text-slate-900">Create Staff Operator Account</h2>
              <p className="text-xs text-slate-500 mt-1">
                Set a strong password and your personal Unresettable 6-Digit Security Code.
              </p>
            </div>

            <form onSubmit={handleSignUpSubmit} className="flex flex-col gap-3">
              <div>
                <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="fullName">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
                    person
                  </span>
                  <input
                    id="fullName"
                    type="text"
                    required
                    placeholder="e.g. Marcus Vance or Ishan Batra"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="email">
                  Work Email Address <span className="text-rose-500 font-bold">*</span>
                </label>
                <div className="relative">
                  <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
                    mail
                  </span>
                  <input
                    id="email"
                    type="email"
                    required
                    placeholder="yourname@gmail.com or alex@company.com"
                    value={email}
                    onBlur={() => setEmailTouched(true)}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (!emailTouched) setEmailTouched(true);
                    }}
                    className={`w-full bg-slate-50 border rounded-xl pl-10 pr-10 py-2 text-sm text-slate-900 outline-none transition-all font-sans ${
                      emailTouched
                        ? emailValidation.isValid
                          ? 'border-emerald-500 ring-1 ring-emerald-500 bg-emerald-50/20'
                          : 'border-rose-400 ring-1 ring-rose-400 bg-rose-50/20'
                        : 'border-slate-200 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600'
                    }`}
                  />
                  {emailTouched && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2">
                      {emailValidation.isValid ? (
                        <span className="material-symbols-outlined text-emerald-600 text-[18px]">check_circle</span>
                      ) : (
                        <span className="material-symbols-outlined text-rose-500 text-[18px]">error</span>
                      )}
                    </span>
                  )}
                </div>
                {emailTouched && !emailValidation.isValid && (
                  <p className="text-[11px] mt-1 font-mono text-rose-600">{emailValidation.message}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="staffId">
                    Staff ID (Optional)
                  </label>
                  <input
                    id="staffId"
                    type="text"
                    placeholder="e.g. S-2044"
                    value={staffId}
                    onChange={(e) => setStaffId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono text-sm uppercase text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="roleKey">
                    Operational Role
                  </label>
                  <select
                    id="roleKey"
                    value={roleKey}
                    onChange={(e) => setRoleKey(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                  >
                    <option value="kitchen_manager">Warehouse / Kitchen Manager</option>
                    <option value="head_chef">Head Chef</option>
                    <option value="procurement">Procurement Officer</option>
                    <option value="floor_staff">Inventory Floor Staff</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="newPassword">
                  Account Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[18px]">
                    lock
                  </span>
                  <input
                    id="newPassword"
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="Strong password (8+ chars)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-10 py-2 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
                <PasswordStrengthMeter password={newPassword} />
              </div>

              <div>
                <label className="block text-xs font-mono font-medium text-slate-700 mb-1" htmlFor="confirmNewPassword">
                  Confirm Password <span className="text-rose-500">*</span>
                </label>
                <input
                  id="confirmNewPassword"
                  type="password"
                  required
                  placeholder="Re-enter password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600 outline-none"
                />
              </div>

              <SecurityPinConfigurator
                idPrefix="signup"
                pin={signupPin}
                onPinChange={setSignupPin}
                pinImmutable={signupPinImmutable}
                onImmutableChange={setSignupPinImmutable}
                showPin={showSignupPin}
                onToggleShowPin={() => setShowSignupPin((p) => !p)}
              />

              <div className="mt-1 flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    !emailValidation.isValid ||
                    !newPasswordCheck.isStrong ||
                    !signupPinCheck.isValid
                  }
                  className="w-full min-h-[44px] font-mono text-sm py-2.5 px-4 rounded-xl transition-all flex items-center justify-center gap-2 font-semibold shadow-xs cursor-pointer bg-emerald-700 text-white hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed"
                >
                  <span>{isSubmitting ? 'Securing Account...' : 'Create Account & Lock 6-Digit Code'}</span>
                  <span className="material-symbols-outlined text-sm">arrow_forward</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNotification(null);
                    setMode('signin');
                  }}
                  className="w-full text-center font-mono text-xs text-slate-600 hover:text-slate-900 transition-colors py-1 cursor-pointer"
                >
                  Already have an account? Sign In
                </button>
              </div>
            </form>
          </div>
        )}

        {/* MODE 5: EMERGENCY RECOVERY CODES VAULT (Shown once on account creation) */}
        {mode === 'recovery_vault' && pendingVaultData && (
          <div className="space-y-4">
            <div className="text-center">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto mb-2.5 text-amber-800">
                <span className="material-symbols-outlined text-[24px]">key</span>
              </div>
              <p className="text-[11px] font-mono font-bold text-amber-800 uppercase tracking-wider">
                Backup Vault · Save These Offline
              </p>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                8 Single-Use Emergency Recovery Codes
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Because your 6-digit Security Code is <strong>unresettable</strong>, these single-use codes are your only emergency backup if you lose your PIN or Authenticator device. They are shown <strong>only once</strong>.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 p-3.5 rounded-2xl bg-slate-900 text-emerald-300 font-mono text-sm">
              {pendingVaultData.recoveryCodes.map((code, idx) => (
                <div
                  key={code}
                  className="px-3 py-1.5 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-between"
                >
                  <span className="text-[10px] text-slate-400">{idx + 1}.</span>
                  <span className="font-bold tracking-wider select-all">{code}</span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleCopyRecoveryCodes}
                className="py-2 px-3 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-900 rounded-xl text-xs font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">
                  {copiedRecoveryCodes ? 'check' : 'content_copy'}
                </span>
                <span>{copiedRecoveryCodes ? 'Copied!' : 'Copy All Codes'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadRecoveryTxt}
                className="py-2 px-3 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-900 rounded-xl text-xs font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">download</span>
                <span>Download .txt Backup</span>
              </button>
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={recoverySavedConfirmed}
                onChange={(e) => setRecoverySavedConfirmed(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
              />
              <span className="text-xs text-amber-950 font-medium leading-snug">
                I have safely stored my 8 emergency recovery codes and remember my 6-digit Security Code.
              </span>
            </label>

            <button
              type="button"
              disabled={!recoverySavedConfirmed}
              onClick={() => {
                const payload = pendingVaultData;
                setPendingVaultData(null);
                setNotification(null);
                onAuthSuccess(payload.user, payload.token, payload.isNewUser);
              }}
              className="w-full min-h-[46px] bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 text-white font-mono text-sm font-semibold rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <span className="material-symbols-outlined text-[18px]">verified_user</span>
              <span>Enter Secured Workspace</span>
            </button>
          </div>
        )}
      </div>

      {onOpenMobileScanner && mode !== 'recovery_vault' && (
        <div className="mt-4 w-full max-w-[500px]">
          <button
            type="button"
            onClick={onOpenMobileScanner}
            className="w-full min-h-[48px] bg-slate-900 hover:bg-slate-800 text-white rounded-2xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
          >
            <span className="material-symbols-outlined text-[18px]">qr_code_scanner</span>
            <span>Mobile Operator? Scan PC QR Code</span>
          </button>
        </div>
      )}

      <div className="mt-6 text-center text-xs text-slate-500">
        <p>Salted scrypt credentials · Unresettable 6-digit code · Strict Dual-Factor &amp; Recovery Vault</p>
        <p className="mt-1 font-mono text-[11px] text-slate-400">OmniStock Version 2.5 • Commercial Precision Engine</p>
      </div>
    </div>
  );
};
