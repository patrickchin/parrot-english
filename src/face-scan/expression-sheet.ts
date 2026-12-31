import type { Face } from './pose';

export const expressions = [
  { id: 'neutral', label: 'Neutral', cue: 'Relax your jaw and look into the lens.' },
  { id: 'soft-smile', label: 'Soft smile', cue: 'Smile gently, as if greeting someone you know.' },
  { id: 'big-smile', label: 'Big smile', cue: 'You just got great news. Let your teeth show.' },
  { id: 'laughing', label: 'Laughing', cue: 'Think of something funny and let yourself laugh.' },
  { id: 'surprised', label: 'Surprised', cue: 'You just heard something unexpected.' },
  { id: 'skeptical', label: 'Skeptical', cue: 'Raise an eyebrow. You’re not quite buying it.' },
  { id: 'concerned', label: 'Concerned', cue: 'Imagine checking if a friend is okay.' },
  { id: 'sad', label: 'Sad', cue: 'Let your face soften as if you’re saying goodbye.' },
  { id: 'annoyed', label: 'Annoyed', cue: 'Something just interrupted you for the third time.' },
] as const;

export type Expression = typeof expressions[number];
export type ExpressionShot = { blob: Blob; eyes: NonNullable<Face['eyes']> };
export type ExpressionTake = { frames: ExpressionShot[]; selected: number };
export const expressionPhotoName = (expression: Expression) => `${expression.id}.jpg`;
export const characterSheetName = 'character-sheet.png';

const tileWidth = 400;
const photoHeight = 470;
const captionHeight = 40;
const gutter = 12;
const margin = 20;

export async function renderExpressionSheet(shots: ExpressionShot[]) {
  const tileHeight = photoHeight + captionHeight;
  const canvas = document.createElement('canvas');
  canvas.width = tileWidth * 3 + gutter * 2 + margin * 2;
  canvas.height = tileHeight * 3 + gutter * 2 + margin * 2;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas unavailable');
  context.fillStyle = '#f6f3fa';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.font = '600 22px system-ui, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const [index, shot] of shots.entries()) {
    const image = await createImageBitmap(shot.blob);
    try {
      const x = margin + index % 3 * (tileWidth + gutter);
      const y = margin + Math.floor(index / 3) * (tileHeight + gutter);
      // Anchor each image at the eye midpoint and use the same eye spacing.
      const scale = tileWidth * .32 / (Math.max(.05, shot.eyes.span) * image.width);
      context.save();
      context.beginPath();
      context.rect(x, y, tileWidth, photoHeight);
      context.clip();
      context.fillStyle = '#242036';
      context.fillRect(x, y, tileWidth, photoHeight);
      context.drawImage(image, x + tileWidth * .5 - shot.eyes.x * image.width * scale,
        y + photoHeight * .41 - shot.eyes.y * image.height * scale, image.width * scale, image.height * scale);
      context.restore();
      context.fillStyle = '#251e38';
      context.fillText(expressions[index].label, x + tileWidth / 2, y + photoHeight + captionHeight / 2);
    } finally {
      image.close();
    }
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      canvas.width = canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error('Character sheet export failed'));
    }, 'image/png');
  });
}
