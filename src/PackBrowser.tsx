import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Clapperboard, Laugh, Mic } from 'lucide-react';
import { AppHeader } from './app/AppHeader';
import { ContentPoster } from './app/ContentPoster';
import { SceneCard, ShowCard } from './app/BrowseCards';
import { useContent } from './app/ContentProvider';
import { browseCategoryPath, libraryPath, packPath, packsPath, scenePath, speakingPath } from './app/routes';
import { useSceneNavigation } from './app/useSceneNavigation';
import { browseShelves, hasTag, isBrowseTag, levels, sceneTopics, topics, type BrowseTag, type Topic } from './browse';
import type { Clip } from './content-pack';
import { useLanguage } from './i18n';
import { searchScenes } from './scene-search';
import { Icon } from './shared/ui';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';

// Mirrors the .pack-grid and .scene-shelf column breakpoints in styles.css.
const columnQueries = [['(min-width: 1024px)', 4], ['(min-width: 640px)', 3]] as const;
function readColumns() { return columnQueries.find(([query]) => matchMedia(query).matches)?.[1] ?? 2; }
function watchColumns(change: () => void) {
  const lists = columnQueries.map(([query]) => matchMedia(query));
  lists.forEach(list => list.addEventListener('change', change));
  return () => lists.forEach(list => list.removeEventListener('change', change));
}

export function PackBrowser({ speakingOnly = false }: { speakingOnly?: boolean }) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const navigation = useSceneNavigation();
  const { packs, clips, state } = useContent();
  const [params, setParams] = useSearchParams();
  const requestedCategory = params.get('category');
  const category = !speakingOnly && (requestedCategory === 'shows' || requestedCategory === 'memes') ? requestedCategory : undefined;
  const showsOnly = category === 'shows';
  const memesOnly = category === 'memes';
  const landing = !speakingOnly && !category;
  const featured = landing && state.status === 'ready' ? state.value.featuredScene : undefined;
  const featuredCollection = featured && packs.find(pack => pack.id === featured.packId);
  const query = landing ? '' : params.get('q') ?? '';
  const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().trim();
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const shelves = browseShelves(packs, clips);
  const shows = shelves.find(shelf => shelf.kind === 'shows')?.shows ?? [];
  const collections = shelves.filter(shelf => shelf.kind === 'collection');
  // The public meme clips share the Memes franchise in the authored catalog.
  const memes = collections.filter(shelf => !shelf.pack.category && shelf.pack.franchise === 'Memes');
  const chickens = memes.flatMap(shelf => shelf.scenes).find(clip => clip.slug === 'look-at-those-chickens');
  const memeCover = chickens ?? memes[0]?.scenes[0];
  const readings = collections.filter(shelf => shelf.pack.category);
  const visiblePacks = showsOnly ? shows : memesOnly ? memes.map(shelf => shelf.pack) : speakingOnly ? readings.map(shelf => shelf.pack) : packs;
  const visiblePackIds = new Set(visiblePacks.map(pack => pack.id));
  const visibleClips = landing ? clips : clips.filter(clip => visiblePackIds.has(clip.packId));
  const cards = [
    { key: 'shows', title: t('browse.tvAndMovies'), href: browseCategoryPath('shows', language), poster: shows.find(pack => pack.poster)?.poster, Art: Clapperboard },
    { key: 'memes', title: t('browse.memes'), href: memes.length === 1 ? packPath(memes[0].pack.id, language) : browseCategoryPath('memes', language), poster: memeCover?.poster, caption: chickens?.english, Art: Laugh },
    { key: 'speaking', title: t('speaking.title'), href: speakingPath(language), poster: readings[0]?.scenes[0]?.poster, Art: Mic },
  ];
  const columns = useSyncExternalStore(watchColumns, readColumns);
  const tagParam = params.get('tag');
  const tag = category && isBrowseTag(tagParam) ? tagParam : undefined;
  const tagged = tag ? visibleClips.filter(clip => hasTag(clip, tag)) : visibleClips;
  const tagRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On phones the chips scroll sideways; keep the active filter visible.
    const row = tagRow.current, chip = row?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (row && chip) row.scrollLeft = chip.offsetLeft - row.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }, [tag]);
  const showResults = !speakingOnly && words.length ? visiblePacks.filter(pack => !pack.category && words.every(word => normalize([pack.title, pack.franchise].join(' ')).includes(word))) : [];
  const sceneResults = words.length ? searchScenes(tagged, query, clip => t(`content:scenes.${clip.id}.title`, { defaultValue: clip.title })) : [];
  const usedTopics = (Object.keys(topics) as Topic[]).filter(topic => visibleClips.some(clip => sceneTopics(clip).includes(topic)));
  const notices = [...new Set(visibleClips.map(clip => clip.notices?.[language]?.library).filter((notice): notice is string => !!notice))];
  const resultCount = showResults.length + sceneResults.length;
  const sceneHref = (clip: Clip) => {
    const context = new URLSearchParams({ pack: clip.packId });
    if (category || readings.some(shelf => shelf.pack.id === clip.packId)) {
      context.set('from', speakingOnly ? 'speaking' : navigation.directory ? 'home' : 'browse');
      if (category) context.set('category', category);
      if (query) context.set('q', query);
      if (tag) context.set('tag', tag);
    }
    return `${scenePath(clip.slug, undefined, language, clips)}?${context}`;
  };
  function update(key: 'q' | 'tag', value: string, replace = key === 'q') {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace });
  }
  const change = (value: string) => update('q', value);
  const tagLabel = (value: BrowseTag) => t((levels as readonly string[]).includes(value) ? `browse.levels.${value}` : `browse.topics.${value}`);
  const tagButton = (value: BrowseTag) => <Button key={value} variant="secondary" aria-pressed={tag === value} onClick={() => update('tag', tag === value ? '' : value)} className="browse-tag">{tagLabel(value)}</Button>;
  const sceneGrid = (items: Clip[]) => <ul role="list" className="scene-shelf">{items.map((clip, index) => <li key={clip.slug}><SceneCard clip={clip} source eager={index < 4} onChoose={() => navigation.navigateTo(sceneHref(clip))} /></li>)}</ul>;
  return <div className="library-shell pack-page flex min-h-dvh flex-col text-ink">
    <AppHeader />
    <main className={landing ? 'site-frame browse-landing' : 'site-frame'}>
      <header className="pack-banner">
        <div className="pack-banner-copy">
          {!landing && <Link className="browse-all browse-category-back" to={packsPath(language)}><Icon name="back" />{t('browse.allCategories')}</Link>}
          <h1 className="font-display">{t(speakingOnly ? 'speaking.title' : showsOnly ? 'browse.tvAndMovies' : memesOnly ? 'browse.memes' : 'browse.title')}</h1>
          {!landing && <div className="browse-search">
            <InputGroup className="h-12">
              <InputGroupAddon><Icon name="search" /></InputGroupAddon>
              <InputGroupInput type="search" aria-label={t(speakingOnly ? 'speaking.search' : 'browse.search')} placeholder={t(speakingOnly ? 'speaking.search' : 'browse.searchPlaceholder')} value={query} onChange={event => change(event.target.value)} className="h-11 text-base" />
              {query && <InputGroupAddon align="inline-end"><Button variant="ghost" size="icon" onClick={() => change('')} aria-label={t('library.clearSearch')} className="size-11 p-0"><Icon name="close" /></Button></InputGroupAddon>}
            </InputGroup>
          </div>}
        </div>
        <svg className="pack-banner-art" viewBox="105 -25 215 245" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
          <path fill="var(--brand-sky)" d="M118 21 194 -25 264 92 188 138Z" />
          <path fill="var(--highlight)" d="M187 56 330 92 298 219 155 183Z" />
          <path fill="var(--record)" d="M265 75 364 100 344 178 245 153Z" />
        </svg>
      </header>
      <div className="library-main">
        {landing && <nav aria-label={t('browse.categories')} className="browse-categories">
          <ul role="list" className="browse-category-grid">{cards.map(({ key, title, href, poster, caption, Art }) => <li key={key}>
            <Link className="browse-category-card" data-category={key} to={href}>
              <span className="browse-category-art" aria-hidden="true">
                <Art />
                {poster && <ContentPoster src={poster} eager priority={key === 'shows'} />}
                {caption && <span className="browse-category-caption">{caption}</span>}
              </span>
              <span className="browse-category-label font-display">{title}<Icon name="arrow" /></span>
            </Link>
          </li>)}</ul>
        </nav>}
        {landing && !!clips.length && <div className="browse-all-scenes">
          <Link className="browse-all" to={libraryPath('all', language)}>{t('library.allScenes')}<Icon name="arrow" /></Link>
        </div>}
        {!visiblePacks.length && !words.length && <Card className="library-empty"><p role="status">{t('packs.emptyTitle')}</p><p>{t('packs.emptyDescription')}</p></Card>}
        {category && !!visiblePacks.length && <div ref={tagRow} role="group" aria-label={t('browse.tagFilter')} className="browse-tags">
          {levels.filter(level => level !== 'advanced' || visibleClips.some(clip => clip.level === 'advanced')).map(tagButton)}
          <span className="browse-tag-divider" aria-hidden="true" />
          {usedTopics.map(tagButton)}
        </div>}
        {featured && <section aria-labelledby="featured-scene-title" className="browse-featured">
          <Link className="featured-scene" to={sceneHref(featured)}>
            <ContentPoster src={featured.poster} />
            <div className="featured-scene-caption">
              <div>
                <span className="featured-scene-label">{t('packs.featuredScene')}</span>
                <h2 id="featured-scene-title">{t(`content:scenes.${featured.id}.title`, { defaultValue: featured.title })}</h2>
                {featuredCollection && <p>{featuredCollection.title}</p>}
              </div>
              <span className="featured-scene-action"><Icon name="mic" />{t('player.startDubbing')}</span>
            </div>
          </Link>
        </section>}
        {words.length ? <>
          <p role="status" className="browse-results-count">{t('browse.resultCount', { count: resultCount })}</p>
          {!resultCount && <Card className="library-empty"><p>{t('library.searchSuggestion')}</p><Button className="mx-auto mt-4 h-11" onClick={() => change('')}>{t('library.clearSearch')}</Button></Card>}
          {!!showResults.length && <section aria-labelledby="show-results" className="browse-shelf">
            <h2 id="show-results" className="browse-shelf-title">{t('browse.shows')}</h2>
            <ul role="list" className="pack-grid">{showResults.map((pack, index) => <li key={pack.id}><ShowCard pack={pack} eager={index < 4} /></li>)}</ul>
          </section>}
          {!!sceneResults.length && <section aria-labelledby="scene-results" className="browse-shelf">
            <h2 id="scene-results" className="browse-shelf-title">{t('browse.scenes')}</h2>
            {sceneGrid(sceneResults)}
          </section>}
        </> : tag ? <section aria-label={tagLabel(tag)} className="browse-shelf">
          <p role="status" className="browse-results-count">{t('library.sceneCount', { count: tagged.length })}</p>
          {sceneGrid(tagged)}
        </section> : showsOnly && !!shows.length ? <section aria-label={t('browse.shows')} className="browse-shelf">
          <ul role="list" className="pack-grid">{shows.map((pack, index) => <li key={pack.id}><ShowCard pack={pack} eager={index < columns * 2} priority={index === 0} /></li>)}</ul>
        </section> : memesOnly && visibleClips.length ? <section aria-label={t('browse.memes')} className="browse-shelf">{sceneGrid(visibleClips)}</section>
          : speakingOnly && readings.map(shelf => {
          const id = `shelf-${shelf.pack.id}`;
          const title = shelf.pack.title;
          return <section key={id} aria-labelledby={id} className="browse-shelf">
            <div className="browse-shelf-heading">
              <h2 id={id} className="browse-shelf-title">{title}</h2>
              <Link to={packPath(shelf.pack.id, language)} className="browse-see-all" aria-label={t('browse.seeAllLabel', { title, count: shelf.scenes.length })}>{t('browse.seeAll')}<Icon name="arrow" /></Link>
            </div>
            {sceneGrid(shelf.scenes)}
          </section>;
        })}
        {notices.map(notice => <p key={notice} className="library-notice">{notice}</p>)}
      </div>
    </main>
  </div>;
}
