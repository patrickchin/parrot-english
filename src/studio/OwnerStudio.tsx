import { lazy, Suspense } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AppHeader } from '../app/AppHeader';
import { useAccount } from '../app/AccountProvider';
import { accountPath, ownerPacksPath } from '../app/routes';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n';

const Creator = lazy(() => import('./Creator'));

export function OwnerStudio() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const { state, refresh } = useAccount();
  if (state.status === 'ready' && state.account?.canPublish) {
    return <Suspense fallback={<p role="status">{t('account.loading')}</p>}><Creator key={state.account.id} account={state.account} /></Suspense>;
  }
  return <div className="min-h-dvh bg-paper text-ink">
    <AppHeader />
    <main className="site-frame library-main">
      <h1 className="font-display text-2xl font-bold">{t('owner.title')}</h1>
      {state.status === 'loading' && <p role="status">{t('account.loading')}</p>}
      {(state.status === 'unavailable' || state.status === 'disabled') &&
        <p role="status">{t(state.status === 'disabled' ? 'account.webOnly' : 'account.unavailable')}</p>}
      {state.status === 'error' && <><p role="alert">{t('account.requestFailed')}</p><Button onClick={() => void refresh()}>{t('account.retry')}</Button></>}
      {state.status === 'ready' && <div className="owner-panel">
        <p>{t(state.account ? 'account.publisherOnly' : 'account.publisherSignIn')}</p>
        <Link to={state.account ? ownerPacksPath(language) : accountPath(language)} className="owner-pack-link">
          {t(state.account ? 'owner.title' : 'account.signIn')}
        </Link>
      </div>}
    </main>
  </div>;
}
