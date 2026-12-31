import { approachCue, createHold, sampleInterval, type Pose } from './pose';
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

function photo(canvas: HTMLCanvasElement, pitch: number) {
  return new Promise<Shot>((resolve, reject) => {
    canvas.toBlob(blob => {
      canvas.width = canvas.height = 0;
      if (blob?.type === 'image/jpeg') resolve({ blob, pitch });
      else reject(new Error('JPEG capture failed'));
    }, 'image/jpeg', 0.94);
  });
}

const nextPaint = () => new Promise<number>(resolve => requestAnimationFrame(resolve));

export async function scan({
  video, queue, startingPitch, signal, onPhase, onPose, onFeedback, onShot, onInterrupted,
}: {
  video: HTMLVideoElement;
  queue: readonly Pose[];
  startingPitch: number;
  signal: AbortSignal;
  onPhase: (phase: 'camera' | 'loading' | 'live') => void;
  onPose: (pose: Pose) => void;
  onFeedback: (feedback: CaptureFeedback) => void;
  onShot: (pose: Pose, shot: Shot) => void;
  onInterrupted: () => void;
}) {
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
    let calibration = startingPitch;
    let latestSample = -Infinity;
    let lastFrameAt = performance.now();
    let lastVideoTime = -1;
    for (const pose of queue) {
      const hold = createHold(pose.id);
      let saveCandidate = false;
      onPose(pose);
      onFeedback({ cue: approachCue(pose.id), progress: 0 });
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
        if (saveCandidate) {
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
        const result = hold.update(reading, ratio, calibration, now);
        onFeedback(result);
        const capture = result.capture && saveCandidate;
        saveCandidate = result.progress > .45;
        if (!capture || !reading.face) continue;
        const shot = await photo(still, reading.face.pitch);
        signal.throwIfAborted();
        if (pose.id === 'front') calibration = shot.pitch;
        onShot(pose, shot);
        onFeedback({ cue: 'Captured', progress: 1, captured: true });
        await new Promise(resolve => setTimeout(resolve, 330));
        signal.throwIfAborted();
        break;
      }
    }
  } finally {
    signal.removeEventListener('abort', release);
    release();
  }
}
