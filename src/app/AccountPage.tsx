import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../shared/ui';
import { Input } from '@/components/ui/input';
import { AppHeader } from './AppHeader';
import { useAccount } from './AccountProvider';
import { MyPractice } from './MyPractice';
import { AccountRequestError, sendSignInCode, signIn } from './account-client';

export function AccountPage() {
  const { t } = useTranslation();
  const { state, refresh } = useAccount();
  return <div className="library-shell min-h-dvh bg-paper text-ink">
    <AppHeader />
    <main className="site-frame library-main">
      <div className={state.account ? "my-practice" : "mx-auto max-w-2xl py-4 sm:py-8"}>
        {!state.account && <h1 className="font-display text-2xl font-bold sm:text-3xl">{t('account.title')}</h1>}
        {state.status === 'loading' && <p role="status" className="mt-4">{t('account.loading')}</p>}
        {(state.status === 'disabled' || state.status === 'unavailable') && <p role="status" className="mt-4">{t(state.status === 'disabled' ? 'account.webOnly' : 'account.unavailable')}</p>}
        {state.status === 'error' && <div className="mt-4 space-y-3"><p role="alert">{t('account.requestFailed')}</p><Button tone="quiet" onClick={() => void refresh()}>{t('account.retry')}</Button></div>}
        {state.status === 'ready' && (state.account ? <MyPractice key={state.account.id} account={state.account} /> : <SignIn />)}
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
