import { Blob as NodeBlob } from 'node:buffer';
import { DecompressionStream as NodeDecompressionStream } from 'node:stream/web';
import type { MeasureContext } from '@chenglou/pretext';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fontsourceFaces, harfBuzzWasm } from '../../test/font-files-node.js';
import { createFontFileMeasurer } from '../layout-engine/font-files/measurer.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { replaceFonts } from './font-settings.js';
import { createPagesTextEngine } from './text-engine.js';
import type { PagesTextEngine } from './text-engine-types.js';

// Two hosts serving different bytes under one logical family: Arimo and Cousine, both as "Body".
const FAMILY = 'Body';
// The base template with every family it names as that one.
const template = replaceFonts(BASE_TEMPLATE, (stack) =>
  stack === 'Arial' || stack === 'Courier New' ? FAMILY : stack,
);
const schema = createDocumentSchema();
const node = (name: string, content: Parameters<typeof schema.node>[2], attrs = null) =>
  schema.node(name, attrs, content);
const words = (count: number) =>
  Array.from({ length: count }, (_, index) => `word${String(index)}`).join(' ');
const header = node('page_header', [node('paragraph', [schema.text(`Header ${words(38)}`)])]);
const footer = node('page_footer', [node('paragraph', [schema.text(`Footer ${words(38)}`)])]);
const body = node('paragraph', [schema.text(`Body ${words(120)}`)]);

let contexts: Record<'arimo' | 'cousine', () => MeasureContext>;

const contextOf = async (face: 'arimo' | 'cousine') => {
  const measurer = await createFontFileMeasurer({
    wasm: harfBuzzWasm(),
    faces: fontsourceFaces(face, FAMILY),
  });
  return () => measurer.createContext() as unknown as MeasureContext;
};

beforeAll(async () => {
  // jsdom's Blob cannot stream nor inflate, which reading a WOFF file needs.
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('DecompressionStream', NodeDecompressionStream);
  contexts = { arimo: await contextOf('arimo'), cousine: await contextOf('cousine') };
  vi.unstubAllGlobals();
});

const engines: PagesTextEngine[] = [];
const engineWith = (face: 'arimo' | 'cousine') => {
  const engine = createPagesTextEngine({
    template,
    measureContext: contexts[face],
    isFontServed: (family) => family === FAMILY,
  });
  engines.push(engine);
  return engine;
};

afterAll(() => {
  for (const engine of engines) engine.destroy();
});

// What an engine measures of the header, the footer and the body, in that order.
const measured = (engine: PagesTextEngine) => ({
  header: engine.measureRegion(header, null)?.height,
  footer: engine.measureRegion(footer, null)?.height,
  body: engine.measureBlock(body, null)?.height,
  lines: engine.lines(body, { scope: null })?.lines.length,
});

describe('engines with different fonts under one family', () => {
  it('DOCE-PAGINATION-12.6 measures headers, footers and body text with its own fonts, interleaved', () => {
    const alone = {
      arimo: measured(engineWith('arimo')),
      cousine: measured(engineWith('cousine')),
    };
    // The fonts differ enough to be told apart in every kind.
    expect(alone.arimo.header).toBeLessThan(alone.cousine.header ?? 0);
    expect(alone.arimo.footer).toBeLessThan(alone.cousine.footer ?? 0);
    expect(alone.arimo.lines).toBeLessThan(alone.cousine.lines ?? 0);
    // Made one after the other, each engine measures every kind after the other one has.
    const a = engineWith('arimo');
    const b = engineWith('cousine');
    type Kinds = Partial<Record<'header' | 'footer' | 'body' | 'lines', number>>;
    const interleaved: Record<'arimo' | 'cousine', Kinds> = { arimo: {}, cousine: {} };
    interleaved.cousine.header = b.measureRegion(header, null)?.height;
    interleaved.arimo.header = a.measureRegion(header, null)?.height;
    interleaved.cousine.footer = b.measureRegion(footer, null)?.height;
    interleaved.arimo.footer = a.measureRegion(footer, null)?.height;
    interleaved.cousine.body = b.measureBlock(body, null)?.height;
    interleaved.arimo.body = a.measureBlock(body, null)?.height;
    interleaved.cousine.lines = b.lines(body, { scope: null })?.lines.length;
    interleaved.arimo.lines = a.lines(body, { scope: null })?.lines.length;
    expect(interleaved).toEqual(alone);
    // What they kept is what they measured alone.
    expect(measured(a)).toEqual(alone.arimo);
    expect(measured(b)).toEqual(alone.cousine);
  });
});

// A width source that counts the text widths its contexts read, made anew so that it starts with
// nothing measured: Pretext keeps widths by the factory function.
const counting = (face: 'arimo' | 'cousine') => {
  const counter = { reads: 0 };
  const create = (): MeasureContext => {
    const context = contexts[face]();
    const measure = context.measureText.bind(context);
    context.measureText = (text: string) => {
      // A font's line metrics are read at the design size by each engine (`createStruts`), not by
      // Pretext: they are not text widths.
      if (!/\b2048px\b/u.test(context.font)) counter.reads++;
      return measure(text);
    };
    return context;
  };
  return { counter, create };
};
// Paragraphs drawn from one vocabulary, as a document's are: after the first few, an engine that
// keeps its widths measures almost nothing new.
const paragraphs = Array.from({ length: 60 }, (_, at) =>
  node('paragraph', [
    schema.text(
      Array.from({ length: 40 }, (_, word) => `word${String((at * 7 + word * 13) % 200)}`).join(
        ' ',
      ),
    ),
  ]),
);
const countingEngine = (source: ReturnType<typeof counting>) => {
  const engine = createPagesTextEngine({
    template,
    measureContext: source.create,
    isFontServed: (family) => family === FAMILY,
  });
  engines.push(engine);
  return engine;
};

describe('engines taking turns', () => {
  it('DOCE-PAGINATION-12.6 two engines laying out by turns read no more widths than each alone', () => {
    const alone = { arimo: counting('arimo'), cousine: counting('cousine') };
    for (const face of ['arimo', 'cousine'] as const) {
      const engine = countingEngine(alone[face]);
      for (const paragraph of paragraphs) engine.measureBlock(paragraph, null);
    }
    const turns = { arimo: counting('arimo'), cousine: counting('cousine') };
    const a = countingEngine(turns.arimo);
    const b = countingEngine(turns.cousine);
    for (const paragraph of paragraphs) {
      a.measureBlock(paragraph, null);
      b.measureBlock(paragraph, null);
    }
    expect(alone.arimo.counter.reads).toBeGreaterThan(paragraphs.length);
    expect({
      arimo: turns.arimo.counter.reads,
      cousine: turns.cousine.counter.reads,
    }).toEqual({ arimo: alone.arimo.counter.reads, cousine: alone.cousine.counter.reads });
  });
});

// An engine as the holder makes it again for another template: the one before destroyed, the same
// width source, a template that keeps every font.
const remade = (engine: PagesTextEngine, source: ReturnType<typeof counting>) => {
  engine.destroy();
  return countingEngine(source);
};

describe('engines made again', () => {
  it('DOCE-PAGINATION-12.6 an engine made again reads no width it read before', () => {
    const source = counting('arimo');
    const first = countingEngine(source);
    for (const paragraph of paragraphs) first.measureBlock(paragraph, null);
    const read = source.counter.reads;
    expect(read).toBeGreaterThan(paragraphs.length);
    const again = remade(first, source);
    for (const paragraph of paragraphs) again.measureBlock(paragraph, null);
    expect(source.counter.reads).toBe(read);
  });

  it('DOCE-PAGINATION-12.6 one engine made again leaves another engine its widths', () => {
    const a = counting('arimo');
    const b = counting('cousine');
    const first = countingEngine(a);
    const other = countingEngine(b);
    // The engine made again measured last, so its successor is the next to measure.
    for (const paragraph of paragraphs) {
      other.measureBlock(paragraph, null);
      first.measureBlock(paragraph, null);
    }
    const read = { a: a.counter.reads, b: b.counter.reads };
    const again = remade(first, a);
    for (const paragraph of paragraphs) again.measureBlock(paragraph, null);
    // The other engine lays out new paragraphs of words it measured: it reads none again.
    for (const paragraph of paragraphs) {
      const reversed = paragraph.textContent.split(' ').reverse().join(' ');
      other.measureBlock(node('paragraph', [schema.text(reversed)]), null);
    }
    expect({ a: a.counter.reads, b: b.counter.reads }).toEqual(read);
  });
});
