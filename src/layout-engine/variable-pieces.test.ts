import { setEngine, setMeasureContext } from '@chenglou/pretext';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { harfBuzzWasm, referenceFaces } from '../../test/font-files-node.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { createFontFileMeasurer } from './font-files/measurer.js';
import { createTextLayout } from './text-layout.js';
import { valueLines, variablePieces, variableText } from './variable-pieces.js';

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
    const template = JSON.parse(
      JSON.stringify(BASE_TEMPLATE).replace(/"Arial"/gu, '"Lab Geist"'),
    ) as typeof BASE_TEMPLATE;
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
