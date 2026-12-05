import { useCallback, useEffect, useRef, useState } from 'react';
import { BackendHealthSnapshot } from '../types/api';
import { fetchBackendHealth } from '../services/api/healthService';

export function useBackendHealth() {
  const [snapshot, setSnapshot] = useState<BackendHealthSnapshot>({
    state: 'loading',
    data: null,
    error: null,
    lastCheckedAt: null
  });

  const abortRef = useRef<AbortController | null>(null);

  const checkHealth = useCallback(async () => {
    if (abortRef.current) {
      abortRef.current.abort();
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setSnapshot(prev => ({
      ...prev,
      state: 'loading',
      error: null
    }));

    try {
      const data = await fetchBackendHealth(controller.signal);
      if (controller.signal.aborted) return;

      setSnapshot({
        state: 'connected',
        data,
        error: null,
        lastCheckedAt: new Date().toLocaleTimeString()
      });
    } catch (err: unknown) {
      if (controller.signal.aborted) return;

      const message =
        err instanceof Error
          ? err.message
          : 'Failed to verify backend service status.';

      setSnapshot({
        state: 'disconnected',
        data: null,
        error: message,
        lastCheckedAt: new Date().toLocaleTimeString()
      });
    }
  }, []);

  useEffect(() => {
    void checkHealth();
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
  }, [checkHealth]);

  return {
    ...snapshot,
    refresh: checkHealth
  };
}
