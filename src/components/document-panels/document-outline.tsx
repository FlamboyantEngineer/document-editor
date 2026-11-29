// The outline panel: the base library's Outline over the document's headings, numbered as the
// template numbers them, the one the selection is under current; choosing one takes the reader to
// it without moving the selection. It sits beside the document, inside the editor or given the
// editor's context.

import { Outline } from '@flamboyantengineer/ui-components/outline';
import { useContext, useMemo } from 'react';
import {
  type OutlineEntry,
  type OutlineHeading,
  outlineHeadings,
  revealElement,
} from '../../engine/index.js';
import type { TemplateFile } from '../../model/index.js';
import {
  DocumentEditorStoreContext,
  type EditorContext,
  useEditorPart,
} from '../document-editor/document-editor.js';
import { GivenEditor } from './given-editor.js';

/** What the outline shows. */
export interface DocumentOutlineProps {
  /** The editor outlined; the editor holding the outline by default. */
  readonly context?: EditorContext | null | undefined;
  /** The template the headings are numbered by. */
  readonly template?: TemplateFile | undefined;
  /** Whether a heading is in the outline, such as to leave out a title; every one by default. */
  readonly include?: ((entry: OutlineEntry) => boolean) | undefined;
  /** Collapses the headings below this level. */
  readonly collapseBelowLevel?: number | undefined;
  /** Names the outline. */
  readonly 'aria-label'?: string | undefined;
  readonly className?: string | undefined;
}

interface ShownHeading {
  readonly id: string;
  readonly label: string;
  readonly level: number;
}

/** What the outline shows on a state: its headings and the current one, by its id. */
interface ShownOutline {
  readonly label: string;
  readonly headings: readonly ShownHeading[];
  readonly current: string | null;
}

interface Row extends ShownHeading {
  readonly pos: number;
}

// Reads what the outline shows on each state: the headings, filtered by the host's `include`
// again only when the document's headings or the heading the caret is under change, and the one
// the selection is under: the last shown at or before the caret, including when the host hides the
// nearest one. Positions are read here only, as they move with every letter typed above a heading.
function outlineReader(
  template: TemplateFile | undefined,
  include: DocumentOutlineProps['include'],
) {
  let kept: { entries: unknown; under: unknown; rows: readonly Row[] } | null = null;
  const rowsOf = (entries: readonly OutlineHeading[], head: number) => {
    const under = include ? entries.findLast((entry) => entry.pos <= head + 1) : undefined;
    if (kept?.entries === entries && kept.under === under) return kept.rows;
    const rows = entries.flatMap((entry) => {
      if (!entry.elementId) return [];
      if (include && !include({ ...entry, active: entry === under, highlight: null })) return [];
      const label = [entry.number, entry.text].filter(Boolean).join(' ');
      return [{ id: entry.elementId, label, level: entry.level, pos: entry.pos }];
    });
    kept = { entries, under, rows };
    return rows;
  };
  return ({ state, labels }: EditorContext): ShownOutline => {
    const head = state.selection.head;
    const rows = rowsOf(outlineHeadings(state.doc, template), head);
    const current = rows.findLast((row) => row.pos <= head + 1)?.id ?? null;
    return { label: labels.outline, headings: rows, current };
  };
}

const sameOutline = (a: ShownOutline, b: ShownOutline) =>
  a.label === b.label &&
  a.current === b.current &&
  a.headings.length === b.headings.length &&
  a.headings.every((heading, index) => {
    const other = b.headings[index];
    return (
      heading.id === other?.id && heading.label === other.label && heading.level === other.level
    );
  });

/**
 * The document's headings, taking the reader to the one chosen. It draws again only when the
 * headings it shows or the current one change, so a letter typed outside a heading draws nothing
 * (DOCE-OUTLINE-1.4).
 */
export function DocumentOutline(props: DocumentOutlineProps) {
  return (
    <GivenEditor context={props.context}>
      <OutlineBody {...props} />
    </GivenEditor>
  );
}

function OutlineBody(props: DocumentOutlineProps) {
  const { template, include } = props;
  const select = useMemo(() => outlineReader(template, include), [template, include]);
  const shown = useEditorPart(select, sameOutline);
  const store = useContext(DocumentEditorStoreContext);
  if (!shown) return null;
  return (
    <Outline
      className={props.className}
      aria-label={props['aria-label'] ?? shown.label}
      headings={shown.headings}
      currentKey={shown.current}
      collapseBelowLevel={props.collapseBelowLevel}
      onNavigate={(id) => {
        const view = store?.get()?.view;
        if (view) revealElement(view, id);
      }}
    />
  );
}
