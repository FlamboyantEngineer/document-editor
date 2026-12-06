import { setEngine, setMeasureContext } from '@chenglou/pretext';
import { describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { harfBuzzWasm, referenceFaces } from '../../test/font-files-node.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { replaceFonts } from '../pagination/font-settings.js';
import { createFontFileMeasurer } from './font-files/measurer.js';
import { lineMarks } from './line-marks.js';
import { createLineCache, layoutLines } from './lines.js';
import { buildRuns } from './runs.js';
import { createTextLayout } from './text-layout.js';
import { valueLines, variablePieces, variableText, withValueWords } from './variable-pieces.js';

const texts = (value: string) => variablePieces(value).map(({ text }) => text);

describe('variablePieces', () => {
  it('DOCE-PAGINATION-9.5 cuts a value into its words, each with the white space after it', () => {
    expect(variablePieces('A long  title ')).toEqual([
      { text: 'A ', side: 0 },
      { text: 'long  ', side: 2 },
      { text: 'title ', side: 4 },
    ]);
    // White space before the first word belongs to it; white space alone is one piece.
    expect(texts('  a\tb')).toEqual(['  a\t', 'b']);
    expect(texts('   ')).toEqual(['   ']);
    expect(texts('')).toEqual([]);
  });

  it('DOCE-PAGINATION-9.5 ends a piece at each line feed, an empty line its line feed alone', () => {
    expect(texts('First line\nSecond')).toEqual(['First ', 'line\n', 'Second']);
    expect(texts('a\n\nb')).toEqual(['a\n', '\n', 'b']);
    // Line feeds that end the value are left out.
    expect(texts('a\n\n')).toEqual(['a']);
  });

  it('DOCE-PAGINATION-9.5 cuts a long value without a word or white-space limit', () => {
    const blanks = ' '.repeat(50_000);
    const pieces = variablePieces(`${blanks}\r\n${'a '.repeat(200_000)}\n\nb\n`);
    expect(pieces).toHaveLength(200_003);
    expect(pieces[0]).toEqual({ text: `${blanks}\n`, side: 0 });
    expect(pieces[1]).toEqual({ text: 'a ', side: 2 });
    expect(pieces.slice(-3)).toEqual([
      { text: 'a \n', side: 400_000 },
      { text: '\n', side: 400_002 },
      { text: 'b', side: 400_004 },
    ]);
  });

  it('DOCE-PAGINATION-9.5 joins a value’s words into one line between its line feeds', () => {
    expect(valueLines('First line\n\nSecond one')).toEqual([
      {
        text: 'First line',
        words: [
          { start: 0, side: 0 },
          { start: 6, side: 2 },
        ],
        feed: true,
      },
      { text: '', words: [{ start: 0, side: 4 }], feed: true },
      {
        text: 'Second one',
        words: [
          { start: 0, side: 6 },
          { start: 7, side: 8 },
        ],
        feed: false,
      },
    ]);
  });
});

describe('line ends in a value', () => {
  it('DOCE-PAGINATION-9.5 reads a value’s CR LF and lone CR as a line feed, once, where it enters', () => {
    expect(texts('First\r\nSecond\rThird\r\n')).toEqual(texts('First\nSecond\nThird\n'));
    expect(texts('a\r\n\r\nb')).toEqual(['a\n', '\n', 'b']);
    expect(valueLines('a b\r\nc')).toEqual(valueLines('a b\nc'));
    const variable = documentSchema.nodes.template_variable?.create({ variableKey: 'title' });
    if (!variable) throw new Error('schema has no template variable');
    const variables = new Map([['title', 'One\r\nTwo\rThree']]);
    expect(variableText(variable, { key: 'title', variables })).toEqual({
      text: 'One\nTwo\nThree',
      value: true,
    });
  });

  it('DOCE-PAGINATION-9.5 lays a CR LF value out on the lines of its line feeds, with the font files’ widths', async () => {
    // The font files give a carriage return a width of its own, as no Canvas need.
    const { createContext } = await createFontFileMeasurer({
      wasm: harfBuzzWasm(),
      faces: referenceFaces(),
    });
    const template = replaceFonts(BASE_TEMPLATE, (stack) =>
      stack === 'Arial' ? 'Lab Geist' : stack,
    );
    const context = () => createContext() as unknown as OffscreenCanvasRenderingContext2D;
    setEngine('blink');
    setMeasureContext(context);
    const variable = documentSchema.nodes.template_variable?.create({ variableKey: 'title' });
    if (!variable) throw new Error('schema has no template variable');
    const node = documentSchema.node('paragraph', null, [variable]);
    const layout = createTextLayout({ template, measureContext: context });
    const lay = (value: string) => {
      const result = layout.layoutText(node, {
        width: 600,
        variables: new Map([['title', value]]),
      });
      if (!result.ok) throw new Error(result.reason);
      return result.table.lines.map(({ from, to, side, end, width }) => ({
        from,
        to,
        side,
        end,
        width,
      }));
    };
    const fed = lay('First line\nSecond line\nThird line');
    expect(fed).toHaveLength(3);
    expect(lay('First line\r\nSecond line\r\nThird line')).toEqual(fed);
    expect(lay('First line\rSecond line\rThird line')).toEqual(fed);
  });
});

describe('values wider than their line', () => {
  it('DOCE-PAGINATION-9.5 DOCE-PAGINATION-11.2 says where a line starts inside a value word wider than its line', () => {
    installFakeCanvas();
    const variable = documentSchema.node('template_variable', { variableKey: 'title' });
    const node = documentSchema.node('paragraph', null, [
      documentSchema.text('ab '),
      variable,
      documentSchema.text(' cd'),
    ]);
    const value = `${'x'.repeat(40)} yy ${'z'.repeat(30)}`;
    const result = createTextLayout({ template: BASE_TEMPLATE }).layoutText(node, {
      width: 60,
      variables: new Map([['title', value]]),
    });
    if (!result.ok) throw new Error(result.reason);
    // Each line that starts inside a word says which word, by its element's side, and where in
    // its text: the words' rows join back into each word.
    const pieces = variablePieces(value);
    const inside = result.table.lines.filter((line) => line.inWord);
    expect(inside.length).toBeGreaterThan(2);
    const cuts = new Map<number, number[]>();
    for (const line of inside) {
      expect(line.from).toBe(4);
      expect(line.wordOffset).toBeGreaterThan(0);
      const side = line.side ?? -1;
      cuts.set(side, [...(cuts.get(side) ?? []), line.wordOffset ?? 0]);
    }
    expect([...cuts.keys()]).toEqual([0, 4]);
    for (const [side, offsets] of cuts) {
      const text = pieces.find((piece) => piece.side === side)?.text ?? '';
      expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
      expect(offsets.every((offset) => offset < text.trimEnd().length)).toBe(true);
    }
  });
});

const px = (style: string | undefined) => Number.parseFloat(style?.split(':')[1] ?? '0');

const breaks = (marks: ReturnType<typeof lineMarks>) =>
  marks.filter((mark) => mark.class === 'de-forced-lines__break');

describe('justified values', () => {
  it('DOCE-PAGINATION-9.5 DOCE-PAGINATION-11.2 bounds line and word reads for a long variable value', () => {
    installFakeCanvas();
    const variable = documentSchema.node('template_variable', { variableKey: 'title' });
    const node = documentSchema.node('paragraph', null, [variable]);
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const words = 'aaaa bbbb cccc dddd '.repeat(96);
    const built = buildRuns({
      node,
      typography: engine.typography(node),
      variables: new Map([['title', `${words}${'x'.repeat(30)}\r\n\r\n${words}`]]),
    });
    if (!built.ok) throw new Error(built.reason);
    let wordStarts = 0;
    const runs = built.runs.map((run) => ({
      ...run,
      words: run.words?.map((words) =>
        words
          ? words.map(({ start, side }) => ({
              side,
              get start() {
                wordStarts += 1;
                return start;
              },
            }))
          : null,
      ),
    }));
    const laid = layoutLines(createLineCache(undefined), {
      runs,
      width: 70,
      leading: 20,
      strut: { ascent: 15, descent: 5 },
      align: 'left',
      padding: 0,
      firstStart: 0,
      restStart: 0,
      block: node,
    });
    expect(laid.lines.length).toBeGreaterThan(100);
    expect(laid.lines.some((line) => line.inWord)).toBe(true);
    expect(laid.lines.filter((line) => line.end === 'break')).toHaveLength(2);
    expect(wordStarts).toBeLessThan(laid.lines.length * 16);

    const indexed = withValueWords(laid, built.runs);
    let lineStarts = 0;
    const drawn = {
      ...indexed,
      lines: indexed.lines.map(({ from, ...line }) => ({
        ...line,
        get from() {
          lineStarts += 1;
          return from;
        },
      })),
    };
    const aligned = lineMarks(node, { ...drawn, justify: true });
    expect(aligned.filter((mark) => mark.class === 'de-forced-lines__gap').length).toBeGreaterThan(
      100,
    );
    expect(lineStarts).toBeLessThan(laid.lines.length * 16);
    let wordLists = 0;
    const left = lineMarks(node, {
      ...drawn,
      justify: false,
      get valueWords() {
        wordLists += 1;
        return indexed.valueWords;
      },
    });
    expect(breaks(left)).toEqual(breaks(aligned));
    expect(wordLists).toBe(0);
  });

  it('DOCE-PAGINATION-11.2 stretches the spaces of a value’s words on a justified line, inner lines too', () => {
    installFakeCanvas();
    const variable = documentSchema.nodes.template_variable?.create({ variableKey: 'title' });
    if (!variable) throw new Error('schema has no template variable');
    const node = documentSchema.node('paragraph', null, [
      documentSchema.text('xx '),
      variable,
      documentSchema.text(' yy zz'),
    ]);
    // With the fake Canvas, a character is 6px wide and a space 3px.
    const value = 'aaaa bbbb cccc dddd eeee ffff gggg';
    const result = createTextLayout({ template: BASE_TEMPLATE }).layoutText(node, {
      width: 70,
      variables: new Map([['title', value]]),
    });
    if (!result.ok) throw new Error(result.reason);
    const table = { ...result.table, justify: true };
    const marks = lineMarks(node, table);
    // Each wrapped line fills its room: its text's spaces and its value words' gaps share it.
    const wrapped = table.lines.filter((line) => line.end === 'wrap');
    expect(wrapped.length).toBeGreaterThan(2);
    // A line wholly inside the value is stretched by gaps after its words, but its last.
    const inner = wrapped.filter((line) => line.to <= line.from);
    expect(inner.length).toBeGreaterThan(0);
    for (const line of inner) {
      const room = table.width - table.overhead / 2 - line.left - line.width;
      const gaps = marks.filter(
        (mark) =>
          mark.class === 'de-forced-lines__gap' &&
          mark.from === line.from &&
          (mark.side ?? 0) > (line.side ?? -1) &&
          (mark.side ?? 0) < (table.lines[table.lines.indexOf(line) + 1]?.side ?? Infinity),
      );
      expect(gaps.length).toBeGreaterThan(0);
      expect(gaps.reduce((sum, mark) => sum + px(mark.style), 0)).toBeCloseTo(room, 2);
    }
    // Not justified, the value's words take no gap.
    expect(
      lineMarks(node, { ...table, justify: false }).some(
        (mark) => mark.class === 'de-forced-lines__gap',
      ),
    ).toBe(false);
  });
});
