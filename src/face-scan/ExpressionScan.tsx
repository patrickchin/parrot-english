import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Camera, Check, Download, Grid3X3, LockKeyhole, RotateCcw, ScanFace, X } from 'lucide-react';
import { captureJpeg, withTrackedCamera } from './capture';
import { characterSheetName, expressionPhotoName, expressions, renderExpressionSheet, type ExpressionShot } from './expression-sheet';
import { frontFramingCue } from './pose';
import { PrivatePhotos } from './PrivatePhotos';

type Stage = 'intro' | 'camera' | 'loading' | 'live' | 'pick' | 'paused' | 'review';
type Burst = { nextAt: number; deadline: number; shots: ExpressionShot[] };
const centerCue = 'Center your face in the guide';
const initialShots = () => Array<ExpressionShot | undefined>(expressions.length).fill(undefined);

function useFileUrl(blob?: Blob) {
  const [file, setFile] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) { setFile(undefined); return; }
    const url = URL.createObjectURL(blob);
    setFile({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return file?.blob === blob ? file?.url : undefined;
}

function ShotImage({ shot }: { shot: ExpressionShot }) {
  const url = useFileUrl(shot.blob);
  return url ? <img src={url} alt="" /> : null;
}

export function ExpressionScan({ back }: { back: () => void }) {
  const [stage, setStage] = useState<Stage>('intro');
  const [shots, setShots] = useState(initialShots);
  const [index, setIndex] = useState(0);
  const [cue, setCue] = useState(centerCue);
  const [ready, setReady] = useState(false);
  const [taking, setTaking] = useState(false);
  const [candidates, setCandidates] = useState<ExpressionShot[]>([]);
  const [choice, choose] = useState(0);
  const [message, setMessage] = useState('');
  const [sheet, setSheet] = useState<Blob>();
  const [renderError, setRenderError] = useState(false);
  const [renderAttempt, retryRender] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const session = useRef<AbortController | null>(null);
  const burst = useRef<Burst | null>(null);
  const picking = useRef(false);
  const returning = useRef(false);
  const sheetUrl = useFileUrl(sheet);
  const photoUrl = useFileUrl(shots[index]?.blob);
  const expression = expressions[index];
  const dark = stage === 'camera' || stage === 'loading' || stage === 'live' || stage === 'pick';
  const approved = shots.filter((shot): shot is ExpressionShot => !!shot);
  const currentPrompt = stage === 'review' ? null : index;

  function stopCamera() {
    session.current?.abort();
    session.current = null;
    burst.current = null;
    picking.current = false;
    setTaking(false);
  }

  function pause(text: string) {
    if (!session.current) return;
    stopCamera();
    setCandidates([]);
    setMessage(text);
    setStage('paused');
  }

  useEffect(() => {
    function hidden() {
      if (document.visibilityState === 'hidden') pause('The camera paused when you left this tab.');
    }
    function leaving() {
      stopCamera();
      setShots(initialShots());
      setCandidates([]);
      setSheet(undefined);
      setStage('intro');
      setIndex(0);
      returning.current = false;
    }
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', leaving);
    return () => {
      session.current?.abort();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', leaving);
    };
  }, []);

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#141320' : '#f8f7fc');
  }, [dark]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [stage, currentPrompt]);

  useEffect(() => {
    setSheet(undefined);
    setRenderError(false);
    if (stage !== 'review') return;
    let current = true;
    const selected = shots.filter((shot): shot is ExpressionShot => !!shot);
    void renderExpressionSheet(selected).then(blob => {
      if (current) setSheet(blob);
    }).catch(() => { if (current) setRenderError(true); });
    return () => { current = false; };
  }, [stage, shots, renderAttempt]);

  function start() {
    if (!video.current || session.current) return;
    const controller = new AbortController();
    session.current = controller;
    const { signal } = controller;
    setCue(centerCue);
    setReady(false);
    setMessage('');
    void withTrackedCamera({
      video: video.current, signal, onPhase: setStage,
      onInterrupted: () => pause('The camera disconnected. Reconnect it to resume.'),
    }, async nextFrame => {
      for (;;) {
        if (picking.current) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          signal.throwIfAborted();
          continue;
        }
        const capture = burst.current;
        const { now, ratio, reading, still } = await nextFrame(!!capture && performance.now() >= capture.nextAt);
        const hint = frontFramingCue(reading, ratio);
        const inFrame = hint === 'Hold still';
        setReady(inFrame);
        setCue(inFrame ? 'Face centered' : hint);
        if (!capture) continue;
        if (now >= capture.nextAt && still && inFrame && reading.face) {
          const { face } = reading;
          // The tracker and the still describe the same uncropped camera frame.
          const eyes = face.eyes ?? { x: face.x, y: face.y - face.height * .14, span: face.width * .54 };
          capture.shots.push({ blob: await captureJpeg(still), eyes });
          signal.throwIfAborted();
          capture.nextAt = now + 235;
        }
        if (capture.shots.length < 3 && now < capture.deadline) continue;
        burst.current = null;
        setTaking(false);
        if (!capture.shots.length) {
          setMessage('Keep your face centered and try again.');
          continue;
        }
        picking.current = true;
        choose(Math.floor(capture.shots.length / 2));
        setCandidates(capture.shots);
        setStage('pick');
      }
    }).catch(error => {
      if (!signal.aborted) pause(error instanceof Error ? error.message : 'The camera paused. Try again.');
    });
  }

  function take() {
    if (!ready || burst.current) return;
    const now = performance.now();
    setMessage('');
    setTaking(true);
    burst.current = { nextAt: now + 350, deadline: now + 3000, shots: [] };
  }

  function useShot() {
    const shot = candidates[choice];
    if (!shot) return;
    const updated = shots.map((current, position) => position === index ? shot : current);
    setShots(updated);
    setCandidates([]);
    if (updated.every(Boolean)) {
      stopCamera();
      if (!returning.current) setIndex(0);
      returning.current = false;
      setStage('review');
    } else {
      picking.current = false;
      setIndex(updated.findIndex(current => !current));
      setStage('live');
    }
  }

  function returnToSheet() {
    stopCamera();
    setCandidates([]);
    returning.current = false;
    setStage('review');
  }

  const title = stage === 'intro' ? 'Character sheet' : stage === 'review' ? 'Your character sheet' :
    stage === 'paused' ? 'Capture paused' : stage === 'pick' ? `Pick your ${expression.label.toLowerCase()} shot` : expression.label;

  return <div className="scan-page expression-page" data-mode={dark ? 'capture' : stage}>
    <header className="scan-header">
      <span className="scan-brand"><ScanFace size={24} strokeWidth={1.8} aria-hidden="true" /> Parrotbook</span>
      {dark ? <div className="expression-camera-controls">
        {(stage === 'live' || stage === 'pick') && <span className="expression-camera-status">Camera on</span>}
        <button className="icon-button scan-close" aria-label="Pause expression capture" onClick={() => pause('Your selected shots are ready to resume.')}>
          <X size={23} aria-hidden="true" />
        </button>
      </div> : <span className="scan-privacy"><LockKeyhole size={14} aria-hidden="true" /> On-device</span>}
    </header>
    <main className="scan-layout expression-layout">
      {stage === 'intro' && <div className="expression-mark" aria-hidden="true"><Grid3X3 strokeWidth={1.25} size={56} /></div>}
      <section className="scan-copy">
        {dark && <p className="scan-step">Expression {index + 1} of {expressions.length}</p>}
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        {stage === 'intro' && <p>Capture nine expressions for your AI character or video reference.</p>}
        {(stage === 'camera' || stage === 'loading' || stage === 'live') && <p className="expression-cue">{expression.cue}</p>}
        {stage === 'pick' && <p className="expression-cue">Choose the frame that feels most natural.</p>}
        {stage === 'paused' && <p role="status">{message}</p>}
      </section>

      <div className="capture-preview expression-preview" hidden={!dark || stage === 'pick'} data-preview={stage}>
        <div className="capture-lens expression-lens" data-ready={ready} data-taking={taking}>
          <video ref={video} autoPlay muted playsInline disablePictureInPicture aria-hidden="true" />
          <span className="expression-outline" aria-hidden="true" />
          {stage === 'loading' && <span className="capture-spinner" aria-hidden="true" />}
        </div>
      </div>

      {(stage === 'camera' || stage === 'loading' || stage === 'live') && <div className="scan-controls expression-shutter">
        <p className="expression-status" role="status">{stage === 'camera' ? 'Allow camera access' :
          stage === 'loading' ? 'Preparing face tracking…' : taking ? 'Taking photos…' : message || cue}</p>
        <button className="scan-button primary" disabled={stage !== 'live' || !ready || taking} onClick={take}>
          <Camera size={19} aria-hidden="true" /> Take photos
        </button>
        {returning.current && <button className="scan-button quiet" onClick={returnToSheet}>Keep original and go back</button>}
      </div>}

      {stage === 'pick' && <>
        <div className="expression-selected"><ShotImage shot={candidates[choice]} /></div>
        <div className="expression-choices" role="group" aria-label="Candidate photos">
          {candidates.map((shot, candidate) => <button key={candidate} className="photo-tile"
            aria-label={`Select shot ${candidate + 1}`} aria-pressed={choice === candidate} onClick={() => choose(candidate)}>
            <ShotImage shot={shot} /><span>Shot {candidate + 1}</span>
          </button>)}
        </div>
        <div className="scan-controls">
          <button className="scan-button primary" onClick={useShot}><Check size={19} aria-hidden="true" /> Use this shot</button>
          <button className="scan-button quiet" onClick={() => {
            picking.current = false;
            setCandidates([]);
            setReady(false);
            setStage('live');
          }}><RotateCcw size={16} aria-hidden="true" /> Retake {expression.label.toLowerCase()}</button>
          {returning.current && <button className="scan-button quiet" onClick={returnToSheet}>Keep original and go back</button>}
        </div>
      </>}

      {stage === 'intro' && <div className="scan-controls">
        <p className="setup-tip">Keep the camera at eye level in soft, even light.</p>
        <button className="scan-button primary" onClick={start}><Camera size={19} aria-hidden="true" /> Start expressions</button>
        <PrivatePhotos sheet />
        <button className="scan-button quiet" onClick={back}><ArrowLeft size={17} aria-hidden="true" /> Back to face scan</button>
        <p className="fine-print">Use your own face. Photos stay in this tab until you save them.</p>
      </div>}
      {stage === 'paused' && <div className="scan-controls">
        <p className="setup-tip">{approved.length} of {expressions.length} selected</p>
        <button className="scan-button primary" onClick={start}>Resume expressions</button>
        {returning.current ? <button className="scan-button quiet" onClick={returnToSheet}>Keep original and go back</button> :
          <button className="scan-button quiet" onClick={back}>{approved.length ? 'Discard and go back' : 'Back to face scan'}</button>}
      </div>}

      {stage === 'review' && <>
        {sheetUrl ? <div className="character-sheet-preview">
          <img src={sheetUrl} alt="Nine labeled expressions aligned in a three-by-three grid" />
          <div className="character-sheet-picker" role="group" aria-label="Review a photo">
            {expressions.map((item, position) => <button key={item.id}
              aria-label={`Review ${item.label.toLowerCase()}`} aria-pressed={index === position} onClick={() => setIndex(position)}>
              <span aria-hidden="true">{item.label}</span>
            </button>)}
          </div>
        </div> : <p className="archive-status" role="status">{renderError ? 'The sheet couldn’t be generated.' : 'Building your sheet…'}</p>}
        <div className="scan-controls">
          <div className="review-actions">
            <button className="scan-button secondary" onClick={() => { returning.current = true; start(); }}>
              <RotateCcw size={16} aria-hidden="true" /> Retake {expression.label.toLowerCase()}
            </button>
            {photoUrl && <a className="scan-button secondary" href={photoUrl} download={expressionPhotoName(expression)}>
              <Download size={16} aria-hidden="true" /> Save this photo
            </a>}
          </div>
          {sheet && sheetUrl && <>
            <PrivatePhotos upload={sheet} sheet />
            <a className="scan-button secondary" href={sheetUrl} download={characterSheetName}><Download size={19} aria-hidden="true" /> Download sheet</a>
          </>}
          {renderError && <button className="scan-button primary" onClick={() => retryRender(attempt => attempt + 1)}>Try again</button>}
          <button className="scan-button quiet" onClick={back}><ArrowLeft size={16} aria-hidden="true" /> Back to face scan</button>
        </div>
      </>}
    </main>
  </div>;
}
