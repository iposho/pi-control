import {disablePush} from '../api/push';
import React, {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import {ApiError} from '../api/errors';
import {sessionApi} from '../api/http';
import type {SessionUser} from '../api/http';

type AuthState =
  | {status: 'loading'}
  | {status: 'signedOut'; reason: 'none' | 'expired' | 'unreachable'}
  | {status: 'signedIn'; user: SessionUser};

interface AuthContextValue {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Сервер отверг сессию: показать экран входа. */
  expire: () => void;
  retry: () => void;
}

// Запоминаются только почта и роль — чтобы без сети открыть последние сохранённые данные.
// Токены в хранилище браузера не попадают.
const REMEMBERED_USER_KEY = 'pi_control_user_v1';

function readRememberedUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem(REMEMBERED_USER_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<SessionUser>) : null;
    if (
      parsed &&
      typeof parsed.id === 'string' &&
      typeof parsed.email === 'string' &&
      (parsed.role === 'superuser' || parsed.role === 'admin')
    ) {
      return {id: parsed.id, email: parsed.email, role: parsed.role};
    }
  } catch {
    // Хранилище недоступно или повреждено.
  }
  return null;
}

function rememberUser(user: SessionUser | null): void {
  try {
    if (user) localStorage.setItem(REMEMBERED_USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(REMEMBERED_USER_KEY);
  } catch {
    // Хранилище недоступно.
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{children: React.ReactNode; onSignedOut?: () => void}> = ({
  children,
  onSignedOut,
}) => {
  const [state, setState] = useState<AuthState>({status: 'loading'});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({status: 'loading'});
    sessionApi
      .me()
      .then((user) => {
        if (cancelled) return;
        rememberUser(user);
        setState({status: 'signedIn', user});
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const code = error instanceof ApiError ? error.code : 'NETWORK';
        if (code === 'UNAUTHORIZED' || code === 'FORBIDDEN') {
          rememberUser(null);
          onSignedOut?.();
          setState({status: 'signedOut', reason: 'none'});
          return;
        }
        // Сервер недоступен: тому, кто уже входил на этом устройстве,
        // показываем последние сохранённые данные; сервер всё равно проверит сессию.
        const remembered = readRememberedUser();
        setState(
          remembered
            ? {status: 'signedIn', user: remembered}
            : {status: 'signedOut', reason: 'unreachable'}
        );
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const signIn = useCallback(async (email: string, password: string) => {
    const user = await sessionApi.login(email, password);
    rememberUser(user);
    setState({status: 'signedIn', user});
  }, []);

  const signOut = useCallback(async () => {
    try {
      // Вышедшему человеку уведомления на это устройство больше не приходят.
      await disablePush().catch(() => {});
      await sessionApi.logout();
    } finally {
      rememberUser(null);
      onSignedOut?.();
      setState({status: 'signedOut', reason: 'none'});
    }
  }, [onSignedOut]);

  const expire = useCallback(() => {
    rememberUser(null);
    onSignedOut?.();
    setState({status: 'signedOut', reason: 'expired'});
  }, [onSignedOut]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const value = useMemo(
    () => ({state, signIn, signOut, expire, retry}),
    [state, signIn, signOut, expire, retry]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth вызван вне AuthProvider');
  return value;
}
