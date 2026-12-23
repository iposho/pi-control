import React, {useState} from 'react';
import {Loader2} from 'lucide-react';
import {ApiError} from '../api/errors';
import {useAuth} from '../context/AuthContext';

const inputClass =
  'mt-1.5 block min-h-[50px] w-full rounded-[14px] bg-slate-100 px-4 text-[16px] text-slate-900 ' +
  'outline-none ring-0 transition-shadow placeholder:text-slate-400 ' +
  'focus-visible:shadow-[0_0_0_2px_#0D9488] dark:bg-white/[0.06] dark:text-[#EEF2F6] ' +
  'dark:focus-visible:shadow-[0_0_0_2px_#2DD4BF]';

export const LoginScreen: React.FC = () => {
  const {state, signIn, retry} = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reason = state.status === 'signedOut' ? state.reason : 'none';
  const notice =
    reason === 'expired'
      ? 'Сессия истекла. Войдите снова.'
      : reason === 'unreachable'
        ? 'Сервер недоступен. Проверьте соединение.'
        : null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setPassword('');
      setError(
        err instanceof ApiError
          ? err.code === 'OFFLINE'
            ? 'Нет подключения к сети'
            : err.message
          : 'Не удалось войти'
      );
      setPending(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#F2F5F8] px-6 text-[#0F172A] pt-safe pb-safe dark:bg-[#0B0F14] dark:text-[#EEF2F6]">
      <div className="surface-card animate-card-enter w-full max-w-sm rounded-[24px] p-6">
        <img src="/icon.svg" alt="" aria-hidden="true" className="h-12 w-12 rounded-[14px]" />
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-slate-900 dark:text-[#EEF2F6]">
          Вход в Pi Control
        </h1>

        {notice && (
          <div
            role="status"
            className="mt-4 flex items-center justify-between gap-3 rounded-[14px] bg-amber-500/12 px-4 py-3 text-sm text-amber-800 dark:text-amber-300"
          >
            <span>{notice}</span>
            {reason === 'unreachable' && (
              <button
                type="button"
                onClick={retry}
                className="shrink-0 font-semibold underline underline-offset-2"
              >
                Повторить
              </button>
            )}
          </div>
        )}

        <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
            Почта
            <input
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={inputClass}
            />
          </label>

          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
            Пароль
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
            />
          </label>

          {error && (
            <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending || !email.trim() || !password}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#0D9488] px-5 text-[15px] font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-50 dark:bg-[#14B8A6] dark:text-[#071513]"
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            Войти
          </button>
        </form>
      </div>
    </div>
  );
};
