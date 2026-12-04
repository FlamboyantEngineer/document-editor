// The editor's status bar: the page in view, the words of the document or the selection, the
// proofing issues when the document is proofed, the other people in it, whether the writer is
// editing, suggesting, commenting or reading, where the session's room connection is and where its
// changes stand at its start;
// the layout switch and the zoom at its end. The host rearranges the items and adds its own.

import { Button } from '@flamboyantengineer/ui-components/button';
import { MoreGlyph } from '@flamboyantengineer/ui-components/core';
import { StatusBar } from '@flamboyantengineer/ui-components/layout';
import { Popover, PopoverTrigger } from '@flamboyantengineer/ui-components/popover';
import { ZoomControl } from '@flamboyantengineer/ui-components/zoom-control';
import { memo, type ReactNode } from 'react';
import { createHooks } from '../../utils/hooks.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { ModeStatus, type ShellFeatures } from './mode-controls.js';
import { ConnectionStatusItem, type EditorSession, SaveStatusItem } from './save-status-item.js';
import { LayoutToggle } from './status-controls.js';
import { useStatusFit } from './status-fit.js';
import {
  DocumentModeStatus,
  DocumentPageStatus,
  DocumentProofingLanguage,
  DocumentProofingStatus,
  DocumentWordStatus,
} from './status-items.js';
import type { DocumentLayout } from './use-document-layout.js';

// The status bar's slots, in the editor's hooks.
const hooks = createHooks('document-editor', [
  'status-start',
  'status-end',
  'status-item',
  'status-more',
  'status-overflow',
  'zoom',
]);

/** The document's zoom, the levels the reader steps through and how they change it. */
export interface EditorZoom {
  readonly value: number;
  readonly onChange: (zoom: number) => void;
  /** In percent, ascending. */
  readonly levels: readonly number[];
  /** Fitting the zoom to the pages' width, while the reader can (`onZoomFitChange`, on pages). */
  readonly fit?: (() => void) | undefined;
}

// The zoom control's preset that fits the pages' width.
const FIT_WIDTH = 'fit-width';

/** The zoom levels the reader steps through by default, in percent. */
export const ZOOM_LEVELS = [50, 75, 100, 125, 150] as const;

/** An item of the status bar: the editor's (`STATUS_BAR_ITEMS`) or the host's. */
export interface StatusBarItem {
  /** What it reports, published as `data-status`. */
  readonly id: string;
  /** The end of the bar it sits at. */
  readonly side: 'start' | 'end';
  readonly content: ReactNode;
}

/** How the host shapes the status bar. */
export interface DocumentStatusBarOptions {
  /**
   * Rearranges the editor's items: reorders them, drops them, moves them to the other end or adds
   * the host's own, such as the document's state.
   */
  readonly arrange?: ((items: readonly StatusBarItem[]) => readonly StatusBarItem[]) | undefined;
}

/** The editor's status items, in the order the bar shows them. */
export const STATUS_BAR_ITEMS = [
  'page',
  'words',
  'proofing',
  'mode',
  'connection',
  'save',
  'layout',
  'zoom',
] as const;

interface DocumentStatusBarProps {
  labels: DocumentEditorLabels;
  layout: DocumentLayout;
  /** How the host shapes the bar. */
  options: DocumentStatusBarOptions;
  /** The document's session, whose save status the bar shows. */
  session?: EditorSession | undefined;
  /** The document's zoom and how the reader changes it, when they can. */
  zoom?: EditorZoom | null;
  /** The modes the host offers, which the mode item then switches while reading or commenting. */
  shell?: ShellFeatures | undefined;
  /** Switches the layout, which the bar then offers. */
  onLayoutChange?: ((layout: DocumentLayout) => void) | undefined;
  className?: string | undefined;
}

// The editor's own items, those its props leave out aside.
function editorItems({
  labels,
  layout,
  session,
  zoom,
  shell,
  onLayoutChange,
}: DocumentStatusBarProps): StatusBarItem[] {
  const items: StatusBarItem[] = [
    { id: 'page', side: 'start', content: <DocumentPageStatus /> },
    { id: 'words', side: 'start', content: <DocumentWordStatus /> },
    {
      id: 'proofing',
      side: 'start',
      content: (
        <>
          <DocumentProofingLanguage />
          <DocumentProofingStatus />
        </>
      ),
    },
    {
      id: 'mode',
      side: 'start',
      content: shell?.onModeChange ? <ModeStatus features={shell} /> : <DocumentModeStatus />,
    },
  ];
  if (session?.connection) {
    const content = (
      <ConnectionStatusItem connection={session.connection} labels={labels.connectionStatus} />
    );
    items.push({ id: 'connection', side: 'start', content });
  }
  if (session) {
    const content = <SaveStatusItem session={session} refused={labels.roomWriteRefused} />;
    items.push({ id: 'save', side: 'start', content });
  }
  if (onLayoutChange) {
    items.push({
      id: 'layout',
      side: 'end',
      content: <LayoutToggle layout={layout} labels={labels} onChange={onLayoutChange} />,
    });
  }
  if (zoom) {
    items.push({
      id: 'zoom',
      side: 'end',
      content: (
        <ZoomControl
          {...hooks.slot('zoom')}
          aria-label={labels.zoom}
          levels={zoom.levels}
          value={zoom.value}
          resetValue={100}
          onChange={zoom.onChange}
          presets={
            zoom.fit ? [...zoom.levels, { id: FIT_WIDTH, label: labels.zoomFitWidth }] : undefined
          }
          onPresetAction={zoom.fit}
        />
      ),
    });
  }
  return items;
}

// The items as the bar draws them, each naming what it reports.
function itemElements(items: readonly StatusBarItem[]) {
  return items.map((item) => (
    <span key={item.id} {...hooks.slot('status-item', { status: item.id })}>
      {item.content}
    </span>
  ));
}

// The items at one end of the bar.
const itemsAt = (items: readonly StatusBarItem[], side: StatusBarItem['side']) =>
  itemElements(items.filter((item) => item.side === side));

// The button at the bar's end that shows the items the bar has no room for.
function MoreStatus({
  items,
  labels,
}: {
  items: readonly StatusBarItem[];
  labels: DocumentEditorLabels;
}) {
  return (
    <PopoverTrigger>
      <Button
        {...hooks.slot('status-more')}
        size="sm"
        variant="ghost"
        icon={MoreGlyph}
        aria-label={labels.moreStatus}
        tooltip={labels.moreStatus}
      />
      <Popover
        {...hooks.slot('status-overflow')}
        placement="top end"
        aria-label={labels.moreStatus}
      >
        {itemElements(items)}
      </Popover>
    </PopoverTrigger>
  );
}

/**
 * The editor's status bar, reporting on the editor it is in: its items follow the editor's states
 * and the pages' layouts themselves, so the bar is drawn again only when its own props change
 * (DOCE-EDITOR-1.7). The items it has no room for on one line move to its "more" popover, in the
 * order they give way in (DOCE-EDITOR-5.8).
 */
export const DocumentStatusBar = memo(function DocumentStatusBar(props: DocumentStatusBarProps) {
  const { options, labels, className } = props;
  const builtIn = editorItems(props);
  const items = options.arrange ? options.arrange(builtIn) : builtIn;
  const { collapsed, barRef, startRef, endRef } = useStatusFit(items.map((item) => item.id));
  const shown = items.filter((item) => !collapsed.includes(item.id));
  const moved = items.filter((item) => collapsed.includes(item.id));
  return (
    <StatusBar ref={barRef} className={className} aria-label={labels.statusBar}>
      <span ref={startRef} {...hooks.slot('status-start')}>
        {itemsAt(shown, 'start')}
      </span>
      <span ref={endRef} {...hooks.slot('status-end')}>
        {itemsAt(shown, 'end')}
        {moved.length > 0 ? <MoreStatus items={moved} labels={labels} /> : null}
      </span>
    </StatusBar>
  );
});
