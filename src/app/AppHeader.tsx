import { mobileApp, setMobileSystemBars } from '../mobile/platform';
import { useTranslation } from 'react-i18next';
import { Icon } from '../shared/ui';
import { useLanguage } from '../i18n';
import { Button, buttonVariants } from '@/components/ui/button';
import { LanguageSelect } from './LanguageSelect';
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Menu } from '@base-ui/react/menu';
import { Menu as MenuIcon } from 'lucide-react';
import { accountPath, createAccountPath, downloadPath, dubsPath, ownerStudioPath, packsPath } from './routes';
import { useAccount } from './AccountProvider';
import { useSceneNavigation } from './useSceneNavigation';
import { languagePath } from '../locale';

export function AppHeader({ onHelp, onBack }: { onHelp?: () => void; onBack?: () => void }) {
  const { language } = useLanguage();
  const { t } = useTranslation();
  const navigation = useSceneNavigation();
  const { state: account } = useAccount();
  const destinations = [
    { page: 'packs', label: "navigation.packs", href: packsPath(language) },
    ...(account.status === 'ready' && account.account?.canPublish ? [{ page: 'owner-studio', label: 'creator.title', href: ownerStudioPath(language) }] : []),
    { page: 'dubs', label: "navigation.dubs", href: dubsPath(language) },
    ...(!mobileApp ? [{ page: 'download', label: 'appDownloads.navigation', href: downloadPath(language) }] : []),
  ];
  const activePage = ['pack', 'library', 'speaking'].includes(navigation.page) ? 'packs' : navigation.page;
  const accountHref = accountPath(language);
  const createHref = createAccountPath(language);
  const offerRegistration = account.status === 'ready' && !account.account && account.passwordSignIn;
  function follow(event: MouseEvent<HTMLAnchorElement>, href: string, onFollow?: () => void) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (onFollow) onFollow(); else navigation.navigateTo(href);
  }
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const headerRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(headerRef.current ?? document.documentElement).getPropertyValue('--background').trim());
    setMobileSystemBars(getComputedStyle(headerRef.current ?? document.documentElement).colorScheme === 'dark');
    try { localStorage.setItem('parrotbook-theme', dark ? 'dark' : 'light'); } catch { /* The current page still remembers the choice. */ }
  }, [dark]);
  return <header ref={headerRef} className="app-header site-frame flex items-center gap-0 py-4 sm:gap-4 sm:py-5">
    {onBack && <Button variant="ghost" size="icon" onClick={onBack} aria-label={t("navigation.backToScenes")} className="size-11 shrink-0"><Icon name="back" /></Button>}
    <a href={languagePath('/', language)} onClick={event => follow(event, languagePath('/', language), onBack)} className="app-wordmark min-w-0 flex-1 rounded-lg font-display text-base max-[359px]:text-sm font-bold tracking-tight focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-brand sm:text-2xl" aria-label={t("navigation.home")}><img src="https://parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com/branding/geometric-bird/icon-192-d38b0084a13d5b10.png" alt="" aria-hidden="true" width="36" height="36" decoding="async" className="app-brand-mark" /><span>parrotbook</span></a>
    {!onBack && <nav aria-label={t("navigation.main")} className="app-navigation">
      <div className="app-navigation-links">{destinations.map(item => <a key={item.page} href={item.href} aria-current={activePage === item.page ? 'page' : undefined} onClick={event => follow(event, item.href)}>{t(item.label)}</a>)}</div>
      <Menu.Root>
        <Menu.Trigger aria-label={t("navigation.main")} className="app-navigation-trigger"><MenuIcon size={20} strokeWidth={1.8} aria-hidden="true" /></Menu.Trigger>
        <Menu.Portal><Menu.Positioner align="end" sideOffset={8} className="app-select-positioner"><Menu.Popup className="app-select-popup">
          {destinations.map(item => <Menu.LinkItem key={item.page} href={item.href} aria-current={activePage === item.page ? 'page' : undefined} closeOnClick className="app-select-option" onClick={event => follow(event, item.href)}>{t(item.label)}</Menu.LinkItem>)}
        </Menu.Popup></Menu.Positioner></Menu.Portal>
      </Menu.Root>
    </nav>}
    <LanguageSelect />
    <Button variant="ghost" size="icon" onClick={() => setDark(value => !value)} aria-label={t(dark ? "theme.light" : "theme.dark")} className="size-11 shrink-0"><Icon name={dark ? 'sun' : 'moon'} /></Button>
    {!onBack && activePage !== 'account' && account.status === 'ready' &&
      <div className="app-account-actions" data-offers-registration={offerRegistration ? '' : undefined}>
        <a href={accountHref} onClick={event => follow(event, accountHref)} className={buttonVariants({
          variant: offerRegistration ? 'ghost' : 'default', className: 'app-account-link min-h-11 sm:px-4',
        })}>
          {t(account.account ? 'account.practiceTitle' : 'account.signIn')}
        </a>
        {offerRegistration && <a href={createHref} onClick={event => follow(event, createHref)} className={buttonVariants({ className: 'app-account-link min-h-11 sm:px-4' })}>
          {t('account.createAccount')}
        </a>}
      </div>}
    {onHelp && <Button variant="ghost" size="icon" onClick={onHelp} aria-label={t("navigation.howToDub")} className="size-11 shrink-0"><Icon name="help" /></Button>}
  </header>;
}
