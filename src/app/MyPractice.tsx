import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Input } from '@/components/ui/input';
import { useLanguage } from '../i18n';
import { Button, Icon } from '../shared/ui';
import { useAccount } from './AccountProvider';
import { useContent } from './ContentProvider';
import { ContentPoster } from './ContentPoster';
import { SceneBookmark } from './SceneBookmark';
import { ownerPacksPath, packsPath, scenePath } from './routes';
import { AccountRequestError, putNickname, readNickname, readPracticeProgress, signOut, type Account, type PracticeProgress } from './account-client';

export function MyPractice({ account }: { account: Account }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const { savedScenes, refresh } = useAccount();
  const { clips, state: catalog, reload } = useContent();
  const [progress, setProgress] = useState<PracticeProgress[]>();
  const [progressFailed, setProgressFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const savedHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    setProgressFailed(false);
    void readPracticeProgress(account.id, abort.signal).then(records => {
      if (!abort.signal.aborted) setProgress(records);
    }).catch(error => {
      if (abort.signal.aborted) return;
      if (error instanceof AccountRequestError && [401, 409].includes(error.status)) void refresh();
      setProgressFailed(true);
    });
    return () => abort.abort();
  }, [account.id, attempt, refresh]);

  const clipsById = new Map(clips.map(clip => [clip.id, clip]));
  const next = progress?.find(record => !record.completed && clipsById.has(record.sceneId));
  const nextClip = next && clipsById.get(next.sceneId);
  const titleFor = (id: string) => {
    const clip = clipsById.get(id);
    return clip ? t(`content:scenes.${clip.id}.title`, { defaultValue: clip.title }) : t('account.sceneUnavailable');
  };
  const sceneHref = (slug: string, resume = false) =>
    scenePath(slug, undefined, language, clips) + (resume ? '?from=account&resume=1' : '?from=account');
  const saved = savedScenes.data;
  const catalogReady = catalog.status === 'ready';

  return <>
    <h1 className="my-practice-title font-display">{t('account.practiceTitle')}</h1>
    {catalog.status === 'error' && <div className="my-practice-notice">
      <p role="alert">{t('errors.contentLoad')}</p>
      <Button tone="quiet" onClick={reload}>{t('account.retry')}</Button>
    </div>}
    {nextClip ? <section className="my-practice-resume" aria-labelledby="practice-continue-title">
      <ContentPoster src={nextClip.poster} eager />
      <div>
        <h2 id="practice-continue-title">{t('account.continueTitle')}</h2>
        <p className="font-display">{titleFor(nextClip.id)}</p>
        <Link to={sceneHref(nextClip.slug, true)} className="my-practice-action" aria-label={t('account.resumeWithTitle', { title: titleFor(nextClip.id) })}>
          <Icon name="play" />{t('account.resume')}
        </Link>
      </div>
    </section> : catalogReady && progress && <div className="my-practice-notice">
      {progress.length === 0 && <p>{t('account.noProgress')}</p>}
      <Link to={packsPath(language)} className="my-practice-action">{t('account.chooseScene')}<Icon name="arrow" /></Link>
    </div>}

    <div className="my-practice-sections">
      <section aria-labelledby="saved-scenes-title">
        <h2 id="saved-scenes-title" className="my-practice-heading font-display" tabIndex={-1} ref={savedHeading}>{t('account.savedTitle')}</h2>
        {saved?.status === 'error' ? <div className="my-practice-notice">
          <p role="alert">{t(saved.error)}</p>
          <Button tone="quiet" onClick={savedScenes.reload}>{t('account.retry')}</Button>
        </div> : !saved || saved.status === 'loading' || catalog.status === 'loading'
          ? <p role="status" className="text-sm text-muted-foreground">{t('account.savedLoading')}</p>
          : catalogReady && (saved.value.length === 0 ? <p className="my-practice-empty">{t('account.noSavedScenes')}</p>
          : <ul className="my-practice-list">
            {saved.value.map(id => {
              const clip = clipsById.get(id);
              const title = titleFor(id);
              return <li key={id} className="my-practice-row">
                {clip ? <Link to={sceneHref(clip.slug)} className="my-practice-scene">
                  <ContentPoster src={clip.poster} /><span>{title}</span>
                </Link> : <p>{title}</p>}
                <SceneBookmark sceneId={id} title={title} placement="list" onRemove={() => savedHeading.current?.focus()} />
              </li>;
            })}
          </ul>)}
      </section>

      <section aria-labelledby="practice-history-title">
        <h2 id="practice-history-title" className="my-practice-heading font-display">{t('account.progressTitle')}</h2>
        {progressFailed ? <div className="my-practice-notice">
          <p role="alert">{t('account.progressLoadFailed')}</p>
          <Button tone="quiet" onClick={() => setAttempt(value => value + 1)}>{t('account.retry')}</Button>
        </div> : !progress || catalog.status === 'loading'
          ? <p role="status" className="text-sm text-muted-foreground">{t('account.progressLoading')}</p>
          : catalogReady && (progress.length === 0 ? <p className="my-practice-empty">{t('account.noHistory')}</p>
          : <ul className="my-practice-list">
            {progress.map(record => {
              const clip = clipsById.get(record.sceneId);
              const title = titleFor(record.sceneId);
              return <li key={record.sceneId} className="my-practice-row my-practice-history-row">
                {clip && <span className="my-practice-thumb"><ContentPoster src={clip.poster} /></span>}
                <div>
                  <p>{title}</p>
                  <p className="text-xs font-normal text-muted-foreground">{t(record.completed ? 'dubs.complete' : 'dubs.inProgress')}</p>
                </div>
                {clip && <Link className="my-practice-history-action" to={sceneHref(clip.slug, !record.completed)}
                  aria-label={t(record.completed ? 'account.practiceAgainWithTitle' : 'account.resumeWithTitle', { title })}>
                  {t(record.completed ? 'account.practiceAgain' : 'account.resume')}
                </Link>}
              </li>;
            })}
          </ul>)}
      </section>
    </div>
    <p className="my-practice-sync text-sm text-muted-foreground">{t('account.progressNotice')}</p>
    <ProfileSettings account={account} />
    {account.canPublish && <Link to={ownerPacksPath(language)} className="my-practice-history-action mt-2">{t('owner.manageTitle')}</Link>}
  </>;
}

function ProfileSettings({ account }: { account: Account }) {
  const { t } = useTranslation();
  const { refresh } = useAccount();
  const [nickname, setNickname] = useState<string | null>();
  const [draft, setDraft] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<'saved' | 'failed'>();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setLoadFailed(false);
    void readNickname(account.id, abort.signal).then(value => {
      if (!abort.signal.aborted) setNickname(value);
    }).catch(error => {
      if (abort.signal.aborted) return;
      if (error instanceof AccountRequestError && [401, 409].includes(error.status)) void refresh();
      setLoadFailed(true);
    });
    return () => abort.abort();
  }, [account.id, attempt, refresh]);

  const nextNickname = (draft ?? nickname ?? '').trim() || null;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || nextNickname === nickname) return;
    setSaving(true);
    setMessage(undefined);
    try {
      setNickname(await putNickname(account.id, nextNickname));
      setDraft(undefined);
      setMessage('saved');
    } catch (error) {
      if (error instanceof AccountRequestError && [401, 409].includes(error.status)) void refresh();
      setMessage('failed');
    } finally { setSaving(false); }
  }
  async function disconnect() {
    setSigningOut(true);
    setSignOutFailed(false);
    try { await signOut(account.id); await refresh(); }
    catch (error) {
      if (error instanceof AccountRequestError && [401, 409].includes(error.status)) void refresh();
      setSignOutFailed(true);
    } finally { setSigningOut(false); }
  }

  return <details className="my-practice-settings">
    <summary>
      <Icon name="person" /><span>{t('account.profileTitle')}</span>{nickname && <bdi className="my-practice-nickname">{nickname}</bdi>}
    </summary>
    {loadFailed ? <div className="my-practice-notice">
      <p role="alert">{t('account.profileLoadFailed')}</p>
      <Button tone="quiet" onClick={() => setAttempt(value => value + 1)}>{t('account.retry')}</Button>
    </div> : nickname === undefined ? <p role="status" className="text-sm text-muted-foreground">{t('account.profileLoading')}</p>
      : <form onSubmit={save} className="my-practice-nickname-form">
        <label htmlFor="practice-nickname">{t('account.nickname')}</label>
        <div>
          <Input id="practice-nickname" autoComplete="nickname" maxLength={40} readOnly={saving} value={draft ?? nickname ?? ''} onChange={event => { setDraft(event.target.value); setMessage(undefined); }} />
          <Button tone="quiet" type="submit" disabled={saving || nextNickname === nickname}>{t(saving ? 'account.savingNickname' : 'account.saveNickname')}</Button>
        </div>
        {message && <p role={message === 'saved' ? 'status' : 'alert'}>{t(message === 'saved' ? 'account.nicknameSaved' : 'account.nicknameFailed')}</p>}
      </form>}
    <div className="my-practice-sign-out">
      {account.email && <span>{account.email}</span>}
      {account.username && <span>{account.username}</span>}
      {account.phoneLastFour && <span>+86 •••• {account.phoneLastFour}</span>}
      <Button tone="plain" disabled={signingOut} onClick={() => void disconnect()}>{t(signingOut ? 'account.signingOut' : 'account.signOut')}</Button>
    </div>
    {signOutFailed && <p role="alert">{t('account.requestFailed')}</p>}
  </details>;
}
