import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { mobileApp } from '../mobile/platform';
import { AccountRequestError, putSceneProgress, readAccount, type Account, type ProgressPoint } from './account-client';
import { useAccountSavedScenes } from './useAccountSavedScenes';

type AccountState =
  | { status: 'loading' | 'disabled' | 'unavailable' | 'error'; account: null }
  | { status: 'ready'; account: Account | null; phoneSignIn?: boolean; emailSignIn?: boolean };

const AccountContext = createContext<{
  state: AccountState;
  refresh: (signal?: AbortSignal) => Promise<AccountState>;
  saveProgress: (accountId: string, sceneId: string, point: ProgressPoint) => Promise<void>;
  savedScenes: ReturnType<typeof useAccountSavedScenes>;
} | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AccountState>({ status: mobileApp ? 'disabled' : 'loading', account: null });
  const current = useRef(state);
  const revision = useRef(0);
  const writes = useRef(Promise.resolve());
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (mobileApp) return current.current;
    const request = ++revision.current;
    let next: AccountState;
    try { next = { status: 'ready', ...await readAccount(signal) }; }
    catch (cause) {
      next = { status: cause instanceof AccountRequestError && cause.status === 503 ? 'unavailable' : 'error', account: null };
    }
    if (!signal?.aborted && request === revision.current) {
      current.current = next;
      setState(next);
    }
    return next;
  }, []);
  const onSessionChanged = useCallback(() => { void refresh(); }, [refresh]);
  const savedScenes = useAccountSavedScenes(state.account?.id, onSessionChanged);
  useEffect(() => {
    if (mobileApp) return;
    const abort = new AbortController();
    const read = () => { void refresh(abort.signal); };
    read();
    window.addEventListener('focus', read);
    return () => { abort.abort(); window.removeEventListener('focus', read); };
  }, [refresh]);
  const saveProgress = useCallback((accountId: string, sceneId: string, point: ProgressPoint) => {
    const write = writes.current.then(async () => {
      if (current.current.account?.id !== accountId) throw new AccountRequestError(409);
      try { await putSceneProgress(accountId, sceneId, point); }
      catch (cause) {
        if (cause instanceof AccountRequestError && [401, 409].includes(cause.status)) void refresh();
        throw cause;
      }
    });
    writes.current = write.catch(() => {});
    return write;
  }, [refresh]);
  return <AccountContext value={{ state, refresh, saveProgress, savedScenes }}>{children}</AccountContext>;
}

export function useAccount() {
  const state = useContext(AccountContext);
  if (!state) throw new Error('AccountProvider is missing.');
  return state;
}
