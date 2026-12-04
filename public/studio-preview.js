(() => {
  const params = new URLSearchParams(location.search);
  const id = params.get('video');
  const start = Math.max(0, Math.floor(Number(params.get('start')) || 0));
  if (window.parent === window || !id || !/^[\w-]{11}$/.test(id)) return;
  // Only the parent frame receives player state. The bridge has no API
  // credentials, storage access on the app origin, or app-side capabilities.
  const report = data => window.parent.postMessage({ studioPreview: true, ...data }, '*');
  let player;
  window.addEventListener('message', event => {
    if (event.source !== window.parent || !['capacitor://localhost', 'https://localhost', 'null'].includes(event.origin) || !player) return;
    const { command, time } = event.data ?? {};
    if (command === 'seek' && Number.isFinite(time) && time >= 0) player.seekTo(time, true);
    if (command === 'play') player.playVideo();
    if (command === 'pause') player.pauseVideo();
  });
  window.onYouTubeIframeAPIReady = () => {
    player = new window.YT.Player('player', {
      width: '100%', height: '100%', videoId: id,
      playerVars: { origin: location.origin, playsinline: 1, rel: 0, start },
      events: {
        onReady: () => {
          report({ type: 'ready' });
          window.setInterval(() => report({ type: 'time', time: player.getCurrentTime() }), 75);
        },
        onError: () => report({ type: 'error' }),
        onStateChange: ({ data }) => report({ type: 'state', state: data }),
      },
    });
  };
  const script = document.createElement('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.async = true;
  script.onerror = () => report({ type: 'error' });
  document.head.append(script);
})();
