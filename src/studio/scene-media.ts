import { AudioBufferSink, BlobSource, BufferTarget, CanvasSink, Conversion, Input, MP4, Mp4OutputFormat, Output, QTFF, WEBM, canEncodeAudio } from 'mediabunny';
import { clipLimit, minimumWindow, roundTime } from './scene-draft';

const formats = [MP4, QTFF, WEBM];

export async function videoDuration(blob: Blob, signal: AbortSignal) {
  const input = new Input({ formats, source: new BlobSource(blob) });
  try {
    const video = await input.getPrimaryVideoTrack();
    const duration = video ? Math.floor(await video.computeDuration() * 100) / 100 : 0;
    signal.throwIfAborted();
    if (!Number.isFinite(duration) || duration < minimumWindow) throw new Error('creator.mediaError');
    return duration;
  } finally { input.dispose(); }
}

export async function waveform(blob: Blob, start: number, end: number, signal: AbortSignal) {
  const input = new Input({ formats, source: new BlobSource(blob) });
  const peaks = new Float32Array(280);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !await track.canDecode()) return peaks;
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(start, end)) {
      signal.throwIfAborted();
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel);
        for (let i = 0; i < samples.length; i += 8) {
          const bucket = Math.floor((timestamp + i / buffer.sampleRate - start) * peaks.length / (end - start));
          if (bucket >= 0 && bucket < peaks.length) peaks[bucket] = Math.max(peaks[bucket], Math.abs(samples[i]));
        }
      }
    }
    return peaks;
  } finally { input.dispose(); }
}

export async function cutClip(blob: Blob, start: number, end: number, signal: AbortSignal, onProgress: (ratio: number) => void) {
  const duration = roundTime(end - start);
  if (duration < minimumWindow || duration > clipLimit) throw new Error('creator.clipError');
  const input = new Input({ formats, source: new BlobSource(blob) });
  const target = new BufferTarget();
  const output = new Output({ target, format: new Mp4OutputFormat() });
  try {
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    if (!video) throw new Error('creator.mediaError');
    if (audio && !await canEncodeAudio('aac')) {
      const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
      registerAacEncoder();
    }
    signal.throwIfAborted();
    const conversion = await Conversion.init({
      input, output, tracks: 'primary', trim: { start, end }, tags: {},
      video: { codec: 'avc' }, audio: { codec: 'aac' },
    });
    if (!conversion.isValid || !conversion.utilizedTracks.includes(video) || audio && !conversion.utilizedTracks.includes(audio)) {
      throw new Error('creator.codecError');
    }
    const cancel = () => { void conversion.cancel().catch(() => {}); };
    signal.throwIfAborted();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      conversion.onProgress = onProgress;
      await conversion.execute();
    } finally { signal.removeEventListener('abort', cancel); }
    signal.throwIfAborted();
    if (!target.buffer?.byteLength) throw new Error('creator.mediaError');
    const clip = new Blob([target.buffer], { type: 'video/mp4' });
    const trimmed = new Input({ formats: [MP4], source: new BlobSource(clip) });
    try {
      const track = await trimmed.getPrimaryVideoTrack();
      if (!track) throw new Error('creator.mediaError');
      const frame = await new CanvasSink(track, { width: 480 }).getCanvas(await track.getFirstTimestamp());
      if (!frame) throw new Error('creator.mediaError');
      const canvas = frame.canvas;
      const poster = 'convertToBlob' in canvas ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
        : await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      if (!poster) throw new Error('creator.mediaError');
      signal.throwIfAborted();
      const actualDuration = await trimmed.computeDuration();
      if (actualDuration > clipLimit + 0.05 || Math.abs(actualDuration - duration) > 0.15) throw new Error('creator.mediaError');
      return { video: clip, poster, duration };
    } finally { trimmed.dispose(); }
  } finally { input.dispose(); }
}
