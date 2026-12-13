import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { catalogRequestUrl, contentCatalogUrl } from '../catalog';
import { startupContent } from '../catalog-startup';
import { loadContent, type Clip, type ContentCatalog, type PublishedPack } from '../content-pack';
import { i18n } from '../i18n-engine';
import { languages } from '../locale';
import type { LoadState } from '../load-state';
import { useMatches } from 'react-router';

const emptyClips: Clip[] = [];
const emptyPacks: PublishedPack[] = [];
const ContentContext = createContext<{
  clips: Clip[]; packs: PublishedPack[]; state: LoadState<ContentCatalog>; reload: () => void;
} | null>(null);

export function ContentProvider({ children }: { children: ReactNode }) {
  const needsCatalog = !useMatches().some(match => ['share', 'owner', 'not-found'].includes(match.id));
  const [state, setState] = useState<LoadState<ContentCatalog>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const initialRequest = useRef(startupContent);
  useEffect(() => {
    if (!needsCatalog) return;
    const abort = new AbortController();
    setState({ status: 'loading' });
    void (initialRequest.current ?? loadContent(contentCatalogUrl, abort.signal, catalogRequestUrl)).then(value => {
      if (abort.signal.aborted) return;
      initialRequest.current = undefined;
      for (const { value: language } of languages) {
        i18n.removeResourceBundle(language, 'content');
        i18n.addResourceBundle(language, 'content', value.locales[language] ?? {});
      }
      setState({ status: 'ready', value });
    }).catch(error => {
      if (abort.signal.aborted) return;
      initialRequest.current = undefined;
      console.error('Scene catalog could not be loaded', { url: catalogRequestUrl, error });
      setState({ status: 'error', error: 'errors.contentLoad' });
    });
    return () => abort.abort();
  }, [attempt, needsCatalog]);
  return <ContentContext value={{ clips: state.status === 'ready' ? state.value.clips : emptyClips, packs: state.status === 'ready' ? state.value.packs : emptyPacks, state, reload: () => setAttempt(value => value + 1) }}>{children}</ContentContext>;
}

export function useContent() {
  const context = useContext(ContentContext);
  if (!context) throw new Error('ContentProvider is missing.');
  return context;
}
