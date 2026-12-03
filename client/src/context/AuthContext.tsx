import axios from 'axios';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, TOKEN_KEY } from '../api/client';
import { UnregisteredUser } from '../domain/unregisteredUser';
import type { ApiSuccess, AuthUser } from '../types';

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  guest: UnregisteredUser;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, userName: string) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/** Retries of the session check after network or server errors: about 22 s in total before giving up. */
const RESTORE_RETRIES = 4;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [guest] = useState(() => new UnregisteredUser());

  async function refresh() {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setUser(null);
      return;
    }
    const response = await api.get<ApiSuccess<AuthUser>>('/api/auth/me');
    setUser(response.data.data);
  }

  useEffect(() => {
    let cancelled = false;
    /**
     * Only the server saying the token is no good (401/403) signs the user out. A network blip or a server restart keeps
     * the token and retries with backoff, so a brief outage does not throw everyone back to the sign-in page.
     */
    async function restore(attempt: number): Promise<void> {
      try {
        await refresh();
      } catch (error) {
        if (cancelled) return;
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        if (status === 401 || status === 403) {
          localStorage.removeItem(TOKEN_KEY);
          setUser(null);
          return;
        }
        if (attempt >= RESTORE_RETRIES) {
          setUser(null);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500 * 2 ** attempt));
        if (!cancelled) await restore(attempt + 1);
      }
    }
    void restore(0).finally(() => {
      if (!cancelled) setLoading(false);
    });
    const onUnauthorized = () => setUser(null);
    window.addEventListener('koloda:unauthorized', onUnauthorized);
    return () => {
      cancelled = true;
      window.removeEventListener('koloda:unauthorized', onUnauthorized);
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      guest,
      login: async (email, password) => {
        const response = await api.post<ApiSuccess<{ token: string; user: AuthUser }>>('/api/auth/login', { email, password });
        localStorage.setItem(TOKEN_KEY, response.data.data.token);
        setUser(response.data.data.user);
      },
      register: async (email, password, userName) => {
        const response = await api.post<ApiSuccess<{ token: string; user: AuthUser }>>('/api/auth/register', {
          email,
          password,
          userName,
        });
        guest.convertToRegistered();
        localStorage.setItem(TOKEN_KEY, response.data.data.token);
        setUser(response.data.data.user);
      },
      logout: () => {
        localStorage.removeItem(TOKEN_KEY);
        setUser(null);
      },
      refresh,
    }),
    [user, loading, guest],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
