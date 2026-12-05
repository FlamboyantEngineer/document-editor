// The layout debugging's pane beside the pages: the pages' markup, resized by the handle before it.

import { ResizeHandle } from '@flamboyantengineer/ui-components/split-view';
import type { EditorView } from 'prosemirror-view';
import { lazy, Suspense, useState } from 'react';
import { createHooks } from '../../utils/hooks.js';
import type { MeasuredStyle } from '../measured-style.js';
import type { DebuggingLabels } from './debugging-labels.js';
import type { DocumentEditorDebug } from './document-editor.js';
import { useEditorPages } from './editor-store.js';

/** What the debugging pane shows: the pages' markup, or nothing. */
type DebugPaneView = 'source' | null;

const hooks = createHooks('document-editor', ['debug']);

// The pane's width in CSS pixels, at first and at most.
const PANE_WIDTH = { initial: 480, min: 200, max: 1600 } as const;

// The markup view loads the first time it shows, with the code block only it uses.
const DebugSource = /* @__PURE__ */ lazy(async () => ({
  default: (await import('./debug-source.js')).DebugSource,
}));

/** What the debugging pane shows for the parts of the debugging shown: the markup, or nothing. */
export function debugPaneView(debug: DocumentEditorDebug): DebugPaneView {
  return debug.source ? 'source' : null;
}

/** What the debugging pane shows and reads. */
interface DebugPaneProps {
  /** What the pane shows (`debugPaneView`). */
  readonly shown: DebugPaneView;
  /** The view of the pages, whose markup the pane prints. */
  readonly view: EditorView | null;
  readonly labels: DebuggingLabels;
}

/**
 * The debugging pane: while it shows, a region at its own width (`--de-debug-width`) with the
 * pages' markup, after a handle that resizes it by pointer and keyboard.
 */
export function DebugPane({ shown, view, labels }: DebugPaneProps) {
  const [width, setWidth] = useState<number>(PANE_WIDTH.initial);
  const style: MeasuredStyle | undefined = shown
    ? { '--de-debug-width': `${String(width)}px` }
    : undefined;
  return (
    <>
      {shown ? (
        <ResizeHandle
          orientation="vertical"
          sizedPane="after"
          value={width}
          minValue={PANE_WIDTH.min}
          maxValue={PANE_WIDTH.max}
          extent={PANE_WIDTH.max}
          onChange={setWidth}
          aria-label={labels.debugPaneResize}
        />
      ) : null}
      <div
        {...hooks.slot('debug', { view: shown ?? undefined })}
        role={shown ? 'region' : undefined}
        aria-label={shown ? labels.debugPane : undefined}
        style={style}
      >
        {shown === 'source' ? (
          <Suspense fallback={null}>
            <PagesSource view={view} />
          </Suspense>
        ) : null}
      </div>
    </>
  );
}

// The pages' markup, following each layout as well as each state, after the pages show it.
function PagesSource({ view }: { readonly view: EditorView | null }) {
  return <DebugSource view={view} pages={useEditorPages()} />;
}
