// LaTeX environments as Word's equation structures: matrices, with the delimiters around them,
// cases as a matrix after a brace, and equation arrays, each line its cells side by side with an
// ampersand at each alignment point, as Word aligns an equation array's lines and reads it back.

import {
  type Command,
  delimitedXml,
  type EquationParser,
  isCommand,
  piece,
} from './equation-parser.js';
import type { LatexToken } from './latex-tokens.js';
import {
  mathArgument as arg,
  type MathPiece,
  mathPiecesXml,
  mathStructure as wrap,
  mathValue as val,
} from './omml.js';

/** An equation's rows of cells, up to its environment's end when in one, or to its own end. */
export function rowsOf(parser: EquationParser, inEnvironment: boolean): MathPiece[][][] {
  const rows: MathPiece[][][] = [[]];
  const ends = (token: LatexToken) =>
    token.kind === 'cell' || isCommand(token, '\\', 'cr', ...(inEnvironment ? ['end'] : []));
  for (;;) {
    rows.at(-1)?.push(parser.pieces(ends));
    const token = parser.take();
    if (!token || isCommand(token, 'end')) break;
    if (token.kind !== 'cell') rows.push([]);
  }
  if (inEnvironment) parser.raw();
  // A row break before the end starts no row.
  const last = rows.at(-1) ?? [];
  if (rows.length > 1 && last.every((cell) => cell.length === 0)) rows.pop();
  return rows;
}

/** Lines one under the other, each its cells side by side. */
export const equationArray = (rows: readonly MathPiece[][][]): string =>
  wrap('eqArr', rows.map((cells) => arg('e', mathPiecesXml(aligned(cells)))).join(''));

// A line's cells, an ampersand, Word's alignment point, between each two.
const aligned = (cells: readonly MathPiece[][]): MathPiece[] =>
  cells.flatMap((cell, index) => (index ? [{ text: '&', style: {} }, ...cell] : cell));

function matrixXml(rows: readonly MathPiece[][][], justification: string): string {
  const columns = Math.max(1, ...rows.map((cells) => cells.length));
  const properties = `<m:mcs><m:mc><m:mcPr>${val('count', String(columns))}${val('mcJc', justification)}</m:mcPr></m:mc></m:mcs>`;
  const body = rows
    .map((cells) => {
      const all = Array.from({ length: columns }, (_, index) => cells[index] ?? []);
      return `<m:mr>${all.map((cell) => arg('e', mathPiecesXml(cell))).join('')}</m:mr>`;
    })
    .join('');
  return wrap('m', body, properties);
}

const MATRIX_ENDS = new Map<string, readonly [string, string]>([
  ['pmatrix', ['(', ')']],
  ['bmatrix', ['[', ']']],
  ['Bmatrix', ['{', '}']],
  ['vmatrix', ['|', '|']],
  ['Vmatrix', ['‖', '‖']],
  ['cases', ['{', '']],
  ['dcases', ['{', '']],
  ['rcases', ['', '}']],
]);
const ARRAYS = new Set(['aligned', 'align', 'gathered', 'gather', 'split', 'eqnarray']);
const WITH_SPECIFICATION = new Set(['array', 'subarray', 'alignedat', 'alignat']);

/** An environment: an equation array, or a matrix with its delimiters. */
export const environment: Command = (parser) => {
  const name = parser.raw().trim().replace(/\*$/, '');
  if (WITH_SPECIFICATION.has(name)) parser.raw();
  const rows = rowsOf(parser, true);
  if (ARRAYS.has(name) || name.startsWith('align')) return piece(equationArray(rows));
  const matrix = matrixXml(rows, name.endsWith('cases') ? 'left' : 'center');
  const [begin, end] = MATRIX_ENDS.get(name) ?? [];
  return piece(begin === undefined ? matrix : delimitedXml([matrix], { begin, end: end ?? '' }));
};
