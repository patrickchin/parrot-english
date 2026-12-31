import { createLandmarker } from './landmarks';

const ready = createLandmarker();
void ready.then(() => postMessage({ type: 'ready' }), () => postMessage({ type: 'error' }));

self.addEventListener('message', async (event: MessageEvent<{ frame: ImageBitmap; time: number }>) => {
  const { frame, time } = event.data;
  try {
    postMessage({ type: 'reading', value: (await ready).read(frame, time) });
  } catch {
    postMessage({ type: 'error' });
  } finally {
    frame.close();
  }
});
