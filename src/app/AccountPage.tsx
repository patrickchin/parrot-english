import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Button } from '../shared/ui';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { useLanguage } from '../i18n';
import { AppHeader } from './AppHeader';
import { useAccount } from './AccountProvider';
import { MyPractice } from './MyPractice';
import { AccountRequestError, registerWithPassword, sendSignInCode, signIn, signInWithPassword } from './account-client';
import { accountPath, createAccountPath } from './routes';

export function AccountPage() {
  const { t } = useTranslation();
  const { state, refresh } = useAccount();
  const { language } = useLanguage();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const registering = search.get('mode') === 'create';
  const signedIn = !!state.account;
  const showPasswordForm = state.status === 'ready' && !state.account && state.passwordSignIn;
  useEffect(() => {
    if (signedIn && registering) void navigate(accountPath(language), { replace: true });
  }, [signedIn, registering, language, navigate]);
  return <div className="library-shell min-h-dvh bg-paper text-ink">
    <AppHeader />
    <main className="site-frame library-main">
      <div className={state.account ? "my-practice" : "mx-auto max-w-md py-4 sm:py-8"}>
        {!state.account && !showPasswordForm && <h1 className="font-display text-2xl font-bold sm:text-3xl">{t('account.title')}</h1>}
        {state.status === 'loading' && <p role="status" className="mt-4">{t('account.loading')}</p>}
        {(state.status === 'disabled' || state.status === 'unavailable') && <p role="status" className="mt-4">{t(state.status === 'disabled' ? 'account.webOnly' : 'account.unavailable')}</p>}
        {state.status === 'error' && <div className="mt-4 space-y-3"><p role="alert">{t('account.requestFailed')}</p><Button tone="quiet" onClick={() => void refresh()}>{t('account.retry')}</Button></div>}
        {state.status === 'ready' && (state.account ? <MyPractice key={state.account.id} account={state.account} />
          : state.passwordSignIn ? <PasswordSignIn key={registering ? 'create' : 'login'} registering={registering} username={username} setUsername={setUsername} />
            : <SignIn phoneSignIn={state.phoneSignIn === true} emailSignIn={state.emailSignIn !== false} />)}
      </div>
    </main>
  </div>;
}

function PasswordSignIn({ registering, username, setUsername }: { registering: boolean; username: string; setUsername: (value: string) => void }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const navigate = useNavigate();
  const { state: historyState } = useLocation();
  const { refresh } = useAccount();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(() => !registering && historyState?.afterRegistration ? 'account.requestFailed' : '');
  const heading = useRef<HTMLHeadingElement>(null);
  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const focusHeading = historyState?.focusAccountHeading === true;
  useEffect(() => { if (focusHeading) heading.current?.focus(); }, [focusHeading]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !usernameInput.current || !passwordInput.current) return;
    const enteredUsername = usernameInput.current.value;
    const password = passwordInput.current.value;
    setPasswordVisible(false);
    let creating = registering;
    setPending(true);
    setError('');
    try {
      if (creating) {
        await registerWithPassword(enteredUsername, password);
        creating = false;
      }
      await signInWithPassword(enteredUsername, password);
      if (!(await refresh()).account) throw new Error('The account session was not available.');
    } catch (cause) {
      const status = cause instanceof AccountRequestError ? cause.status : undefined;
      if (registering && !creating) {
        void navigate(accountPath(language), { replace: true, state: { afterRegistration: true, focusAccountHeading: true } });
        return;
      }
      if (status === 429) setError('account.tryLater');
      else if (status === 409 && creating) setError('account.usernameUnavailable');
      else if (!creating && (status === 400 || status === 401)) setError('account.invalidPasswordLogin');
      else setError('account.requestFailed');
    } finally {
      setPending(false);
    }
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
      <h1 ref={heading} tabIndex={-1} className="font-display text-2xl font-bold sm:text-3xl">{t(registering ? 'account.createAccount' : 'account.signIn')}</h1>
      <Link to={registering ? accountPath(language) : createAccountPath(language)}
        state={{ focusAccountHeading: true }}
        className={buttonVariants({ variant: 'outline', className: 'min-h-11 px-4 text-primary' })}
        aria-disabled={pending || undefined} onClick={event => { if (pending) event.preventDefault(); }}>
        {t(registering ? 'account.signIn' : 'account.createAccount')}
      </Link>
    </div>
    <form onSubmit={submit} className="grid gap-3">
      <label className="font-semibold" htmlFor="account-username">{t('account.username')}</label>
      <Input id="account-username" ref={usernameInput} defaultValue={username} onChange={event => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false}
        pattern="[A-Za-z0-9_]{3,32}" maxLength={32} required title={registering ? t('account.usernameRules') : undefined}
        className="h-12 bg-card text-base" />
      <label className="font-semibold" htmlFor="account-password">{t('account.password')}</label>
      <InputGroup className="h-12 bg-card">
        <InputGroupInput id="account-password" ref={passwordInput} type={passwordVisible ? 'text' : 'password'}
          autoComplete={registering ? 'new-password' : 'current-password'} autoCapitalize="none" autoCorrect="off" spellCheck={false}
          required aria-describedby={error ? 'account-password-error' : undefined} className="h-12 text-base" />
        <InputGroupAddon align="inline-end" className="py-0">
          <Button type="button" tone="plain" className="min-h-11 px-3 py-1 text-sm" disabled={pending}
            aria-controls="account-password" aria-label={t(passwordVisible ? 'account.hidePassword' : 'account.showPassword')}
            onClick={() => setPasswordVisible(value => !value)}>
            {t(passwordVisible ? 'account.hide' : 'account.show')}
          </Button>
        </InputGroupAddon>
      </InputGroup>
      {error && <p id="account-password-error" role="alert" className="text-sm text-destructive">{t(error)}</p>}
      <Button type="submit" disabled={pending}>{t(registering ? pending ? 'account.creatingAccount' : 'account.createAccount' : pending ? 'account.signingIn' : 'account.signIn')}</Button>
    </form>
  </div>;
}

function SignIn({ phoneSignIn, emailSignIn }: { phoneSignIn: boolean; emailSignIn: boolean }) {
  const { t } = useTranslation();
  const { refresh } = useAccount();
  const [method, setMethod] = useState<'phone' | 'email'>(phoneSignIn ? 'phone' : 'email');
  const [address, setAddress] = useState('');
  const [challengeId, setChallengeId] = useState<string>();
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const codeInput = useRef<HTMLInputElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);
  const byPhone = phoneSignIn && (method === 'phone' || !emailSignIn);
  const phone = '+86' + address.replace(/[\s-]/g, '').replace(/^\+86/, '');
  const destination = byPhone ? { phone } : { email: address.trim() };
  useEffect(() => { if (codeSent) codeInput.current?.focus(); }, [codeSent]);
  async function requestCode(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true); setError('');
    try {
      if (byPhone && !/^\+861[3-9]\d{9}$/.test(phone)) { setError('account.invalidPhone'); return; }
      const sent = await sendSignInCode(destination);
      if (byPhone && !sent.challengeId) { setError('account.requestFailed'); return; }
      setChallengeId(sent.challengeId);
      setCode('');
      setCodeSent(true);
    }
    catch (cause) { setError(cause instanceof AccountRequestError && cause.status === 429 ? 'account.tryLater' : 'account.requestFailed'); }
    finally { setPending(false); }
  }
  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true); setError('');
    try {
      await signIn(destination, code.trim(), challengeId);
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
      <p role="status" className="break-all text-sm text-muted-foreground">{byPhone ? t('account.smsSent', { phone }) : t('account.codeSent', { email: address.trim() })}</p>
      <label className="font-semibold" htmlFor="account-code">{t('account.verificationCode')}</label>
      <Input id="account-code" ref={codeInput} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={event => setCode(event.target.value)} aria-describedby={error ? 'account-sign-in-error' : undefined} className="h-12 bg-card text-base" />
      {error && <p id="account-sign-in-error" role="alert" className="text-sm text-destructive">{t(error)}</p>}
      <Button type="submit" disabled={pending}>{t(pending ? 'account.signingIn' : 'account.signIn')}</Button>
      <Button tone="quiet" type="button" disabled={pending} onClick={() => { setCodeSent(false); setCode(''); setError(''); setChallengeId(undefined); requestAnimationFrame(() => addressInput.current?.focus()); }}>{t(byPhone ? 'account.changePhone' : 'account.changeEmail')}</Button>
    </form> : <form onSubmit={requestCode} className="grid gap-3">
      <p className="text-sm text-muted-foreground">{t('account.guardianNotice')}</p>
      <label className="font-semibold" htmlFor="account-address">{t(byPhone ? 'account.phone' : 'account.email')}</label>
      <div className="flex items-center gap-2">
        {byPhone && <span>+86</span>}
        <Input id="account-address" ref={addressInput} type={byPhone ? 'tel' : 'email'} autoComplete={byPhone ? 'tel-national' : 'email'} maxLength={byPhone ? 24 : 254} required value={address} onChange={event => setAddress(event.target.value)} aria-describedby={error ? 'account-sign-in-error' : undefined} className="h-12 min-w-0 flex-1 bg-card text-base" />
      </div>
      {error && <p id="account-sign-in-error" role="alert" className="text-sm text-destructive">{t(error)}</p>}
      <Button type="submit" disabled={pending}>{t(pending ? 'account.sendingCode' : 'account.sendCode')}</Button>
      {phoneSignIn && emailSignIn && <Button tone="quiet" type="button" disabled={pending} onClick={() => {
        setMethod(byPhone ? 'email' : 'phone'); setAddress(''); setError(''); addressInput.current?.focus();
      }}>{t(byPhone ? 'account.useEmail' : 'account.usePhone')}</Button>}
    </form>}
  </div>;
}
