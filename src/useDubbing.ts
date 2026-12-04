import { mobileApp } from './mobile/platform';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { asset, type PracticeScene, type Line } from './scene';
import { waveformStep, type WaveformTimeline } from './waveform';
import { encodePcmWav } from './pcm-recording';
import { audibleContextTime, decodeTake, sustainedDrift, waitForAudioClock } from './audio-timing';
import { idleMedia, transitionMedia, type Activity, type MediaEvent } from './media-state';
import { waitForVideo } from './video-events';
import { lineWindow } from './line-window';
import { mediaSnapshot } from './media-diagnostics';

export type Take = { blob: Blob; duration: number; start: number; peaks: number[] };
export type Takes = Record<string, Take>;

export function useDubbing(video: RefObject<HTMLMediaElement | null>, scene: PracticeScene, onTake: (id: string, take: Take) => void) {
  // WebKit's MediaElementAudioSourceNode misreports the media element clock
  // (WebKit #204228). Keep its native output; Chromium shares one audio graph.
  // Reference audio can come from archives that only support native streaming.
  const audioOnly = 'audio' in scene;
  const sharedOutput = !audioOnly && /(?:Chrome|Chromium)\//.test(navigator.userAgent);
  // Worklet callbacks and rendering share one machine, including before React
  // commits a render. This prevents a second capture lifecycle drifting from it.
  const machine = useRef(idleMedia);
  const [state, setState] = useState(idleMedia);
  function dispatch(event: MediaEvent) {
    machine.current = transitionMedia(machine.current, event);
    setState(machine.current);
  }
  const phase = state.phase;
  const error = state.phase === 'idle' ? state.error : '';
  const [diagnostic, setDiagnostic] = useState('');
  const [videoKey, setVideoKey] = useState(0);
  const [buffering, setBuffering] = useState(false);
  const bufferingTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function clearBuffering() {
    clearTimeout(bufferingTimeout.current); bufferingTimeout.current = undefined;
    setBuffering(false);
  }
  const [time, setTime] = useState(0);
  const timeline = useRef<WaveformTimeline>({ time: 0, capture: null });
  const playbackProgress = useRef<HTMLProgressElement>(null);
  const displayedTime = useRef(0);
  function updateTime(value: number, immediate = false) {
    timeline.current.time = value;
    if (playbackProgress.current) playbackProgress.current.value = value;
    // Captions change at their exact boundaries; elapsed text needs only 4 Hz.
    // The waveform reads the frame clock directly, without rendering the player.
    const previous = displayedTime.current;
    if (immediate || Math.floor(previous * 4) !== Math.floor(value * 4) ||
      scene.lines.some(line => (previous < line.start) !== (value < line.start) || (previous < line.end) !== (value < line.end))) {
      displayedTime.current = value; setTime(value);
    }
  }
  const operation = useRef(0);
  const cancellation = useRef(new AbortController());
  const frame = useRef(0);
  const stream = useRef<MediaStream | null>(null);
  const context = useRef<AudioContext | null>(null);
  const videoAudio = useRef<MediaElementAudioSourceNode | null>(null);
  const originalGain = useRef<GainNode | null>(null);
  const resetVideo = useRef(false);
  function muteOriginal(muted: boolean) {
    if (originalGain.current) originalGain.current.gain.value = muted ? 0 : 1;
    else if (video.current) video.current.muted = muted;
  }
  const waveformModule = useRef<Promise<void> | null>(null);
  const loadWorklet = useCallback((ctx: AudioContext) => {
    const pending = waveformModule.current ??= ctx.audioWorklet.addModule(new URL('./capture-waveform.worklet.js?no-inline', import.meta.url)).catch(error => {
      if (waveformModule.current === pending) waveformModule.current = null;
      throw error;
    });
    return pending;
  }, []);
  const prepareRecording = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') return;
    context.current ??= new AudioContext();
    await loadWorklet(context.current);
  }, [loadWorklet]);
  const sources = useRef<AudioBufferSourceNode[]>([]);
  const finishRecording = useRef<(() => void) | null>(null);
  const backing = useRef<{ controller: AbortController; pending: Promise<AudioBuffer> } | null>(null);
  const loadBacking = useCallback((ctx: AudioContext) => {
    if ('audio' in scene || !scene.backing) return;
    if (!backing.current) {
      const controller = new AbortController();
      const pending = fetch(asset(scene, scene.backing), { signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error('errors.backingLoad');
        return ctx.decodeAudioData(await response.arrayBuffer());
      }).catch(error => {
        if (backing.current?.pending === pending) backing.current = null;
        throw error;
      });
      backing.current = { controller, pending };
    }
    return backing.current.pending;
  }, [scene]);
  const decodedTakes = useRef(new WeakMap<Blob, Promise<AudioBuffer>>());
  const preparePlayback = useCallback(async (takes: Takes) => {
    const recordings = Object.values(takes);
    if (!recordings.length) return;
    const ctx = context.current ??= new AudioContext();
    await Promise.all([loadBacking(ctx), ...recordings.map(take => decodeTake(decodedTakes.current, ctx, take.blob))]);
  }, [loadBacking]);
  const captureCleanup = useRef<(() => void) | null>(null);
  const trace = useRef<(ReturnType<typeof mediaSnapshot> & { event: string; details: Record<string, unknown> })[]>([]);
  function log(event: string, details: Record<string, unknown> = {}) {
    trace.current.push({ ...mediaSnapshot(video.current, context.current), event, details: { ...details, originalGain: originalGain.current?.gain.value } });
    if (trace.current.length > 24) trace.current.shift();
  }

  function release() {
    clearBuffering();
    operation.current++;
    cancellation.current.abort(); cancellation.current = new AbortController();
    timeline.current.capture = null;
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    captureCleanup.current?.(); captureCleanup.current = null;
    finishRecording.current = null;
    for (const source of sources.current) { try { source.stop(); } catch { /* Already ended. */ } }
    sources.current = [];
    muteOriginal(false);
    if (video.current) { video.current.pause(); updateTime(video.current.currentTime, true); }
  }

  function stop(error?: string, reason = error, details: Record<string, unknown> = {}) {
    if (error) {
      log(reason ?? 'error', details);
      const report = JSON.stringify({ revision: __APP_REVISION__, when: new Date().toISOString(),
        browser: navigator.userAgent, output: sharedOutput ? 'shared' : 'native', visibility: document.visibilityState, phase: machine.current.phase,
        preparation: machine.current.phase === 'loading' ? { activity: machine.current.activity, stage: machine.current.stage } : undefined,
        error: /^errors\.[A-Za-z]+$/.test(error) ? error : 'unexpected', events: trace.current }, null, 2);
      setDiagnostic(report);
      console.warn('Parrotbook media failure', report);
    }
    release();
    if (resetVideo.current) {
      resetVideo.current = false;
      setVideoKey(key => key + 1);
    }
    dispatch({ type: 'STOP', error });
  }

  function setError(error: string) {
    if (error) stop(error); else dispatch({ type: 'CLEAR_ERROR' });
  }
  function begin(activity: Activity) {
    stop();
    trace.current = []; setDiagnostic(''); log('start', { activity });
    const id = operation.current;
    dispatch({ type: 'START', operation: id, activity });
    return id;
  }
  function advance(type: Exclude<MediaEvent['type'], 'START' | 'STOP' | 'CLEAR_ERROR'>, id: number) {
    if (id === operation.current) log(type);
    dispatch({ type, operation: id });
  }
  function fail(id: number, error: unknown) {
    if (id === operation.current) stop(error instanceof Error ? error.message : "errors.mediaInterrupted",
      error instanceof Error && typeof error.cause === 'string' ? error.cause : 'exception',
      { exception: error instanceof Error ? error.name : typeof error });
  }
  function readyAudio(ctx: AudioContext) {
    const signal = cancellation.current.signal;
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const deadline = setTimeout(() => finish(new Error("errors.mediaInterrupted", { cause: 'audio-resume-timeout' })), 8000);
      const finish = (error?: unknown) => {
        if (settled) return;
        settled = true; clearTimeout(deadline); signal.removeEventListener('abort', cancelled);
        if (error) {
          log('audio-resume-failed');
          // A media element can belong to only one AudioContext. Replace it
          // together with a failed context so the next tap can retry cleanly.
          if (videoAudio.current?.context === ctx) { videoAudio.current = null; originalGain.current = null; resetVideo.current = true; }
          // A stuck mobile audio session must not be reused by the next attempt.
          if (context.current === ctx) {
            context.current = null; waveformModule.current = null;
            backing.current?.controller.abort(); backing.current = null;
          }
          void ctx.close().catch(() => {});
          reject(error);
        } else resolve();
      };
      const cancelled = () => finish(new DOMException('Cancelled', 'AbortError'));
      signal.addEventListener('abort', cancelled, { once: true });
      ctx.resume().then(() => {
        if (settled) return;
        if (ctx.state !== 'running') throw new Error("errors.mediaInterrupted", { cause: 'audio-resume-state' });
        if (sharedOutput && !videoAudio.current) {
          // One output for the picture, original voices, and recorded voices.
          // Independent Android media sinks change clocks when the original is
          // muted, making otherwise healthy capture/replay appear out of sync.
          const source = ctx.createMediaElementSource(video.current!);
          const gain = ctx.createGain();
          source.connect(gain).connect(ctx.destination); videoAudio.current = source; originalGain.current = gain;
        }
        finish();
      }).catch(finish);
    });
  }
  function playVideo(el: HTMLMediaElement, id: number, options: Parameters<typeof waitForVideo>[3] = {}) {
    if (id !== operation.current) throw new DOMException('Cancelled', 'AbortError');
    return waitForVideo(el, 'playing', cancellation.current.signal, {
      progress: true, timeoutMessage: "errors.videoPlayback",
      start: () => el.play().catch(error => {
        if (error instanceof DOMException && error.name === 'NotAllowedError') throw new Error("errors.videoPlayback");
        throw error;
      }), onLateError: error => fail(id, error), ...options,
    });
  }

  useEffect(() => {
    const hidden = () => { if (document.hidden) stop(); };
    const el = video.current;
    const events = ['play', 'playing', 'canplay', 'pause', 'waiting', 'stalled', 'seeking', 'seeked', 'error', 'ended'];
    const observed = (event: Event) => {
      log('video.' + event.type);
      if (event.type === 'seeked' && el && machine.current.phase === 'idle') updateTime(el.currentTime, true);
      if (event.type === 'playing' || event.type === 'canplay') clearBuffering();
      if (event.type === 'waiting' && ['preview', 'recording', 'replay', 'listening'].includes(machine.current.phase)) {
        setBuffering(true);
        bufferingTimeout.current ??= setTimeout(() => stop('errors.videoBuffering'), 8000);
      }
    };
    document.addEventListener('visibilitychange', hidden);
    const nativePause = import.meta.env.MODE === 'mobile' && mobileApp ? import('@capacitor/app').then(({ App }) => App.addListener('pause', () => stop())).catch(() => undefined) : undefined;
    events.forEach(event => el?.addEventListener(event, observed));
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      void nativePause?.then(listener => listener?.remove());
      events.forEach(event => el?.removeEventListener(event, observed));
      stop();
      backing.current?.controller.abort(); backing.current = null;
      void context.current?.close();
      context.current = null; waveformModule.current = null;
    };
  }, [videoKey]);

  function prepareVideo() {
    const el = video.current;
    if (!el || el.error || el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return;
    // Chromium can finish its in-flight preload. Safari may stop at metadata,
    // so use this trusted tap to ask it for playable media.
    if (!sharedOutput || el.networkState !== HTMLMediaElement.NETWORK_LOADING) el.load();
  }

  function endOfScene(el: HTMLMediaElement) {
    return Number.isFinite(el.duration) ? Math.min(scene.duration, el.duration) : scene.duration;
  }

  function playbackStart() {
    const el = video.current;
    return el && el.currentTime < endOfScene(el) - .05 ? el.currentTime : 0;
  }

  function seek(position: number) {
    const el = video.current;
    const phase = machine.current.phase;
    if (!el || el.error || el.readyState < HTMLMediaElement.HAVE_METADATA || !Number.isFinite(position) ||
        !['idle', 'preview', 'replay'].includes(phase)) return;
    if (phase === 'replay') stop();
    const time = Math.max(0, Math.min(endOfScene(el), position));
    if (el.currentTime !== time) el.currentTime = time;
    updateTime(el.currentTime, true);
  }

  async function readyVideo(start: number, muted: boolean) {
    const el = video.current;
    if (!el || el.error) throw new Error("errors.videoPlayback");
    const id = operation.current, signal = cancellation.current.signal;
    muteOriginal(muted);
    if (Math.abs(el.currentTime - start) > 0.025) {
      await waitForVideo(el, 'seeked', signal, { start: () => { el.currentTime = start; } });
    } else if (el.seeking) {
      // currentTime changes before a seek settles, including a reset to zero.
      await waitForVideo(el, 'seeked', signal);
    }
    signal.throwIfAborted();
    if (el.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) await waitForVideo(el, 'canplay', signal);
    signal.throwIfAborted();
    advance('VIDEO_READY', id);
    return el;
  }

  // Recording and playback share cancellation, end handling, and sync checks.
  function watch(id: number, end: number, { audio, mute, seekable = false, onEnd = () => stop() }: {
    audio?: { context: AudioContext; position: () => number; reason: 'capture-drift' | 'replay-drift' };
    mute?: (time: number) => boolean;
    seekable?: boolean;
    onEnd?: () => void;
  } = {}) {
    const drifted = sustainedDrift();
    const tick = () => {
      const el = video.current;
      if (id !== operation.current || !el || machine.current.phase === 'saving') return;
      if (seekable && el.seeking) { frame.current = requestAnimationFrame(tick); return; }
      if (el.ended || el.currentTime >= end) { onEnd(); return; }
      if (el.paused || el.seeking || el.playbackRate !== 1) {
        stop("errors.mediaInterrupted", el.paused ? 'video-paused' : el.seeking ? 'video-seeking' : 'video-rate'); return;
      }
      if (audio) {
        const drift = audio.position() - el.currentTime;
        if (audio.context.state !== 'running' || drifted(drift)) {
          stop("errors.mediaInterrupted", audio.context.state !== 'running' ? 'audio-state' : audio.reason, { drift }); return;
        }
      }
      if (mute) muteOriginal(mute(el.currentTime));
      updateTime(el.currentTime);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }

  async function preview(line?: Line) {
    const start = line?.start ?? playbackStart();
    const id = begin('preview');
    updateTime(start, true);
    try {
      prepareVideo();
      const audioReady = sharedOutput ? readyAudio(context.current ??= new AudioContext()) : undefined;
      const [el] = await Promise.all([readyVideo(start, false), audioReady]);
      await playVideo(el, id);
      if (id !== operation.current) return;
      advance('PLAYING', id); watch(id, line?.end ?? scene.duration, { seekable: !line });
    } catch (e) { fail(id, e); }
  }

  function listen(take: Take, line: Line) {
    return replay({ [line.id]: take }, line);
  }

  async function record(line: Line) {
    const id = begin('recording');
    const window = lineWindow(scene, line);
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
      setError("errors.recordingUnsupported"); return;
    }
    updateTime(window.start, true);
    try {
      prepareVideo();
      const ctx = context.current ??= new AudioContext();
      const workletReady = loadWorklet(ctx);
      // Permission and module loading can overlap. Report permission errors first.
      void workletReady.catch(() => {});
      // Safari can keep a context suspended until microphone permission resolves.
      void ctx.resume().catch(() => {});
      const captured = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })
        .catch(error => { throw new Error(microphoneMessage(error)); });
      if (id !== operation.current) { captured.getTracks().forEach(track => track.stop()); return; }
      stream.current = captured; advance('MICROPHONE_GRANTED', id);
      const input = ctx.createMediaStreamSource(captured);
      captureCleanup.current = () => input.disconnect();
      await workletReady;
      if (id !== operation.current) { input.disconnect(); return; }
      advance('WORKLET_READY', id);
      const detail = new AudioWorkletNode(ctx, 'capture-waveform', { channelCount: 1, channelCountMode: 'explicit' });
      input.connect(detail).connect(ctx.destination);
      const signal = cancellation.current.signal;
      let saveTimeout: ReturnType<typeof setTimeout> | undefined;
      const disconnectInput = () => {
        clearTimeout(saveTimeout);
        input.disconnect(); detail.disconnect(); detail.port.close();
      };
      captureCleanup.current = disconnectInput;
      await readyAudio(ctx);
      if (id !== operation.current) return;
      advance('AUDIO_READY', id);
      const chunks: Float32Array[] = [], peaks: number[] = [];
      const live = { start: window.start, peaks };
      timeline.current.capture = live;
      let captureContextStart = 0, captureStart = window.start;
      detail.port.onmessage = event => {
        if (id !== operation.current) return;
        const data = event.data;
        if (data.type === 'data') { chunks.push(data.samples); peaks.push(...data.peaks); }
        if (data.type !== 'stopped' || machine.current.phase !== 'saving') return;
        // The audio thread sends its final partial block before this acknowledgement.
        disconnectInput();
        if (captureCleanup.current === disconnectInput) captureCleanup.current = null;
        captured.getTracks().forEach(track => track.stop());
        stream.current = null; finishRecording.current = null;
        const frames = chunks.reduce((total, chunk) => total + chunk.length, 0);
        const duration = frames / ctx.sampleRate;
        const preroll = Math.max(0, window.voiceStart - captureStart);
        const peak = peaks.slice(Math.ceil(preroll / waveformStep), Math.ceil((window.voiceEnd - captureStart) / waveformStep)).reduce((max, value) => Math.max(max, value), 0);
        if (duration - preroll < 0.3 || peak < 0.003) {
          setError("errors.quietRecording"); return;
        }
        const blob = encodePcmWav(chunks, ctx.sampleRate);
        onTake(line.id, { blob, duration, start: captureStart, peaks });
        release();
        advance('SAVED', id);
      };
      detail.onprocessorerror = () => { if (id === operation.current) stop("errors.recordingInterrupted"); };
      captured.getAudioTracks().forEach(track => { track.onended = () => {
        if (id === operation.current && (machine.current.phase === 'loading' || machine.current.phase === 'recording')) stop("errors.microphoneDisconnected");
      }; });
      const el = await readyVideo(window.start, audioOnly || window.start >= line.start);
      if (id !== operation.current) return;
      // Acknowledge the first retained PCM frame before releasing the picture.
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => finish(new Error("errors.microphoneTimeout")), 8000);
        const finish = (error?: unknown) => {
          clearTimeout(timeout); detail.port.removeEventListener('message', ready); signal.removeEventListener('abort', cancelled);
          error ? reject(error) : resolve();
        };
        const ready = (event: MessageEvent) => {
          if (event.data.type !== 'started') return;
          captureContextStart = event.data.time; finish();
        };
        const cancelled = () => finish(new DOMException('Cancelled', 'AbortError'));
        detail.port.addEventListener('message', ready); signal.addEventListener('abort', cancelled, { once: true });
        detail.port.postMessage('start');
      });
      if (id !== operation.current) return;
      // A started worklet can acknowledge its first quantum before the native
      // audio clock parks during device startup. Keep the picture paused until
      // capture is advancing, just as replay waits for its output clock.
      await waitForAudioClock(ctx, cancellation.current.signal);
      if (id !== operation.current) return;
      advance('CAPTURE_READY', id);
      const alignCapture = () => {
        // Both the WAV and live peaks start at this exact audio-context frame.
        captureStart = el.currentTime - (ctx.currentTime - captureContextStart);
        live.start = captureStart;
        log('capture-started', { captureStart, captureContextStart });
      };
      const androidApp = mobileApp && /Android/.test(navigator.userAgent);
      await playVideo(el, id, { onReady: androidApp ? undefined : alignCapture });
      if (id !== operation.current) return;
      // Android WebView can report a provisional frame while the playing
      // event is settling. Read the clock after the playback wait completes.
      if (androidApp) alignCapture();
      advance('PLAYING', id);
      finishRecording.current = () => {
        if (machine.current.phase !== 'recording') return;
        cancelAnimationFrame(frame.current); el.pause(); updateTime(el.currentTime, true); advance('FINISH', id);
        saveTimeout = setTimeout(() => { if (id === operation.current) stop("errors.recordingInterrupted"); }, 8000);
        detail.port.postMessage('stop');
      };
      watch(id, window.end, {
        audio: { context: ctx, position: () => captureStart + ctx.currentTime - captureContextStart, reason: 'capture-drift' },
        mute: time => audioOnly || (time >= line.start && time < line.end),
        onEnd: finishRecording.current,
      });
    } catch (e) { fail(id, e); }
  }

  async function replay(takes: Takes, line?: Line) {
    const window = line && lineWindow(scene, line);
    const start = window?.start ?? playbackStart();
    const end = window?.end ?? scene.duration;
    const id = begin(line ? 'listening' : 'replay');
    const remaining = scene.lines.filter(turn => takes[turn.id] && (line ? turn.id === line.id : turn.end > start));
    updateTime(start, true);
    try {
      prepareVideo();
      context.current ??= new AudioContext();
      const ctx = context.current;
      const backingReady = remaining.length ? loadBacking(ctx) : undefined;
      void backingReady?.catch(() => {});
      await readyAudio(ctx);
      if (id !== operation.current) return;
      if (!remaining.length) {
        advance('USE_ORIGINAL', id);
        const el = await readyVideo(start, false);
        await playVideo(el, id);
        if (id !== operation.current) return;
        advance('PLAYING', id); watch(id, end); return;
      }
      // Keep the output clock running through the lead-in, even when the first
      // voice starts later. A fresh WebKit context can otherwise park at sample 128.
      const output = ctx.createBufferSource(); output.buffer = ctx.createBuffer(1, 128, ctx.sampleRate); output.loop = true;
      output.connect(ctx.destination); output.start();
      output.onended = () => output.disconnect(); sources.current.push(output);
      await waitForAudioClock(ctx, cancellation.current.signal);
      if (id !== operation.current) return;
      advance('AUDIO_READY', id);
      const buffers = await Promise.all(remaining.map(async line => ({
        line, buffer: await decodeTake(decodedTakes.current, ctx, takes[line.id].blob),
      })));
      if (id !== operation.current) return;
      advance('TAKES_READY', id);
      const backingBuffer = await backingReady;
      if (id !== operation.current) return;
      advance('BACKING_READY', id);
      const el = await readyVideo(start, (audioOnly && !!line) || scene.lines.some(l => takes[l.id] && start >= l.start && start < l.end));
      if (id !== operation.current) return;
      // Wait for real picture startup before scheduling any voice. A healthy
      // native play() can take hundreds of milliseconds after canplay; starting
      // Web Audio first made that delay audible and imposed a brittle 120 ms limit.
      await playVideo(el, id);
      if (id !== operation.current) return;
      let base = audibleContextTime(ctx) - el.currentTime;
      const firstVoice = Math.min(...buffers.map(({ line }) => Math.max(start, lineWindow(scene, line).voiceStart, takes[line.id].start)));
      const needsLeadIn = ctx.currentTime - (base + firstVoice) > 0.12;
      if (needsLeadIn) {
        // The picture is warm now, but this output device cannot render the
        // opening voice in time. Rewind and queue its full opening ahead of the
        // speaker, then start the picture when those samples reach the output.
        el.pause();
        await readyVideo(start, (audioOnly && !!line) || scene.lines.some(l => takes[l.id] && start >= l.start && start < l.end));
        if (id !== operation.current) return;
        base = ctx.currentTime + 0.06 - start;
      }
      if (backingBuffer) {
        const music = ctx.createBufferSource(); music.buffer = backingBuffer;
        const now = ctx.currentTime;
        const gain = ctx.createGain(); gain.gain.setValueAtTime(0, now);
        for (const { line } of buffers) {
          const from = Math.max(now, base + line.start), to = base + line.end;
          if (to <= from) continue;
          const fade = Math.min(0.015, (to - from) / 2);
          gain.gain.setValueAtTime(0, from);
          gain.gain.linearRampToValueAtTime(1, from + fade);
          gain.gain.setValueAtTime(1, to - fade);
          gain.gain.linearRampToValueAtTime(0, to);
        }
        const musicStart = Math.max(ctx.currentTime, base + start);
        music.connect(gain).connect(ctx.destination); music.start(musicStart, musicStart - base);
        music.onended = () => gain.disconnect(); sources.current.push(music);
      }
      for (const { line, buffer } of buffers) {
        const takeStart = takes[line.id].start;
        const window = lineWindow(scene, line);
        const voiceStart = Math.max(start, window.voiceStart, takeStart);
        const offset = voiceStart - takeStart;
        const duration = Math.min(buffer.duration, window.voiceEnd - takeStart) - offset;
        if (duration <= 0) continue;
        const source = ctx.createBufferSource(); source.buffer = buffer; source.connect(ctx.destination);
        source.start(Math.max(0, base + voiceStart), offset, duration);
        source.onended = () => source.disconnect(); sources.current.push(source);
      }
      log('replay-scheduled', { base, start, end, firstVoice, needsLeadIn });
      if (needsLeadIn) await playVideo(el, id, { delay: Math.max(0, (base + start - audibleContextTime(ctx)) * 1000) });
      if (id !== operation.current) return;
      advance('PLAYING', id);
      watch(id, end, {
        audio: { context: ctx, position: () => audibleContextTime(ctx) - base, reason: 'replay-drift' },
        mute: time => (audioOnly && !!line) || scene.lines.some(line => takes[line.id] && time >= line.start && time < line.end),
      });
    } catch (e) { fail(id, e); }
  }

  return { phase, buffering, time, timeline, playbackProgress, videoKey, error, diagnostic, setError, prepareVideo, prepareRecording, preparePlayback, seek, stop: () => stop(), preview, record, replay, listen, finish: () => finishRecording.current?.() };
}

function microphoneMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return "errors.microphoneDenied";
    if (error.name === 'NotFoundError') return "errors.microphoneMissing";
    if (error.name === 'NotReadableError') return "errors.microphoneBusy";
  }
  return error instanceof Error ? error.message : "errors.mediaInterrupted";
}
