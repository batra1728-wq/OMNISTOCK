import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type AccountRole = 'admin' | 'kitchen_manager' | 'head_chef' | 'procurement' | 'floor_staff';

export interface TrustedDeviceRecord {
  deviceId: string;
  label: string;
  ip: string;
  firstSeenAt: number;
  lastSeenAt: number;
  trusted: boolean;
}

export interface StoredUserRecord {
  id: string;
  name: string;
  email: string;
  staffId: string;
  role: string;
  roleKey: AccountRole;
  avatar: string;
  isAdmin: boolean;
  passwordHash: string;
  passwordSalt: string;
  // Unresettable / Custom 6-Digit 2-Step Verification Code
  securityPinHash?: string;
  securityPinSalt?: string;
  securityPinSetAt?: number;
  pinImmutable?: boolean;
  // Optional Authenticator App TOTP & Strict Dual-Factor Mode
  twoFactorEnabled: boolean;
  strictDualFactor?: boolean;
  totpSecret?: string;
  pendingTotpSecret?: string;
  // Single-use HMAC-hashed Emergency Recovery Codes
  recoveryCodeHashes?: string[];
  // Trusted workstation fingerprints
  trustedDevices?: TrustedDeviceRecord[];
  createdAt: number;
  lastLoginAt?: number;
}

export interface SafeUserDTO {
  id: string;
  name: string;
  email: string;
  staffId: string;
  role: string;
  roleKey: AccountRole;
  avatar: string;
  isAdmin: boolean;
  hasSecurityPin: boolean;
  pinImmutable: boolean;
  securityPinSetAt?: number;
  twoFactorEnabled: boolean;
  strictDualFactor: boolean;
  remainingRecoveryCodes: number;
  trustedDevicesCount: number;
  trustedDevices?: TrustedDeviceRecord[];
  createdAt: number;
  lastLoginAt?: number;
}

export interface AuthSessionRecord {
  sessionId: string;
  userId: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  deviceLabel: string;
  deviceId?: string;
}

export interface SecurityAuditEntry {
  id: string;
  event: string;
  actorEmail: string;
  actorName: string;
  ip: string;
  status: 'success' | 'warning' | 'blocked';
  detail: string;
  timestamp: number;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const AUTH_SESSIONS_FILE = path.join(DATA_DIR, 'auth_sessions.json');
const AUDIT_FILE = path.join(DATA_DIR, 'security_audit.json');
const CONFIG_FILE = path.join(DATA_DIR, 'security_config.json');

// Read optional signing secret from environment; fallback to fresh in-memory random key
const AUTH_SIGNING_KEY = process.env.AUTH_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const MAX_FAILED_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes

const usersMap = new Map<string, StoredUserRecord>();
const activeSessions = new Map<string, AuthSessionRecord>();
const pending2FAChallenges = new Map<
  string,
  {
    userId: string;
    expiresAt: number;
    failedAttempts: number;
    deviceId?: string;
    deviceLabel?: string;
    isNewDevice: boolean;
  }
>();
const loginAttempts = new Map<
  string,
  { count: number; firstAttemptAt: number; lockedUntil?: number }
>();
const securityAuditLog: SecurityAuditEntry[] = [];
let securityConfig: { panicLockdown: boolean; lockdownReason?: string; updatedAt?: number } = {
  panicLockdown: false,
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadAuthState() {
  try {
    ensureDataDir();
    if (fs.existsSync(USERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        for (const u of parsed) {
          if (u && u.id && u.email && u.passwordHash && u.passwordSalt) {
            usersMap.set(u.id, u);
          }
        }
      }
    }
    if (fs.existsSync(AUTH_SESSIONS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTH_SESSIONS_FILE, 'utf-8'));
      const now = Date.now();
      if (Array.isArray(parsed)) {
        for (const s of parsed) {
          if (s && s.sessionId && s.userId && s.expiresAt > now) {
            activeSessions.set(s.sessionId, s);
          }
        }
      }
    }
    if (fs.existsSync(AUDIT_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUDIT_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        securityAuditLog.push(...parsed.slice(0, 100));
      }
    }
    if (fs.existsSync(CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      if (parsed && typeof parsed.panicLockdown === 'boolean') {
        securityConfig = parsed;
      }
    }
  } catch (err) {
    console.warn('Could not load auth state from disk:', err);
  }
}

function saveUsersToDisk() {
  try {
    ensureDataDir();
    fs.writeFileSync(USERS_FILE, JSON.stringify(Array.from(usersMap.values()), null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not save users:', err);
  }
}

function saveSessionsToDisk() {
  try {
    ensureDataDir();
    const now = Date.now();
    const valid = Array.from(activeSessions.values()).filter((s) => s.expiresAt > now);
    fs.writeFileSync(AUTH_SESSIONS_FILE, JSON.stringify(valid, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not save auth sessions:', err);
  }
}

function saveAuditToDisk() {
  try {
    ensureDataDir();
    fs.writeFileSync(AUDIT_FILE, JSON.stringify(securityAuditLog.slice(0, 100), null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not save security audit:', err);
  }
}

function saveConfigToDisk() {
  try {
    ensureDataDir();
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(securityConfig, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not save security config:', err);
  }
}

export function getPanicLockdownState() {
  return { ...securityConfig };
}

export function setPanicLockdownState(enabled: boolean, reason?: string): number {
  securityConfig = {
    panicLockdown: Boolean(enabled),
    lockdownReason: enabled ? reason || 'Emergency Administrator Lockdown Active' : undefined,
    updatedAt: Date.now(),
  };
  saveConfigToDisk();

  let revokedCount = 0;
  if (enabled) {
    for (const [sid, sess] of activeSessions.entries()) {
      const u = usersMap.get(sess.userId);
      if (!u || !u.isAdmin) {
        activeSessions.delete(sid);
        revokedCount += 1;
      }
    }
    if (revokedCount > 0) saveSessionsToDisk();
  }
  return revokedCount;
}

export function recordSecurityEvent(entry: Omit<SecurityAuditEntry, 'id' | 'timestamp'>) {
  const full: SecurityAuditEntry = {
    ...entry,
    id: `sec-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: Date.now(),
  };
  securityAuditLog.unshift(full);
  if (securityAuditLog.length > 100) {
    securityAuditLog.length = 100;
  }
  saveAuditToDisk();
}

export function getSecurityAuditLog(limit: number = 40): SecurityAuditEntry[] {
  return securityAuditLog.slice(0, Math.max(1, Math.min(100, limit)));
}

export function sanitizeUser(user: StoredUserRecord): SafeUserDTO {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    staffId: user.staffId,
    role: user.role,
    roleKey: user.roleKey,
    avatar: user.avatar,
    isAdmin: user.isAdmin,
    hasSecurityPin: Boolean(user.securityPinHash && user.securityPinSalt),
    pinImmutable: Boolean(user.pinImmutable),
    securityPinSetAt: user.securityPinSetAt,
    twoFactorEnabled: Boolean(user.twoFactorEnabled),
    strictDualFactor: Boolean(user.strictDualFactor),
    remainingRecoveryCodes: Array.isArray(user.recoveryCodeHashes) ? user.recoveryCodeHashes.length : 0,
    trustedDevicesCount: Array.isArray(user.trustedDevices) ? user.trustedDevices.length : 0,
    trustedDevices: Array.isArray(user.trustedDevices) ? user.trustedDevices : [],
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function getEnvAdminPasscode(): string {
  return (process.env.OMNISTOCK_ADMIN_PASSCODE || '').trim();
}

export function hasAnyAdminAccount(): boolean {
  for (const u of usersMap.values()) {
    if (u.isAdmin) return true;
  }
  return false;
}

export function isValidEmail(email: string): boolean {
  const trimmed = String(email || '').trim();
  if (!trimmed || trimmed.length > 160) return false;
  const emailRegex =
    /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  if (!emailRegex.test(trimmed)) return false;
  const domain = trimmed.split('@')[1]?.toLowerCase() || '';
  if (domain === 'test.com' || domain === 'example.com' || domain === 'dummy.com') return false;
  return true;
}

export function validatePasswordStrength(password: string): { valid: boolean; error?: string } {
  if (typeof password !== 'string') return { valid: false, error: 'Password is required.' };
  if (password.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, error: 'Password must be 128 characters or fewer.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, error: 'Password must include at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, error: 'Password must include at least one lowercase letter.' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, error: 'Password must include at least one number.' };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return { valid: false, error: 'Password must include at least one special character.' };
  }
  return { valid: true };
}

export function validateSecurityPin(pin: string): { valid: boolean; cleanPin: string; error?: string } {
  const clean = String(pin || '').replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(clean)) {
    return { valid: false, cleanPin: clean, error: 'Security code must be exactly 6 numeric digits.' };
  }
  if (/^(\d)\1{5}$/.test(clean)) {
    return { valid: false, cleanPin: clean, error: 'Cannot use all identical digits (e.g. 000000, 111111).' };
  }
  const weakPatterns = new Set([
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
  if (weakPatterns.has(clean)) {
    return {
      valid: false,
      cleanPin: clean,
      error: 'That 6-digit code is too predictable. Choose a non-sequential PIN or click Auto-Generate.',
    };
  }
  return { valid: true, cleanPin: clean };
}

export function generateRandomStrongPin(): string {
  for (let i = 0; i < 30; i++) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    if (validateSecurityPin(candidate).valid) return candidate;
  }
  return String(crypto.randomInt(100000, 1000000));
}

export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function timingSafeEqualSecret(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(String(provided)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

// HMAC-SHA256 signed Bearer token bound to active server session ID
function signSessionId(sessionId: string): string {
  return crypto.createHmac('sha256', AUTH_SIGNING_KEY).update(sessionId).digest('hex');
}

export function createBearerSession(
  user: StoredUserRecord,
  deviceLabel: string = 'Web Workstation',
  deviceId?: string
): {
  token: string;
  session: AuthSessionRecord;
} {
  const sessionId = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const session: AuthSessionRecord = {
    sessionId,
    userId: user.id,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + SESSION_TTL_MS,
    deviceLabel: String(deviceLabel || 'Web Workstation').slice(0, 80),
    deviceId: deviceId ? String(deviceId).slice(0, 80) : undefined,
  };
  activeSessions.set(sessionId, session);
  saveSessionsToDisk();
  const signature = signSessionId(sessionId);
  return { token: `${sessionId}.${signature}`, session };
}

export function verifyBearerToken(rawToken: string | undefined | null): {
  user: StoredUserRecord;
  session: AuthSessionRecord;
} | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const parts = rawToken.trim().split('.');
  if (parts.length !== 2) return null;
  const [sessionId, sig] = parts;
  if (!/^[a-f0-9]{48}$/.test(sessionId) || !/^[a-f0-9]{64}$/.test(sig)) return null;

  const expectedSig = signSessionId(sessionId);
  const sigBuf = Buffer.from(sig, 'hex');
  const expBuf = Buffer.from(expectedSig, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  const session = activeSessions.get(sessionId);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(sessionId);
    saveSessionsToDisk();
    return null;
  }

  const user = usersMap.get(session.userId);
  if (!user) {
    activeSessions.delete(sessionId);
    saveSessionsToDisk();
    return null;
  }

  session.lastSeenAt = Date.now();
  return { user, session };
}

export function revokeSessionByToken(rawToken: string | undefined | null): boolean {
  if (!rawToken || typeof rawToken !== 'string') return false;
  const sessionId = rawToken.trim().split('.')[0];
  if (!sessionId) return false;
  const deleted = activeSessions.delete(sessionId);
  if (deleted) saveSessionsToDisk();
  return deleted;
}

export function revokeOtherSessions(userId: string, currentSessionId: string): number {
  let removed = 0;
  for (const [sid, sess] of activeSessions.entries()) {
    if (sess.userId === userId && sid !== currentSessionId) {
      activeSessions.delete(sid);
      removed += 1;
    }
  }
  if (removed > 0) saveSessionsToDisk();
  return removed;
}

export function listUserSessions(userId: string, currentSessionId: string) {
  const now = Date.now();
  const list: Array<{
    sessionId: string;
    deviceLabel: string;
    createdAt: number;
    lastSeenAt: number;
    expiresAt: number;
    isCurrent: boolean;
  }> = [];
  for (const s of activeSessions.values()) {
    if (s.userId === userId && s.expiresAt > now) {
      list.push({
        sessionId: s.sessionId.slice(0, 10) + '…',
        deviceLabel: s.deviceLabel,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        expiresAt: s.expiresAt,
        isCurrent: s.sessionId === currentSessionId,
      });
    }
  }
  return list;
}

// ============================================================================
// RFC 6238 TOTP TWO-FACTOR AUTHENTICATION (SHA-1, 6 DIGITS, 30s WINDOW)
// ============================================================================

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(accountEmail: string, secret: string): string {
  const label = encodeURIComponent(`OmniStock:${accountEmail}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=OmniStock&algorithm=SHA1&digits=6&period=30`;
}

function computeTotpAtCounter(secret: string, counter: number): string {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1000000;
  return String(code).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const cleaned = String(code || '').replace(/\D/g, '').trim();
  if (cleaned.length !== 6) return false;
  const nowStep = Math.floor(Date.now() / 30000);
  for (const offset of [-1, 0, 1]) {
    const candidate = computeTotpAtCounter(secret, nowStep + offset);
    if (timingSafeEqualSecret(cleaned, candidate)) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// BRUTE-FORCE RATE LIMITER
// ============================================================================

export function checkLockout(key: string): { locked: boolean; retryAfterSeconds: number } {
  const rec = loginAttempts.get(key);
  if (!rec) return { locked: false, retryAfterSeconds: 0 };
  const now = Date.now();
  if (rec.lockedUntil && rec.lockedUntil > now) {
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((rec.lockedUntil - now) / 1000)),
    };
  }
  if (now - rec.firstAttemptAt > ATTEMPT_WINDOW_MS) {
    loginAttempts.delete(key);
    return { locked: false, retryAfterSeconds: 0 };
  }
  return { locked: false, retryAfterSeconds: 0 };
}

export function recordFailedAttempt(key: string): {
  locked: boolean;
  attemptsRemaining: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  let rec = loginAttempts.get(key);
  if (!rec || now - rec.firstAttemptAt > ATTEMPT_WINDOW_MS) {
    rec = { count: 0, firstAttemptAt: now };
  }
  rec.count += 1;
  if (rec.count >= MAX_FAILED_ATTEMPTS) {
    rec.lockedUntil = now + LOCKOUT_DURATION_MS;
    loginAttempts.set(key, rec);
    return {
      locked: true,
      attemptsRemaining: 0,
      retryAfterSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
    };
  }
  loginAttempts.set(key, rec);
  return {
    locked: false,
    attemptsRemaining: Math.max(0, MAX_FAILED_ATTEMPTS - rec.count),
    retryAfterSeconds: 0,
  };
}

export function clearFailedAttempts(key: string) {
  loginAttempts.delete(key);
}

// ============================================================================
// USER CRUD & 2FA CHALLENGE HELPERS
// ============================================================================

export function findUserByIdentifier(identifier: string): StoredUserRecord | undefined {
  const clean = String(identifier || '').trim().toLowerCase();
  if (!clean) return undefined;
  for (const u of usersMap.values()) {
    if (u.email.toLowerCase() === clean || u.staffId.toLowerCase() === clean) {
      return u;
    }
  }
  return undefined;
}

export function getUserById(id: string): StoredUserRecord | undefined {
  return usersMap.get(id);
}

export function listAllSafeUsers(): SafeUserDTO[] {
  return Array.from(usersMap.values()).map(sanitizeUser);
}

const ROLE_DISPLAY_MAP: Record<AccountRole, string> = {
  admin: 'Workspace Security Administrator',
  kitchen_manager: 'Kitchen Operations Manager',
  head_chef: 'Executive Chef / Head Chef',
  procurement: 'Procurement & Supply Officer',
  floor_staff: 'Inventory Floor Staff',
};

export function createUserAccount(params: {
  name: string;
  email: string;
  staffId?: string;
  roleKey: AccountRole;
  password: string;
  securityPin?: string;
  pinImmutable?: boolean;
  isAdmin: boolean;
}): { user: StoredUserRecord; recoveryCodes: string[] } {
  const { hash, salt } = hashPassword(params.password);
  const avatarPool = [
    'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=240&h=240',
    'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=240&h=240',
    'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&q=80&w=240&h=240',
  ];
  const avatar = avatarPool[usersMap.size % avatarPool.length];
  const id = `usr-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

  let pinHash: string | undefined;
  let pinSalt: string | undefined;
  let pinSetAt: number | undefined;
  if (params.securityPin) {
    const hashedPin = hashPassword(params.securityPin);
    pinHash = hashedPin.hash;
    pinSalt = hashedPin.salt;
    pinSetAt = Date.now();
  }

  const recoveryCodes = generatePlainRecoveryCodes(8);
  const recoveryCodeHashes = recoveryCodes.map((c) => hashRecoveryCode(id, c));

  const record: StoredUserRecord = {
    id,
    name: params.name.trim(),
    email: params.email.trim().toLowerCase(),
    staffId: (params.staffId?.trim() || `S-${crypto.randomInt(1000, 9999)}`).toUpperCase(),
    roleKey: params.roleKey,
    role: ROLE_DISPLAY_MAP[params.roleKey] || 'Operations Staff',
    avatar,
    isAdmin: params.isAdmin,
    passwordHash: hash,
    passwordSalt: salt,
    securityPinHash: pinHash,
    securityPinSalt: pinSalt,
    securityPinSetAt: pinSetAt,
    pinImmutable: params.pinImmutable !== false,
    twoFactorEnabled: false,
    strictDualFactor: false,
    recoveryCodeHashes,
    trustedDevices: [],
    createdAt: Date.now(),
  };
  usersMap.set(record.id, record);
  saveUsersToDisk();
  return { user: record, recoveryCodes };
}

export function verifyUserSecurityPin(user: StoredUserRecord, candidatePin: string): boolean {
  if (!user.securityPinHash || !user.securityPinSalt) return false;
  const cleaned = String(candidatePin || '').replace(/\D/g, '').trim();
  if (cleaned.length !== 6) return false;
  return verifyPassword(cleaned, user.securityPinHash, user.securityPinSalt);
}

export function setUserSecurityPin(userId: string, newPin: string, immutable: boolean = true): boolean {
  const user = usersMap.get(userId);
  if (!user) return false;
  const { hash, salt } = hashPassword(newPin);
  user.securityPinHash = hash;
  user.securityPinSalt = salt;
  user.securityPinSetAt = Date.now();
  user.pinImmutable = immutable;
  usersMap.set(userId, user);
  saveUsersToDisk();
  return true;
}

function generatePlainRecoveryCodes(count: number = 8): string[] {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    let left = '';
    let right = '';
    for (let j = 0; j < 4; j++) {
      left += alphabet[crypto.randomInt(0, alphabet.length)];
      right += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    codes.push(`${left}-${right}`);
  }
  return codes;
}

function hashRecoveryCode(userId: string, rawCode: string): string {
  const normalized = String(rawCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return crypto
    .createHmac('sha256', AUTH_SIGNING_KEY)
    .update(`rec:${userId}:${normalized}`)
    .digest('hex');
}

export function regenerateUserRecoveryCodes(userId: string): string[] {
  const user = usersMap.get(userId);
  if (!user) return [];
  const plainCodes = generatePlainRecoveryCodes(8);
  user.recoveryCodeHashes = plainCodes.map((c) => hashRecoveryCode(userId, c));
  usersMap.set(userId, user);
  saveUsersToDisk();
  return plainCodes;
}

export function consumeRecoveryCode(userId: string, candidateCode: string): boolean {
  const user = usersMap.get(userId);
  if (!user || !Array.isArray(user.recoveryCodeHashes) || user.recoveryCodeHashes.length === 0) {
    return false;
  }
  const candidateHash = hashRecoveryCode(userId, candidateCode);
  const idx = user.recoveryCodeHashes.findIndex((h) => timingSafeEqualSecret(candidateHash, h));
  if (idx === -1) return false;
  user.recoveryCodeHashes.splice(idx, 1);
  usersMap.set(userId, user);
  saveUsersToDisk();
  return true;
}

export function isDeviceTrustedForUser(user: StoredUserRecord, deviceId?: string): boolean {
  if (!deviceId || !Array.isArray(user.trustedDevices)) return false;
  return user.trustedDevices.some((d) => d.deviceId === deviceId && d.trusted);
}

export function recordOrTrustDevice(
  userId: string,
  deviceId: string | undefined,
  deviceLabel: string,
  ip: string,
  markTrusted: boolean = true
) {
  const user = usersMap.get(userId);
  if (!user || !deviceId) return;
  const cleanId = String(deviceId).slice(0, 80);
  const devices = Array.isArray(user.trustedDevices) ? [...user.trustedDevices] : [];
  const idx = devices.findIndex((d) => d.deviceId === cleanId);
  const now = Date.now();
  if (idx >= 0) {
    devices[idx] = {
      ...devices[idx],
      label: String(deviceLabel || devices[idx].label).slice(0, 60),
      ip,
      lastSeenAt: now,
      trusted: markTrusted ? true : devices[idx].trusted,
    };
  } else {
    devices.unshift({
      deviceId: cleanId,
      label: String(deviceLabel || 'Workstation Browser').slice(0, 60),
      ip,
      firstSeenAt: now,
      lastSeenAt: now,
      trusted: markTrusted,
    });
  }
  user.trustedDevices = devices.slice(0, 12);
  usersMap.set(userId, user);
  saveUsersToDisk();
}

export function removeTrustedDevice(userId: string, deviceId: string): boolean {
  const user = usersMap.get(userId);
  if (!user || !Array.isArray(user.trustedDevices)) return false;
  const before = user.trustedDevices.length;
  user.trustedDevices = user.trustedDevices.filter((d) => d.deviceId !== deviceId);
  if (user.trustedDevices.length !== before) {
    usersMap.set(userId, user);
    saveUsersToDisk();
    return true;
  }
  return false;
}

export function updateUserPassword(userId: string, newPassword: string) {
  const user = usersMap.get(userId);
  if (!user) return false;
  const { hash, salt } = hashPassword(newPassword);
  user.passwordHash = hash;
  user.passwordSalt = salt;
  usersMap.set(userId, user);
  saveUsersToDisk();
  return true;
}

export function setUserLastLogin(userId: string) {
  const user = usersMap.get(userId);
  if (!user) return;
  user.lastLoginAt = Date.now();
  usersMap.set(userId, user);
  saveUsersToDisk();
}

export function saveUserRecord(user: StoredUserRecord) {
  usersMap.set(user.id, user);
  saveUsersToDisk();
}

export function deleteUserAccount(userId: string): boolean {
  const existed = usersMap.delete(userId);
  if (!existed) return false;
  for (const [sid, sess] of activeSessions.entries()) {
    if (sess.userId === userId) {
      activeSessions.delete(sid);
    }
  }
  saveUsersToDisk();
  saveSessionsToDisk();
  return true;
}

export function create2FAChallenge(
  userId: string,
  meta?: { deviceId?: string; deviceLabel?: string; isNewDevice?: boolean }
): {
  challengeToken: string;
  expiresAt: number;
} {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const expiresAt = now + 5 * 60 * 1000;
  pending2FAChallenges.set(token, {
    userId,
    expiresAt,
    failedAttempts: 0,
    deviceId: meta?.deviceId,
    deviceLabel: meta?.deviceLabel,
    isNewDevice: Boolean(meta?.isNewDevice),
  });
  return { challengeToken: token, expiresAt };
}

export function consume2FAChallenge(challengeToken: string) {
  const rec = pending2FAChallenges.get(challengeToken);
  if (!rec) return null;
  if (Date.now() > rec.expiresAt) {
    pending2FAChallenges.delete(challengeToken);
    return null;
  }
  return rec;
}

export function delete2FAChallenge(challengeToken: string) {
  pending2FAChallenges.delete(challengeToken);
}

loadAuthState();
