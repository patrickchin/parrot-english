import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, FileVideo, Pause, Play, Plus, Trash2, Upload } from 'lucide-react';
import { Button, buttonVariants } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog';
import { useLanguage } from '../i18n';
import { ownerPacksPath, packPath } from '../app/routes';
import { useSceneNavigation } from '../app/useSceneNavigation';
import { useContent } from '../app/ContentProvider';
import { useAccount } from '../app/AccountProvider';
import type { Account } from '../app/account-client';
import { Player } from '../app/Player';
import { OwnerUploadError, uploadPack, type PublishedUpload, type UploadJob } from '../owner-upload';
import { clamp, clipLimit, clock, id, lineBounds, loadSample, makeStudioPack, minimumWindow, newDraft,
  roundTime, studioError, validSource, type Draft, type StudioPack } from './scene-draft';
import { deleteDraft, readDraft, rememberPublished, saveDraft } from './draft-store';
import { Timeline } from './Timeline';
import './creator.css';

type Step = 'source' | 'edit' | 'preview';
type Edge = 'start' | 'end';
type Status = 'restoring' | 'opening' | 'saving' | 'preparing' | 'uploading' | 'publishing';
const steps: Step[] = ['source', 'edit', 'preview'];
const noop = () => {};

function useObjectUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) { setUrl(undefined); return; }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

export default function Creator({ account }: { account: Account }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const { refresh } = useAccount();
  const { reload } = useContent();
  const navigation = useSceneNavigation();
  const [step, setStep] = useState<Step>('source');
  const [draft, setDraft] = useState<Draft>();
  const [file, setFile] = useState<Blob>();
  const [prepared, setPrepared] = useState<StudioPack>();
  const [published, setPublished] = useState<PublishedUpload>();
  const [confirmUpload, setConfirmUpload] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState<false | 'file' | 'sample' | 'discard'>(false);
  const [status, setStatus] = useState<Status | undefined>('restoring');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState<readonly [number, number]>();
  const [peaks, setPeaks] = useState<Float32Array>();
  const [activeId, setActiveId] = useState<string>();
  const video = useRef<HTMLVideoElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const task = useRef<AbortController | undefined>(undefined);
  const uploadJob = useRef<UploadJob | undefined>(undefined);
  const stopAt = useRef(0);
  const focusSpeaker = useRef<string | undefined>(undefined);
  const sourceUrl = useObjectUrl(file);
  const previewVideo = useObjectUrl(prepared?.video);
  const previewPoster = useObjectUrl(prepared?.poster);
  const back = useCallback(() => { setStep(published ? 'source' : 'edit'); setError(''); }, [published]);
  const busy = !!status;
  const publishing = status === 'uploading' || status === 'publishing';
  useEffect(() => { navigation.protect(publishing || dirty); return () => navigation.protect(false); }, [dirty, publishing, navigation.protect]);
  const spanStart = zoom?.[0] ?? 0;
  const spanEnd = zoom?.[1] ?? draft?.duration ?? 0;

  useEffect(() => {
    let active = true;
    void readDraft(account.id).then(result => {
      if (!active || !result) return;
      setDraft(result.draft); setFile(result.file); setSaved(true);
      setPublished(result.published); setStep(result.published ? 'source' : 'edit');
    }).catch(() => { if (active) setError('creator.storageError'); })
      .finally(() => { if (active) setStatus(undefined); });
    return () => { active = false; task.current?.abort(); };
  }, [account.id]);
  const waveStart = draft?.start;
  const waveEnd = draft?.end;
  useEffect(() => {
    setPeaks(undefined);
    if (!file || waveStart === undefined || waveEnd === undefined || step !== 'edit') return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void import('./scene-media').then(media => media.waveform(file, waveStart, waveEnd, abort.signal))
        .then(value => { if (!abort.signal.aborted) setPeaks(value); }).catch(noop);
    }, 140);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [file, step, waveStart, waveEnd]);
  useEffect(() => {
    if (!playing || step !== 'edit') return;
    let frame: number;
    const run = () => {
      const element = video.current;
      if (!element || element.paused) return;
      setPosition(element.currentTime);
      if (element.currentTime >= stopAt.current) {
        element.pause(); element.currentTime = stopAt.current; setPosition(stopAt.current);
      } else frame = requestAnimationFrame(run);
    };
    frame = requestAnimationFrame(run);
    return () => cancelAnimationFrame(frame);
  }, [playing, step]);

  async function open(source: Blob | 'sample', filename: string) {
    if (task.current || busy) return;
    const abort = new AbortController(); task.current = abort;
    setStatus('opening'); setError('');
    try {
      const media = await import('./scene-media');
      const blob = source === 'sample' ? await loadSample(abort.signal) : source;
      const duration = await media.videoDuration(blob, abort.signal);
      if (abort.signal.aborted) return;
      setDirty(true); setDraft(newDraft(filename, duration, source === 'sample')); setFile(blob); setStep('edit');
      setPrepared(undefined); setPublished(undefined); setPosition(0); setPlaying(false); setZoom(undefined);
      setActiveId(undefined); setSavedMessage(''); uploadJob.current = undefined;
    } catch (cause) {
      if (!abort.signal.aborted) report(cause, 'creator.mediaError');
    } finally { finish(abort); }
  }

  function report(cause: unknown, fallback: string) {
    if (cause instanceof OwnerUploadError && cause.code === 'unauthorized') {
      setError('owner.errors.unauthorized'); void refresh(); return;
    }
    const key = cause instanceof Error ? cause.message : '';
    setError(key.startsWith('creator.') ? key : fallback);
  }

  function finish(abort: AbortController) {
    if (task.current === abort) { task.current = undefined; setStatus(undefined); }
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.files?.[0]; event.target.value = '';
    if (!next) return;
    if (!validSource(next)) { setError('errors.invalidVideoFile'); return; }
    void open(next, next.name);
  }

  function update(next: Partial<Draft>) {
    if (busy || !draft) return;
    setDirty(true); setDraft({ ...draft, ...next }); setPrepared(undefined); setPublished(undefined);
    setSavedMessage(''); setError(''); uploadJob.current = undefined;
  }

  function seek(value: number) {
    if (!video.current || !draft) return;
    const time = clamp(value, 0, draft.duration);
    video.current.pause(); video.current.currentTime = time; setPosition(time);
  }

  function play(start: number, end: number) {
    if (!video.current || end <= start) return;
    stopAt.current = end;
    video.current.currentTime = start;
    void video.current.play().catch(() => setError('errors.videoPlayback'));
  }

  function togglePlay() {
    if (!draft || !video.current) return;
    if (!video.current.paused) video.current.pause();
    else play(position >= draft.start && position < draft.end ? position : draft.start, draft.end);
  }

  function trimBounds(edge: Edge) {
    if (!draft) return [0, 0] as const;
    return edge === 'start' ? [Math.max(0, roundTime(draft.end - clipLimit)), roundTime(draft.end - minimumWindow)] as const
      : [roundTime(draft.start + minimumWindow), Math.min(draft.duration, roundTime(draft.start + clipLimit))] as const;
  }

  function trim(edge: Edge, time: number) {
    if (!draft) return;
    const value = roundTime(clamp(time, ...trimBounds(edge)));
    update({ [edge]: value }); seek(value);
  }

  function markClip(edge: Edge) {
    if (!draft) return;
    video.current?.pause();
    const length = roundTime(draft.end - draft.start);
    if (edge === 'start') {
      const start = clamp(roundTime(position), 0, roundTime(draft.duration - minimumWindow));
      const end = draft.end >= roundTime(start + minimumWindow) ? Math.min(draft.end, roundTime(start + clipLimit))
        : Math.min(draft.duration, roundTime(start + length));
      update({ start, end });
    } else {
      const end = clamp(roundTime(position), minimumWindow, draft.duration);
      const start = draft.start <= roundTime(end - minimumWindow) ? Math.max(draft.start, roundTime(end - clipLimit)) : Math.max(0, roundTime(end - length));
      update({ start, end });
    }
  }

  function editLine(index: number, patch: Partial<Draft['lines'][number]>) {
    if (!draft) return;
    update({ lines: draft.lines.map((line, position) => position === index ? { ...line, ...patch } : line) });
  }

  function timeLine(index: number, edge: Edge, time: number) {
    if (!draft || !draft.lines[index]) return;
    const [min, max] = lineBounds(draft, index, edge);
    if (max < min) { setError('creator.lineRangeError'); return; }
    const next = roundTime(clamp(time, min, max));
    setActiveId(draft.lines[index].id); editLine(index, { [edge]: next }); seek(next);
  }

  function addLine() {
    if (!draft || busy) return;
    if (draft.lines.length >= 60) { setError('creator.lineLimit'); return; }
    const start = roundTime(clamp(position, draft.start, draft.end));
    const index = draft.lines.findIndex(line => line.end > start);
    const next = draft.lines[index];
    const end = roundTime(Math.min(start + 2, next?.start ?? draft.end, draft.end));
    if (roundTime(end - start) < minimumWindow) { setError('creator.gapRequired'); return; }
    const line = { id: id('line'), speaker: '', text: '', start, end };
    const lines = draft.lines.slice();
    lines.splice(index < 0 ? lines.length : index, 0, line);
    focusSpeaker.current = line.id;
    setActiveId(line.id); update({ lines });
  }

  function keyboard(event: KeyboardEvent) {
    if (step !== 'edit' || busy || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
      (event.target as HTMLElement).closest('input,textarea,[contenteditable=true]')) return;
    const key = event.key.toLowerCase();
    if (key === 'i' || key === 'o') {
      const edge = key === 'i' ? 'start' : 'end';
      const index = draft?.lines.findIndex(line => line.id === activeId) ?? -1;
      if (index < 0) markClip(edge); else timeLine(index, edge, position);
    } else if (key === 'n') addLine();
    else if (key === ' ' || key === 'arrowleft' || key === 'arrowright') {
      if (key === ' ' && (event.target as HTMLElement).closest('button,a')) return;
      event.preventDefault();
      if (key === ' ') togglePlay(); else seek(position + (key === 'arrowleft' ? -0.1 : 0.1));
    }
  }

  async function persist() {
    if (!draft || !file || busy || task.current) return;
    setStatus('saving'); setError('');
    try { await saveDraft(account.id, draft, file); setSaved(true); setDirty(false); setSavedMessage('creator.saved'); }
    catch { setError('creator.storageError'); }
    finally { setStatus(undefined); }
  }

  async function discard() {
    setConfirmReplace(false);
    try {
      await deleteDraft(account.id);
      setSaved(false); setDirty(false); setDraft(undefined); setFile(undefined); setPrepared(undefined); setPublished(undefined);
      setPosition(0); setPlaying(false); setZoom(undefined); setActiveId(undefined); setSavedMessage(''); setError('');
      uploadJob.current = undefined; setStep('source');
    } catch { setError('creator.storageError'); }
  }

  async function preview() {
    if (!draft || !file || task.current || busy) return;
    const invalid = studioError(draft);
    if (invalid) { setStep('edit'); setError(invalid); return; }
    if (prepared) { setSavedMessage(''); setStep('preview'); return; }
    const abort = new AbortController(); task.current = abort;
    video.current?.pause();
    setError(''); setProgress(0); setStatus('preparing');
    try {
      const { cutClip } = await import('./scene-media');
      const result = await cutClip(file, draft.start, draft.end, abort.signal, ratio => setProgress(Math.round(ratio * 100)));
      const snapshot = await makeStudioPack(draft, result.video, result.poster, result.duration);
      if (abort.signal.aborted) return;
      setPrepared(snapshot); setSavedMessage(''); setStep('preview');
    } catch (cause) {
      if (!abort.signal.aborted) report(cause, 'creator.prepareError');
    } finally { finish(abort); }
  }

  async function upload() {
    if (!prepared?.canUpload || published || busy || task.current) return;
    const abort = new AbortController(); task.current = abort;
    setConfirmUpload(false); setStatus('uploading'); setProgress(0); setSavedMessage(''); setError('');
    try {
      const result = await uploadPack(account.id, prepared.pack, uploadJob.current, abort.signal,
        job => { uploadJob.current = job; },
        ({ bytes }) => setProgress(Math.floor(bytes / prepared.pack.bytes * 100)),
        () => setStatus('publishing'));
      if (abort.signal.aborted) return;
      setPublished(result); setDirty(false); reload();
      if (draft && saved) {
        try { await rememberPublished(account.id, draft.packId, result); }
        catch { setError('creator.storageError'); }
      }
    } catch (cause) {
      if (abort.signal.aborted) setSavedMessage('owner.cancelled');
      else report(cause, 'creator.uploadError');
    } finally { finish(abort); }
  }

  function requestSource(choice: 'file' | 'sample') {
    if (draft) setConfirmReplace(choice);
    else if (choice === 'file') picker.current?.click();
    else void open('sample', 'patrick-v1.mp4');
  }

  const activeLine = draft?.lines.findIndex(line => line.id === activeId) ?? -1;
  const speakers = [...new Set(draft?.lines.map(line => line.speaker.trim()).filter(Boolean))];
  const monitor = step === 'preview' && prepared && previewVideo && previewPoster;
  const feedback = <div className="creator-status">
    {status && <p role="status">{t(`creator.${status}`)} {['preparing', 'uploading'].includes(status) && ` ${progress}%`}</p>}
    {error && <p role="alert">{t(error)}</p>}
    {savedMessage && !error && !status && <p role="status">{t(savedMessage)}</p>}
  </div>;

  const rail = <header className="creator-toolbar">
    <Link to={ownerPacksPath(language)} className={buttonVariants({ variant: 'ghost', size: 'icon' })} aria-label={t('owner.title')}><ArrowLeft /></Link>
    {!monitor && <h1>{t('creator.title')}</h1>}
    {monitor && <span className="creator-label">{t('creator.title')}</span>}
    <nav aria-label={t('creator.steps')} className="creator-steps">
      {steps.map((name, index) => <Button key={name} variant={step === name ? 'secondary' : 'ghost'} className="creator-small"
        aria-current={step === name ? 'step' : undefined} disabled={busy || name !== 'source' && !draft || name === 'edit' && !!published}
        onClick={() => {
          if (name === 'preview') { void preview(); return; }
          setStep(name); setError(''); setPlaying(false);
        }}><span aria-hidden="true" className="creator-step-number">{index + 1}</span>{t(`creator.${name}`)}</Button>)}
    </nav>
    {draft && step !== 'preview' && <Button className="creator-small" variant="outline" disabled={busy || !!published} onClick={() => void persist()}>{t('creator.saveDraft')}</Button>}
    {step === 'preview' && prepared && (published
      ? <Link className={buttonVariants({ className: 'creator-small' })} to={packPath(published.id, language)}>{t('owner.openPublished')}</Link>
      : <Button className="creator-small" disabled={busy || !prepared.canUpload || !monitor} onClick={() => setConfirmUpload(true)}><Upload />{t('creator.upload')}</Button>)}
  </header>;

  return <div className="creator" onKeyDown={keyboard}>
    {rail}
    {step === 'preview' && prepared ? <>
      {(status || error || savedMessage || !prepared.canUpload) && <div className="creator-publish-bar">
        {feedback}
        {!prepared.canUpload && <p>{t(draft?.sample ? 'creator.exampleOnly' : 'creator.creditsRequired')}</p>}
        {status === 'uploading' && <Button variant="outline" onClick={() => task.current?.abort()}>{t('owner.cancel')}</Button>}
      </div>}
      {monitor && <Player scene={prepared.scene} slug={prepared.slug} previewMedia={{ video: previewVideo, poster: previewPoster }}
        resumeUnavailable={false} rememberDraft={noop} onBack={back} leaving={false} onConfirmLeave={noop} onCancelLeave={noop} onDirtyChange={noop} />}
    </> : <main className="creator-main">
      <input ref={picker} type="file" hidden aria-label={t('creator.chooseVideo')}
        accept=".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime" onChange={pick} />
      {step === 'source' ? <section className="creator-panel creator-source" aria-label={t('creator.source')}>
        {feedback}
        <Button disabled={busy} onClick={() => requestSource('file')}><FileVideo />{t('creator.chooseVideo')}</Button>
        <Button disabled={busy} variant="outline" onClick={() => requestSource('sample')}>{t('creator.sample')}</Button>
        {published && <Link className={buttonVariants({ variant: 'outline' })} to={packPath(published.id, language)}>{t('owner.openPublished')}</Link>}
        {saved && <Button disabled={busy} variant="ghost" onClick={() => setConfirmReplace('discard')}><Trash2 />{t('creator.discard')}</Button>}
      </section> : draft && <div className="creator-workbench">
        <section className="creator-panel creator-editor" aria-label={t('creator.videoEditor')}>
          <div className="creator-monitor">
            <video key={sourceUrl} src={sourceUrl} ref={video} playsInline preload="metadata"
              aria-label={draft.title} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
              onLoadedMetadata={() => { if (draft.start > 0) seek(draft.start); }} onSeeked={event => setPosition(event.currentTarget.currentTime)}
              onError={() => { if (sourceUrl) setError('creator.mediaError'); }} />
            <Button size="icon" className="creator-play" variant="secondary" disabled={busy || !sourceUrl} onClick={togglePlay}
              aria-label={t(playing ? 'player.pausePlayback' : 'player.playReferenceScene')}>{playing ? <Pause /> : <Play />}</Button>
          </div>
          <div className="creator-transport">
            <output aria-live="off">{clock(position)}</output><span>{t('creator.clipLength', { seconds: roundTime(draft.end - draft.start).toFixed(2) })}</span>
            {draft.duration > clipLimit && <Button variant="ghost" className="creator-small" aria-pressed={!!zoom} onClick={() => setZoom(value => value ? undefined : [draft.start, draft.end])}>{t('creator.zoom')}</Button>}
          </div>
          <Timeline draft={draft} span={[spanStart, spanEnd]} position={position} peaks={peaks} disabled={busy} activeId={activeId}
            clipBounds={trimBounds} onSeek={seek} onClipEdge={trim} onLineEdge={timeLine} onSelect={index => {
              setActiveId(draft.lines[index].id); seek(draft.lines[index].start);
            }} tools={<div className="creator-controls">
              <Button variant="outline" className="creator-small" disabled={busy} onClick={() => markClip('start')}>{t('creator.clipIn')}</Button>
              <Button variant="outline" className="creator-small" disabled={busy} onClick={() => markClip('end')}>{t('creator.clipOut')}</Button>
              <Button variant="outline" className="creator-small" disabled={busy || activeLine < 0} onClick={() => timeLine(activeLine, 'start', position)}>{t('creator.lineIn')} <kbd>I</kbd></Button>
              <Button variant="outline" className="creator-small" disabled={busy || activeLine < 0} onClick={() => timeLine(activeLine, 'end', position)}>{t('creator.lineOut')} <kbd>O</kbd></Button>
            </div>} />
        </section>
        <aside className="creator-panel creator-inspector" aria-label={t('creator.dialogue')}>
          <label>{t('creator.sceneTitle')}<Input value={draft.title} maxLength={120} disabled={busy} onChange={event => update({ title: event.target.value })} /></label>
          <ol className="creator-lines">{draft.lines.map((line, index) => <li key={line.id} data-active={line.id === activeId}
            data-color={speakers.indexOf(line.speaker.trim()) % 4} onFocus={() => setActiveId(line.id)}>
            <Button size="icon" variant="ghost" disabled={busy} aria-label={t('creator.playLine', { number: index + 1 })}
              onClick={() => line.start >= draft.start && line.end <= draft.end ? play(line.start, line.end) : setError('creator.lineRangeError')}><Play /></Button>
            <div className="creator-line-copy">
              <div className="creator-line-meta">
                <input ref={element => {
                  if (element && focusSpeaker.current === line.id) { focusSpeaker.current = undefined; element.focus(); }
                }} aria-label={t('creator.speaker', { number: index + 1 })} placeholder={t('creator.speakerLabel')} disabled={busy}
                  maxLength={100} value={line.speaker} onChange={event => editLine(index, { speaker: event.target.value })} />
                <span>{clock(line.start)}–{clock(line.end)}</span>
              </div>
              <div className="creator-line-text">
                <span aria-hidden="true">{line.text + ' '}</span>
                <textarea rows={1} maxLength={299} disabled={busy} value={line.text} placeholder={t('owner.subtitle')}
                  aria-label={t('creator.lineText', { number: index + 1 })} onChange={event => editLine(index, { text: event.target.value })} />
              </div>
            </div>
            <Button size="icon" variant="ghost" disabled={busy} aria-label={t('creator.removeLine', { number: index + 1 })}
              onClick={() => { update({ lines: draft.lines.filter(item => item.id !== line.id) }); if (activeId === line.id) setActiveId(undefined); }}><Trash2 /></Button>
          </li>)}</ol>
          <div className="creator-controls">
            <Button className="creator-small" variant="outline" disabled={busy} onClick={addLine}><Plus />{t('creator.addLine')}</Button>
            <Button className="creator-small" disabled={busy} onClick={() => void preview()}>{t('creator.preview')}</Button>
            {status === 'preparing' && <Button className="creator-small" variant="outline" onClick={() => task.current?.abort()}>{t('owner.cancel')}</Button>}
          </div>
          <details className="creator-credits">
            <summary>{t('creator.credits')}</summary>
            {(['source', 'attribution', 'licence', 'licenceUrl'] as const).map(field => <label key={field}>{t(`creator.credit.${field}`)}
              <Input maxLength={field === 'attribution' ? 199 : 500} disabled={busy} type={field === 'source' || field === 'licenceUrl' ? 'url' : 'text'}
                value={draft[field]} onChange={event => update({ [field]: event.target.value })} /></label>)}
          </details>
          {feedback}
        </aside>
      </div>}
    </main>}
    <Dialog open={navigation.pending} onOpenChange={open => { if (!open) navigation.cancel(); }}><DialogContent>
      <DialogTitle>{t(publishing ? 'owner.leaveTitle' : 'creator.leaveDraft')}</DialogTitle>
      <DialogDescription>{t(publishing ? status === 'publishing' ? 'owner.leavePublishing' : 'owner.leaveUploading' : 'creator.leaveDraftConfirm')}</DialogDescription>
      <div className="creator-controls">
        <Button onClick={navigation.cancel}>{t(publishing ? 'owner.stay' : 'creator.keepEditing')}</Button>
        <Button variant="outline" onClick={() => { task.current?.abort(); navigation.confirm(); }}>{t('owner.leave')}</Button>
      </div>
    </DialogContent></Dialog>
    <Dialog open={confirmUpload} onOpenChange={setConfirmUpload}><DialogContent>
      <DialogTitle>{t('creator.upload')}</DialogTitle>
      <DialogDescription>{t('creator.uploadConfirm')}</DialogDescription>
      <Button disabled={busy} onClick={() => void upload()}>{t('creator.publish')}</Button>
    </DialogContent></Dialog>
    <Dialog open={!!confirmReplace} onOpenChange={open => { if (!open) setConfirmReplace(false); }}><DialogContent>
      <DialogTitle>{t(confirmReplace === 'discard' ? 'creator.discard' : 'creator.replace')}</DialogTitle>
      <DialogDescription>{t(confirmReplace === 'discard' ? 'creator.discardConfirm' : 'creator.replaceConfirm')}</DialogDescription>
      <Button onClick={() => {
        if (confirmReplace === 'discard') { void discard(); return; }
        if (confirmReplace === 'sample') void open('sample', 'patrick-v1.mp4');
        if (confirmReplace === 'file') picker.current?.click();
        setConfirmReplace(false);
      }}>{t(confirmReplace === 'discard' ? 'creator.discard' : 'creator.continue')}</Button>
    </DialogContent></Dialog>
  </div>;
}
