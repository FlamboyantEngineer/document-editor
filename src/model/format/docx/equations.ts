// Equations as Word's (Office Math, OMML), built from the LaTeX the editor draws them from: inline
// math as an equation among the text's runs, display math as an equation of its own, centred,
// with its number at the right margin. LaTeX that does not read, unbalanced or too deep, is
// written as its source, plain, in the equation, so the writer never fails on it.

import { equationArray, rowsOf } from './equation-arrays.js';
import { commandPieces } from './equation-commands.js';
import { type EquationParser, type EquationScripts, withScripts } from './equation-parser.js';
import { type LatexToken, latexTokens } from './latex-tokens.js';
import { type MathPiece, mathPiecesXml, mathRun, type MathRunStyle } from './omml.js';

interface Reading {
  readonly tokens: readonly LatexToken[];
  at: number;
}

// Characters LaTeX draws as other characters in an equation.
const CHARACTERS = new Map<string, string>([
  ['-', '−'],
  ["'", '′'],
  ['~', ' '],
]);

// The next group's source as written, or the next token's.
function rawGroup(reading: Reading): string {
  const first = reading.tokens[reading.at];
  reading.at += 1;
  if (first?.kind !== 'open') return first?.source ?? '';
  let depth = 0;
  let source = '';
  while (reading.at < reading.tokens.length) {
    const token = reading.tokens[reading.at];
    reading.at += 1;
    if (token?.kind === 'close' && depth === 0) break;
    if (token?.kind === 'open') depth += 1;
    if (token?.kind === 'close') depth -= 1;
    source += token?.source ?? '';
  }
  return source;
}

// The next piece, without its scripts: a group's pieces, a command's, or a character.
function atom(parser: EquationParser): MathPiece[] {
  const token = parser.peek();
  if (!token || token.kind === 'sub' || token.kind === 'sup') return [];
  parser.take();
  if (token.kind === 'command') return commandPieces(parser, token);
  if (token.kind === 'open') {
    const inner = parser.pieces((next) => next.kind === 'close');
    parser.take();
    return inner;
  }
  if (token.kind === 'char') {
    return [{ text: CHARACTERS.get(token.source) ?? token.source, style: parser.style }];
  }
  // A closing brace or cell break out of place stands for nothing.
  return [];
}

function scriptsOf(parser: EquationParser): EquationScripts {
  let sub: string | undefined;
  let sup: string | undefined;
  for (
    let next = parser.peek();
    next?.kind === 'sub' || next?.kind === 'sup';
    next = parser.peek()
  ) {
    const isSub = next.kind === 'sub';
    if ((isSub ? sub : sup) !== undefined) break;
    parser.take();
    const xml = mathPiecesXml(parser.group());
    if (isSub) sub = xml;
    else sup = xml;
  }
  return { sub, sup };
}

function parserOf(reading: Reading, style: MathRunStyle): EquationParser {
  const peek = () => {
    while (reading.tokens[reading.at]?.kind === 'space') reading.at += 1;
    return reading.tokens[reading.at];
  };
  const parser: EquationParser = {
    style,
    peek,
    take: () => {
      const token = peek();
      reading.at += 1;
      return token;
    },
    group: () => atom(parser),
    raw: () => (peek(), rawGroup(reading)),
    scripts: () => scriptsOf(parser),
    pieces: (ends) => {
      const pieces: MathPiece[] = [];
      for (let token = peek(); token && !ends(token); token = peek()) {
        pieces.push(...parser.scripted());
      }
      return pieces;
    },
    scripted: () => {
      const base = atom(parser);
      const scripts = scriptsOf(parser);
      if (scripts.sub === undefined && scripts.sup === undefined) return base;
      return [{ xml: withScripts(mathPiecesXml(base), scripts) }];
    },
    inStyle: (other) => parserOf(reading, other),
  };
  return parser;
}

/**
 * An equation (`m:oMath`) from its LaTeX, its lines one under the other where `\\` parts them;
 * LaTeX that does not read as its source, plain.
 */
export function officeMath(latex: string): string {
  let content: string;
  try {
    const rows = rowsOf(parserOf({ tokens: latexTokens(latex), at: 0 }, {}), false);
    content = rows.length > 1 ? equationArray(rows) : mathPiecesXml(rows.flat().flat());
  } catch {
    content = mathRun(latex, { nor: true });
  }
  return `<m:oMath>${content}</m:oMath>`;
}

/** Display math's runs: the equation alone, centred, or between tabs before its number. */
export function displayEquation(latex: string, label: string): string {
  const equation = officeMath(latex);
  if (!label) {
    return `<m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>${equation}</m:oMathPara>`;
  }
  return `<w:r><w:tab/></w:r>${equation}<w:r><w:tab/></w:r>`;
}

/** The tabs a numbered display equation stands on: its middle and its right edge, in twips. */
export const equationTabs = (width: number): string =>
  `<w:tabs><w:tab w:val="center" w:pos="${String(Math.round(width / 2))}"/><w:tab w:val="right" w:pos="${String(Math.round(width))}"/></w:tabs>`;
