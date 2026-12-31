import { useEffect, useId, useRef, useState } from 'react';
import { Download, LockKeyhole, Upload, X } from 'lucide-react';
import { accountPath } from '../app/routes';
import { characterSheetName } from './expression-sheet';
import { scanArchiveName } from './references';

const path = '/api/me/face-reference';
type Saved = { count: number; uploadedAt: string; revision: string; includesSheet: boolean };
type Storage = { accountId: string; saved: Saved | null };
type Item = 'scan' | 'earlierSheet';
type Action = 'upload' | 'delete' | 'download';
type State = { kind: 'loading' | 'signed-out' | 'error' } | { kind: 'ready'; storage: Storage; earlierSheet: Saved | null };
type Confirmation = { action: 'upload' | 'delete'; item: Item };

export function PrivateScan({ upload }: { upload?: Blob }) {
  const titleId = useId();
  const confirmId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [action, setAction] = useState<Action>();
  const [confirm, setConfirm] = useState<Confirmation>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [uploaded, setUploaded] = useState<string>();
  const saved = state.kind === 'ready' ? state.storage.saved : null;

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { setUploaded(undefined); }, [upload]);

  async function check() {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setState({ kind: 'loading' });
    setConfirm(undefined);
    setNotice('');
    setError('');
    const options = { signal: request.signal, redirect: 'error' } as const;
    try {
      const [response, previous] = await Promise.all([
        fetch(path, options),
        fetch(path + '/sheet', options).then(async response => response.ok ? await response.json() as Storage : null).catch(() => null),
      ]);
      if (response.status === 401) return setState({ kind: 'signed-out' });
      if (!response.ok) throw new Error();
      const storage: Storage = await response.json();
      if (!request.signal.aborted) {
        setState({ kind: 'ready', storage, earlierSheet: previous?.accountId === storage.accountId ? previous.saved : null });
        setUploaded(current => current === storage.saved?.revision ? current : undefined);
      }
    } catch {
      if (!request.signal.aborted) setState({ kind: 'error' });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  async function perform(next: Action, item: Item = 'scan') {
    if (pending.current || state.kind !== 'ready') return;
    const request = new AbortController();
    pending.current = request;
    setAction(next);
    setConfirm(undefined);
    setNotice('');
    setError('');
    const earlier = item === 'earlierSheet';
    const downloading = next === 'download';
    const reference = earlier ? state.earlierSheet : state.storage.saved;
    const endpoint = path + (earlier ? '/sheet' : '') + (downloading ? '/download' : '');
    const headers = new Headers({ 'X-Parrotbook-Account': state.storage.accountId });
    if (!downloading) headers.set('If-Match', reference?.revision ?? '"empty"');
    if (next === 'upload' && upload) headers.set('Content-Type', upload.type);
    try {
      const response = await fetch(endpoint, {
        method: downloading ? 'GET' : next === 'upload' ? 'PUT' : 'DELETE',
        headers, body: next === 'upload' ? upload : undefined, signal: request.signal, redirect: 'error',
      });
      if (response.status === 401) {
        setState({ kind: 'signed-out' });
        return;
      }
      if (response.status === 409 || response.status === 404) {
        setState({ kind: 'error' });
        setError('Your saved files or account changed. Check again before continuing.');
        return;
      }
      if (response.status === 413) {
        setError('This scan is too large to save privately. You can download the full scan from the review screen.');
        return;
      }
      if (!response.ok) throw new Error();
      if (downloading) {
        const blob = await response.blob();
        if (request.signal.aborted) return;
        const href = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = href;
        link.download = earlier ? characterSheetName : scanArchiveName;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(href), 30000);
      } else {
        const storage: Storage = await response.json();
        if (request.signal.aborted) return;
        setState(earlier ? { ...state, earlierSheet: storage.saved } : { ...state, storage });
        if (!earlier) setUploaded(next === 'upload' ? storage.saved?.revision : undefined);
        setNotice(next === 'upload' ? 'Face scan saved' : earlier ? 'Earlier sheet deleted' : 'Saved scan deleted');
      }
    } catch {
      if (!request.signal.aborted) {
        setError(next === 'upload' ? 'Upload didn’t finish. Try again.' :
          next === 'delete' ? 'Couldn’t delete the saved file. Try again.' : 'Couldn’t download the saved file. Try again.');
      }
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setAction(undefined);
      }
    }
  }

  return <>
    <button ref={opener} className={`scan-button ${upload ? 'primary' : 'quiet'}`} onClick={() => {
      dialog.current?.showModal();
      void check();
    }}>{upload && !uploaded ? <><Upload size={19} aria-hidden="true" /> Save scan privately</> :
      <><LockKeyhole size={16} aria-hidden="true" /> {uploaded ? 'Face scan saved' : 'Saved scan'}</>}
    </button>
    <dialog ref={dialog} className="scan-dialog storage-dialog" aria-labelledby={titleId} onClose={() => {
      pending.current?.abort();
      pending.current = null;
      setAction(undefined);
      opener.current?.focus();
    }}>
      <button className="icon-button dialog-close" aria-label="Close saved scan" onClick={() => dialog.current?.close()}><X size={21} aria-hidden="true" /></button>
      <h2 id={titleId}>Private face scan</h2>
      {state.kind === 'loading' && <p role="status">Checking your Parrotbook account…</p>}
      {state.kind === 'signed-out' && <>
        <p>Sign in to save your scan to your Parrotbook account. Come back to this tab when you’re signed in.</p>
        <div className="storage-actions">
          <a className="scan-button primary" href={accountPath('en')} target="_blank" rel="noopener noreferrer">Sign in to Parrotbook <span>(new tab)</span></a>
          <button className="scan-button secondary" onClick={() => void check()}>I’m signed in</button>
        </div>
      </>}
      {state.kind === 'error' && <>
        {!error && <p role="status">Private storage is unavailable right now.</p>}
        <div className="storage-actions"><button className="scan-button secondary" onClick={() => void check()}>Check again</button></div>
      </>}
      {state.kind === 'ready' && <>
        {upload && !uploaded ? <p>Save your character sheet and all captured angles together in one ZIP.</p> :
          saved ? <p>{saved.includesSheet ? 'Character sheet and ' : ''}{saved.count} angle photos saved on {new Date(saved.uploadedAt).toLocaleDateString()}.</p> :
          !state.earlierSheet && <p>You haven’t saved a face scan yet.</p>}
        <div className="storage-actions">
          {confirm ? <>
            <p id={confirmId}>{confirm.action === 'upload' ? 'Replace your previously saved scan with this one?' :
              confirm.item === 'scan' ? 'Delete the scan saved to your Parrotbook account?' : 'Delete your earlier standalone character sheet?'}</p>
            <button className="scan-button primary" autoFocus aria-describedby={confirmId}
              onClick={() => void perform(confirm.action, confirm.item)}>
              {confirm.action === 'upload' ? 'Replace saved scan' : confirm.item === 'scan' ? 'Delete saved scan' : 'Delete earlier sheet'}
            </button>
            <button className="scan-button secondary" onClick={() => setConfirm(undefined)}>Cancel</button>
          </> : <>
            {upload && !uploaded && <button className="scan-button primary" disabled={!!action} onClick={() => {
              if (saved) setConfirm({ action: 'upload', item: 'scan' });
              else void perform('upload');
            }}><Upload size={18} aria-hidden="true" /> {saved ? 'Replace scan' : 'Save to Parrotbook'}</button>}
            {saved && <>
              <button className="scan-button secondary" disabled={!!action} onClick={() => void perform('download')}>
                <Download size={18} aria-hidden="true" /> Download saved scan
              </button>
              <button className="scan-button quiet" disabled={!!action} onClick={() => setConfirm({ action: 'delete', item: 'scan' })}>Delete saved scan</button>
            </>}
            {state.earlierSheet && <>
              <button className="scan-button secondary" disabled={!!action} onClick={() => void perform('download', 'earlierSheet')}>
                <Download size={18} aria-hidden="true" /> Download earlier sheet
              </button>
              <button className="scan-button quiet" disabled={!!action} onClick={() => setConfirm({ action: 'delete', item: 'earlierSheet' })}>Delete earlier sheet</button>
            </>}
          </>}
        </div>
      </>}
      {(action || notice) && <p className="storage-message" role="status">{action === 'upload' ? 'Saving scan…' :
        action === 'delete' ? 'Deleting saved file…' : action === 'download' ? 'Preparing your download…' : notice}</p>}
      {error && <p className="storage-message" role="alert">{error}</p>}
    </dialog>
  </>;
}
