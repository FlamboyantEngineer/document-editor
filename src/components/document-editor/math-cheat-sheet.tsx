// The math dialog's sheet of common math, each example named beside its LaTeX, and a link to the
// full LaTeX math reference. Pressing an example writes its LaTeX into the source at its caret.

import { Button } from '@flamboyantengineer/ui-components/button';
import { Link } from '@flamboyantengineer/ui-components/link';
import type { DocumentEditorLabels } from './editor-labels.js';
import type { MathExample } from './math-labels.js';

// Common math as LaTeX writes it, with what each is: math-mode notation only.
const MATH_EXAMPLES: readonly (readonly [MathExample, string])[] = [
  ['fraction', String.raw`\frac{a}{b}`],
  ['root', String.raw`\sqrt{x}`],
  ['power', 'x^{2}'],
  ['index', 'x_{i}'],
  ['sum', String.raw`\sum_{i=1}^{n} x_i`],
  ['integral', String.raw`\int_{a}^{b} f(x)\,dx`],
  ['limit', String.raw`\lim_{x \to 0} f(x)`],
  ['derivative', String.raw`\frac{d}{dx} f(x)`],
  ['greek', String.raw`\alpha, \beta, \pi`],
];

/**
 * A short cheat sheet of common math under the preview, each example a button that writes its
 * LaTeX at the source's caret, and a link to the full LaTeX reference.
 */
export function MathCheatSheet({
  labels,
  onInsert,
}: {
  labels: DocumentEditorLabels;
  onInsert: (latex: string) => void;
}) {
  return (
    <section className="de-math-help" aria-label={labels.mathCheatSheet}>
      <ul className="de-math-help__examples">
        {MATH_EXAMPLES.map(([name, latex]) => (
          <li key={name}>
            <Button
              className="de-math-help__example"
              variant="bare"
              onPress={() => onInsert(latex)}
            >
              <span className="de-math-help__name">{labels.mathExamples[name]}</span>
              <code>{latex}</code>
            </Button>
          </li>
        ))}
      </ul>
      <Link href={labels.mathReferenceHref} isExternal>
        {labels.mathReference}
      </Link>
    </section>
  );
}
