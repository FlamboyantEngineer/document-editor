// The editor's banner region, floating over the top of the document between the panels: the host's
// banners, then the editor's own, telling the writer a change suggest mode could not record, that
// the document's scripts are running or failed,
// that the document is out of step with its template, that a page header or footer is cut off as
// too tall, which of the template's fonts did not
// load and that the pages cannot be laid out. The region scrolls on its own, so a long stack
// never pushes the document; banners that come or go while the reader drags, selects or resizes
// wait for the gesture to end, so nothing changes under the pointer.

import { Banner } from '@flamboyantengineer/ui-components/banner';
import { Button } from '@flamboyantengineer/ui-components/button';
import type { Tone } from '@flamboyantengineer/ui-components/core';
import { ScrollRegion } from '@flamboyantengineer/ui-components/scroll-region';
import type { EditorView } from 'prosemirror-view';
import {
  memo,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { SuggestionRefusal } from '../../engine/suggestion-refusal.js';
import {
  listTemplateSectionDrift,
  type SectionDrift,
  syncTemplateSections,
} from '../../engine/template-sync.js';
import { hostResult } from '../../host/host-result.js';
import type { FontsAdapter } from '../../host/index.js';
import { findTemplateSection, type TemplateFile } from '../../model/index.js';
import type { BrowserLayoutReason, PageRegionName } from '../../pagination/index.js';
import { createHooks } from '../../utils/hooks.js';
import type { Writable } from '../../utils/writable.js';
import { useFocusAfterDismiss } from './banner-focus.js';
import { runCommand } from './command-entries.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { DocumentEditorStoreContext, useEditorPart } from './editor-store.js';
import type { EditorSession } from './save-status-item.js';
import {
  NO_STATE_BANNERS,
  refusalBanner,
  sameStateBanners,
  scriptBanners,
  selectStateBanners,
} from './state-banners.js';
import { useTemplateUpdateBanner } from './template-update-banner.js';

/** A banner the host shows above the document. */
export interface DocumentBanner {
  /** Tells the banners apart, published as `data-banner`. */
  readonly id: string;
  /** Defaults to `neutral`; `danger` interrupts a screen reader. */
  readonly tone?: Tone | undefined;
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  /** Controls for the reader's next step. */
  readonly actions?: ReactNode;
  /** Offers to dismiss the banner, which the host then stops passing. */
  readonly onClose?: (() => void) | undefined;
  /** Work is in progress: the banner shows a busy indicator. */
  readonly isPending?: boolean | undefined;
}

/** The editor's own banners, published as `data-banner`. */
export const EDITOR_BANNERS = [
  'suggestion-refused',
  'scripts-running',
  'script-error',
  'template-update',
  'template-drift',
  'regions-clipped',
  'fonts-missing',
  'pages-unavailable',
] as const;

const hooks = createHooks('document-editor', ['banners']);
// The region's class, which finds its box from the area inside it.
const regionClass = `${hooks.className}__banners`;

// How long the document rests before the editor checks it against its template again, since the
// check reads every section the writer cannot edit.
const DRIFT_DELAY = 500;
const noMissingFonts: readonly string[] = [];

// The banners shown: the latest, or those shown when a gesture began, until it ends.
function useHeldDuringGesture(
  root: RefObject<HTMLElement | null>,
  banners: readonly DocumentBanner[],
): readonly DocumentBanner[] {
  const [held, setHeld] = useState<readonly DocumentBanner[] | null>(null);
  const latest = useRef(banners);
  useEffect(() => {
    latest.current = banners;
  }, [banners]);
  useEffect(() => {
    const element = root.current;
    const owner = element?.ownerDocument.defaultView;
    if (!element || !owner) return undefined;
    const hold = () => setHeld(latest.current);
    const release = () => setHeld(null);
    element.addEventListener('pointerdown', hold);
    owner.addEventListener('pointerup', release);
    owner.addEventListener('pointercancel', release);
    return () => {
      element.removeEventListener('pointerdown', hold);
      owner.removeEventListener('pointerup', release);
      owner.removeEventListener('pointercancel', release);
    };
  }, [root]);
  return held ?? banners;
}

const sameDrift = (a: readonly SectionDrift[], b: readonly SectionDrift[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The sections of an editable document out of step with its template, checked once the document
 * has rested. The editor's documents are heard from its store, so a typed letter only restarts the
 * wait and draws nothing; the banners draw again only when the drift found changed.
 */
function useTemplateDrift(template: TemplateFile, isEnabled: boolean) {
  const store = useContext(DocumentEditorStoreContext);
  const [drift, setDrift] = useState<readonly SectionDrift[]>([]);
  const found = useRef(drift);
  useEffect(() => {
    if (!isEnabled || !store) return undefined;
    let checked: EditorContext['state']['doc'] | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      const doc = store.get()?.state.doc;
      if (!doc || doc === checked) return;
      checked = doc;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = listTemplateSectionDrift(doc, template);
        if (sameDrift(next, found.current)) return;
        found.current = next;
        setDrift(next);
      }, DRIFT_DELAY);
    };
    wait();
    const stop = store.subscribe(wait);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [store, template, isEnabled]);
  return isEnabled ? drift : [];
}

/**
 * The host's fonts, reporting the families the editor asked for that did not load, and the families
 * that did not; with `timeout`, each load waits that long instead of the editor's default.
 */
export function useReportedFonts(fonts: FontsAdapter | undefined, timeout?: number) {
  const source = useMemo(() => ({ fonts, timeout }), [fonts, timeout]);
  const [report, setReport] = useState<{
    source: typeof source;
    missing: readonly string[];
  } | null>(null);
  const active = useRef<typeof source | null>(null);
  const reported = useMemo(() => {
    const { fonts, timeout } = source;
    if (!fonts) return undefined;
    let newest = 0;
    const wrapper: Writable<FontsAdapter> = {
      async load(families, options) {
        const request = ++newest;
        const result = await hostResult(() =>
          fonts.load(families, { ...options, timeout: timeout ?? options.timeout }),
        );
        if (active.current === source && request === newest && !options.signal?.aborted) {
          const loaded = new Set(result.ok ? result.value : []);
          setReport({ source, missing: families.filter((family) => !loaded.has(family)) });
        }
        return result;
      },
    };
    // The font files and shaper of Pretext layout pass through unchanged (DOCE-HOST-1.14.1).
    if (fonts.files) wrapper.files = fonts.files.bind(fonts);
    if (fonts.shaper) wrapper.shaper = fonts.shaper.bind(fonts);
    // So does the report of the characters no served face draws (DOCE-HOST-1.14.3).
    if (fonts.unserved) wrapper.unserved = fonts.unserved.bind(fonts);
    return wrapper;
  }, [source]);
  useLayoutEffect(() => {
    active.current = source;
    return () => {
      active.current = null;
    };
  }, [source]);
  return {
    fonts: reported,
    missing: report?.source === source ? report.missing : noMissingFonts,
  };
}

interface DocumentBannersProps {
  root: RefObject<HTMLElement | null>;
  view: EditorView | null;
  template: TemplateFile;
  editable: boolean;
  labels: DocumentEditorLabels;
  /** The host's banners, before the editor's. */
  banners: readonly DocumentBanner[] | undefined;
  /** The template's font families that did not load. */
  missingFonts: readonly string[];
  /** Why the pages cannot be laid out, so the document shows unpaged; null while they can. */
  pagesUnavailable?: BrowserLayoutReason | null | undefined;
  /** The page headers and footers the latest layout cut off (DOCE-PAGINATION-11.10). */
  clippedRegions?: readonly PageRegionName[] | undefined;
  /** The document's session, whose newer template revision the editor offers. */
  session?: EditorSession | undefined;
}

// Pages that cannot be laid out, as without the fonts the host serves (DOCE-HOST-1.14.1): an error
// that stays while the document shows unpaged.
function unavailableBanner(
  reason: BrowserLayoutReason | null | undefined,
  labels: DocumentEditorLabels,
): DocumentBanner[] {
  if (!reason) return [];
  return [
    {
      id: 'pages-unavailable',
      tone: 'danger',
      title: labels.pagesUnavailable,
      description: labels.pagesUnavailableDetail(reason),
    },
  ];
}

// The editor's own banners, until the reader dismisses each.
function useEditorBanners(props: DocumentBannersProps): DocumentBanner[] {
  const { view, template, editable, labels, missingFonts } = props;
  const drift = useTemplateDrift(template, editable);
  const shown = useEditorPart(selectStateBanners, sameStateBanners) ?? NO_STATE_BANNERS;
  const [dismissedRefusal, setDismissedRefusal] = useState<SuggestionRefusal | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const dismiss = (key: string) => () => setDismissed((current) => new Set([...current, key]));
  const driftKey = `template-drift:${JSON.stringify(drift)}`;
  const fontsKey = `fonts-missing:${missingFonts.join('\n')}`;
  const update = useTemplateUpdateBanner(props);
  const own: DocumentBanner[] = [
    ...unavailableBanner(props.pagesUnavailable, labels),
    ...refusalBanner(shown.refusal, {
      labels,
      dismissed: dismissedRefusal,
      dismiss: setDismissedRefusal,
    }),
    ...scriptBanners(shown.scripts, { labels, dismissed, dismiss }),
    ...(update ? [update] : []),
  ];
  if (drift.length > 0 && !dismissed.has(driftKey)) {
    own.push({
      id: 'template-drift',
      tone: 'warning',
      title: labels.templateDrift,
      description: labels.templateDriftDetail(
        drift,
        (name) => findTemplateSection(template, name)?.label || name,
      ),
      actions: (
        <Button
          size="sm"
          isDisabled={!view}
          onPress={() => {
            if (view) runCommand(view, syncTemplateSections(template));
          }}
        >
          {labels.updateFromTemplate}
        </Button>
      ),
      onClose: dismiss(driftKey),
    });
  }
  const clipped = props.clippedRegions ?? [];
  const clippedKey = `regions-clipped:${clipped.join('\n')}`;
  if (clipped.length > 0 && !dismissed.has(clippedKey)) {
    own.push({
      id: 'regions-clipped',
      tone: 'warning',
      title: labels.regionsClipped,
      description: labels.regionsClippedDetail(clipped),
      onClose: dismiss(clippedKey),
    });
  }
  if (missingFonts.length > 0 && !dismissed.has(fontsKey)) {
    own.push({
      id: 'fonts-missing',
      tone: 'warning',
      title: labels.fontsMissing,
      description: labels.fontsMissingDetail(missingFonts),
      onClose: dismiss(fontsKey),
    });
  }
  return own;
}

// The banner region's height, published on the editor's root as `--de-banners-height` while
// banners show, so a stylesheet that floats them over the document keeps the caret and whatever
// is brought into view clear of them, as by the document's scroll padding (DOCE-EDITOR-7.5).
function usePublishedHeight(root: RefObject<HTMLElement | null>, isShown: boolean) {
  const region = useRef<HTMLDivElement>(null);
  // After every ref of the commit is set, the editor's root among them.
  useEffect(() => {
    // The region's own box, around the area scrolling its banners that the ref reaches.
    const element = region.current?.closest<HTMLElement>(`.${regionClass}`) ?? region.current;
    const target = root.current;
    const Observer = target?.ownerDocument.defaultView?.ResizeObserver;
    if (!isShown || !element || !target) return undefined;
    const publish = () =>
      target.style.setProperty('--de-banners-height', `${String(element.offsetHeight)}px`);
    publish();
    const observer = Observer ? new Observer(publish) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      target.style.removeProperty('--de-banners-height');
    };
  }, [root, isShown]);
  return region;
}

/**
 * The host's banners and the editor's own, over the top of the document in a region that scrolls on
 * its own; nothing while there are none. They select what they show of the editor's state and
 * draw again only when that, or their own props, changed: not for a letter typed inside a word.
 */
export const DocumentBanners = memo(function DocumentBanners(props: DocumentBannersProps) {
  const own = useEditorBanners(props);
  const held = useHeldDuringGesture(props.root, [...(props.banners ?? []), ...own]);
  const shown = useFocusAfterDismiss(props.root, props.view, held);
  const region = usePublishedHeight(props.root, shown.length > 0);
  if (shown.length === 0) return null;
  return (
    <ScrollRegion
      ref={region}
      {...hooks.slot('banners')}
      role="region"
      aria-label={props.labels.banners}
      grow={false}
      tabIndex={0}
    >
      {shown.map(({ id, ...banner }) => (
        <Banner key={id} data-banner={id} {...banner} />
      ))}
    </ScrollRegion>
  );
});
