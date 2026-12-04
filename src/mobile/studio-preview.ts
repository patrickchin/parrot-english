import { websiteOrigin } from './routes';

export function openStudioPreview(host: HTMLElement, video: string, start: number, events: {
  ready(): void; error(): void; state(playing: boolean): void;
}) {
  const frame = document.createElement('iframe');
  const url = new URL('/studio-preview.html', websiteOrigin);
  url.search = new URLSearchParams({ video, start: String(start) }).toString();
  frame.src = url.href;
  frame.title = 'YouTube';
  frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
  frame.allowFullscreen = true;
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.sandbox.add('allow-scripts', 'allow-same-origin', 'allow-presentation', 'allow-popups');
  let time = start;
  let state = -1;
  const receive = (event: MessageEvent) => {
    if (event.origin !== websiteOrigin || event.source !== frame.contentWindow || event.data?.studioPreview !== true) return;
    const data = event.data;
    if (data.type === 'ready') events.ready();
    if (data.type === 'error') events.error();
    if (data.type === 'time' && typeof data.time === 'number' && Number.isFinite(data.time)) time = data.time;
    if (data.type === 'state' && typeof data.state === 'number') { state = data.state; events.state(state === 1); }
  };
  window.addEventListener('message', receive);
  frame.addEventListener('error', events.error);
  host.append(frame);
  const send = (command: string, time?: number) => frame.contentWindow?.postMessage({ command, time }, websiteOrigin);
  return {
    getCurrentTime: () => time,
    getPlayerState: () => state,
    seekTo: (position: number) => { time = position; send('seek', position); },
    playVideo: () => send('play'),
    pauseVideo: () => send('pause'),
    destroy: () => { window.removeEventListener('message', receive); frame.remove(); },
  };
}
