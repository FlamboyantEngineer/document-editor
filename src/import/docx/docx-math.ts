// A Word equation (Office Math, `m:oMath`) read as the LaTeX the editor draws, by the table the
// Word writer shares (`word-math.ts`): fractions, scripts, radicals, n-ary operators, delimiters,
// accents, bars, limits, braces, matrices, equation arrays, functions and boxes, with Greek letters
// and operators as commands. An equation holding a structure, operator, accent or delimiter the
// table does not know gives null, so its reader keeps its text as plain text instead of drawing
// it as a different equation.

import type { StoredMark, StoredNode } from '../../model/format/document-format.js';
import {
  MATH_ACCENTS,
  MATH_DELIMITERS,
  MATH_FUNCTIONS,
  MATH_OPERATORS,
  MATH_SCRIPTS,
  MATH_STRUCTURES,
  MATH_SYMBOLS,
} from '../../model/format/docx/word-math.js';
import { isString } from '../../utils/value-guards.js';
import type { ImportWarnings } from '../import-warnings.js';
import { textNode } from '../stored-inline.js';
import {
  childElement,
  childElements,
  childValue,
  findElements,
  type XmlElement,
} from '../xml-read.js';

/** Thrown, and caught by `mathLatex`, on meeting a structure the table does not know. */
const UNKNOWN_MATH = new Error('An equation the shared table does not know.');

const unknown = (): never => {
  throw UNKNOWN_MATH;
};

// Characters LaTeX gives a meaning of its own, written so they stand for themselves.
const ESCAPES = new Map<string, string>([
  ['\\', String.raw`\backslash `],
  ['{', String.raw`\{`],
  ['}', String.raw`\}`],
  ['#', String.raw`\#`],
  ['$', String.raw`\$`],
  ['%', String.raw`\%`],
  ['&', String.raw`\&`],
  ['_', String.raw`\_`],
  ['^', String.raw`\hat{}`],
  ['~', String.raw`\sim `],
]);

// A mathematical letter or digit (U+1D400 to U+1D7FF) as its plain form, which LaTeX styles itself.
const plainLetter = (character: string) => {
  const code = character.codePointAt(0) ?? 0;
  return code >= 0x1_d4_00 && code <= 0x1_d7_ff ? character.normalize('NFKC') : character;
};

// Joins LaTeX pieces, a space after a command that a letter would otherwise continue.
function join(pieces: readonly string[]): string {
  return pieces.reduce(
    (out, piece) =>
      /\\[a-zA-Z]+$/.test(out) && /^[a-zA-Z]/.test(piece) ? `${out} ${piece}` : out + piece,
    '',
  );
}

// A piece as one argument: bare when it is one character or one command, else braced.
const group = (latex: string) => (/^(.|\\[a-zA-Z]+)$/u.test(latex) ? latex : `{${latex}}`);

const textOf = (element: XmlElement | null) =>
  childElements(element, 'm:t')
    .flatMap((text) => text.children.filter((child) => isString(child)))
    .join('');

// The value of a structure's property, such as `m:chr` in `m:naryPr`; undefined when unset.
const property = (element: XmlElement, properties: string, name: string) => {
  const value = childElement(childElement(element, properties), name);
  return value ? (value.attrs['m:val'] ?? '') : undefined;
};

const isOff = (value: string | undefined) => value === '1' || value === 'on' || value === 'true';

// A math run's text: letters as themselves, operators and Greek letters as commands, characters
// LaTeX reads as its own escaped; plain (`m:nor`) text as text, and upright or bold letters styled.
function runLatex(run: XmlElement): string {
  const text = textOf(run);
  const rPr = childElement(run, 'm:rPr');
  if (childElement(rPr, 'm:nor')) return `\\text{${textMode(text)}}`;
  const latex = join(
    Array.from(text).map((character) => {
      const plain = plainLetter(character);
      return MATH_SYMBOLS[plain] ?? ESCAPES.get(plain) ?? (/\s/.test(plain) ? '' : plain);
    }),
  );
  const style = childValue(rPr, 'm:sty', 'm:val');
  if (style === 'p' && /^[a-zA-Z]{2,}$/.test(latex)) {
    return MATH_FUNCTIONS.has(latex) ? `\\${latex}` : `\\mathrm{${latex}}`;
  }
  const styled = style === 'b' && latex ? `\\mathbf{${latex}}` : latex;
  const script = MATH_SCRIPTS[childValue(rPr, 'm:scr', 'm:val') ?? ''];
  return script && styled ? `${script}{${styled}}` : styled;
}

// Text in `\text`, braces and backslashes left out and LaTeX's own characters escaped.
const textMode = (text: string) =>
  text
    .replaceAll(/[\\{}]/g, '')
    .replaceAll(/[&%#$_]/g, String.raw`\$&`)
    .replaceAll('^', String.raw`\textasciicircum{}`)
    .replaceAll('~', String.raw`\textasciitilde{}`);

// The LaTeX of an argument element, such as `m:num` or `m:e`.
const argument = (element: XmlElement, name: string) => content(childElement(element, name));

// A fraction: stacked with a bar, without one, or written on one line.
function fraction(element: XmlElement): string {
  const num = argument(element, 'm:num');
  const den = argument(element, 'm:den');
  const type = property(element, 'm:fPr', 'm:type');
  if (type === 'lin') return `${group(num)}/${group(den)}`;
  if (type === 'noBar') return `\\genfrac{}{}{0pt}{}{${num}}{${den}}`;
  return `\\frac{${num}}{${den}}`;
}

// Scripts below and above, each left out when empty.
const scripts = (sub: string, sup: string) =>
  `${sub ? `_${group(sub)}` : ''}${sup ? `^${group(sup)}` : ''}`;

function nary(element: XmlElement): string {
  const operator = MATH_OPERATORS[property(element, 'm:naryPr', 'm:chr') ?? '∫'] ?? unknown();
  const sub = isOff(property(element, 'm:naryPr', 'm:subHide')) ? '' : argument(element, 'm:sub');
  const sup = isOff(property(element, 'm:naryPr', 'm:supHide')) ? '' : argument(element, 'm:sup');
  return join([operator, scripts(sub, sup), ' ', argument(element, 'm:e')]);
}

function delimited(element: XmlElement): string {
  const delimiter = (name: string, fallback: string) =>
    MATH_DELIMITERS[property(element, 'm:dPr', name) ?? fallback] ?? unknown();
  const separator = delimiter('m:sepChr', '|');
  const parts = childElements(element, 'm:e').map(content);
  const inner = parts.join(separator === '|' ? String.raw` \mid ` : ` ${separator} `);
  return `\\left${delimiter('m:begChr', '(')} ${inner} \\right${delimiter('m:endChr', ')')}`;
}

function accent(element: XmlElement): string {
  const command = MATH_ACCENTS[property(element, 'm:accPr', 'm:chr') ?? '\u0302'] ?? unknown();
  return `${command}{${argument(element, 'm:e')}}`;
}

function radical(element: XmlElement): string {
  const degree = isOff(property(element, 'm:radPr', 'm:degHide')) ? '' : argument(element, 'm:deg');
  return `\\sqrt${degree ? `[${degree}]` : ''}{${argument(element, 'm:e')}}`;
}

const LIMIT_FUNCTIONS = new Set([
  String.raw`\lim`,
  String.raw`\max`,
  String.raw`\min`,
  String.raw`\sup`,
  String.raw`\inf`,
]);

function lowerLimit(element: XmlElement): string {
  const base = argument(element, 'm:e');
  const limit = argument(element, 'm:lim');
  return LIMIT_FUNCTIONS.has(base) ? `${base}_${group(limit)}` : `\\underset{${limit}}{${base}}`;
}

function groupCharacter(element: XmlElement): string {
  const character = property(element, 'm:groupChrPr', 'm:chr') ?? '\u23df';
  const command =
    { '\u23df': String.raw`\underbrace`, '\u23de': String.raw`\overbrace` }[character] ?? unknown();
  return `${command}{${argument(element, 'm:e')}}`;
}

// Rows of arguments in an environment: a matrix's rows of cells, or an equation array's lines.
const environment = (name: string, rows: readonly string[]) =>
  `\\begin{${name}} ${rows.join(String.raw` \\ `)} \\end{${name}}`;

function func(element: XmlElement): string {
  const name = argument(element, 'm:fName');
  const known = MATH_FUNCTIONS.has(name) ? `\\${name}` : name;
  return join([known, group(argument(element, 'm:e'))]);
}

const STRUCTURES: ReadonlyMap<string, (element: XmlElement) => string> = new Map<
  string,
  (element: XmlElement) => string
>([
  ['m:r', runLatex],
  ['m:f', fraction],
  [
    'm:sSup',
    (element) => `${group(argument(element, 'm:e'))}${scripts('', argument(element, 'm:sup'))}`,
  ],
  [
    'm:sSub',
    (element) => `${group(argument(element, 'm:e'))}${scripts(argument(element, 'm:sub'), '')}`,
  ],
  [
    'm:sSubSup',
    (element) =>
      `${group(argument(element, 'm:e'))}${scripts(argument(element, 'm:sub'), argument(element, 'm:sup'))}`,
  ],
  [
    'm:sPre',
    (element) =>
      `{}${scripts(argument(element, 'm:sub'), argument(element, 'm:sup'))}${group(argument(element, 'm:e'))}`,
  ],
  ['m:rad', radical],
  ['m:nary', nary],
  ['m:d', delimited],
  ['m:acc', accent],
  [
    'm:bar',
    (element) =>
      `${property(element, 'm:barPr', 'm:pos') === 'top' ? String.raw`\overline` : String.raw`\underline`}{${argument(element, 'm:e')}}`,
  ],
  ['m:limLow', lowerLimit],
  [
    'm:limUpp',
    (element) => `\\overset{${argument(element, 'm:lim')}}{${argument(element, 'm:e')}}`,
  ],
  ['m:groupChr', groupCharacter],
  [
    'm:m',
    (element) =>
      environment(
        'matrix',
        childElements(element, 'm:mr').map((row) =>
          childElements(row, 'm:e').map(content).join(' & '),
        ),
      ),
  ],
  // An ampersand in an equation array's line is an alignment point, not a character.
  [
    'm:eqArr',
    (element) =>
      environment(
        'aligned',
        childElements(element, 'm:e').map((line) => content(line).replaceAll(String.raw`\&`, '&')),
      ),
  ],
  ['m:func', func],
  ['m:box', (element) => argument(element, 'm:e')],
  ['m:borderBox', (element) => `\\boxed{${argument(element, 'm:e')}}`],
  ['m:phant', (element) => `\\phantom{${argument(element, 'm:e')}}`],
]);

// Elements of an equation that hold no content of their own: properties and markers.
const IGNORED =
  /^(m:\w+Pr|m:ctrlPr|w:bookmarkStart|w:bookmarkEnd|w:proofErr|w:permStart|w:permEnd)$/;

// The LaTeX of an element's children, in order.
function content(element: XmlElement | null): string {
  return join(
    childElements(element).map((child) => {
      if (IGNORED.test(child.name)) return '';
      const read = Object.hasOwn(MATH_STRUCTURES, child.name)
        ? STRUCTURES.get(child.name)
        : undefined;
      return read ? read(child) : unknown();
    }),
  ).trim();
}

/**
 * An equation (`m:oMath`) as LaTeX, or the equations of a display paragraph (`m:oMathPara`) one
 * per line; null when it holds something the shared table does not know.
 */
export function mathLatex(element: XmlElement): string | null {
  try {
    if (element.name !== 'm:oMathPara') return content(element);
    const lines = childElements(element, 'm:oMath').map(content);
    return lines.length > 1 ? environment('gathered', lines) : (lines[0] ?? '');
  } catch (error) {
    if (error === UNKNOWN_MATH) return null;
    throw error;
  }
}

/**
 * An equation as math holding its LaTeX; one holding what the shared table does not know as its
 * text, plain, with an `equation-as-text` warning, so it is never drawn as a different equation.
 */
export function mathNodes(
  element: XmlElement,
  warnings: ImportWarnings,
  marks: readonly StoredMark[],
): StoredNode[] {
  const source = mathLatex(element);
  if (source !== null) return [source ? { type: 'math', attrs: { source } } : { type: 'math' }];
  warnings.add('equation-as-text');
  const text = findElements(element, 'm:t')
    .flatMap((each) => each.children)
    .join('');
  return text ? [textNode(text, marks)] : [];
}
