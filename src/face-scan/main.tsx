import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Camera, Check, Download, LockKeyhole, RotateCcw, ScanFace, UserRound } from 'lucide-react';
import { scan, type CaptureFeedback } from './capture';
import { poses, type Pose, type PoseId } from './pose';
import { archive, referenceName, type References } from './references';
import './scan.css';

type Phase = 'intro' | 'camera' | 'loading' | 'live' | 'paused' | 'review';
const directions = { front: ScanFace, left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown };
const initialFeedback = { cue: 'Center your face in the oval', progress: 0 };

function Aperture({ live, progress, captured }: { live: boolean; progress: number; captured: boolean }) {
  return <svg className={'aperture' + (captured ? ' aperture-captured' : '')} viewBox="0 0 300 350" aria-hidden="true">
    {live && <path className="aperture-shade" fillRule="evenodd" d="M-200-200h700v750h-700z M150 14a127 161 0 0 1 0 322 127 161 0 0 1 0-322" />}
    <ellipse className="aperture-base" cx="150" cy="175" rx="116" ry="151" />
    <ellipse className="aperture-line" cx="150" cy="175" rx="127" ry="161" pathLength="100" />
    <path className="aperture-progress" d="M150 14a127 161 0 0 1 0 322 127 161 0 0 1 0-322" pathLength="100"
      opacity={progress > 0 ? 1 : 0} strokeDasharray={`${progress * 100} 100`} />
  </svg>;
}

function Viewfinder({ live, pose, feedback }: { live: boolean; pose: Pose; feedback: CaptureFeedback }) {
  const captured = !!feedback.captured;
  const Direction = directions[pose.id];
  return <div className="scan-optics">
    <Aperture live={live} progress={live ? feedback.progress : 0} captured={live && captured} />
    {live && pose.id !== 'front' && <span className="aim-point" data-direction={pose.id}
      data-visible={!captured && feedback.progress === 0} aria-hidden="true"><Direction size={21} /></span>}
    {live && captured && <span className="capture-confirmation" aria-hidden="true"><Check size={35} strokeWidth={2.25} /></span>}
  </div>;
}

function PoseStrip({ references, active, review, select }: {
  references: References; active?: PoseId; review?: boolean; select: (id: PoseId) => void;
}) {
  const angles = review ? poses.filter(pose => references[pose.id]) : poses;
  return <ol className="poses" data-angle-count={angles.length} aria-label={review ? 'Reference photos' : 'Capture angles'}>
    {angles.map(pose => {
      const shot = references[pose.id];
      const selected = active === pose.id;
      const Icon = shot ? Check : directions[pose.id];
      return <li key={pose.id} aria-current={selected && !review ? 'step' : undefined}>
        {review && shot ? <button className="pose-tile pose-photo" aria-label={`View ${pose.label.toLowerCase()} photo`} aria-pressed={selected} onClick={() => select(pose.id)}>
          <img src={shot.url} alt="" />
          <span>{pose.label}</span>
        </button> : <span className="pose-tile" data-current={selected || undefined} data-completed={!!shot || undefined}>
          <Icon aria-hidden="true" size={19} strokeWidth={1.75} />
          <span>{pose.label}{shot && <span className="sr-only"> captured</span>}</span>
        </span>}
      </li>;
    })}
  </ol>;
}

function AngleProgress({ references, active }: { references: References; active: PoseId }) {
  return <ol className="angle-progress" aria-label="Capture angles">
    {poses.map(pose => <li key={pose.id} aria-current={pose.id === active ? 'step' : undefined}
      data-captured={!!references[pose.id]}>
      <span className="sr-only">{pose.label}{references[pose.id] ? ' captured' : ''}</span>
    </li>)}
  </ol>;
}

function FaceScan() {
  const [phase, setPhase] = useState<Phase>('intro');
  const [pose, setPose] = useState<Pose>(poses[0]);
  const [feedback, setFeedback] = useState<CaptureFeedback>(initialFeedback);
  const [references, setReferences] = useState<References>({});
  const [selected, select] = useState<PoseId>('front');
  const [message, setMessage] = useState('');
  const [zip, setZip] = useState('');
  const [zipError, setZipError] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const controller = useRef<AbortController | null>(null);
  const images = useRef<References>({});
  const retake = useRef<PoseId | undefined>(undefined);
  const active = phase === 'camera' || phase === 'loading' || phase === 'live';
  const reviewing = phase === 'review';
  const count = Object.keys(references).length;
  const canFinish = !retake.current && !!(references.front && references.left && references.right) && count < poses.length;
  const selectedReference = references[selected];
  const selectedPose = poses.find(angle => angle.id === selected);
  const step = poses.indexOf(pose) + 1;
  const Direction = directions[pose.id];

  function clearPhotos() {
    Object.values(images.current).forEach(image => URL.revokeObjectURL(image.url));
    images.current = {};
  }

  function pause(reason = 'Your progress is ready to resume.') {
    if (!controller.current) return;
    controller.current.abort();
    controller.current = null;
    setFeedback(initialFeedback);
    setMessage(reason);
    setPhase('paused');
  }

  useEffect(() => {
    function hidden() {
      if (document.visibilityState === 'hidden') pause('The camera paused when you left this tab.');
    }
    function leaving() {
      controller.current?.abort();
      controller.current = null;
      clearPhotos();
      setReferences({});
      setPhase('intro');
    }
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', leaving);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', leaving);
      controller.current?.abort();
      clearPhotos();
    };
  }, []);

  useEffect(() => {
    if (phase === 'camera' || phase === 'review' || phase === 'paused') title.current?.focus({ preventScroll: true });
  }, [phase]);

  useEffect(() => {
    setZip('');
    setZipError(false);
    if (!reviewing) return;
    let cancelled = false;
    let url = '';
    archive(references).then(blob => {
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setZip(url);
    }).catch(() => { if (!cancelled) setZipError(true); });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [reviewing, references]);

  function start(replace?: PoseId) {
    if (controller.current || !video.current) return;
    const queue = replace ? poses.filter(angle => angle.id === replace) : poses.filter(angle => !images.current[angle.id]);
    if (!queue.length) {
      setPhase('review');
      return;
    }
    const session = new AbortController();
    controller.current = session;
    retake.current = replace;
    setPose(queue[0]);
    setMessage('');
    setFeedback(initialFeedback);

    void scan({
      video: video.current, queue, startingPitch: images.current.front?.pitch ?? 0, signal: session.signal,
      onPhase: setPhase,
      onPose: setPose,
      onFeedback: next => setFeedback(current => current.cue === next.cue && current.progress === next.progress &&
        current.captured === next.captured ? current : next),
      onShot(angle, shot) {
        const current = images.current[angle.id];
        if (current) URL.revokeObjectURL(current.url);
        images.current = { ...images.current, [angle.id]: { ...shot, url: URL.createObjectURL(shot.blob) } };
        setReferences(images.current);
      },
      onInterrupted: () => pause('The camera disconnected. Reconnect it or resume on this device.'),
    }).then(() => {
      if (session.signal.aborted) return;
      select(replace ?? 'front');
      setPhase('review');
    }).catch(error => {
      if (session.signal.aborted) return;
      setMessage(error instanceof Error ? error.message : 'The scan paused. Try again.');
      setPhase('paused');
    }).finally(() => {
      if (controller.current === session) controller.current = null;
    });
  }

  function reset() {
    clearPhotos();
    setReferences({});
    setMessage('');
    setFeedback(initialFeedback);
    setPose(poses[0]);
    select('front');
    retake.current = undefined;
    setPhase('intro');
  }

  function finish() {
    controller.current?.abort();
    controller.current = null;
    select('front');
    setPhase('review');
  }

  const heading = phase === 'intro' ? 'Face scan' :
    phase === 'camera' ? 'Allow camera access' :
    phase === 'loading' ? 'Getting the camera ready' :
    phase === 'review' ? 'Your reference photos' :
    phase === 'paused' ? 'Scan paused' : pose.title;

  return <div className="scan-page" data-phase={phase}>
    <header className="scan-header">
      <span className="scan-brand"><ScanFace size={22} strokeWidth={1.8} aria-hidden="true" /> Parrotbook</span>
      <span className="scan-privacy"><LockKeyhole size={14} aria-hidden="true" /> On-device capture</span>
    </header>
    <main className="scan-layout">
      <section className="scan-copy">
        <h1 ref={title} tabIndex={-1}>{phase === 'live' ? <span className="pose-heading" key={pose.id}>{heading}</span> : heading}</h1>
        {phase === 'intro' && <p>Capture your face from three to five angles for AI video or character creation.</p>}
        {phase === 'camera' && <p>Choose Allow when your browser asks to use the front camera.</p>}
        {phase === 'loading' && <p>Loading face tracking. Face a soft light and hold your camera at eye level.</p>}
        {phase === 'live' && <p>{pose.hint}</p>}
        {phase === 'review' && <p>Check each angle and retake any photo before saving your set.</p>}
        {phase === 'paused' && <p role="status">{message}</p>}
      </section>

      <div className="scan-stage" data-preview={active ? phase : reviewing ? 'review' : 'idle'}>
        <video ref={video} autoPlay muted playsInline disablePictureInPicture aria-hidden="true" />
        {reviewing && selectedReference ? <figure className="review-image">
          <img src={selectedReference.url} alt={`${selectedPose?.label} face reference`} />
          <figcaption>{selectedPose?.label}</figcaption>
        </figure> : <>
          {!active && <UserRound className="scan-silhouette" size={128} strokeWidth={0.85} aria-hidden="true" />}
          <Viewfinder live={phase === 'live'} pose={pose} feedback={feedback} />
          {phase === 'live' && <div className="camera-prompt">
            {feedback.captured ? <Check size={19} aria-hidden="true" /> : <Direction size={19} aria-hidden="true" />}
            <span role="status" aria-atomic="true"><span className="sr-only">{pose.title}. </span><span>{feedback.cue}</span></span>
          </div>}
          {phase === 'loading' && <span className="camera-prompt" role="status"><span className="spinner" aria-hidden="true" />Preparing face tracking</span>}
          {!active && <span className="camera-prompt preview-label"><Camera size={16} aria-hidden="true" /> Camera off</span>}
        </>}
      </div>

      <div className="scan-controls">
        <div className="angle-header">
          <p>{reviewing ? 'Choose an angle' : phase === 'live' ? `Angle ${step} of ${poses.length}` : 'Capture angles'}</p>
          <span>{reviewing ? `${count} photos` : `${count} of ${poses.length} captured`}</span>
        </div>
        {active ? <AngleProgress references={references} active={pose.id} /> :
          <PoseStrip references={references} active={reviewing ? selected : count ? pose.id : undefined} review={reviewing} select={select} />}
        {phase === 'intro' && <>
          <button className="scan-button primary" onClick={() => start()}><Camera size={19} aria-hidden="true" /> Start scan</button>
          <p className="fine-print">Use your own face. Photos stay in this tab until you save them.</p>
        </>}
        {active && <div className={canFinish ? 'review-actions' : undefined}>
          <button className="scan-button quiet" onClick={() => pause()}>{phase === 'live' ? 'Pause scan' : 'Cancel'}</button>
          {canFinish && <button className="scan-button secondary" onClick={finish}>Finish with {count} photos</button>}
        </div>}
        {phase === 'paused' && <>
          <button className="scan-button primary" onClick={() => start(retake.current)}><Camera size={19} aria-hidden="true" /> {count ? 'Resume scan' : 'Try again'}</button>
          {canFinish && <button className="scan-button quiet" onClick={finish}>Finish with {count} photos</button>}
          {retake.current ? <button className="scan-button quiet" onClick={() => setPhase('review')}>Back to photos</button> :
            <button className="scan-button quiet" onClick={reset}>{count ? 'Discard and start over' : 'Back to start'}</button>}
        </>}
        {reviewing && selectedReference && <>
          {zip ? <a className="scan-button primary" href={zip} download="face-references.zip"><Download size={19} aria-hidden="true" /> Download all {count} photos</a>
            : <p className="archive-status" role="status">{zipError ? 'The ZIP couldn’t be prepared. You can save each photo individually.' : 'Preparing your download…'}</p>}
          <div className="review-actions">
            <button className="scan-button secondary" onClick={() => start(selected)}><RotateCcw size={15} aria-hidden="true" /> Retake {selectedPose?.label.toLowerCase()}</button>
            <a className="scan-button secondary" href={selectedReference.url} download={referenceName(selected)}><Download size={16} aria-hidden="true" /> Save this photo</a>
          </div>
          {count < poses.length && <button className="scan-button quiet" onClick={() => start()}>Add {count === 3 ? 'chin angles' : 'the final angle'}</button>}
          <button className="scan-button quiet" onClick={reset}>Discard and start over</button>
          <p className="fine-print">Save your photos before leaving this page.</p>
        </>}
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById('face-scan')!).render(<FaceScan />);
