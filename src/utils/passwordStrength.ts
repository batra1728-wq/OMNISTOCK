export interface PasswordRuleCheck {
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasDigit: boolean;
  hasSpecial: boolean;
  score: number; // 0 to 5
  isStrong: boolean;
  label: 'Very Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
}

export function evaluatePasswordStrength(password: string): PasswordRuleCheck {
  const pw = password || '';
  const minLength = pw.length >= 8;
  const hasUpper = /[A-Z]/.test(pw);
  const hasLower = /[a-z]/.test(pw);
  const hasDigit = /\d/.test(pw);
  const hasSpecial = /[^A-Za-z0-9]/.test(pw);

  const score = [minLength, hasUpper, hasLower, hasDigit, hasSpecial].filter(Boolean).length;
  const isStrong = minLength && hasUpper && hasLower && hasDigit && hasSpecial;

  let label: PasswordRuleCheck['label'] = 'Very Weak';
  if (score === 5 && pw.length >= 12) label = 'Very Strong';
  else if (score === 5) label = 'Strong';
  else if (score >= 3) label = 'Fair';
  else if (score >= 2) label = 'Weak';

  return {
    minLength,
    hasUpper,
    hasLower,
    hasDigit,
    hasSpecial,
    score,
    isStrong,
    label,
  };
}

export interface SecurityPinCheck {
  cleanPin: string;
  isValid: boolean;
  message: string;
}

const WEAK_PINS = new Set([
  '123456',
  '654321',
  '012345',
  '543210',
  '121212',
  '123123',
  '112233',
  '101010',
  '696969',
  '000111',
]);

export function validateSecurityPinClient(pin: string): SecurityPinCheck {
  const clean = String(pin || '').replace(/\D/g, '').slice(0, 6);
  if (clean.length !== 6) {
    return { cleanPin: clean, isValid: false, message: 'Enter all 6 numeric digits (0-9).' };
  }
  if (/^(\d)\1{5}$/.test(clean)) {
    return {
      cleanPin: clean,
      isValid: false,
      message: 'All-identical digits (e.g. 000000, 111111) are blocked.',
    };
  }
  if (WEAK_PINS.has(clean)) {
    return {
      cleanPin: clean,
      isValid: false,
      message: 'Sequential or repeating pattern is too predictable. Use a custom code or Auto-Generate.',
    };
  }
  return {
    cleanPin: clean,
    isValid: true,
    message: 'Strong 6-digit security code ready.',
  };
}

export function generateStrongPinClient(): string {
  for (let i = 0; i < 40; i++) {
    let raw = '';
    if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      raw = String(100000 + (arr[0] % 900000));
    } else {
      raw = String(Math.floor(100000 + Math.random() * 900000));
    }
    if (validateSecurityPinClient(raw).isValid) return raw;
  }
  return '483926';
}

export function getOrCreateWorkstationDeviceInfo(): { deviceId: string; deviceLabel: string } {
  const STORAGE_KEY = 'omnistock_device_id';
  let deviceId = '';
  try {
    deviceId = localStorage.getItem(STORAGE_KEY) || '';
    if (!deviceId) {
      if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
        deviceId = `ws-${window.crypto.randomUUID().slice(0, 18)}`;
      } else {
        deviceId = `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      }
      localStorage.setItem(STORAGE_KEY, deviceId);
    }
  } catch {
    deviceId = `ws-ephemeral-${Math.random().toString(36).slice(2, 10)}`;
  }

  let osLabel = 'Desktop Workstation';
  try {
    const ua = navigator.userAgent || '';
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const os = /Windows/i.test(ua)
      ? 'Windows'
      : /Mac OS X|Macintosh/i.test(ua)
      ? 'macOS'
      : /Android/i.test(ua)
      ? 'Android'
      : /iPhone|iPad/i.test(ua)
      ? 'iOS'
      : /Linux/i.test(ua)
      ? 'Linux'
      : 'Browser';
    const browser = /Edg\//i.test(ua)
      ? 'Edge'
      : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
      ? 'Firefox'
      : /Safari\//i.test(ua)
      ? 'Safari'
      : 'Web';
    osLabel = `${os} ${browser}${isMobile ? ' (Mobile)' : ''}`;
  } catch {}

  return { deviceId, deviceLabel: osLabel };
}

