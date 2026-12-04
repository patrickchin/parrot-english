import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Apple, ArrowDownToLine, ArrowUpRight, Smartphone } from 'lucide-react';
import { Link } from 'react-router';
import { AppHeader } from './AppHeader';
import { useLanguage } from '../i18n';
import { languagePath } from '../locale';

type Channel = 'apk' | 'play' | 'testflight' | 'appStore';
type Links = Partial<Record<Channel, string>>;
const channels = ['apk', 'play', 'testflight', 'appStore'] as const;
const apkOrigin = 'https://parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com';

function readLinks(value: Links): Links {
  return Object.fromEntries(channels.flatMap(channel => {
    try {
      const url = new URL(value[channel] ?? '');
      if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return [];
      const valid = channel === 'apk' ? url.origin === apkOrigin && /^\/downloads\/parrotbook-[\w.-]+\.apk$/.test(url.pathname) && !url.search
        : channel === 'play' ? url.hostname === 'play.google.com' && (url.pathname === '/apps/testing/com.parrotbook.app' || url.pathname === '/store/apps/details' && url.searchParams.get('id') === 'com.parrotbook.app')
        : channel === 'testflight' ? url.hostname === 'testflight.apple.com' && /^\/join\/[A-Za-z0-9]+$/.test(url.pathname)
        : url.hostname === 'apps.apple.com' && /\/id[0-9]+$/.test(url.pathname);
      return valid ? [[channel, url.href]] : [];
    } catch { return []; }
  }));
}

export function AppDownloads() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const [links, setLinks] = useState<Links>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    fetch('/api/mobile-downloads', { signal: abort.signal, cache: 'no-store' })
      .then(response => { if (!response.ok) throw Error(); return response.json(); })
      .then(value => { if (!abort.signal.aborted) setLinks(readLinks(value)); })
      .catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [attempt]);

  function download(channel: Channel) {
    const label = t(`appDownloads.${channel}`);
    const href = links?.[channel];
    const Icon = channel === 'apk' ? ArrowDownToLine : ArrowUpRight;
    return href
      ? <a className="app-download-option" href={href}>{label}<Icon aria-hidden="true" size={19} /></a>
      : <div className="app-download-option" aria-disabled="true">{label}<small>{t(failed ? 'appDownloads.unavailable' : links ? 'appDownloads.pending' : 'appDownloads.loading')}</small></div>;
  }

  return <div className="min-h-dvh bg-paper text-ink">
    <AppHeader />
    <main className="app-downloads mx-auto max-w-5xl px-4 pb-12 pt-5 sm:px-8 sm:pt-10">
      <header className="app-download-heading">
        <h1>{t('appDownloads.title')}</h1>
        <p>{t('appDownloads.intro')}</p>
      </header>
      <div className="app-download-platforms" aria-busy={!links && !failed}>
        <section aria-labelledby="android-downloads">
          <Smartphone size={27} aria-hidden="true" />
          <h2 id="android-downloads">Android</h2>
          {download('apk')}
          {download('play')}
        </section>
        <section aria-labelledby="ios-downloads">
          <Apple size={27} aria-hidden="true" />
          <h2 id="ios-downloads">{t('appDownloads.ios')}</h2>
          {download('testflight')}
          {download('appStore')}
        </section>
      </div>
      {failed && <button className="app-download-retry" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>{t('player.reload')}</button>}
      <Link className="app-download-web" to={languagePath('/', language)}>{t('appDownloads.web')} <ArrowUpRight aria-hidden="true" size={17} /></Link>
    </main>
  </div>;
}
