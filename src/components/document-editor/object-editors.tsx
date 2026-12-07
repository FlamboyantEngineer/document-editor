// The field that edits math in place: the LaTeX of the math being edited, in the base library's
// math field over the math. The layer covers the editor's body and places the field by the math's
// measured box. The field commits on its own keys (Enter), and on focus leaving it; Escape leaves
// the math as it is. A field lasts as long as its edit: a change elsewhere that moves the math keeps
// what it holds. Captions are document content, edited as text.

import { useResizeObserver } from '@flamboyantengineer/ui-components/utils';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type FocusEvent, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cancelMathEditing, commitMathEditing, findMathEditingAt } from '../../engine/index.js';
import type { FeedbackAdapter } from '../../host/index.js';
import { createHooks } from '../../utils/hooks.js';
import { isFunction, isString } from '../../utils/value-guards.js';
import type { MeasuredStyle } from '../measured-style.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { useEditorPart } from './editor-store.js';
import { LoadedMathField, loadMathField, useMathFieldLoaded } from './math-field-loader.js';

// Ends an edit whose field has not shown yet once the selection leaves the edited math, as a
// press elsewhere in the document does: the writer has moved on, so the field must not appear
// late and take focus from where they type (DOCE-OBJECTS-1.8).
function useEditLeftEnded(
  view: EditorView | null,
  state: EditorState | null,
  { key, shown }: { key: string | null; shown: boolean },
) {
  const shownKey = useRef<string | null>(null);
  const edited = state && findMathEditingAt(state);
  const left =
    state !== null &&
    edited !== null &&
    !(state.selection instanceof NodeSelection && state.selection.from === edited.pos);
  useLayoutEffect(() => {
    if (shown) shownKey.current = key;
    if (!view || !left || key === null || shownKey.current === key) return;
    cancelMathEditing(view.state, view.dispatch);
  }, [view, left, key, shown]);
}

/** How long after it shows an editor warms the math field where the browser cannot tell idle. */
const WARM_WITHOUT_IDLE_MS = 1000;

// Starts loading the field once math is selected, the step before it is edited, so it has loaded
// by the time the writer edits it.
function useFieldWarmed(view: EditorView | null, state: EditorState | null) {
  const selectsMath = state !== null && isMathSelected(state);
  useEffect(() => {
    if (selectsMath) void loadMathField().catch(() => undefined);
  }, [selectsMath]);
  // And once the editable editor shows, when the browser is idle: math written as it is typed
  // (`$$` and Enter, Mod-Alt-L) is edited in place at once, with no selection before it.
  useEffect(() => {
    const window = view?.dom.ownerDocument.defaultView;
    if (!window) return;
    const warm = () => void loadMathField().catch(() => undefined);
    if (isFunction(window.requestIdleCallback)) {
      const id = window.requestIdleCallback(warm);
      return () => window.cancelIdleCallback(id);
    }
    // A browser that cannot tell when it is idle warms it a while after the editor shows, so the
    // load does not compete with opening the document.
    const id = window.setTimeout(warm, WARM_WITHOUT_IDLE_MS);
    return () => window.clearTimeout(id);
  }, [view]);
}

interface ObjectEditorsProps {
  view: EditorView | null;
  labels: DocumentEditorLabels;
  /** The host's feedback, which tells the writer when the field could not load. */
  feedback: FeedbackAdapter | undefined;
}

// Whether the selection is a math node, the step before it is edited.
const isMathSelected = ({ selection }: EditorState) =>
  selection instanceof NodeSelection && selection.node.type.name.startsWith('math_');

// The state while math is selected or edited, and nothing otherwise: the field follows each state
// at once only while there is math to edit.
const mathState = ({ state }: EditorContext) =>
  isMathSelected(state) || findMathEditingAt(state) ? state : null;

const URGENT = { urgent: true } as const;

/** The math edited in place, with its position. */
interface Edited {
  readonly pos: number;
  readonly node: ProseMirrorNode;
}

interface Box {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

const hooks = createHooks('object-editors', ['field']);

const isElement = (node: Node | null | undefined): node is HTMLElement => node?.nodeType === 1;

const boxProperties = (box: Box): MeasuredStyle => ({
  '--de-object-editors-top': `${String(Math.round(box.top))}px`,
  '--de-object-editors-left': `${String(Math.round(box.left))}px`,
  '--de-object-editors-width': `${String(Math.round(box.width))}px`,
  '--de-object-editors-height': `${String(Math.round(box.height))}px`,
});

// The box the field goes over, relative to the layer: the math's.
function measure(view: EditorView, pos: number, layer: HTMLElement): Box | null {
  const dom = view.nodeDOM(pos);
  if (!isElement(dom)) return null;
  const rect = dom.getBoundingClientRect();
  const origin = layer.getBoundingClientRect();
  return {
    top: rect.top - origin.top,
    left: rect.left - origin.left,
    width: rect.width,
    height: rect.height,
  };
}

const sameBox = (a: Box | null, b: Box | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.top === b.top &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height);

// The edited math's box, measured after each change and again when the document resizes; set only
// when it moved, so a change that leaves it draws nothing.
function useEditedBox(view: EditorView | null, edited: Edited | null, state: EditorState | null) {
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const pos = edited?.pos;
  const measureRef = useRef(() => undefined as void);
  useLayoutEffect(() => {
    // Measuring reads the committed document, so the box is set once the DOM has committed.
    const update = () => {
      const next = view && layer && pos !== undefined ? measure(view, pos, layer) : null;
      setBox((shown) => (sameBox(shown, next) ? shown : next));
    };
    measureRef.current = update;
    update();
  }, [view, layer, pos, state]);
  useResizeObserver(view && layer && pos !== undefined ? [view.dom] : [], () =>
    measureRef.current(),
  );
  return { setLayer, box };
}

const elementIdOf = (node: ProseMirrorNode) => node.attrs.dataId as unknown;

// Whether two states edit the same math. A change before it moves it, and a change of its own
// attributes makes it another node; when both come at once its element id still tells.
function isSameEdit(before: Edited | null, after: Edited | null): boolean {
  if (!before || !after) return false;
  if (before.pos === after.pos || before.node === after.node) return true;
  const id = elementIdOf(before.node);
  return isString(id) && id !== '' && id === elementIdOf(after.node);
}

const isUnchanged = (before: Edited | null, after: Edited | null) =>
  before === after ||
  (before !== null && after !== null && before.pos === after.pos && before.node === after.node);

// The field's key: one for each edit, kept while changes elsewhere move the edited object, so the
// field keeps the text the writer has typed into it.
function useEditKey(edited: Edited | null): string | null {
  const [edit, setEdit] = useState({ count: 0, edited });
  if (!isUnchanged(edit.edited, edited)) {
    const count = isSameEdit(edit.edited, edited) ? edit.count : edit.count + 1;
    setEdit({ count, edited });
  }
  return edited ? `math-${String(edit.count)}` : null;
}

/** The field that edits the math the engine is editing in place. */
export const ObjectEditors = memo(function ObjectEditors({
  view,
  labels,
  feedback,
}: ObjectEditorsProps) {
  const state = useEditorPart(mathState, Object.is, URGENT);
  useFieldWarmed(view, state);
  const math = state && findMathEditingAt(state);
  const edited: Edited | null = math;
  const { setLayer, box } = useEditedBox(view, edited, state);
  const key = useEditKey(edited);
  // The text the field holds now, committed when focus leaves the layer, and the edit already
  // finished: the field's own commit and focus leaving finish it once.
  const draft = useRef<string | null>(null);
  const finished = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (key === null) finished.current = null;
    draft.current = null;
  }, [key]);
  const finish = (text: string | null) => {
    if (!view || key === null || finished.current === key) return;
    finished.current = key;
    const command = text === null ? cancelMathEditing : commitMathEditing(text);
    command(view.state, view.dispatch);
    view.focus();
  };
  // A field that fails to load cancels the edit, leaving the math as it is, and tells the writer.
  const loaded = useMathFieldLoaded(math !== null, () => {
    finish(null);
    feedback?.notify({ tone: 'error', text: labels.mathFieldUnavailable });
  });
  const shown = Boolean(math && box && loaded);
  useEditLeftEnded(view, state, { key, shown });
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    finish(draft.current);
  };
  return (
    <div {...hooks.root()} ref={setLayer} onBlur={onBlur}>
      {math && box && loaded ? (
        <div
          key={key ?? undefined}
          {...hooks.slot('field', { kind: 'math' })}
          style={boxProperties(box)}
        >
          <LoadedMathField
            label={labels.mathSource}
            labelLayout="control-only"
            display={math.node.type.name === 'math_display' ? 'display' : 'inline'}
            defaultValue={math.node.textContent}
            autoFocus
            onChange={(value) => {
              draft.current = value;
            }}
            onSubmit={finish}
            onCancel={() => finish(null)}
          />
        </div>
      ) : null}
    </div>
  );
});
