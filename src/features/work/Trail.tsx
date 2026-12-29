import { useCallback, useRef, useState, type ReactNode, type RefObject } from 'react';
import { navigationOrigin, restoreNavigationFocus } from '../../app/navigationFocus';
import type { Work } from '../../core/api';
import { Ambient } from '../../ui/Cover';
import { useNames } from '../../ui/display';
import { pass } from '../../ui/motion';
import { PageBar } from '../../ui/PageBar';
import type { DiscoveryQuery, DiscoveryWork } from './discovery';
import { DiscoverySearch } from './DiscoverySearch';
import { EntityProfile } from './EntityProfile';
import { useVisibility } from '../../ui/display';
import { imageAllowed, type Artwork, type Character, type Company, type Person } from './exploration';
import { ReferenceWork } from './ReferenceWork';

/** A page that is opened from another one and has no address of its own. */
export type Stop =
  | { kind: 'character'; character: Character }
  | { kind: 'person'; person: Person }
  | { kind: 'company'; company: Company }
  | { kind: 'search'; query: DiscoveryQuery }
  | { kind: 'work'; work: DiscoveryWork };

export type TrailState = ReturnType<typeof useTrail>;

function named(view: Stop, name: { name: string; original?: string }): Stop {
  if (view.kind === 'character') return { ...view, character: { ...view.character, ...name } };
  if (view.kind === 'person') return { ...view, person: { ...view.person, ...name } };
  if (view.kind === 'company') return { ...view, company: { ...view.company, ...name } };
  return view;
}
/** The characters, people, studios, works and searches opened one from another. `first` starts it on one of them. */
export function useTrail(container: RefObject<HTMLElement | null>, first: Stop | null, onLeave: () => void) {
  const [frames, setFrames] = useState<{ view: Stop; y: number; origin: HTMLElement | null }[]>(() =>
    first ? [{ view: first, y: 0, origin: null }] : [],
  );
  const rootScroll = useRef(0);
  function open(next: Stop) {
    const y = window.scrollY,
      origin = navigationOrigin(container.current);
    if (!frames.length) rootScroll.current = y;
    pass('open', () =>
      setFrames(previous => [
        ...previous.map((frame, index) => (index === previous.length - 1 ? { ...frame, y } : frame)),
        { view: next, y: 0, origin },
      ]),
    );
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }
  function back() {
    if (first && frames.length === 1) {
      onLeave();
      return;
    }
    const y = frames.length > 1 ? frames[frames.length - 2].y : rootScroll.current,
      origin = frames.at(-1)?.origin || null;
    pass('close', () => setFrames(previous => previous.slice(0, -1)));
    requestAnimationFrame(() => {
      window.scrollTo(0, y);
      restoreNavigationFocus(origin, container.current);
    });
  }
  function clear() {
    pass('close', () => setFrames([]));
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }
  /** The first page may have been opened by its address alone; its name comes with its content. */
  const nameFirst = useCallback(
    (name: { name: string; original?: string }) =>
      setFrames(([first, ...rest]) => [{ ...first, view: named(first.view, name) }, ...rest]),
    [],
  );
  return {
    frames,
    nameFirst,
    back,
    clear,
    showSearch: (query: DiscoveryQuery) => open({ kind: 'search', query }),
    showReference: (work: DiscoveryWork) => open({ kind: 'work', work }),
    showPerson: (person: Person) => open({ kind: 'person', person }),
    showCharacter: (character: Character) => open({ kind: 'character', character }),
    showCompany: (company: Company) => open({ kind: 'company', company }),
  };
}

/** Every page of the trail stays mounted, so that Back finds it as it was; only the last one shows. */
export function Trail({
  trail,
  from,
  active = true,
  canWrite,
  safe,
  spoilers,
  titleMode,
  onSpoilers,
  onCollectionWork,
}: {
  trail: TrailState;
  /** What lies under the first page, named in its bar. */
  from: string;
  /** False while another page covers the whole trail. */
  active?: boolean;
  canWrite: boolean;
  safe: boolean;
  spoilers: boolean;
  titleMode: 'display' | 'original';
  onSpoilers: () => void;
  onCollectionWork: (work: Work) => void;
}) {
  const names = useNames();
  const { frames, showCharacter, showCompany, showPerson, showReference, showSearch } = trail;
  const titleOf = (view: Stop) =>
    view.kind === 'search'
      ? view.query.label
      : view.kind === 'work'
        ? names.title(view.work)
        : names.name(
            view.kind === 'character' ? view.character : view.kind === 'person' ? view.person : view.company,
          );
  return frames.map(({ view }, index) => {
    const top = index === frames.length - 1,
      reading = top && active;
    return (
      <TrailPage
        key={index}
        view={view}
        top={top}
        from={index ? titleOf(frames[index - 1].view) : from}
        safe={safe}
        onBack={trail.back}
      >
        {view.kind === 'search' ? (
          <DiscoverySearch
            canWrite={canWrite}
            visible={reading}
            query={view.query}
            safe={safe}
            spoilers={spoilers}
            onSpoilers={onSpoilers}
            onCharacter={showCharacter}
            onWork={showReference}
          />
        ) : view.kind === 'work' ? (
          <ReferenceWork
            active={reading}
            canWrite={canWrite}
            initial={view.work}
            safe={safe}
            spoilers={spoilers}
            titleMode={titleMode}
            onSpoilers={onSpoilers}
            onCharacter={showCharacter}
            onPerson={showPerson}
            onCompany={showCompany}
            onSearch={showSearch}
            onReference={showReference}
            onCollectionWork={onCollectionWork}
          />
        ) : (
          <EntityProfile
            active={reading}
            canWrite={canWrite}
            kind={view.kind}
            initial={
              view.kind === 'character' ? view.character : view.kind === 'person' ? view.person : view.company
            }
            safe={safe}
            spoilers={spoilers}
            onSpoilers={onSpoilers}
            onWork={onCollectionWork}
            onReference={showReference}
            onPerson={showPerson}
            onCharacter={showCharacter}
            onSearch={showSearch}
            onNamed={index ? undefined : trail.nameFirst}
            titleMode={titleMode}
          />
        )}
      </TrailPage>
    );
  });
}

/** The bar says what Back returns to, and its picture lights the top as on a work. */
function TrailPage({
  view,
  top,
  from,
  safe,
  onBack,
  children,
}: {
  view: Stop;
  top: boolean;
  from: string;
  safe: boolean;
  onBack: () => void;
  children: ReactNode;
}) {
  const { hideRated } = useVisibility();
  const image: Artwork | undefined = view.kind === 'character' ? view.character.image : undefined;
  return (
    <div className="exploration-frame" hidden={!top}>
      {imageAllowed(image, safe, hideRated) && (
        <Ambient source={image!.url} className="work-ambient trail-ambient" />
      )}
      <PageBar overlay crumb title={from} onBack={onBack} />
      <div className="page">{children}</div>
    </div>
  );
}
