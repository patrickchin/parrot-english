import type { Expression, ExpressionShot } from './expression-sheet';
import { approachCue, createHold, frontFramingCue, sampleInterval, type Pose, type Reading } from './pose';
import { createTracker } from './tracker';

export type Shot = { blob: Blob; pitch: number };
export type CaptureFeedback = { cue: string; progress: number; captured?: boolean };

export function cameraError(error: unknown) {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Allow camera access for this site in your browser settings, then try again.';
  if (name === 'NotFoundError') return 'Connect a camera or open this page on a device with a front camera.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'Close other apps or tabs using the camera, then try again.';
  return 'The camera didn’t start. Try again in Safari or Chrome.';
}

export function captureJpeg(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      canvas.width = canvas.height = 0;
      if (blob?.type === 'image/jpeg') resolve(blob);
      else reject(new Error('JPEG capture failed'));
    }, 'image/jpeg', 0.94);
  });
}

const nextPaint = () => new Promise<number>(resolve => requestAnimationFrame(resolve));

type CameraOptions = {
  video: HTMLVideoElement;
  signal: AbortSignal;
  onPhase: (phase: 'camera' | 'loading' | 'live') => void;
  onInterrupted: () => void;
};
type CameraFrame = { now: number; ratio: number; reading: Reading; still?: HTMLCanvasElement };
type NextFrame = (saveFrame: boolean) => Promise<CameraFrame>;

export async function withTrackedCamera(
  { video, signal, onPhase, onInterrupted }: CameraOptions,
  run: (next: NextFrame) => Promise<void>,
) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This camera needs a secure browser page. Open the HTTPS address in Safari or Chrome.');
  onPhase('camera');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'user' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
    });
  } catch (error) {
    throw new Error(cameraError(error));
  }
  const ended = () => onInterrupted();
  const releaseCamera = () => {
    stream.getTracks().forEach(track => {
      track.removeEventListener('ended', ended);
      track.stop();
    });
    if (video.srcObject === stream) video.srcObject = null;
  };
  const trackerLifetime = new AbortController();
  const release = () => {
    releaseCamera();
    trackerLifetime.abort();
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    signal.throwIfAborted();
    video.srcObject = stream;
    stream.getVideoTracks().forEach(track => track.addEventListener('ended', ended));
    let startTimeout = 0;
    try {
      await Promise.race([
        video.play(),
        new Promise<never>((_, reject) => { startTimeout = window.setTimeout(() => reject(new Error('Camera start timed out')), 8000); }),
      ]);
    } catch (error) { throw new Error(cameraError(error)); }
    finally { clearTimeout(startTimeout); }
    signal.throwIfAborted();
    onPhase('loading');
    let trackerTimeout = 0;
    const starting = createTracker(trackerLifetime.signal);
    try {
      await Promise.race([
        starting,
        new Promise<never>((_, reject) => { trackerTimeout = window.setTimeout(() => reject(new Error('Face tracking load timed out')), 25000); }),
      ]);
    } catch { throw new Error('Face tracking couldn’t load. Check your connection and try again.'); }
    finally { clearTimeout(trackerTimeout); }
    const tracker = await starting;
    signal.throwIfAborted();
    onPhase('live');

    const input = document.createElement('canvas');
    const still = document.createElement('canvas');
    const draw = input.getContext('2d');
    const drawStill = still.getContext('2d');
    if (!draw || !drawStill) throw new Error('This browser couldn’t read camera frames.');
    let latestSample = -Infinity;
    let lastFrameAt = performance.now();
    let lastVideoTime = -1;
    await run(async saveFrame => {
      for (;;) {
        const now = await nextPaint();
        signal.throwIfAborted();
        if (now - latestSample < sampleInterval) continue;
        if (video.readyState < 2 || !video.videoWidth || video.currentTime === lastVideoTime) {
          if (now - lastFrameAt > 4500) throw new Error('The camera paused. Tap Resume scan when you’re ready.');
          continue;
        }
        lastFrameAt = latestSample = now;
        lastVideoTime = video.currentTime;
        const scale = Math.min(1, 512 / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.round(video.videoWidth * scale), height = Math.round(video.videoHeight * scale);
        if (input.width !== width || input.height !== height) {
          input.width = width;
          input.height = height;
        }
        draw.drawImage(video, 0, 0, width, height);
        if (saveFrame) {
          if (still.width !== video.videoWidth || still.height !== video.videoHeight) {
            still.width = video.videoWidth;
            still.height = video.videoHeight;
          }
          drawStill.drawImage(video, 0, 0);
        }
        const reading = await tracker.read(input, now).catch(() => {
          throw new Error('Face tracking stopped. Tap Resume scan to try again.');
        });
        signal.throwIfAborted();
        if (performance.now() - now > 300) continue;
        const ratio = (width / height) / (video.clientWidth / video.clientHeight);
        return { now, ratio, reading, still: saveFrame ? still : undefined };
      }
    });
  } finally {
    signal.removeEventListener('abort', release);
    release();
  }
}

export async function captureAngles(next: NextFrame, signal: AbortSignal, {
  queue, startingPitch, onPose, onFeedback, onShot,
}: {
  queue: readonly Pose[];
  startingPitch: number;
  onPose: (pose: Pose) => void;
  onFeedback: (feedback: CaptureFeedback) => void;
  onShot: (pose: Pose, shot: Shot) => void;
}) {
  let calibration = startingPitch;
  for (const pose of queue) {
    const hold = createHold(pose.id);
    let saveCandidate = false;
    onPose(pose);
    onFeedback({ cue: approachCue(pose.id), progress: 0 });
    for (;;) {
      const { now, ratio, reading, still } = await next(saveCandidate);
      const result = hold.update(reading, ratio, calibration, now);
      onFeedback(result);
      const capture = result.capture && saveCandidate;
      saveCandidate = result.progress > .45;
      if (!capture || !reading.face || !still) continue;
      const shot = { blob: await captureJpeg(still), pitch: reading.face.pitch };
      signal.throwIfAborted();
      if (pose.id === 'front') calibration = shot.pitch;
      onShot(pose, shot);
      await confirmCapture(signal, onFeedback);
      break;
    }
  }
}

async function confirmCapture(signal: AbortSignal, onFeedback: (feedback: CaptureFeedback) => void) {
  onFeedback({ cue: 'Captured', progress: 1, captured: true });
  await new Promise(resolve => setTimeout(resolve, 330));
  signal.throwIfAborted();
}

export async function captureExpression(next: NextFrame, signal: AbortSignal, expression: Expression, {
  onFeedback, onBurst,
}: {
  onFeedback: (feedback: CaptureFeedback) => void;
  onBurst: (frames: ExpressionShot[]) => void;
}) {
  const preparation = expression.id === 'neutral' ? 1200 : 2000;
  const frames: ExpressionShot[] = [];
  let held = 0;
  let lastFrame: number | undefined;
  let inFrame = false;
  let firstShot: number | undefined;
  let nextShotAt = 0;
  onFeedback({ cue: expression.cue, progress: 0 });

  // Advance the countdown only while a single face is framed. The burst leaves room for expressions in motion.
  for (;;) {
    const saveFrame = frames.length > 0 ? performance.now() + sampleInterval >= nextShotAt : held >= preparation - sampleInterval * 2;
    const { now, ratio, reading, still } = await next(saveFrame);
    const elapsed = lastFrame === undefined ? 0 : now - lastFrame;
    lastFrame = now;
    const hint = frontFramingCue(reading, ratio);
    const wasInFrame = inFrame;
    inFrame = hint === 'Hold still';
    held = inFrame && wasInFrame && elapsed < 320 ? Math.min(preparation, held + elapsed) : 0;
    onFeedback({
      cue: inFrame ? frames.length ? 'Taking photos…' : expression.cue : hint,
      progress: frames.length ? .86 + frames.length * .045 : held / preparation * .86,
    });
    if (inFrame && still && reading.face && (held >= preparation || frames.length > 0) && now >= nextShotAt) {
      const face = reading.face;
      const eyes = face.eyes ?? { x: face.x, y: face.y - face.height * .14, span: face.width * .54 };
      frames.push({ blob: await captureJpeg(still), eyes });
      signal.throwIfAborted();
      firstShot ??= now;
      nextShotAt = now + 235;
    }
    if (frames.length === 3 || (firstShot !== undefined && now - firstShot > 1050)) {
      onBurst(frames);
      await confirmCapture(signal, onFeedback);
      return;
    }
  }
}
