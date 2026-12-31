import type { Reading } from './pose';

type Tracker = { read(frame: HTMLCanvasElement, time: number): Promise<Reading>; close(): void };

async function workerTracker(signal: AbortSignal): Promise<Tracker> {
  const worker = new Worker(new URL('./landmarks.worker.ts', import.meta.url));
  let pending: { resolve: (value: Reading) => void; reject: (error: Error) => void } | undefined;
  let closed = false;
  const stop = () => {
    worker.terminate();
    closed = true;
    pending?.reject(new Error('Face tracker closed'));
    pending = undefined;
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Face tracker took too long to load')), 12000);
      function finish(error?: Error) {
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        if (error) reject(error);
        else resolve();
      }
      function cancel() { finish(new Error('Face tracker closed')); }
      signal.addEventListener('abort', cancel, { once: true });
      worker.onerror = () => finish(new Error('Face tracker unavailable'));
      worker.onmessage = ({ data }) => finish(data.type === 'ready' ? undefined : new Error('Face tracker unavailable'));
    });
    worker.onerror = stop;
    worker.onmessage = ({ data }) => {
      if (data.type === 'reading') {
        pending?.resolve(data.value);
        pending = undefined;
      } else stop();
    };
    return {
      close: stop,
      async read(canvas, time) {
        const frame = await createImageBitmap(canvas);
        if (closed) {
          frame.close();
          throw new Error('Face tracker closed');
        }
        const timeout = window.setTimeout(stop, 3000);
        try {
          return await new Promise<Reading>((resolve, reject) => {
            pending = { resolve, reject };
            worker.postMessage({ frame, time }, [frame]);
          });
        } finally {
          clearTimeout(timeout);
        }
      },
    };
  } catch (error) {
    stop();
    throw error;
  }
}

async function fallbackTracker(signal: AbortSignal): Promise<Tracker> {
  signal.throwIfAborted();
  const { createLandmarker } = await import('./landmarks');
  signal.throwIfAborted();
  const detector = await createLandmarker();
  signal.addEventListener('abort', detector.close, { once: true });
  if (signal.aborted) {
    detector.close();
    signal.throwIfAborted();
  }
  return { read: async (frame, time) => detector.read(frame, time), close: detector.close };
}

export async function createTracker(signal: AbortSignal): Promise<Tracker> {
  if (typeof Worker !== 'function' || typeof createImageBitmap !== 'function' ||
      typeof OffscreenCanvas !== 'function') return fallbackTracker(signal);

  let tracker: Tracker;
  try { tracker = await workerTracker(signal); }
  catch { return fallbackTracker(signal); }
  let inWorker = true;
  return {
    async read(frame, time) {
      try { return await tracker.read(frame, time); }
      catch (error) {
        if (!inWorker || signal.aborted) throw error;
        tracker.close();
        inWorker = false;
        tracker = await fallbackTracker(signal);
        return tracker.read(frame, time);
      }
    },
    close: () => tracker.close(),
  };
}
