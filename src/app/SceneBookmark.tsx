import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../shared/ui';
import { useAccount } from './AccountProvider';

export function SceneBookmark({ sceneId, title, placement, disabled = false, onRemove }: {
  sceneId: string; title: string; placement: 'card' | 'player' | 'list'; disabled?: boolean; onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const { state, savedScenes } = useAccount();
  const [feedback, setFeedback] = useState<{ accountId: string; status: 'pending' | 'error' }>();
  const pending = useRef(false);
  const accountId = state.account?.id;
  if (!accountId || savedScenes.data?.status !== 'ready') return null;
  const saved = savedScenes.data.value.includes(sceneId);
  const status = feedback?.accountId === accountId ? feedback?.status : undefined;
  async function toggle() {
    if (!accountId || disabled || pending.current) return;
    pending.current = true;
    setFeedback({ accountId, status: 'pending' });
    try {
      await savedScenes.update(sceneId, !saved);
      setFeedback(undefined);
      if (saved) onRemove?.();
    } catch {
      setFeedback({ accountId, status: 'error' });
    } finally {
      pending.current = false;
    }
  }
  return <div className={`scene-bookmark scene-bookmark-${placement}`}>
    <button type="button" aria-label={t(placement === 'list' ? 'account.removeSavedSceneWithTitle' : 'account.saveSceneWithTitle', { title })}
      aria-pressed={placement === 'list' ? undefined : saved}
      aria-disabled={disabled || status === 'pending'} title={t(saved ? 'account.removeSavedScene' : 'account.saveScene')} onClick={() => void toggle()}>
      <Icon name="bookmark" />
    </button>
    {status === 'error' && <p className="scene-bookmark-error" role="alert">{t('account.bookmarkFailed')}</p>}
  </div>;
}
