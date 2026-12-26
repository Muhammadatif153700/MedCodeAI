'use client';

import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { ApiError, request } from '@/services/api';
import { accountBlocked, signIn } from '@/services/auth';
import { sessionCleared } from '@/store/session';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const dispatch = useDispatch();
  const active = useRef(null);
  const generation = useRef(0);
  const [state, setState] = useState({ user: null, notice: '' });

  const logout = useCallback((notice = '') => {
    generation.current++;
    active.current?.controller.abort();
    active.current = null;
    // Clear every Redux slice holding user-specific workflow state.
    dispatch(sessionCleared());
    setState({ user: null, notice });
  }, [dispatch]);

  const signOut = useCallback(async () => {
    const token = active.current?.token;
    logout();
    if (!token) return;
    const attempt = generation.current;
    // This request runs independently of the session requests just cancelled.
    try {
      await request('/auth/logout', { method: 'POST', token });
    } catch {
      if (attempt === generation.current) {
        setState({ user: null, notice: 'Signed out. The server did not confirm the audit entry.' });
      }
    }
  }, [logout]);

  const login = useCallback(async credentials => {
    const attempt = ++generation.current;
    const { data } = await signIn(credentials);
    const { data: { user } } = await request('/auth/me', { token: data.token });
    if (attempt !== generation.current) return;
    active.current?.controller.abort();
    // A new sign-in always starts from a clean workflow state so nothing from
    // a previous session (or previous role) leaks into the next one.
    dispatch(sessionCleared());
    active.current = { token: data.token, controller: new AbortController() };
    setState({ user, notice: '' });
  }, [dispatch]);

  const api = useCallback(async (path, options = {}) => {
    const session = active.current;
    if (!session) throw new ApiError(401, 'SESSION_REQUIRED', 'Sign in to continue.');
    const signal = options.signal
      ? AbortSignal.any([options.signal, session.controller.signal])
      : session.controller.signal;
    try {
      const result = await request(path, { ...options, signal, token: session.token });
      if (active.current === session && path === '/profile' && options.method === 'PATCH') {
        const { name, email } = result.data.user;
        setState(previous => ({ ...previous, user: { ...previous.user, name, email } }));
      }
      return result;
    } catch (error) {
      const badPassword = path === '/profile/password' && error.code === 'INVALID_CURRENT_PASSWORD';
      if (active.current === session && ((error.status === 401 && !badPassword) || accountBlocked.has(error.code))) {
        logout(error.status === 401 ? 'Your session has ended. Sign in again to continue.' : error.message);
      }
      throw error;
    }
  }, [logout]);

  return <AuthContext.Provider value={{ ...state, login, logout, signOut, api }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
