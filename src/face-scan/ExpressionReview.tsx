import { useEffect, useState } from 'react';
import { Download, RotateCcw } from 'lucide-react';
import { characterSheetName, expressionPhotoName, expressions, type ExpressionTake } from './expression-sheet';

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

export function ExpressionReview({ takes, index, select, choose, retake, sheet, sheetError, retry }: {
  takes: readonly ExpressionTake[];
  index: number;
  select: (index: number) => void;
  choose: (choice: number) => void;
  retake: () => void;
  sheet?: Blob;
  sheetError: boolean;
  retry: () => void;
}) {
  const take = takes[index];
  const expression = expressions[index];
  const sheetUrl = useFileUrl(sheet);
  const photoUrl = useFileUrl(take?.frames[take.selected]?.blob);

  return <>
    {sheetUrl ? <div className="character-sheet-preview">
      <img src={sheetUrl} alt="Nine labeled expressions aligned in a three-by-three grid" />
      <div className="character-sheet-picker" role="group" aria-label="Review an expression">
        {expressions.map((item, position) => <button key={item.id}
          aria-label={`Review ${item.label.toLowerCase()}`} aria-pressed={index === position} onClick={() => select(position)}>
          <span aria-hidden="true">{item.label}</span>
        </button>)}
      </div>
    </div> : <p className="archive-status" role="status">{sheetError ? 'The sheet couldn’t be generated.' : 'Building your sheet…'}</p>}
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
      {sheetUrl && <a className="scan-button secondary" href={sheetUrl} download={characterSheetName}><Download size={19} aria-hidden="true" /> Download sheet</a>}
      {sheetError && <button className="scan-button secondary" onClick={retry}>Generate sheet again</button>}
    </div>
  </>;
}
