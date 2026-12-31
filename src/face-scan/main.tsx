import { createRoot } from 'react-dom/client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Camera, Check, ChevronRight, Copy, Download, Grid3X3, LockKeyhole, QrCode, RotateCcw, ScanFace, X } from 'lucide-react';
import { encode } from 'uqr';
import { captureAngles, captureExpression, withTrackedCamera, type CaptureFeedback } from './capture';
import { expressions, renderExpressionSheet, type ExpressionTake } from './expression-sheet';
import { poses, type Pose, type PoseId } from './pose';
import { archive, referenceName, scanArchiveName, type References } from './references';
import { PrivateScan } from './PrivateScan';
import { ExpressionReview } from './ExpressionReview';
import './scan.css';

type Phase = 'intro' | 'camera' | 'loading' | 'live' | 'paused' | 'review';
const directions = { front: ScanFace, left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown };
const initialFeedback = { cue: 'Center your face in the oval', progress: 0 };

type CapturePlan = 'core' | 'extra' | PoseId | { expression: number };
const coreAngles = poses.slice(0, 3);
const extraAngles = poses.slice(3);
const phoneUrl = 'https://parrotbook.com/face-scan';
const phoneQr = encode(phoneUrl, { ecc: 'M', border: 4 });
const phoneQrPath = phoneQr.data.flatMap((row, y) => row.map((module, x) => module ? `M${x} ${y}h1v1h-1z` : '')).join('');
const aperturePath = 'M110 9a101 126 0 0 1 0 252 101 126 0 0 1 0-252';

function anglesFor(plan: CapturePlan): readonly Pose[] {
  if (plan === 'core') return coreAngles;
  if (plan === 'extra') return extraAngles;
  return poses.filter(angle => angle.id === plan);
}

function Aperture({ items, completed = [], active, feedback }: {
  items: readonly { id: string }[];
  completed?: readonly string[];
  active?: string;
  feedback: CaptureFeedback;
}) {
  const sector = 100 / items.length;
  const span = sector - (items.length === 1 ? 2 : 3);
  return <svg className="aperture" viewBox="0 0 220 270" aria-hidden="true">
    {items.map((item, index) => {
      const current = item.id === active;
      const complete = current ? !!feedback.captured : completed.includes(item.id);
      const offset = -index * sector - 1;
      return <g key={item.id} data-state={complete ? 'complete' : current ? 'current' : 'waiting'}>
        <path className="aperture-track" d={aperturePath} pathLength="100"
          strokeDasharray={`${span} 100`} strokeDashoffset={offset} />
        {(complete || current && feedback.progress > 0) &&
          <path className="aperture-fill" d={aperturePath} pathLength="100"
            strokeDasharray={`${span * (complete ? 1 : feedback.progress)} 100`} strokeDashoffset={offset} />}
      </g>;
    })}
  </svg>;
}

function PhoneHandoff() {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [copyStatus, setCopyStatus] = useState('');
  return <>
    <button ref={opener} className="scan-button secondary phone-handoff" onClick={() => {
      setCopyStatus('');
      dialog.current?.showModal();
    }}><QrCode size={18} aria-hidden="true" /> Open on a phone</button>
    <dialog ref={dialog} className="scan-dialog" aria-labelledby="phone-title" onClose={() => opener.current?.focus()}>
      <form method="dialog">
        <button className="icon-button dialog-close" aria-label="Close phone handoff"><X size={21} aria-hidden="true" /></button>
      </form>
      <h2 id="phone-title">Open on your phone</h2>
      <p>Scan this code with your phone’s camera to start a new scan there.</p>
      <svg className="phone-code" role="img" aria-label="QR code for parrotbook.com/face-scan"
        viewBox={`0 0 ${phoneQr.size} ${phoneQr.size}`} shapeRendering="crispEdges">
        <rect width={phoneQr.size} height={phoneQr.size} fill="white" />
        <path fill="#19182d" d={phoneQrPath} />
      </svg>
      <div className="phone-link">
        <input aria-label="Face scan address" readOnly value={phoneUrl} onFocus={event => event.target.select()} />
        <button className="icon-button" aria-label="Copy scan address" onClick={async () => {
          try {
            await navigator.clipboard.writeText(phoneUrl);
            setCopyStatus('Link copied');
          } catch {
            setCopyStatus('Select and copy the address above.');
          }
        }}><Copy size={17} aria-hidden="true" /></button>
      </div>
      <p className="copy-status" role="status">{copyStatus}</p>
    </dialog>
  </>;
}

function PhotoStrip({ references, active, select }: {
  references: References; active: PoseId; select: (id: PoseId) => void;
}) {
  const photos = poses.flatMap(pose => {
    const shot = references[pose.id];
    return shot ? [{ pose, shot }] : [];
  });
  return <ol className="photo-strip" data-angle-count={photos.length} aria-label="Reference photos">
    {photos.map(({ pose, shot }) => <li key={pose.id}>
      <button className="photo-tile" aria-label={`View ${pose.label.toLowerCase()} photo`} aria-pressed={active === pose.id} onClick={() => select(pose.id)}>
        <img src={shot.url} alt="" />
        <span>{pose.label}</span>
      </button>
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
  const [zip, setZip] = useState<string>();
  const [zipError, setZipError] = useState(false);
  const [sheet, setSheet] = useState<{ blob: Blob; takes: readonly ExpressionTake[] }>();
  const [sheetError, setSheetError] = useState(false);
  const [sheetAttempt, retrySheet] = useState(0);
  const [scanFile, setScanFile] = useState<{ blob: Blob; url: string; references: References; sheet: Blob }>();
  const [scanFileError, setScanFileError] = useState(false);
  const [scanFileAttempt, retryScanFile] = useState(0);
  const [takes, setTakes] = useState<(ExpressionTake | undefined)[]>([]);
  const [captureIndex, setCaptureIndex] = useState<number>();
  const [reviewIndex, setReviewIndex] = useState(0);
  const [reviewView, setReviewView] = useState<'angles' | 'sheet'>('sheet');
  const video = useRef<HTMLVideoElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const controller = useRef<AbortController | null>(null);
  const images = useRef<References>({});
  const savedTakes = useRef<(ExpressionTake | undefined)[]>([]);
  const plan = useRef<CapturePlan>('core');
  const active = phase === 'camera' || phase === 'loading' || phase === 'live';
  const reviewing = phase === 'review';
  const count = Object.keys(references).length;
  const stageAngles = anglesFor(plan.current);
  const addingOrRetaking = plan.current !== 'core';
  const retakingAngle = typeof plan.current === 'string' && plan.current !== 'core' && plan.current !== 'extra';
  const retakingExpression = typeof plan.current === 'object';
  const sheetTakes = useMemo(() => takes.filter((take): take is ExpressionTake => !!take), [takes]);
  const readySheet = sheet?.takes === sheetTakes ? sheet.blob : undefined;
  const readyScan = scanFile?.references === references && scanFile.sheet === readySheet ? scanFile : undefined;
  const expression = captureIndex === undefined ? undefined : expressions[captureIndex];
  const progressCount = plan.current === 'core' ? coreAngles.filter(angle => !!references[angle.id]).length + sheetTakes.length :
    plan.current === 'extra' ? stageAngles.filter(angle => !!references[angle.id]).length : 0;
  const progressTotal = plan.current === 'core' ? coreAngles.length + expressions.length : stageAngles.length;
  const hasProgress = count > 0 || sheetTakes.length > 0;
  const selectedReference = references[selected];
  const selectedPose = poses.find(angle => angle.id === selected);
  const step = stageAngles.indexOf(pose) + 1;
  const Direction = directions[pose.id];

  function clearPhotos() {
    Object.values(images.current).forEach(image => URL.revokeObjectURL(image.url));
    images.current = {};
    savedTakes.current = [];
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
      setTakes([]);
      setCaptureIndex(undefined);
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
    if (phase === 'camera' || phase === 'review' || phase === 'paused') {
      window.scrollTo(0, 0);
      title.current?.focus({ preventScroll: true });
    }
  }, [phase]);

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', active ? '#141320' : '#f8f7fc');
  }, [active]);

  useEffect(() => {
    setZip(undefined);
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

  useEffect(() => {
    setSheetError(false);
    if (!reviewing || sheetTakes.length !== expressions.length) {
      setSheet(undefined);
      return;
    }
    let current = true;
    void renderExpressionSheet(sheetTakes.map(take => take.frames[take.selected])).then(blob => {
      if (current) setSheet({ blob, takes: sheetTakes });
    }).catch(() => { if (current) setSheetError(true); });
    return () => { current = false; };
  }, [reviewing, sheetTakes, sheetAttempt]);

  useEffect(() => {
    setScanFileError(false);
    setScanFile(undefined);
    if (!reviewing || !readySheet) return;
    let current = true;
    let url: string | undefined;
    void archive(references, readySheet).then(blob => {
      if (!current) return;
      url = URL.createObjectURL(blob);
      setScanFile({ blob, url, references, sheet: readySheet });
    }).catch(() => { if (current) setScanFileError(true); });
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [reviewing, references, readySheet, scanFileAttempt]);

  function start(nextPlan: CapturePlan = 'core') {
    if (controller.current || !video.current) return;
    plan.current = nextPlan;
    const replace = typeof nextPlan === 'string' && nextPlan !== 'core' && nextPlan !== 'extra' ? nextPlan : undefined;
    const queue = anglesFor(nextPlan).filter(angle => replace || !images.current[angle.id]);
    const expressionQueue = typeof nextPlan === 'object' ? [nextPlan.expression] : nextPlan === 'core' ?
      expressions.flatMap((_, index) => savedTakes.current[index] ? [] : [index]) : [];
    if (!queue.length && !expressionQueue.length) {
      setPhase('review');
      return;
    }
    const session = new AbortController();
    controller.current = session;
    if (queue[0]) setPose(queue[0]);
    setCaptureIndex(queue.length ? undefined : expressionQueue[0]);
    setMessage('');
    setFeedback(initialFeedback);

    const onFeedback = (next: CaptureFeedback) => setFeedback(current => current.cue === next.cue && current.progress === next.progress &&
      current.captured === next.captured ? current : next);
    void withTrackedCamera({
      video: video.current, signal: session.signal,
      onPhase: setPhase,
      onInterrupted: () => pause('The camera disconnected. Reconnect it or resume on this device.'),
    }, async next => {
      await captureAngles(next, session.signal, {
        queue, startingPitch: images.current.front?.pitch ?? 0, onPose: setPose, onFeedback,
        onShot(angle, shot) {
          const current = images.current[angle.id];
          if (current) URL.revokeObjectURL(current.url);
          images.current = { ...images.current, [angle.id]: { ...shot, url: URL.createObjectURL(shot.blob) } };
          setReferences(images.current);
        },
      });
      for (const index of expressionQueue) {
        setCaptureIndex(index);
        await captureExpression(next, session.signal, expressions[index], {
          onFeedback,
          onBurst(frames) {
            const updated = [...savedTakes.current];
            updated[index] = { frames, selected: Math.floor(frames.length / 2) };
            savedTakes.current = updated;
            setTakes(updated);
          },
        });
      }
    }).then(() => {
      if (session.signal.aborted) return;
      if (queue.length) select(replace ?? (nextPlan === 'extra' ? queue[0].id : 'front'));
      setReviewView(expressionQueue.length ? 'sheet' : 'angles');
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
    setTakes([]);
    setCaptureIndex(undefined);
    setReviewIndex(0);
    setMessage('');
    setFeedback(initialFeedback);
    setPose(poses[0]);
    select('front');
    plan.current = 'core';
    setPhase('intro');
  }

  const heading = phase === 'intro' ? 'Face scan' :
    phase === 'camera' ? 'Allow camera access' :
    phase === 'loading' ? 'Getting your camera ready' :
    phase === 'review' ? 'Your face scan' :
    phase === 'paused' ? 'Scan paused' : expression?.label ?? pose.title;
  const cue = phase === 'camera' ? 'Choose Allow when asked.' :
    phase === 'loading' ? 'Preparing face tracking' :
    !expression && (feedback.cue === 'Turn slowly' || feedback.cue === 'Tilt slowly') ? pose.hint : feedback.cue;
  const progressItems = expression ? (retakingExpression ? [expression] : expressions) : stageAngles;
  const completedItems = expression ? expressions.filter((_, index) => takes[index]).map(item => item.id) : Object.keys(references);

  return <div className="scan-page" data-mode={active ? 'capture' : phase}>
    <header className="scan-header">
      <span className="scan-brand"><ScanFace size={24} strokeWidth={1.8} aria-hidden="true" /> Parrotbook</span>
      {active
        ? <button className="icon-button scan-close" aria-label={phase === 'live' ? 'Pause scan' : 'Cancel'} onClick={() => pause()}>
          <X size={23} aria-hidden="true" />
        </button>
        : <span className="scan-privacy"><LockKeyhole size={14} aria-hidden="true" /> On-device</span>}
    </header>
    <main className="scan-layout">
      {phase === 'intro' && <div className="intro-optics" aria-hidden="true">
        <div className="intro-lens">
          <Aperture items={coreAngles} feedback={initialFeedback} />
          <ScanFace size={92} strokeWidth={1} />
        </div>
      </div>}
      {reviewing && <span className="review-check" aria-hidden="true"><Check size={22} strokeWidth={2.4} /></span>}
      <section className="scan-copy">
        {active && <p className="scan-step">{phase === 'live' ? (expression && captureIndex !== undefined ?
          `Expression ${captureIndex + 1} of ${expressions.length}` : `Angle ${step} of ${stageAngles.length}`) : 'Camera setup'}</p>}
        <h1 ref={title} tabIndex={-1}>{phase === 'live' ? <span className="pose-heading" key={expression?.id ?? pose.id}>{heading}</span> : heading}</h1>
        {phase === 'intro' && <p>Capture three angles and nine expressions for your character reference.</p>}
        {phase === 'paused' && <p role="status">{message}</p>}
      </section>

      <div className="capture-preview" hidden={!active} data-preview={phase}>
        <div className="capture-lens">
          <video ref={video} autoPlay muted playsInline disablePictureInPicture aria-hidden="true" />
          <Aperture items={progressItems} completed={retakingAngle || retakingExpression ? [] : completedItems}
            active={phase === 'live' ? expression?.id ?? pose.id : undefined} feedback={feedback} />
          {phase === 'live' && !expression && pose.id !== 'front' && !feedback.captured && feedback.progress === 0 &&
            <span className="aim-point" data-direction={pose.id} aria-hidden="true"><Direction size={24} strokeWidth={2.1} /></span>}
          {phase === 'loading' && <span className="capture-spinner" aria-hidden="true" />}
          {phase === 'live' && feedback.captured &&
            <span className="capture-confirmation" aria-hidden="true"><Check size={34} strokeWidth={2.2} /></span>}
        </div>
      </div>

      {active && <div className="capture-guide">
        <p className="capture-instruction" data-captured={!!feedback.captured} role="status" aria-atomic="true">
          <span className="sr-only">{heading}. </span>{cue}
        </p>
      </div>}

      {phase === 'intro' && <div className="scan-controls intro-actions">
        <p className="setup-tip">Hold your camera at eye level in good light.</p>
        <button className="scan-button primary" onClick={() => start()}><Camera size={19} aria-hidden="true" /> Start scan</button>
        <PhoneHandoff />
        <PrivateScan />
        <p className="fine-print">Use your own face. Your photos stay in this tab until you save them.</p>
      </div>}

      {phase === 'paused' && <div className="scan-controls">
        <p className="paused-count"><Camera size={17} aria-hidden="true" /> Camera paused{progressCount > 0 && ` · ${progressCount} of ${progressTotal} captured`}</p>
        <button className="scan-button primary" onClick={() => start(plan.current)}><Camera size={19} aria-hidden="true" /> {hasProgress ? 'Resume scan' : 'Try again'}</button>
        <button className="scan-button quiet" onClick={addingOrRetaking ? () => setPhase('review') : reset}>
          {addingOrRetaking ? 'Back to review' : hasProgress ? 'Discard and start over' : 'Back to start'}
        </button>
      </div>}

      {reviewing && <div className="scan-review-switch" role="group" aria-label="Scan results">
        <button aria-pressed={reviewView === 'sheet'} onClick={() => setReviewView('sheet')}><Grid3X3 size={17} aria-hidden="true" /> Character sheet</button>
        <button aria-pressed={reviewView === 'angles'} onClick={() => setReviewView('angles')}><ScanFace size={17} aria-hidden="true" /> Angle photos</button>
      </div>}
      {reviewing && reviewView === 'sheet' && sheetTakes.length === expressions.length && <ExpressionReview
        takes={sheetTakes} index={reviewIndex} select={setReviewIndex}
        choose={choice => {
          const take = savedTakes.current[reviewIndex];
          if (!take || take.selected === choice) return;
          const updated = [...savedTakes.current];
          updated[reviewIndex] = { ...take, selected: choice };
          savedTakes.current = updated;
          setTakes(updated);
        }}
        retake={() => start({ expression: reviewIndex })}
        sheet={readySheet}
        sheetError={sheetError}
        retry={() => retrySheet(attempt => attempt + 1)}
      />}
      {reviewing && reviewView === 'angles' && selectedReference && <>
        <figure className="review-image">
          <img src={selectedReference.url} alt={`${selectedPose?.label} face reference`} />
          <figcaption>{selectedPose?.label}</figcaption>
        </figure>
        <div className="scan-controls review-controls">
          <PhotoStrip references={references} active={selected} select={select} />
          <div className="review-actions">
            <button className="scan-button secondary" onClick={() => start(selected)}><RotateCcw size={16} aria-hidden="true" /> Retake {selectedPose?.label.toLowerCase()}</button>
            <a className="scan-button secondary" href={selectedReference.url} download={referenceName(selected)}><Download size={16} aria-hidden="true" /> Save this photo</a>
          </div>
          {zip ? <a className="scan-button secondary" href={zip} download="face-references.zip"><Download size={19} aria-hidden="true" /> Download all {count} photos</a>
            : <p className="archive-status" role="status">{zipError ? 'The ZIP couldn’t be prepared. You can save each photo individually.' : 'Preparing your photos…'}</p>}
          {count < poses.length && <button className="scan-button quiet extra-angles" onClick={() => start('extra')}>
            {count === 3 ? 'Add chin angles' : 'Add the final angle'}<ChevronRight size={17} aria-hidden="true" />
          </button>}
        </div>
      </>}
      {reviewing && <div className="scan-controls scan-review-footer">
        {readyScan ? <>
          <PrivateScan upload={readyScan.blob} />
          <a className="scan-button secondary" href={readyScan.url} download={scanArchiveName}>
            <Download size={19} aria-hidden="true" /> Download full scan
          </a>
        </> : <p className="archive-status" role="status">{scanFileError ? 'The full scan couldn’t be prepared.' :
          sheetError ? 'Generate the character sheet to save the full scan.' : 'Preparing your full scan…'}</p>}
        {scanFileError && <button className="scan-button secondary" onClick={() => retryScanFile(attempt => attempt + 1)}>Prepare scan again</button>}
        <button className="scan-button quiet discard" onClick={reset}>Discard and start over</button>
      </div>}
    </main>
  </div>;
}

createRoot(document.getElementById('face-scan')!).render(<FaceScan />);
