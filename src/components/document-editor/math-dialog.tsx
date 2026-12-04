// The math dialog: math written as LaTeX, previewed as it is typed, inserted or changed by Mod-Enter
// or the dialog's button, with a sheet of common math that writes an example at the caret.

import { MathPreview } from '@flamboyantengineer/ui-components/math-preview';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import { useLayoutEffect, useRef, useState } from 'react';
import { insertMath, setMathSource } from '../../engine/index.js';
import { applying, type DialogProps, EditorModal, selectedNode, titleOf } from './dialog-parts.js';
import { MathCheatSheet } from './math-cheat-sheet.js';

// Mod-Enter in the source runs the dialog's primary action, as the toolbar's keys use Mod.
const isModEnter = (event: { key: string; ctrlKey: boolean; metaKey: boolean }) =>
  event.key === 'Enter' && (event.ctrlKey || event.metaKey);

// The source's text and caret, with a way to write a snippet at the caret, replacing any selection,
// and leave the caret after it.
function useSourceAtCaret(initial: string) {
  const [latex, setLatex] = useState(initial);
  const field = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const element = field.current;
    if (caret.current === null || !element) return;
    element.focus();
    element.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [latex]);
  const insert = (snippet: string) => {
    const element = field.current;
    const from = element?.selectionStart ?? latex.length;
    const to = element?.selectionEnd ?? latex.length;
    caret.current = from + snippet.length;
    setLatex(latex.slice(0, from) + snippet + latex.slice(to));
  };
  return { latex, setLatex, field, insert };
}

/**
 * The math dialog: the LaTeX source with its preview and a sheet of common math. Mod-Enter in the
 * source inserts or applies, and an example of the sheet is written at the source's caret.
 */
export function MathDialog({ view, labels, onClose, display }: DialogProps & { display: boolean }) {
  const [initial] = useState(() => {
    const node = selectedNode(view.state, ['math_inline', 'math_display']);
    if (node) {
      return { latex: node.textContent, display: node.type.name === 'math_display', node };
    }
    const { from, to } = view.state.selection;
    return { latex: view.state.doc.textBetween(from, to, ' '), display, node: null };
  });
  const { latex, setLatex, field, insert } = useSourceAtCaret(initial.latex);
  const editing = initial.node !== null;
  const command = editing ? setMathSource(latex) : insertMath(latex, { display: initial.display });
  return (
    <EditorModal
      view={view}
      onClose={onClose}
      data-dialog="math"
      title={titleOf(
        editing ? labels.editMath : initial.display ? labels.displayMath : labels.inlineMath,
      )}
      primaryAction={applying(view, {
        label: editing ? labels.applyAction : labels.insertAction,
        command,
      })}
    >
      {({ runPrimaryAction }) => (
        <>
          <TextField
            label={labels.mathSource}
            multiline
            minRows={3}
            spellCheck={false}
            autoFocus
            tracksChanges={false}
            value={latex}
            onChange={setLatex}
            textAreaRef={field}
            onKeyDown={(event) => {
              if (!isModEnter(event)) return;
              event.preventDefault();
              runPrimaryAction();
            }}
          />
          <MathPreview source={latex} display={initial.display ? 'display' : 'inline'} />
          <MathCheatSheet labels={labels} onInsert={insert} />
        </>
      )}
    </EditorModal>
  );
}
