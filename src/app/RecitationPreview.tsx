import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { asset, type AudioScene } from '../scene';
import { ContentPoster } from './ContentPoster';

export function RecitationPreview({ scene, time, playing }: {
  scene: AudioScene; time: number; playing: boolean;
}) {
  const { t } = useTranslation();
  const passage = useRef<HTMLDivElement>(null);
  const currentLine = useRef<HTMLParagraphElement>(null);
  const active = time > 0 || playing ? scene.lines.find(line => time >= line.start && time < line.end) : undefined;

  useEffect(() => {
    const box = passage.current, line = currentLine.current;
    if (!box || !line) return;
    const viewport = box.getBoundingClientRect(), bounds = line.getBoundingClientRect();
    // Track the cue inside the transcript without moving the page or focus.
    if (bounds.top < viewport.top) box.scrollTop += bounds.top - viewport.top;
    else if (bounds.bottom > viewport.bottom) box.scrollTop += bounds.bottom - viewport.bottom;
  }, [active]);

  return <div className="recitation-preview">
    {scene.poster && <ContentPoster src={asset(scene, scene.poster)} eager />}
    <div ref={passage} role="region" tabIndex={0} aria-label={t('speaking.passageLabel', { title: scene.title })} className="speaking-passage">
      <blockquote lang="en">
        {scene.lines.map(line => <p key={line.id} ref={line === active ? currentLine : undefined} aria-current={line === active ? 'true' : undefined}>{line.text}</p>)}
      </blockquote>
    </div>
  </div>;
}
