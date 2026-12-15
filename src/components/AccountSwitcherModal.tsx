import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { UserProfile, LanguageCode } from '../types';
import { validateRealEmail } from './SignInScreen';
import {
  evaluatePasswordStrength,
  validateSecurityPinClient,
  generateStrongPinClient,
} from '../utils/passwordStrength';
import { t } from '../utils/i18n';

interface AccountSwitcherModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserProfile;
  accounts: UserProfile[];
  onSwitchAccount: (targetUser: UserProfile) => void;
  onAddAccount: (newUser: UserProfile) => void;
  onRequestDeleteAccount: (targetUser: UserProfile) => void;
  authFetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  currentLang?: LanguageCode;
}

const ROLE_OPTIONS = [
  { key: 'kitchen_manager', label: 'Warehouse Operations Lead' },
  { key: 'head_chef', label: 'Inventory & Quality Manager' },
  { key: 'procurement', label: 'Procurement Specialist' },
  { key: 'floor_staff', label: 'Floor Staff' },
];

export const AccountSwitcherModal: React.FC<AccountSwitcherModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  accounts,
  onSwitchAccount,
  onAddAccount,
  onRequestDeleteAccount,
  authFetch,
  currentLang = 'en',
}) => {
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRoleKey, setNewRoleKey] = useState('kitchen_manager');
  const [newStaffId, setNewStaffId] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newSecurityPin, setNewSecurityPin] = useState(() => generateStrongPinClient());
  const [pinImmutable, setPinImmutable] = useState(true);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [provisionedKit, setProvisionedKit] = useState<{
    account: UserProfile;
    pin: string;
    recoveryCodes: string[];
  } | null>(null);
  const [copiedKit, setCopiedKit] = useState(false);

  if (!isOpen) return null;

  const passwordCheck = evaluatePasswordStrength(newPassword);
  const pinCheck = validateSecurityPinClient(newSecurityPin);

  const handleCreateAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!currentUser.isAdmin) {
      setErrorMsg('Only an Administrator can provision new staff accounts.');
      return;
    }

    if (!newFullName.trim()) {
      setErrorMsg('Full name is required.');
      return;
    }

    const emailCheck = validateRealEmail(newEmail);
    if (!emailCheck.isValid) {
      setErrorMsg(emailCheck.message);
      return;
    }

    if (!passwordCheck.isStrong) {
      setErrorMsg('Password must be 8+ characters with uppercase, lowercase, number, and symbol.');
      return;
    }

    if (!pinCheck.isValid) {
      setErrorMsg(pinCheck.message);
      return;
    }

    const existing = accounts.find(
      (a) => a.email.toLowerCase() === newEmail.trim().toLowerCase()
    );
    if (existing) {
      setErrorMsg('An account with this email address already exists in the system.');
      return;
    }

    setIsSubmitting(true);
    try {
      const fetcher = authFetch || fetch;
      const res = await fetcher('/api/auth/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newFullName.trim(),
          email: newEmail.trim(),
          staffId: newStaffId.trim() || undefined,
          roleKey: newRoleKey,
          password: newPassword,
          securityPin: pinCheck.cleanPin,
          pinImmutable,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.account) {
        setErrorMsg(data.error || 'Failed to provision staff account.');
        return;
      }

      onAddAccount(data.account);
      setProvisionedKit({
        account: data.account,
        pin: data.assignedPin || pinCheck.cleanPin,
        recoveryCodes: Array.isArray(data.recoveryCodes) ? data.recoveryCodes : [],
      });
      setCopiedKit(false);
      setIsAddingNew(false);
      setNewFullName('');
      setNewEmail('');
      setNewStaffId('');
      setNewPassword('');
      setNewSecurityPin(generateStrongPinClient());
    } catch {
      setErrorMsg('Unable to reach server to create staff account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyKit = () => {
    if (!provisionedKit) return;
    const text = [
      `OmniStock Staff Onboarding Credentials`,
      `Name: ${provisionedKit.account.name}`,
      `Staff ID: ${provisionedKit.account.staffId}`,
      `Email: ${provisionedKit.account.email}`,
      `2-Step 6-Digit Security Code: ${provisionedKit.pin}`,
      ``,
      `Single-Use Emergency Recovery Codes:`,
      ...provisionedKit.recoveryCodes.map((c, idx) => `${idx + 1}. ${c}`),
    ].join('\n');
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKit(true);
      setTimeout(() => setCopiedKit(false), 2500);
    }).catch(() => {});
  };

  return (
    <AnimatePresence>
      <motion.div
        key="account-switcher-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 md:p-6 bg-slate-950/65 backdrop-blur-xs overflow-y-auto"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-switcher-title"
      >
        <motion.div
          key="account-switcher-dialog"
          initial={{ opacity: 0, scale: 0.94, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: 12 }}
          transition={{ type: 'spring', damping: 26, stiffness: 340 }}
          onClick={(e) => e.stopPropagation()}
          className="bg-white text-slate-900 w-full max-w-lg rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col my-auto"
        >
          {/* Header */}
          <div className="bg-slate-900 text-white p-5 sm:p-6 flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <span className="material-symbols-outlined text-[22px]">
                  switch_account
                </span>
              </div>
              <div>
                <h2
                  id="account-switcher-title"
                  className="text-lg font-bold text-white tracking-tight"
                >
                  Manage &amp; Switch Accounts
                </h2>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  Multi-profile operator access &amp; 6-digit security PINs
                </p>
              </div>
            </div>

            <button
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-full hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-xl">close</span>
            </button>
          </div>

          {/* Body */}
          <div className="p-5 sm:p-6 flex flex-col gap-4 max-h-[72vh] overflow-y-auto bg-slate-50/50">
            {provisionedKit ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                    <span className="material-symbols-outlined text-[20px]">verified_user</span>
                    <span>Staff Credentials &amp; Recovery Kit Ready</span>
                  </div>
                  <p className="text-xs text-emerald-800 leading-relaxed">
                    Share this <strong>6-Digit Security Code</strong> and single-use recovery backup privately with{' '}
                    <strong>{provisionedKit.account.name}</strong> ({provisionedKit.account.staffId}). It is displayed only once.
                  </p>
                  <div className="mt-2 p-3 rounded-xl bg-white border border-emerald-200 flex items-center justify-between">
                    <span className="text-xs font-mono text-slate-600">Assigned 6-Digit Code:</span>
                    <span className="text-xl font-mono font-bold tracking-[0.3em] text-slate-900 select-all">
                      {provisionedKit.pin}
                    </span>
                  </div>
                </div>

                {provisionedKit.recoveryCodes.length > 0 && (
                  <div className="p-3.5 rounded-2xl bg-slate-900 text-emerald-300 font-mono text-xs space-y-2">
                    <p className="text-[11px] text-slate-300 uppercase tracking-wider font-bold">
                      8 Emergency Recovery Codes
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {provisionedKit.recoveryCodes.map((c, idx) => (
                        <div key={c} className="px-2.5 py-1 rounded bg-slate-800 border border-slate-700 flex justify-between">
                          <span className="text-slate-400">{idx + 1}.</span>
                          <span className="font-bold select-all">{c}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleCopyKit}
                    className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-900 rounded-xl text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {copiedKit ? 'check' : 'content_copy'}
                    </span>
                    <span>{copiedKit ? 'Copied Kit!' : 'Copy Staff Kit'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setProvisionedKit(null)}
                    className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-mono font-bold cursor-pointer"
                  >
                    Done · Back to Accounts
                  </button>
                </div>
              </div>
            ) : !isAddingNew ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-slate-600 uppercase tracking-wider">
                    Available Accounts ({accounts.length})
                  </span>
                  {currentUser.isAdmin ? (
                    <button
                      onClick={() => {
                        setErrorMsg(null);
                        setNewSecurityPin(generateStrongPinClient());
                        setIsAddingNew(true);
                      }}
                      className="text-xs font-mono font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-xl transition-all cursor-pointer shadow-2xs active:scale-95"
                    >
                      <span className="material-symbols-outlined text-[16px]">person_add</span>
                      <span>+ Add Staff</span>
                    </button>
                  ) : (
                    <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg">
                      Admin required to provision staff
                    </span>
                  )}
                </div>

                {/* List of accounts */}
                <div className="flex flex-col gap-2.5">
                  {accounts.map((acc) => {
                    const isActive = acc.id === currentUser.id;

                    return (
                      <div
                        key={acc.id}
                        className={`p-3.5 sm:p-4 rounded-2xl border transition-all flex items-center justify-between gap-3 ${
                          isActive
                            ? 'bg-white border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs'
                            : 'bg-white border-slate-200 hover:border-slate-300 hover:shadow-2xs'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <img
                            src={acc.avatar}
                            alt={acc.name}
                            className="w-11 h-11 rounded-2xl object-cover border border-slate-200 shrink-0 bg-slate-100"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-slate-900 truncate">
                                {acc.name}
                              </span>
                              {isActive && (
                                <span className="bg-emerald-100 text-emerald-800 text-[10px] font-mono font-bold px-2 py-0.2 rounded-md">
                                  Active Session
                                </span>
                              )}
                              <span className="text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded">
                                {acc.staffId}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 truncate mt-0.5">
                              {acc.role}
                            </p>
                            <p className="text-[11px] text-slate-400 font-mono truncate">
                              {acc.email}
                            </p>
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          {!isActive ? (
                            <button
                              onClick={() => {
                                onSwitchAccount(acc);
                                onClose();
                              }}
                              title="Verify password and 6-digit Security Code to switch"
                              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-mono font-bold transition-all shadow-2xs cursor-pointer active:scale-95 flex items-center gap-1"
                            >
                              <span className="material-symbols-outlined text-[14px]">verified_user</span>
                              <span>Verify &amp; Switch</span>
                            </button>
                          ) : (
                            <span className="text-xs font-mono text-emerald-700 font-bold px-2.5 py-1.5 bg-emerald-50 rounded-xl border border-emerald-200">
                              Current
                            </span>
                          )}

                          {(currentUser.isAdmin || isActive) && (
                            <button
                              onClick={() => onRequestDeleteAccount(acc)}
                              title={`Delete account for ${acc.name}`}
                              className="p-2 text-slate-400 hover:text-rose-600 rounded-xl hover:bg-rose-50 transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[18px]">
                                delete
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              /* Add New Account Form */
              <form onSubmit={handleCreateAccountSubmit} className="flex flex-col gap-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-emerald-600 text-[18px]">
                      person_add
                    </span>
                    <span>Provision Staff Account</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => setIsAddingNew(false)}
                    className="text-xs font-mono text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    ← Back to List
                  </button>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center gap-2">
                    <span className="material-symbols-outlined text-sm">error</span>
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div>
                  <label className="text-xs font-mono font-semibold text-slate-700 block mb-1">
                    Full Operator Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Samantha Reed"
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    className="w-full text-xs font-sans bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label className="text-xs font-mono font-semibold text-slate-700 block mb-1">
                    Official Work Email *
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="e.g., samantha.reed@omnistock.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full text-xs font-mono bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-mono font-semibold text-slate-700 block mb-1">
                      Staff ID (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g., S-4099"
                      value={newStaffId}
                      onChange={(e) => setNewStaffId(e.target.value)}
                      className="w-full text-xs font-mono uppercase bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-mono font-semibold text-slate-700 block mb-1">
                      System Role
                    </label>
                    <select
                      value={newRoleKey}
                      onChange={(e) => setNewRoleKey(e.target.value)}
                      className="w-full text-xs font-sans bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 focus:outline-none focus:border-emerald-600 cursor-pointer"
                    >
                      {ROLE_OPTIONS.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-mono font-semibold text-slate-700 block mb-1">
                    Initial Password *
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      placeholder="Strong initial password (8+ chars)"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full text-xs font-mono bg-white border border-slate-300 rounded-xl px-3.5 py-2 pr-9 text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((p) => !p)}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        {showNewPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] font-mono">
                    <span className="text-slate-500">Upper, lower, number &amp; symbol</span>
                    <span className={passwordCheck.isStrong ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                      {passwordCheck.label}
                    </span>
                  </div>
                </div>

                {/* Unresettable 6-Digit Security Code */}
                <div className="p-3 rounded-2xl bg-white border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-mono font-bold text-slate-800">
                      6-Digit 2-Step Security Code *
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewSecurityPin(generateStrongPinClient())}
                      className="px-2 py-0.5 bg-slate-900 hover:bg-emerald-700 text-white rounded text-[10px] font-mono font-bold cursor-pointer"
                    >
                      Auto-Generate
                    </button>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={newSecurityPin}
                    onChange={(e) => setNewSecurityPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full px-3 py-2 text-sm font-mono font-bold tracking-[0.35em] bg-slate-50 border border-slate-300 rounded-xl text-slate-900 tabular-nums"
                  />
                  <p className={`text-[10px] font-mono ${pinCheck.isValid ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {pinCheck.message}
                  </p>
                  <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pinImmutable}
                      onChange={(e) => setPinImmutable(e.target.checked)}
                      className="w-3.5 h-3.5 accent-emerald-700 rounded cursor-pointer"
                    />
                    <span>Lock as Unresettable 6-Digit Security Code</span>
                  </label>
                </div>

                <div className="pt-1 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsAddingNew(false)}
                    disabled={isSubmitting}
                    className="px-3.5 py-2 bg-white border border-slate-200 text-slate-700 rounded-xl text-xs font-mono font-medium hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={isSubmitting || !passwordCheck.isStrong || !pinCheck.isValid}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white rounded-xl text-xs font-mono font-bold transition-all shadow-xs active:scale-95 cursor-pointer flex items-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[16px]">save</span>
                    <span>{isSubmitting ? 'Creating...' : 'Create Staff Account'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Footer */}
          <div className="bg-white border-t border-slate-200 p-4 px-6 flex items-center justify-between">
            <span className="text-[11px] font-mono text-slate-500">
              Switching accounts requires Password + 6-Digit Security Code
            </span>
            <button
              onClick={onClose}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-mono font-bold cursor-pointer transition-all active:scale-95"
            >
              Done
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
