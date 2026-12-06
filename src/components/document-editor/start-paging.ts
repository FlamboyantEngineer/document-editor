// Starts laying a document editor's pages out, in page layout: by a projection of its state on
// pages (DOCE-PAGINATION-7.17), which the editor renders.

import { withoutReactKeys } from '@flamboyantengineer/ui-components/rich-text-editor';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState, Plugin, PluginKey } from 'prosemirror-state';
import type { RefObject } from 'react';
import { codeLineNumbers } from '../../engine/object-views.js';
import { proofingKey } from '../../engine/proofing.js';
import { searchKey, searchPaneKey } from '../../engine/search-state.js';
import type { SuggestionMarkup } from '../../layout-engine/hidden-suggestions.js';
import type { MathLayouter } from '../../layout-engine/math-atoms.js';
import {
  createLayoutRules,
  findTemplateSection,
  FRAGMENT_RULES,
  type FragmentRules,
  getDocumentLanguage,
  getTemplatePageMetrics,
  LAYOUT_RULES,
  type LayoutRule,
  type LayoutRules,
  type TemplateFile,
} from '../../model/index.js';
import {
  createPagedProjection,
  type LayoutState,
  loadTemplateFonts,
  type PagedProjection,
  type PagedProjectionOptions,
  type PagesFonts,
  type SectionLayoutRules,
} from '../../pagination/index.js';
import { listStartsKey } from '../../pagination/list-starts.js';
import { pageDebugKey } from '../../pagination/page-debug.js';
import { pageVariablesKey } from '../../pagination/page-variables.js';
import { isString } from '../../utils/value-guards.js';
import type { DocumentLayoutOptions } from './use-document-layout.js';
import type { PagedEditor } from './use-paged-projection.js';

// What lays the pages out: a projection of the state.
export type LayoutRunner = Pick<
  PagedProjection,
  | 'whenSettled'
  | 'stats'
  | 'textLines'
  | 'projection'
  | 'pagesLayout'
  | 'servedFonts'
  | 'drawAllLines'
  | 'refresh'
  | 'fontsChanged'
  | 'layout'
>;

// The template scope a section names, if it names one.
function sectionNameOf(section: ProseMirrorNode): string | null {
  const name: unknown = section.attrs['sectionName'];
  return isString(name) ? name : null;
}

// The height inside the page margins of a section's template scope.
function bodyHeight(template: TemplateFile, section: ProseMirrorNode): number {
  const scope = findTemplateSection(template, sectionNameOf(section));
  const { height, margins } = getTemplatePageMetrics(template, scope);
  return height - margins.top - margins.bottom;
}

// The plugins of the state the pages are laid out from: the editor's, with the layout's own
// plugins once, less one whose key a plugin of the host's already holds, such as its own lists of
// contents. Proofing and search are left out: their marks take no room, and that state would do
// their work again. So is a plugin whose spec says `measured: false`, such as the shared
// document's sync, which belongs to the editor's own state alone.
const UNMEASURED = new Set<PluginKey | undefined>([proofingKey, searchKey, searchPaneKey]);
const measured = (plugin: Plugin) =>
  plugin.spec.measured !== false && !UNMEASURED.has(plugin.spec.key);

function withOwn(plugins: readonly Plugin[], own: readonly Plugin[]): Plugin[] {
  const hosts = plugins.filter((plugin) => !own.includes(plugin));
  const held = new Set<PluginKey | undefined>(
    hosts.flatMap(({ spec }) => (spec.key ? [spec.key] : [])),
  );
  return [
    ...hosts.filter(measured),
    ...own.filter((plugin) => measured(plugin) && !held.has(plugin.spec.key)),
  ];
}

/**
 * The rules the engine sizes nodes by: the library's with the host's over them, each host rule
 * replacing the library's for its type whole; made again only when the host passes other rules.
 */
export function engineRules(host: () => LayoutRules | undefined): () => LayoutRules {
  let made: { host: LayoutRules | undefined; rules: LayoutRules } | null = null;
  return () => {
    const now = host();
    if (made && made.host === now) return made.rules;
    made = { host: now, rules: { ...LAYOUT_RULES, ...now } };
    return made.rules;
  };
}

/**
 * The layout rules of each section: whether its tables repeat their header rows is the section's
 * own setting, else the template's (DOCE-PAGINATION-4.5), and the host's rules go over them; both
 * read from the latest options as each section lays out.
 */
export function sectionRules(
  latest: RefObject<Pick<DocumentLayoutOptions, 'template' | 'layoutRules'>>,
): SectionLayoutRules {
  // The rules for each repeat-header value, made again when the host passes other layout rules.
  let made = { layoutRules: latest.current.layoutRules, byRepeat: new Map<boolean, LayoutRules>() };
  return (section) => {
    // Read as each section lays out, so a renamed section or other host rules apply at once.
    const { template, layoutRules } = latest.current;
    const scope = findTemplateSection(template, sectionNameOf(section));
    const repeat =
      scope?.styles?.table?.repeatHeader ?? template.styles?.table?.repeatHeader ?? true;
    if (!sameRules(made.layoutRules, layoutRules)) made = { layoutRules, byRepeat: new Map() };
    let rules = made.byRepeat.get(repeat);
    if (!rules) {
      rules = { ...createLayoutRules({ repeatTableHeader: repeat }), ...layoutRules };
      made.byRepeat.set(repeat, rules);
    }
    return rules;
  };
}

// Whether two objects hold the same values under the same keys.
function sameEntries(a: LayoutRule | undefined, b: LayoutRule | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const entries = Object.entries(a);
  const other = new Map(Object.entries(b));
  return entries.length === other.size && entries.every(([key, value]) => other.get(key) === value);
}

/**
 * Whether two of the host's layout rules hold the same rules: the same node types, each with the
 * same settings, as rules passed inline on each render do while their functions stay the same.
 */
export function sameRules(a: LayoutRules | undefined, b: LayoutRules | undefined): boolean {
  if (a === b) return true;
  const types = Object.entries(a ?? {});
  return (
    types.length === Object.keys(b ?? {}).length &&
    types.every(([type, rule]) => sameEntries(rule, b?.[type]))
  );
}

/** The rules the pages' fragments join by: the library's, with the host's over them. */
export function fragmentRulesOf(options: DocumentLayoutOptions): FragmentRules {
  return { ...FRAGMENT_RULES, ...options.fragmentRules };
}

/** Has the plugins of these keys that read the pages draw them again. */
export type Redraw = (key: PluginKey) => void;

/** The refs the page layout keeps: how to lay out and draw again, what lays out, its plugins. */
export interface PagingRefs {
  readonly refresh: RefObject<(() => void) | null>;
  /** Set while a projection's pages run the plugins that read them. */
  readonly redraw: RefObject<Redraw | null>;
  readonly active: RefObject<LayoutRunner | null>;
  readonly ownPlugins: RefObject<readonly Plugin[]>;
}

/** What a page layout starts from: the fonts it measures with and the markup it shows. */
interface PagingSettings {
  /** The served fonts the layout engine measures with (DOCE-HOST-1.14.1). */
  readonly fonts: () => PromiseLike<PagesFonts> | null;
  /** The markup the layout engine lays suggestions out in now (DOCE-PAGINATION-11.12). */
  readonly markup: () => SuggestionMarkup;
}

// Keeps typeset math on the engine's reserved boxes when its built-in layouter's module cannot load.
const reservedMathLayouter: MathLayouter = {
  key: 'reserved-math',
  prepare: () => null,
  layout: () => null,
};

// The layout engine lays the text out with the template the pages show now, measured with the
// served fonts, which the pages wait for (DOCE-HOST-1.14.1), code beside the gutter of line
// numbers the state's object views draw, and math sized and drawn by MathJax (DOCE-PAGINATION-12.12),
// which loads with the first equation.
function textLayoutOf(
  { fonts: served, markup }: PagingSettings,
  latest: RefObject<DocumentLayoutOptions>,
) {
  const fonts = served();
  if (!fonts) return undefined;
  return {
    fonts,
    template: () => latest.current.template,
    codeLineNumbers: () => {
      const mode = codeLineNumbers(latest.current.state);
      return mode === 'linked' ? mode : mode === 'all';
    },
    hostViews: () => Object.keys(latest.current.nodeViews ?? {}),
    // The library's rules, which size signatures, with the host's over them, which size its own
    // nodes (DOCE-PAGINATION-14.1, 14.3).
    layoutRules: engineRules(() => latest.current.layoutRules),
    markup,
    // The document's own language, else its template's (DOCE-PAGINATION-9.16).
    language: () => getDocumentLanguage(latest.current.state.doc, latest.current.template),
    mathLayouter: import('../../layout-engine/math/mathjax-layouter.js')
      // MathJax itself loads with the first equation (DOCE-PAGINATION-12.12).
      .then(
        (module) => module.createMathJaxLayouter(),
        () => reservedMathLayouter,
      ),
  };
}

// Lays the pages out as a projection of the state, the element given in the document they show in;
// returns how to stop.
export function startPaging(
  element: HTMLElement,
  latest: RefObject<DocumentLayoutOptions>,
  {
    settings,
    refs,
    setPaged,
  }: {
    settings: PagingSettings;
    refs: PagingRefs;
    setPaged: (paged: PagedEditor | null) => void;
  },
): () => void {
  const setup = {
    element,
    pageHeight: (section: ProseMirrorNode) => bodyHeight(latest.current.template, section),
    rules: sectionRules(latest),
    fragmentRules: fragmentRulesOf(latest.current),
    fontsPending: () => latest.current.text.isPending,
    onLayoutStateChange: (state: LayoutState) => latest.current.onLayoutStateChange?.(state),
    trace: () => latest.current.debug?.trace ?? null,
    overflow: () => latest.current.debug?.overflow ?? false,
    textLayout: textLayoutOf(settings, latest),
  };
  return startProjectionOf(setup, latest, { refs, setPaged });
}

// The layout's plugins that read the pages, which run on a projection's pages rather than on the
// canonical state.
const ON_PAGES = new Set<PluginKey | undefined>([listStartsKey, pageDebugKey, pageVariablesKey]);
const onPages = (plugin: Plugin) => ON_PAGES.has(plugin.spec.key);

type PagingSetup = Omit<
  PagedProjectionOptions,
  'state' | 'plugins' | 'dispatch' | 'onProjection' | 'onLayout'
> & { readonly onLayoutStateChange: (state: LayoutState) => void };
type SetPaged = (paged: PagedEditor | null) => void;

// Lays the pages out as a projection of the state, the layout's plugins that read the pages moved
// from the state onto them; returns how to stop.
function startProjectionOf(
  setup: PagingSetup,
  latest: RefObject<DocumentLayoutOptions>,
  { refs, setPaged }: { refs: PagingRefs; setPaged: SetPaged },
): () => void {
  const { refresh, redraw, active, ownPlugins } = refs;
  const own = ownPlugins.current;
  const pages = own.filter(onPages);
  const kept = own.filter((plugin) => !onPages(plugin));
  const { onStateChange } = latest.current;
  ownPlugins.current = kept;
  onStateChange((state) =>
    state.reconfigure({ plugins: state.plugins.filter((plugin) => !pages.includes(plugin)) }),
  );
  // A projection stopped shows nothing more, as the view drawing its last pages goes after it.
  let live = true;
  const show = (paged: PagedEditor | null) => {
    if (live) setPaged(paged);
  };
  const projection = startProjection(setup, latest, {
    own: ownPlugins.current,
    pages,
    setPaged: show,
  });
  active.current = projection;
  // The pages were just measured with what the editor's effects refresh them for as it mounts, so
  // only a later change measures them again.
  queueMicrotask(() => {
    if (active.current === projection)
      refresh.current = () => projection.refresh({ remeasure: true });
  });
  redraw.current = (key) => projection.redraw(key);
  return () => {
    refresh.current = null;
    redraw.current = null;
    active.current = null;
    setPaged(null);
    live = false;
    projection.destroy();
    // The pages' plugins go back to the state only while the layout keeps its plugins, as when
    // the projection is turned off, not as the editor goes.
    if (ownPlugins.current !== kept) return;
    ownPlugins.current = own;
    onStateChange((state) => state.reconfigure({ plugins: [...state.plugins, ...pages] }));
  };
}

/**
 * Each projection state, told to the pages and the chrome that follow it, outside React. While a
 * host state is handed in, the states the projection passes through on the way are held back, and
 * the one it ends on is told once (DOCE-EDITOR-1.7).
 */
export function projectionStates() {
  const listeners = new Set<(state: EditorState) => void>();
  const tell = (state: EditorState) => {
    for (const listener of Array.from(listeners)) listener(state);
  };
  // How many host states are being handed in: an update can reach another, as a resync does.
  const handing = { depth: 0, passed: false };
  return {
    onState: (listener: (state: EditorState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    take(state: EditorState) {
      if (handing.depth > 0) handing.passed = true;
      else tell(state);
    },
    handing:
      (projection: Pick<PagedProjection, 'projection' | 'update'>) => (state: EditorState) => {
        handing.depth += 1;
        try {
          projection.update(state);
        } finally {
          handing.depth -= 1;
          if (handing.depth === 0 && handing.passed) {
            handing.passed = false;
            tell(projection.projection);
          }
        }
      },
  };
}

// A projection of the state on pages: laid out from a state with the plugins that take room, the
// plugins that read the pages run on them, and the editor renders each projection state.
function startProjection(
  setup: PagingSetup,
  latest: RefObject<DocumentLayoutOptions>,
  {
    own,
    pages,
    setPaged,
  }: { own: readonly Plugin[]; pages: readonly Plugin[]; setPaged: SetPaged },
): PagedProjection {
  let made: PagedProjection | null = null;
  const states = projectionStates();
  // The host loads the template's faces, and reports any it lacks, but nothing waits on it: the
  // pages measure and draw only the served font files (DOCE-PAGINATION-5.6).
  void loadTemplateFonts(latest.current.fonts, latest.current.template);
  const projection = createPagedProjection({
    ...setup,
    state: latest.current.state,
    pageHeight: setup.pageHeight,
    // The pages render in a plain view (DOCE-EDITOR-1.8), which keeps no React node identities.
    plugins: [...pages],
    // The state laid out takes no React keys of the engine's: it renders nothing.
    layoutPlugins: withOwn(
      withoutReactKeys(latest.current.state).plugins.filter((plugin) => !pages.includes(plugin)),
      own,
    ),
    // The engine's own border resize runs on the pages, on the whole table.
    resizeColumns: false,
    dispatch: (tr, change) => latest.current.onCanonical?.(tr, change),
    onProjection: (state) => {
      if (made) states.take(state);
    },
    onLayout: (tr) => latest.current.onLayout?.(tr),
  });
  made = projection;
  setPaged({ projection, onState: states.onState, update: states.handing(projection) });
  setup.onLayoutStateChange?.(projection.layoutState());
  return projection;
}
