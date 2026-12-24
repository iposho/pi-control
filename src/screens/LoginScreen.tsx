import React, {useState} from 'react';
import {Logo} from '../components/Logo';
import {Loader2} from 'lucide-react';
import {ApiError} from '../api/errors';
import {useAuth} from '../context/AuthContext';

const inputClass =
  'mt-1.5 block min-h-[50px] w-full px-3.5 text-[17px] text-ink outline-none';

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
    <div className="flex min-h-dvh flex-col justify-center bg-paper px-6 text-ink pt-safe pb-safe">
      <div className="mx-auto w-full max-w-sm py-5">
        {/* Когда открыта клавиатура, место нужнее полям и кнопке. */}
        <Logo className="mb-5 h-20 w-auto [@media(max-height:560px)]:hidden" />
        <h1 className="screen-title">Pi Control</h1>
        <p className="mt-2 text-base text-mute">Пульт домашнего сервера. Войдите, чтобы продолжить.</p>

        {notice && (
          <p role="status" className="mt-5 bg-accent px-3.5 py-2.5 text-sm text-on-accent">
            {notice}{' '}
            {reason === 'unreachable' && (
              <button type="button" onClick={retry} className="underline decoration-dashed underline-offset-4">
                Повторить
              </button>
            )}
          </p>
        )}

        <form onSubmit={submit} className="mt-7 space-y-5" noValidate>
          <label className="block text-sm text-ink">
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

          <label className="block text-sm text-ink">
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
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending || !email.trim() || !password}
            className="flex min-h-[50px] items-center justify-center gap-2 bg-accent px-8 text-[17px] font-medium text-on-accent disabled:opacity-45"
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            Войти
          </button>
        </form>
      </div>
    </div>
  );
};
