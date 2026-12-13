import { useRef, useState } from 'react';
import { useAccount } from './AccountProvider';
import type { ProgressPoint } from './account-client';

type Sync = { accountId: string; point: ProgressPoint; status: 'saving' | 'saved' | 'error' };

export function usePracticeProgress(sceneId: string) {
  const { state, saveProgress } = useAccount();
  const accountId = state.account?.id;
  const attemptOwner = useRef<string | null | undefined>(state.status === 'ready' ? accountId ?? null : undefined);
  const [last, setLast] = useState<Sync>();
  const latest = useRef<Sync>(undefined);
  function save(point: ProgressPoint, retry = false) {
    if (!accountId || (attemptOwner.current !== undefined && attemptOwner.current !== accountId)) return;
    attemptOwner.current = accountId;
    const previous = latest.current;
    if (!retry && previous?.accountId === accountId && previous.status !== 'error' &&
        previous.point.roleId === point.roleId && previous.point.lineId === point.lineId &&
        previous.point.completed === point.completed) return;
    const pending: Sync = { accountId, point, status: 'saving' };
    latest.current = pending;
    setLast(pending);
    function done(status: 'saved' | 'error') {
      if (latest.current !== pending) return;
      latest.current = { ...pending, status };
      setLast(latest.current);
    }
    void saveProgress(accountId, sceneId, point).then(() => done('saved'), () => done('error'));
  }
  const active = last?.accountId === accountId ? last : undefined;
  return {
    enabled: !!accountId, save, status: active?.status,
    retry: () => { if (active) save(active.point, true); },
    reset() {
      attemptOwner.current = state.status === 'ready' ? accountId ?? null : undefined;
      latest.current = undefined;
      setLast(undefined);
    },
  };
}
