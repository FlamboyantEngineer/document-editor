// What reads an equation's LaTeX, as the commands that build its structures use it
// (`equation-commands.ts`, `equation-arrays.ts`), and the structures they share: scripts on a
// base and parts between delimiters.

import type { LatexToken } from './latex-tokens.js';
import {
  mathArgument as arg,
  type MathPiece,
  mathPiecesXml,
  type MathRunStyle,
  mathStructure as wrap,
  mathValue as val,
} from './omml.js';

/** The scripts after a piece, each as XML, undefined when it has none. */
export interface EquationScripts {
  readonly sub?: string | undefined;
  readonly sup?: string | undefined;
}

/** Reads an equation's tokens, in the style its text is drawn in. */
export interface EquationParser {
  readonly style: MathRunStyle;
  peek(): LatexToken | undefined;
  take(): LatexToken | undefined;
  /** The next group's pieces, or the next piece's without its scripts. */
  group(): MathPiece[];
  /** The next group's source as written, or the next token's. */
  raw(): string;
  /** The scripts that follow. */
  scripts(): EquationScripts;
  /** Pieces, each with its scripts, up to a token that ends them, which is left to read. */
  pieces(ends: (token: LatexToken) => boolean): MathPiece[];
  /** The next piece with its scripts. */
  scripted(): MathPiece[];
  /** The same reading in another style. */
  inStyle(style: MathRunStyle): EquationParser;
}

export type Command = (parser: EquationParser, name: string) => MathPiece[];
export type CommandToken = Extract<LatexToken, { kind: 'command' }>;

/** Whether a token is one of the named commands. */
export const isCommand = (
  token: LatexToken | undefined,
  ...names: readonly string[]
): token is CommandToken => token?.kind === 'command' && names.includes(token.name);

/** A structure as an equation's one piece. */
export const piece = (xml: string): MathPiece[] => [{ xml }];
/** The next argument as XML. */
export const argument = (parser: EquationParser) => mathPiecesXml(parser.group());

/** A base with its scripts, or the base alone when it has none. */
export function withScripts(base: string, { sub, sup }: EquationScripts): string {
  const e = arg('e', base);
  if (sub !== undefined && sup !== undefined) {
    return wrap('sSubSup', e + arg('sub', sub) + arg('sup', sup));
  }
  if (sub !== undefined) return wrap('sSub', e + arg('sub', sub));
  return sup === undefined ? base : wrap('sSup', e + arg('sup', sup));
}

/** Whether a token ends a group's row or cell: its closing brace, a cell or row break, its end. */
export const endsCell = (token: LatexToken): boolean =>
  token.kind === 'close' ||
  token.kind === 'cell' ||
  isCommand(token, '\\', 'cr', 'end', 'right', 'middle', 'mid');

/** What stands between delimiters, and where they stand. */
interface Ends {
  readonly begin: string;
  readonly end: string;
  readonly separator?: string | undefined;
}

// Parts between delimiters, their separator written only when it is not Word's own bar.
export function delimitedXml(parts: readonly string[], ends: Ends): string {
  const separator =
    ends.separator === undefined || ends.separator === '|' ? '' : val('sepChr', ends.separator);
  const properties = val('begChr', ends.begin) + separator + val('endChr', ends.end);
  return wrap('d', parts.map((part) => arg('e', part)).join(''), properties);
}
