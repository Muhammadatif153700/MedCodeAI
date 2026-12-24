'use client';

import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { ApiError, request } from '@/services/api';
import { accountBlocked, signIn } from '@/services/auth';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const active = useRef(null);
  const generation = useRef(0);
  const [state, setState] = useState({ user: null, notice: '' });

  const logout = useCallback((notice = '') => {
    generation.current++;
    active.current?.controller.abort();
    active.current = null;
    setState({ user: null, notice });
  }, []);

  const login = useCallback(async credentials => {
    const attempt = ++generation.current;
    const { data } = await signIn(credentials);
    const { data: { user } } = await request('/auth/me', { token: data.token });
    if (attempt !== generation.current) return;
    active.current?.controller.abort();
    active.current = { token: data.token, controller: new AbortController() };
    setState({ user, notice: '' });
  }, []);

  const api = useCallback(async (path, options = {}) => {
    const session = active.current;
    if (!session) throw new ApiError(401, 'SESSION_REQUIRED', 'Sign in to continue.');
    const signal = options.signal
      ? AbortSignal.any([options.signal, session.controller.signal])
      : session.controller.signal;
    try {
      return await request(path, { ...options, signal, token: session.token });
    } catch (error) {
      if (active.current === session && (error.status === 401 || accountBlocked.has(error.code))) {
        logout(error.status === 401 ? 'Your session has ended. Sign in again to continue.' : error.message);
      }
      throw error;
    }
  }, [logout]);

  return <AuthContext.Provider value={{ ...state, login, logout, api }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
