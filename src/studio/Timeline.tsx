import { useMemo, useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { clamp, clock, lineBounds, roundTime, type Draft } from './scene-draft';

type Edge = 'start' | 'end';
type Bounds = readonly [number, number];

function EdgeHandle({ label, edge, value, bounds, disabled, onMove, fromPointer }: {
  label: string; edge: Edge; value: number; bounds: Bounds; disabled: boolean;
  onMove: (time: number) => void; fromPointer: (clientX: number) => number;
}) {
  return <div className="creator-edge" data-edge={edge} role="slider" tabIndex={disabled ? -1 : 0}
    aria-label={label} aria-valuemin={Math.min(bounds[0], value)} aria-valuemax={Math.max(bounds[1], value)}
    aria-valuenow={value} aria-valuetext={clock(value)} aria-disabled={disabled || undefined}
    onPointerDown={event => {
      if (disabled || event.button !== 0) return;
      event.stopPropagation();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (!disabled && event.currentTarget.hasPointerCapture(event.pointerId)) onMove(fromPointer(event.clientX));
    }}
    onKeyDown={event => {
      const delta = { ArrowLeft: -0.1, ArrowRight: 0.1, ArrowDown: -0.1, ArrowUp: 0.1 }[event.key];
      if (disabled || delta === undefined && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      onMove(event.key === 'Home' ? bounds[0] : event.key === 'End' ? bounds[1] : roundTime(value + delta!));
    }} />;
}

export function Timeline({ draft, position, activeId, span, peaks, disabled, clipBounds, onSeek, onClipEdge, onLineEdge, onSelect, tools }: {
  draft: Draft; position: number; activeId?: string; span: Bounds; peaks?: Float32Array; disabled: boolean;
  clipBounds: (edge: Edge) => Bounds; onSeek: (time: number) => void;
  onClipEdge: (edge: Edge, time: number) => void; onLineEdge: (index: number, edge: Edge, time: number) => void;
  onSelect: (index: number) => void; tools: ReactNode;
}) {
  const { t } = useTranslation();
  const waveScale = useRef<HTMLDivElement>(null);
  const cueScale = useRef<HTMLDivElement>(null);
  const [start, end] = span;
  const bars = useMemo(() => peaks && Array.from(peaks, (peak, index) =>
    <i key={index} style={{ height: `${Math.max(3, Math.sqrt(peak) * 100)}%` }} />), [peaks]);
  const length = end - start;
  const percent = (time: number) => clamp((time - start) / length, 0, 1) * 100;
  const point = (element: Element, x: number) => {
    const { left, width } = element.getBoundingClientRect();
    return roundTime(start + clamp((x - left) / width, 0, 1) * length);
  };
  const seekPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (!disabled && event.button === 0) onSeek(point(event.currentTarget, event.clientX));
  };
  const speakers = [...new Set(draft.lines.map(line => line.speaker.trim()).filter(Boolean))];
  return <section className="creator-timeline" aria-label={t('owner.timeline')} style={{ '--marker': percent(position) + '%' } as CSSProperties}>
    <div className="creator-ruler" aria-hidden="true">{Array.from({ length: 5 }, (_, index) => <span key={index}>{clock(start + length * index / 4)}</span>)}</div>
    <div className="creator-wave" onPointerDown={seekPointer}>
      {bars && <div className="creator-peaks" aria-hidden="true"
        style={{ left: percent(draft.start) + '%', right: 100 - percent(draft.end) + '%' }}>{bars}</div>}
      <div className="creator-clip" style={{ left: percent(draft.start) + '%', right: 100 - percent(draft.end) + '%' }}>
        {(['start', 'end'] as const).map(edge => <EdgeHandle key={edge} edge={edge} value={draft[edge]}
          label={t(edge === 'start' ? 'creator.clipIn' : 'creator.clipOut')} bounds={clipBounds(edge)} disabled={disabled}
          fromPointer={x => point(waveScale.current!, x)} onMove={value => onClipEdge(edge, value)} />)}
      </div>
      <div ref={waveScale} className="creator-scale" aria-hidden="true" />
    </div>
    <input type="range" className="sr-only" aria-label={t('owner.timelinePosition')} min={start} max={end} step=".01"
      value={clamp(position, start, end)} disabled={disabled} onChange={event => onSeek(event.target.valueAsNumber)} />
    <div className="creator-cue-lane" onPointerDown={seekPointer}>
      {draft.lines.map((line, index) => {
        if (line.end <= start || line.start >= end) return null;
        const color = speakers.indexOf(line.speaker.trim()) % 4;
        return <div className="creator-cue-block" key={line.id} data-color={color} style={{
          left: percent(line.start) + '%', right: 100 - percent(line.end) + '%',
        }} onPointerDown={event => event.stopPropagation()}>
          <button type="button" disabled={disabled} aria-label={t('creator.selectLine', { number: index + 1 })}
            aria-pressed={activeId === line.id} onClick={() => onSelect(index)}>{index + 1}</button>
          {(['start', 'end'] as const).map(edge => <EdgeHandle key={edge} edge={edge} value={line[edge]}
            label={t(edge === 'start' ? 'creator.lineInNumber' : 'creator.lineOutNumber', { number: index + 1 })}
            bounds={lineBounds(draft, index, edge)} disabled={disabled}
            fromPointer={x => point(cueScale.current!, x)}
            onMove={value => onLineEdge(index, edge, value)} />)}
        </div>;
      })}
      <div ref={cueScale} className="creator-scale" aria-hidden="true" />
    </div>
    {tools}
  </section>;
}
