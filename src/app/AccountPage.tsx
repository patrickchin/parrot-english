import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '../shared/ui';
import { Input } from '@/components/ui/input';
import { useLanguage } from '../i18n';
import { AppHeader } from './AppHeader';
import { useAccount } from './AccountProvider';
import { useContent } from './ContentProvider';
import { ownerPacksPath, packsPath, scenePath } from './routes';
import { AccountRequestError, readPracticeProgress, sendSignInCode, signIn, signOut, type Account, type PracticeProgress } from './account-client';

export function AccountPage() {
  const { t } = useTranslation();
  const { state, refresh } = useAccount();
  return <div className="library-shell min-h-dvh bg-paper text-ink">
    <AppHeader />
    <main className="site-frame library-main">
      <div className="mx-auto max-w-2xl py-4 sm:py-8">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">{t('account.title')}</h1>
        {state.status === 'loading' && <p role="status" className="mt-4">{t('account.loading')}</p>}
        {(state.status === 'disabled' || state.status === 'unavailable') && <p role="status" className="mt-4">{t(state.status === 'disabled' ? 'account.webOnly' : 'account.unavailable')}</p>}
        {state.status === 'error' && <div className="mt-4 space-y-3"><p role="alert">{t('account.requestFailed')}</p><Button tone="quiet" onClick={() => void refresh()}>{t('account.retry')}</Button></div>}
        {state.status === 'ready' && (state.account ? <PracticeHistory key={state.account.id} account={state.account} /> : <SignIn />)}
      </div>
    </main>
  </div>;
}

function SignIn() {
  const { t } = useTranslation();
  const { refresh } = useAccount();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const codeInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (codeSent) codeInput.current?.focus(); }, [codeSent]);
  async function requestCode(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true); setError('');
    try { await sendSignInCode(email.trim()); setCodeSent(true); }
    catch (cause) { setError(cause instanceof AccountRequestError && cause.status === 429 ? 'account.tryLater' : 'account.requestFailed'); }
    finally { setPending(false); }
  }
  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true); setError('');
    try {
      await signIn(email.trim(), code.trim());
      const result = await refresh();
      if (!result.account) setError('account.requestFailed');
    } catch (cause) {
      setError(cause instanceof AccountRequestError && cause.status === 429 ? 'account.tryLater' :
        cause instanceof AccountRequestError && [400, 401, 403].includes(cause.status) ? 'account.invalidCode' : 'account.requestFailed');
    } finally { setPending(false); }
  }
  return <div className="mt-5 max-w-md space-y-4">
    <p>{t('account.signInNotice')}</p>
    {codeSent ? <form onSubmit={verifyCode} className="grid gap-3">
      <p role="status" className="break-all text-sm text-muted-foreground">{t('account.codeSent', { email: email.trim() })}</p>
      <label className="font-semibold" htmlFor="account-code">{t('account.verificationCode')}</label>
      <Input id="account-code" ref={codeInput} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={event => setCode(event.target.value)} aria-describedby={error ? 'account-sign-in-error' : undefined} className="h-12 bg-card text-base" />
      {error && <p id="account-sign-in-error" role="alert" className="text-sm text-destructive">{t(error)}</p>}
      <Button type="submit" disabled={pending}>{t(pending ? 'account.signingIn' : 'account.signIn')}</Button>
      <Button tone="quiet" type="button" disabled={pending} onClick={() => { setCodeSent(false); setCode(''); setError(''); requestAnimationFrame(() => emailInput.current?.focus()); }}>{t('account.changeEmail')}</Button>
    </form> : <form onSubmit={requestCode} className="grid gap-3">
      <p className="text-sm text-muted-foreground">{t('account.guardianNotice')}</p>
      <label className="font-semibold" htmlFor="account-email">{t('account.email')}</label>
      <Input id="account-email" ref={emailInput} type="email" autoComplete="email" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} aria-describedby={error ? 'account-sign-in-error' : undefined} className="h-12 bg-card text-base" />
      {error && <p id="account-sign-in-error" role="alert" className="text-sm text-destructive">{t(error)}</p>}
      <Button type="submit" disabled={pending}>{t(pending ? 'account.sendingCode' : 'account.sendCode')}</Button>
    </form>}
  </div>;
}

function PracticeHistory({ account }: { account: Account }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const { refresh } = useAccount();
  const { clips, state: catalog, reload } = useContent();
  const [progress, setProgress] = useState<PracticeProgress[]>();
  const [progressFailed, setProgressFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setProgressFailed(false);
    void readPracticeProgress(account.id, abort.signal).then(records => {
      if (!abort.signal.aborted) setProgress(records);
    }).catch(cause => {
      if (abort.signal.aborted) return;
      if (cause instanceof AccountRequestError && [401, 409].includes(cause.status)) void refresh();
      setProgressFailed(true);
    });
    return () => abort.abort();
  }, [account.id, attempt, refresh]);
  async function disconnect() {
    setSigningOut(true); setSignOutFailed(false);
    try { await signOut(account.id); await refresh(); }
    catch (cause) {
      if (cause instanceof AccountRequestError && [401, 409].includes(cause.status)) void refresh();
      setSignOutFailed(true);
    }
    finally { setSigningOut(false); }
  }
  const ready = !!progress && catalog.status === 'ready';
  return <>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 break-all">{account.email}</p>
      <Button tone="quiet" disabled={signingOut} onClick={() => void disconnect()}>{t(signingOut ? 'account.signingOut' : 'account.signOut')}</Button>
    </div>
    {signOutFailed && <p role="alert" className="mt-3 text-sm text-destructive">{t('account.requestFailed')}</p>}
    {account.canPublish && <Link to={ownerPacksPath(language)} className="mt-4 inline-flex min-h-11 items-center rounded-md font-semibold text-brand underline focus-visible:outline-3 focus-visible:outline-brand">{t('owner.manageTitle')}</Link>}
    <section aria-labelledby="practice-progress-title" className="mt-8">
      <h2 id="practice-progress-title" className="font-display text-xl font-bold">{t('account.progressTitle')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('account.progressNotice')}</p>
      {progressFailed || catalog.status === 'error' ? <div className="mt-4 space-y-3">
        <p role="alert">{t('account.progressLoadFailed')}</p>
        <Button tone="quiet" onClick={() => { if (catalog.status === 'error') reload(); if (progressFailed) setAttempt(value => value + 1); }}>{t('account.retry')}</Button>
      </div> : !ready ? <p role="status" className="mt-4">{t('account.progressLoading')}</p> : progress.length === 0 ?
        <div className="saved-dubs-empty mt-5 p-5">
          <p>{t('account.noProgress')}</p>
          <Link to={packsPath(language)} className="mt-2 inline-flex min-h-11 items-center rounded-md font-bold underline focus-visible:outline-3 focus-visible:outline-brand">{t('dubs.browseScenes')}</Link>
        </div> : <ul className="mt-5 grid gap-3">
          {progress.map(record => {
            const clip = clips.find(clip => clip.id === record.sceneId);
            const title = clip ? t(`content:scenes.${clip.id}.title`, { defaultValue: clip.title }) : t('account.sceneUnavailable');
            return <li key={record.sceneId} className="saved-dub-row">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2">
                <div className="min-w-0">
                  <p className="break-words font-semibold">{title}</p>
                  <p className="text-sm text-muted-foreground">{t(record.completed ? 'dubs.complete' : 'dubs.inProgress')}</p>
                </div>
                {clip && <Link className="inline-flex min-h-11 items-center rounded-md font-semibold text-brand underline focus-visible:outline-3 focus-visible:outline-brand"
                  to={scenePath(clip.slug, undefined, language, clips) + (record.completed ? '?from=account' : '?from=account&resume=1')}
                  aria-label={t(record.completed ? 'account.practiceAgainWithTitle' : 'account.resumeWithTitle', { title })}>
                  {t(record.completed ? 'account.practiceAgain' : 'account.resume')}
                </Link>}
              </div>
            </li>;
          })}
        </ul>}
    </section>
  </>;
}
