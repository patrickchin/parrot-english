import { useEffect, useState } from 'react';
import { Download, RotateCcw } from 'lucide-react';
import { characterSheetName, expressionPhotoName, expressions, renderExpressionSheet, type ExpressionTake } from './expression-sheet';
import { PrivatePhotos } from './PrivatePhotos';

function useFileUrl(blob?: Blob) {
  const [file, setFile] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setFile({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return file?.blob === blob ? file?.url : undefined;
}

function ShotImage({ blob }: { blob: Blob }) {
  const url = useFileUrl(blob);
  return url ? <img src={url} alt="" /> : null;
}

export function ExpressionReview({ takes, index, select, choose, retake }: {
  takes: readonly ExpressionTake[];
  index: number;
  select: (index: number) => void;
  choose: (choice: number) => void;
  retake: () => void;
}) {
  const [sheet, setSheet] = useState<{ blob: Blob; takes: readonly ExpressionTake[] }>();
  const [renderError, setRenderError] = useState(false);
  const [attempt, retry] = useState(0);
  const take = takes[index];
  const expression = expressions[index];
  const sheetUrl = useFileUrl(sheet?.blob);
  const photoUrl = useFileUrl(take?.frames[take.selected]?.blob);

  useEffect(() => {
    let current = true;
    setRenderError(false);
    void renderExpressionSheet(takes.map(take => take.frames[take.selected])).then(blob => {
      if (current) setSheet({ blob, takes });
    }).catch(() => { if (current) setRenderError(true); });
    return () => { current = false; };
  }, [takes, attempt]);

  return <>
    {sheetUrl ? <div className="character-sheet-preview">
      <img src={sheetUrl} alt="Nine labeled expressions aligned in a three-by-three grid" />
      <div className="character-sheet-picker" role="group" aria-label="Review an expression">
        {expressions.map((item, position) => <button key={item.id}
          aria-label={`Review ${item.label.toLowerCase()}`} aria-pressed={index === position} onClick={() => select(position)}>
          <span aria-hidden="true">{item.label}</span>
        </button>)}
      </div>
    </div> : <p className="archive-status" role="status">{renderError ? 'The sheet couldn’t be generated.' : 'Building your sheet…'}</p>}
    <div className="scan-controls expression-review-controls">
      <h2 className="expression-review-label">{expression.label}</h2>
      {take.frames.length > 1 && <div className="expression-choices" role="group" aria-label={`Choose a ${expression.label.toLowerCase()} shot`}>
        {take.frames.map((shot, candidate) => <button key={candidate} className="photo-tile"
          aria-label={`Select shot ${candidate + 1}`} aria-pressed={take.selected === candidate} onClick={() => choose(candidate)}>
          <ShotImage blob={shot.blob} /><span>Shot {candidate + 1}</span>
        </button>)}
      </div>}
      <div className="review-actions">
        <button className="scan-button secondary" onClick={retake}>
          <RotateCcw size={16} aria-hidden="true" /> Retake {expression.label.toLowerCase()}
        </button>
        {photoUrl && <a className="scan-button secondary" href={photoUrl} download={expressionPhotoName(expression)}>
          <Download size={16} aria-hidden="true" /> Save this photo
        </a>}
      </div>
      {sheet && sheetUrl && sheet.takes === takes && <>
        <PrivatePhotos upload={sheet.blob} sheet />
        <a className="scan-button secondary" href={sheetUrl} download={characterSheetName}><Download size={19} aria-hidden="true" /> Download sheet</a>
      </>}
      {sheetUrl && sheet?.takes !== takes && !renderError && <p className="archive-status" role="status">Updating your sheet…</p>}
      {renderError && <button className="scan-button primary" onClick={() => retry(value => value + 1)}>Generate sheet again</button>}
    </div>
  </>;
}
