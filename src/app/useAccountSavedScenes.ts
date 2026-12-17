import { useEffect, useState } from 'react';
import type { LoadState } from '../load-state';
import { AccountRequestError, putSavedScene, readSavedScenes } from './account-client';

export function useAccountSavedScenes(accountId: string | undefined, onSessionChanged: () => void) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ accountId: string; data: LoadState<string[]> }>();
  useEffect(() => {
    if (!accountId) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    setResult({ accountId, data: { status: 'loading' } });
    void readSavedScenes(accountId, controller.signal).then(sceneIds => {
      if (!controller.signal.aborted) setResult({ accountId, data: { status: 'ready', value: sceneIds } });
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof AccountRequestError && [401, 409].includes(error.status)) onSessionChanged();
      setResult({ accountId, data: { status: 'error', error: 'account.savedLoadFailed' } });
    });
    return () => controller.abort();
  }, [accountId, attempt, onSessionChanged]);

  return {
    data: result?.accountId === accountId ? result?.data : undefined,
    reload: () => setAttempt(value => value + 1),
    async update(sceneId: string, saved: boolean) {
      if (!accountId) return;
      try {
        await putSavedScene(accountId, sceneId, saved);
      } catch (error) {
        if (error instanceof AccountRequestError && [401, 409].includes(error.status)) onSessionChanged();
        throw error;
      }
      setResult(previous => {
        if (previous?.accountId !== accountId || previous.data.status !== 'ready') return previous;
        const remaining = previous.data.value.filter(id => id !== sceneId);
        return { accountId, data: { status: 'ready', value: saved ? [sceneId, ...remaining] : remaining } };
      });
    },
  };
}
