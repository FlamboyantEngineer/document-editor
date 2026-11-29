// The status bar's parts, which a host may also place in its own chrome inside the editor: the page
// in view, the words, the proofing status and menu and the editing mode. Each selects what it shows
// from the editor it is in and draws again only when that changed, in the render after the one that
// draws the document, so a letter typed inside a word draws none of them (DOCE-EDITOR-5.1).

import { useAnnounce } from '@flamboyantengineer/ui-components/announcer';
import { Button } from '@flamboyantengineer/ui-components/button';
import { GlobeGlyph } from '@flamboyantengineer/ui-components/core';
import { DropdownMenu } from '@flamboyantengineer/ui-components/dropdown-menu';
import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { memo, useContext, useEffect, useRef } from 'react';
import {
  contentLimitOf,
  documentCounts,
  documentStatistics,
  hasAbbreviationHealth,
  isProofingPending,
  proofingLanguages,
  proofingState,
  selectNextProofingIssue,
  setProofingLanguage,
} from '../../engine/index.js';
import type { ProofingStatus } from '../../engine/proofing.js';
import {
  countDocumentIssues,
  revealSelectedProofingIssue,
} from '../../engine/proofing-commands.js';
import { pageMap } from '../../pagination/index.js';
import { createHooks } from '../../utils/hooks.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { DocumentEditorStoreContext, useEditorPart } from './editor-store.js';
import { PageJump } from './status-controls.js';
import { runCommand } from './table-actions.js';
import { usePagesInView } from './visible-elements.js';

const hooks = createHooks('document-editor', ['proofing-status', 'proofing-language']);

const MODE_LABELS = {
  edit: 'editingMode',
  suggest: 'suggestingMode',
  comment: 'commentingMode',
  read: 'readingMode',
} as const;

// Whether two objects hold the same values, each compared with `Object.is`.
function sameFields<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[];
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

// The document's statistics on a state, read from the pages its layout gives. The words are
// counted once for each document (`documentStatistics`), so the parts reading them share the pass.
const statisticsOf = ({ state, view }: EditorContext) =>
  documentStatistics(state, pageMap(state, view));

// What the page status shows on a state: the page holding the caret and the pages, until a frame
// measures the page in view and the pages laid out.
const selectPageStatus = (editor: EditorContext) => {
  const { view, labels, layout } = editor;
  if (layout !== 'page') return { view, labels, paged: false, page: 1, pages: 1 };
  const { page, pages } = statisticsOf(editor);
  return { view, labels, paged: true, page, pages };
};

/**
 * On pages, the page in view among the pages (D17), which opens a field to go to a page by its
 * number; nothing in the web layout. It follows each layout of the pages, which leaves the state as
 * it was, as well as each state (DOCE-EDITOR-5.4).
 */
export function DocumentPageStatus() {
  const shown = useEditorPart(selectPageStatus, sameFields);
  const store = useContext(DocumentEditorStoreContext);
  const inView = usePagesInView(shown?.paged ? shown.view : null, () => {
    const editor = store?.get();
    return editor ? pageMap(editor.state, editor.view).pages().length : null;
  });
  if (!shown?.paged) return null;
  const pages = Math.max(inView.pages ?? shown.pages, 1);
  const page = Math.min(inView.page ?? shown.page, pages);
  return <PageJump view={shown.view} labels={shown.labels} page={page} pages={pages} />;
}

// What the words status shows on a state: its text, and whether the words or characters are past
// the editing's limit while it keeps one.
const selectWordStatus = (editor: EditorContext) => {
  const { state, labels } = editor;
  const limit = contentLimitOf(state);
  const unit = limit?.words !== undefined ? 'words' : 'characters';
  const most = limit?.[unit];
  if (most === undefined) {
    const { words, selectedWords } = statisticsOf(editor);
    return { text: labels.wordStatus(words, selectedWords), over: undefined };
  }
  const used = unit === 'words' ? statisticsOf(editor).words : documentCounts(state.doc).characters;
  return { text: labels.limitStatus(used, most, unit), over: used > most };
};

/**
 * The document's words, or the selection's among them; while the editing keeps a limit, the words
 * or characters against it, marked once past it (DOCE-EDITOR-5.6).
 */
export function DocumentWordStatus() {
  const shown = useEditorPart(selectWordStatus, sameFields);
  if (!shown) return null;
  return <span data-over={shown.over}>{shown.text}</span>;
}

// Calls `announce` each time the settled issue count changes after the first, so a screen reader
// hears the result of each check without hearing the count it opened with.
function useSettledAnnouncement(count: number | null, announce: (count: number) => void) {
  const last = useRef<number | null>(null);
  const latest = useRef(announce);
  useEffect(() => {
    latest.current = announce;
  });
  useEffect(() => {
    if (count === null) return;
    if (last.current !== null && last.current !== count) latest.current(count);
    last.current = count;
  }, [count]);
}

// Whether a state's document is checked: proofed, unless proofing is off now, or its
// abbreviations' glossary entries checked.
function isChecked(state: EditorState) {
  const proofing = proofingState(state);
  return proofing ? proofing.enabled : hasAbbreviationHealth(state);
}

// What the proofing status shows on a state; null while the document is not checked. The issues
// are counted without listing them (`countDocumentIssues`).
const selectProofingStatus = ({ state, view, labels }: EditorContext) =>
  isChecked(state)
    ? {
        view,
        labels,
        status: proofingState(state)?.status ?? ('ready' as ProofingStatus),
        issues: countDocumentIssues(state),
        pending: isProofingPending(state),
      }
    : null;

const sameOrNone = <T extends object>(a: T | null, b: T | null) =>
  a === null || b === null ? a === b : sameFields(a, b);

/**
 * The proofing status, when the document is proofed or its abbreviations checked: a button
 * selecting, centring and flashing the next issue, announced, or saying the proofers do not
 * answer; each new count once checked is announced. The count holds the abbreviations whose
 * glossary entry needs the writer. While proofing is off, as in a view the reader cannot edit, it
 * shows nothing.
 */
export function DocumentProofingStatus() {
  const shown = useEditorPart(selectProofingStatus, sameOrNone);
  const announce = useAnnounce();
  useSettledAnnouncement(shown && !shown.pending ? shown.issues : null, (count) =>
    shown ? announce(shown.labels.proofingStatus(count, false)) : undefined,
  );
  if (!shown) return null;
  return <ProofingStatusButton {...shown} announce={announce} />;
}

// The status's text: the known count stays beside a notice that the proofers do not all answer.
function proofingText(
  labels: DocumentEditorLabels,
  { status, issues, pending }: { status: ProofingStatus; issues: number; pending: boolean },
): string {
  if (status === 'unavailable') {
    return issues > 0
      ? `${labels.proofingUnavailable} · ${labels.proofingStatus(issues, false)}`
      : labels.proofingUnavailable;
  }
  const count = labels.proofingStatus(issues, pending);
  return status === 'degraded' ? `${labels.proofingDegraded} · ${count}` : count;
}

// The proofing status as its values show it, drawn again only when they change (DOCE-EDITOR-1.7).
const ProofingStatusButton = memo(function ProofingStatusButton({
  view,
  labels,
  status,
  issues,
  pending,
  announce,
}: {
  view: EditorView | null;
  labels: DocumentEditorLabels;
  status: ProofingStatus;
  issues: number;
  pending: boolean;
  announce: (message: string) => void;
}) {
  const text = proofingText(labels, { status, issues, pending });
  return (
    <Button
      {...hooks.slot('proofing-status', { checking: pending, issues: issues > 0, status })}
      variant="ghost"
      size="sm"
      tooltip={issues === 0 ? labels.noIssue : labels.nextIssue}
      isDisabled={issues === 0 || view === null}
      focusableWhenDisabled={issues === 0}
      preventFocusOnPress
      onPress={() => {
        if (!view) return;
        runCommand(view, selectNextProofingIssue);
        // The selection's own scroll lands with the view's next update; centre the issue after it.
        const owner = view.dom.ownerDocument.defaultView;
        owner?.requestAnimationFrame(() =>
          owner.requestAnimationFrame(() => {
            const revealed = revealSelectedProofingIssue(view);
            if (revealed) announce(labels.proofingIssueAnnouncement(revealed));
          }),
        );
      }}
    >
      {text}
    </Button>
  );
});

/**
 * The proofing menu, while the document is proofed: the language it is proofed in, picked among
 * those the proofers offer.
 */
export function DocumentProofingLanguage() {
  const shown = useEditorPart(selectProofingLanguage, sameMenuOrNone);
  return shown ? <ProofingLanguageMenu {...shown} /> : null;
}

// What the proofing menu shows on a state; null while the document is not proofed.
function selectProofingLanguage({
  state,
  view,
  labels,
}: EditorContext): ProofingLanguageMenuProps | null {
  const proofing = proofingState(state);
  return proofing
    ? { view, labels, languages: proofingLanguages(state), language: proofing.language }
    : null;
}

const sameMenuOrNone = (
  a: ProofingLanguageMenuProps | null,
  b: ProofingLanguageMenuProps | null,
) => (a === null || b === null ? a === b : sameMenu(a, b));

interface ProofingLanguageMenuProps {
  view: EditorView | null;
  labels: DocumentEditorLabels;
  languages: readonly { id: string; label: string }[];
  language: string | null;
}

// Whether two menus show the same: the same languages offered, each by the same label.
function sameMenu(a: ProofingLanguageMenuProps, b: ProofingLanguageMenuProps): boolean {
  return (
    a.view === b.view &&
    a.labels === b.labels &&
    a.language === b.language &&
    a.languages.length === b.languages.length &&
    a.languages.every(
      (each, index) =>
        each.id === b.languages[index]?.id && each.label === b.languages[index].label,
    )
  );
}

// The proofing menu as its values show it, drawn again only when they change (DOCE-EDITOR-1.7).
const ProofingLanguageMenu = memo(function ProofingLanguageMenu({
  view,
  labels,
  languages,
  language,
}: ProofingLanguageMenuProps) {
  const current = languages.find((each) => each.id === language);
  return (
    <DropdownMenu
      {...hooks.slot('proofing-language')}
      size="sm"
      variant="ghost"
      icon={GlobeGlyph}
      label={current?.label ?? language ?? labels.proofingLanguage}
      aria-label={labels.proofingLanguage}
      placement="top start"
      selectionMode="single"
      selectedKeys={language ? [language] : []}
      isDisabled={languages.length === 0}
      items={languages.map((each) => ({
        id: each.id,
        label: each.label,
        onAction: () => {
          if (view) runCommand(view, setProofingLanguage(each.id));
        },
      }))}
    />
  );
}, sameMenu);

const selectMode = ({ labels, mode }: EditorContext) => labels[MODE_LABELS[mode]];

/** Whether the writer is editing, suggesting, commenting or reading. */
export function DocumentModeStatus() {
  const shown = useEditorPart(selectMode);
  return shown === null ? null : <span>{shown}</span>;
}
