'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/context/auth-context';

export function useApiQuery(path, query) {
  const { api } = useAuth();
  const params = JSON.stringify(query ?? {});
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const key = JSON.stringify([path, params, attempt]);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, { query: JSON.parse(params), signal: controller.signal }).then(
      response => { if (!controller.signal.aborted) setResult({ key, ...response }); },
      error => { if (!controller.signal.aborted) setResult({ key, error }); },
    );
    return () => controller.abort();
  }, [api, path, params, key]);
  const current = result?.key === key ? result : null;
  return { data: current?.data, meta: current?.meta, error: current?.error,
    loading: Boolean(path && !current), reload: () => setAttempt(value => value + 1) };
}
