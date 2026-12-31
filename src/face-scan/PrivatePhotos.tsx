import { useEffect, useId, useRef, useState } from 'react';
import { Download, LockKeyhole, Upload, X } from 'lucide-react';
import { accountPath } from '../app/routes';
import { characterSheetName } from './expression-sheet';

type Saved = { count: number; uploadedAt: string; revision: string };
type Storage = { accountId: string; saved: Saved | null };
type Action = 'upload' | 'delete' | 'download';
type State = { kind: 'loading' | 'signed-out' | 'error' } | { kind: 'ready'; storage: Storage };

export function PrivatePhotos({ upload, sheet = false }: { upload?: Blob; sheet?: boolean }) {
  const path = '/api/me/face-reference' + (sheet ? '/sheet' : '');
  const noun = sheet ? 'sheet' : 'photos';
  const savedLabel = sheet ? 'Saved character sheet' : 'Saved photos';
  const success = sheet ? 'Character sheet saved' : 'Photos uploaded';
  const titleId = useId();
  const confirmId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [action, setAction] = useState<Action>();
  const [confirm, setConfirm] = useState<'upload' | 'delete'>();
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
    try {
      const response = await fetch(path, { signal: request.signal, redirect: 'error' });
      if (response.status === 401) return setState({ kind: 'signed-out' });
      if (!response.ok) throw new Error();
      const storage: Storage = await response.json();
      if (!request.signal.aborted) {
        setState({ kind: 'ready', storage });
        setUploaded(previous => previous === storage.saved?.revision ? previous : undefined);
      }
    } catch {
      if (!request.signal.aborted) setState({ kind: 'error' });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  async function perform(next: Action) {
    if (pending.current || state.kind !== 'ready') return;
    const request = new AbortController();
    pending.current = request;
    setAction(next);
    setConfirm(undefined);
    setNotice('');
    setError('');
    const downloading = next === 'download';
    const headers = new Headers({ 'X-Parrotbook-Account': state.storage.accountId });
    if (!downloading) headers.set('If-Match', saved?.revision ?? '"empty"');
    if (next === 'upload' && upload) headers.set('Content-Type', upload.type);
    try {
      const response = await fetch(downloading ? path + '/download' : path, {
        method: downloading ? 'GET' : next === 'upload' ? 'PUT' : 'DELETE',
        headers, body: next === 'upload' ? upload : undefined, signal: request.signal, redirect: 'error',
      });
      if (response.status === 401) {
        setState({ kind: 'signed-out' });
        return;
      }
      if (response.status === 409 || response.status === 404) {
        setState({ kind: 'error' });
        setError(`Your saved ${noun} or account changed. Check again before continuing.`);
        return;
      }
      if (response.status === 413) {
        setError(`This ${sheet ? 'sheet' : 'photo set'} is too large to upload. You can still download it from the review screen.`);
        return;
      }
      if (!response.ok) throw new Error();
      if (downloading) {
        const blob = await response.blob();
        if (request.signal.aborted) return;
        const href = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = href;
        link.download = sheet ? characterSheetName : 'face-references.zip';
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(href), 30000);
      } else {
        const storage: Storage = await response.json();
        if (request.signal.aborted) return;
        setState({ kind: 'ready', storage });
        setUploaded(next === 'upload' ? storage.saved?.revision : undefined);
        setNotice(next === 'upload' ? success : `Saved ${noun} deleted`);
      }
    } catch {
      if (!request.signal.aborted) {
        setError(next === 'upload' ? 'Upload didn’t finish. Try again.' :
          next === 'delete' ? `Couldn’t delete your saved ${noun}. Try again.` : `Couldn’t download your saved ${noun}. Try again.`);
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
    }}>{upload && !uploaded ? <><Upload size={19} aria-hidden="true" /> {sheet ? 'Save sheet privately' : 'Upload photos'}</> :
      <><LockKeyhole size={16} aria-hidden="true" /> {uploaded ? success : savedLabel}</>}
    </button>
    <dialog ref={dialog} className="scan-dialog storage-dialog" aria-labelledby={titleId} onClose={() => {
      pending.current?.abort();
      pending.current = null;
      setAction(undefined);
      opener.current?.focus();
    }}>
      <button className="icon-button dialog-close" aria-label={`Close saved ${noun}`} onClick={() => dialog.current?.close()}><X size={21} aria-hidden="true" /></button>
      <h2 id={titleId}>{sheet ? 'Private character sheet' : 'Private photos'}</h2>
      {state.kind === 'loading' && <p role="status">Checking your Parrotbook account…</p>}
      {state.kind === 'signed-out' && <>
        <p>Sign in to save and access {sheet ? 'your sheet' : 'photos'} from your Parrotbook account. Come back to this tab when you’re signed in.</p>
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
        <p>{saved
          ? `${sheet ? 'Sheet' : `${saved.count} photos`} saved on ${new Date(saved.uploadedAt).toLocaleDateString()}.`
          : upload ? (sheet ? 'Save this PNG to your Parrotbook account.' : 'Save a ZIP of this scan to your Parrotbook account.')
            : sheet ? 'You haven’t saved a character sheet yet.' : 'You haven’t uploaded any photos yet.'}</p>
        <div className="storage-actions">
          {confirm ? <>
            <p id={confirmId}>{confirm === 'upload'
              ? `Replace your previously saved ${noun} with this ${sheet ? 'sheet' : 'scan'}?`
              : `Delete the ${noun} saved to your Parrotbook account?`}</p>
            <button className="scan-button primary" autoFocus aria-describedby={confirmId} onClick={() => void perform(confirm)}>
              {confirm === 'upload' ? `Replace saved ${noun}` : `Delete saved ${noun}`}
            </button>
            <button className="scan-button secondary" onClick={() => setConfirm(undefined)}>Cancel</button>
          </> : <>
            {upload && !uploaded && <button className="scan-button primary" disabled={!!action} onClick={() => {
              if (saved) setConfirm('upload');
              else void perform('upload');
            }}><Upload size={18} aria-hidden="true" /> {saved ? `Replace ${noun}` : 'Save to Parrotbook'}</button>}
            {saved && <>
              <button className="scan-button secondary" disabled={!!action} onClick={() => void perform('download')}>
                <Download size={18} aria-hidden="true" /> Download saved {noun}
              </button>
              <button className="scan-button quiet" disabled={!!action} onClick={() => setConfirm('delete')}>Delete saved {noun}</button>
            </>}
          </>}
        </div>
      </>}
      {(action || notice) && <p className="storage-message" role="status">{action === 'upload' ? (sheet ? 'Saving sheet…' : 'Uploading photos…') :
        action === 'delete' ? `Deleting ${noun}…` : action === 'download' ? 'Preparing your download…' : notice}</p>}
      {error && <p className="storage-message" role="alert">{error}</p>}
    </dialog>
  </>;
}
