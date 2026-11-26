import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Database,
  Loader2,
  LogIn,
  Settings,
  Sparkles,
  UserPlus,
  Wallet,
} from 'lucide-react';
import {
  apiLogin,
  apiRegister,
  getApiUrl,
  isDemoMode,
  setApiUrl,
  setDemoMode,
} from '../lib/api';
import { LoginInputSchema, RegisterInputSchema, type User } from '../types/schemas';

interface AuthScreenProps {
  /** Callback invoked once authentication succeeds. */
  onAuthenticated: (user: User) => void;
  /** Optional GroupID from a `?join=<GroupID>` invite link. */
  pendingJoinGroupId?: string | null;
}

/**
 * Mobile-first Authentication screen with a toggle between Login and Create Account
 * (no invite code required). Includes an expandable Apps Script Web App URL configuration
 * panel and a one-tap Local Demo Mode option for immediate offline testing.
 *
 * @param props - Component props containing `onAuthenticated` and optional `pendingJoinGroupId`.
 * @returns Rendered authentication view.
 */
export function AuthScreen({ onAuthenticated, pendingJoinGroupId }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [apiUrlInput, setApiUrlInput] = useState(() => getApiUrl());
  const [demoActive, setDemoActive] = useState(() => isDemoMode());
  const [showBackendConfig, setShowBackendConfig] = useState(() => !getApiUrl() && !isDemoMode());
  const [configSavedNotice, setConfigSavedNotice] = useState(false);

  /**
   * Saves the Apps Script Web App URL into localStorage.
   */
  const handleSaveApiUrl = () => {
    setApiUrl(apiUrlInput);
    setDemoActive(false);
    setConfigSavedNotice(true);
    setError(null);
    setTimeout(() => setConfigSavedNotice(false), 2500);
  };

  /**
   * Activates Local Demo Mode and signs in as the sample user (`aarav`).
   */
  const handleStartDemo = async () => {
    setDemoMode(true);
    setDemoActive(true);
    setError(null);
    setLoading(true);
    try {
      const user = await apiLogin({ username: 'aarav', password: 'demo123' });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start demo mode.');
    } finally {
      setLoading(false);
    }
  };

  /**
   * Validates credentials with Zod and executes login or registration against the backend.
   */
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!getApiUrl() && !isDemoMode()) {
      setShowBackendConfig(true);
      setError('Paste your Google Apps Script Web App URL below, or tap "Try Demo Mode".');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'register') {
        const parsed = RegisterInputSchema.safeParse({ displayName, username, password });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? 'Invalid registration details.');
          return;
        }
        const user = await apiRegister(parsed.data);
        onAuthenticated(user);
      } else {
        const parsed = LoginInputSchema.safeParse({ username, password });
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? 'Invalid login details.');
          return;
        }
        const user = await apiLogin(parsed.data);
        onAuthenticated(user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col justify-center bg-gradient-to-b from-teal-700 via-teal-800 to-slate-900 px-4 py-8">
      <div className="mx-auto w-full max-w-md space-y-5">
        {/* Brand Header */}
        <div className="text-center text-white space-y-2">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15 backdrop-blur-md shadow-lg ring-1 ring-white/25">
            <Wallet className="h-7 w-7 text-teal-200" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">SplitClone</h1>
          <p className="text-sm text-teal-100/90">
            Exact paise-level bill splitting powered by Google Sheets
          </p>
        </div>

        {/* Auth Card */}
        <div className="rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-slate-900/5">
          {pendingJoinGroupId && (
            <div className="mb-4 rounded-2xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-semibold text-teal-900">
              You&apos;ve been invited to join a group! Log in or create an account to join automatically.
            </div>
          )}
          {/* Mode Toggle */}
          <div className="grid grid-cols-2 rounded-2xl bg-slate-100 p-1 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold transition ${
                mode === 'login'
                  ? 'bg-white text-teal-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LogIn className="h-4 w-4" />
              Log In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-semibold transition ${
                mode === 'register'
                  ? 'bg-white text-teal-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="h-4 w-4" />
              Create Account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label
                  htmlFor="displayName"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5"
                >
                  Full Name
                </label>
                <input
                  id="displayName"
                  type="text"
                  required
                  autoComplete="name"
                  placeholder="e.g., Aarav Sharma"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 outline-none transition focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-500/20"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="username"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5"
              >
                Username
              </label>
              <input
                id="username"
                type="text"
                required
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="username"
                placeholder="e.g., aarav"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 outline-none transition focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-500/20"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5"
              >
                Password
              </label>
              <input
                id="password"
                type="password"
                required
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 outline-none transition focus:border-teal-600 focus:bg-white focus:ring-2 focus:ring-teal-500/20"
              />
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-teal-700 py-3.5 text-sm font-semibold text-white shadow-md shadow-teal-900/15 transition hover:bg-teal-800 active:scale-[0.99] disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {mode === 'register' ? 'Creating account...' : 'Signing in...'}
                </>
              ) : mode === 'register' ? (
                'Create Account'
              ) : (
                'Sign In'
              )}
            </button>
          </form>

          {/* Backend Connection Toggle */}
          <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => setShowBackendConfig((prev) => !prev)}
                className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-teal-700"
              >
                <Settings className="h-3.5 w-3.5" />
                {showBackendConfig ? 'Hide Backend Setup' : 'Google Apps Script Setup'}
              </button>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                  demoActive
                    ? 'bg-amber-100 text-amber-800'
                    : getApiUrl()
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                <Database className="h-3 w-3" />
                {demoActive ? 'Demo Mode' : getApiUrl() ? 'Sheets Connected' : 'Not Connected'}
              </span>
            </div>

            {showBackendConfig && (
              <div className="rounded-2xl bg-slate-50 p-3.5 space-y-2.5 border border-slate-200">
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Apps Script Web App URL
                </label>
                <input
                  type="url"
                  placeholder="https://script.google.com/macros/s/.../exec"
                  value={apiUrlInput}
                  onChange={(e) => setApiUrlInput(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-teal-600"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleSaveApiUrl}
                    className="flex-1 rounded-xl bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Save URL
                  </button>
                  <button
                    type="button"
                    onClick={handleStartDemo}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-teal-50 border border-teal-200 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Try Demo Mode
                  </button>
                </div>
                {configSavedNotice && (
                  <p className="flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Backend URL saved!
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
