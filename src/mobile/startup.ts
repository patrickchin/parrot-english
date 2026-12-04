import { App } from '@capacitor/app';
import type { createBrowserRouter } from 'react-router';
import { cleanSharedFiles } from './files';
import { mobileDestination } from './routes';

export function startMobileApp(router: ReturnType<typeof createBrowserRouter>, openingApp: boolean) {
  void cleanSharedFiles();
  const open = (value: string) => {
    const path = mobileDestination(value);
    if (path && path !== router.state.location.pathname + router.state.location.search) void router.navigate(path);
  };
  void App.addListener('appUrlOpen', ({ url }) => open(url));
  // The native launch URL can outlive a WebView reload. Only use it while
  // opening the app shell, so it cannot replace a restored draft route.
  if (openingApp) void App.getLaunchUrl().then(result => { if (result) open(result.url); });
  // Router history preserves the same navigation guard used by on-screen Back.
  void App.addListener('backButton', ({ canGoBack }) => {
    if ([...router.state.blockers.values()].some(blocker => blocker.state === 'blocked')) return;
    if (canGoBack && window.history.state?.idx > 0) void router.navigate(-1);
    else void App.minimizeApp();
  });
}
