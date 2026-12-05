// The characters no served face draws, told to the host's fonts adapter (DOCE-HOST-1.14.3), each
// once, with the scripts they are written in, so a host can serve a face for them: until it does,
// each takes the fixed box of a glyph no served font measures (DOCE-PAGINATION-12.4), and a script
// whose letters join, such as Arabic, shows them apart.

import type { FontsAdapter, UnservedCharacters } from '../host/adapters.js';

// The scripts a report names, by their Unicode names; a character of another is named by its own
// script property where the runtime knows it, else `Unknown`.
const SCRIPTS = [
  'Arabic',
  'Armenian',
  'Bengali',
  'Bopomofo',
  'Cyrillic',
  'Devanagari',
  'Ethiopic',
  'Georgian',
  'Greek',
  'Gujarati',
  'Gurmukhi',
  'Han',
  'Hangul',
  'Hebrew',
  'Hiragana',
  'Kannada',
  'Katakana',
  'Khmer',
  'Lao',
  'Latin',
  'Malayalam',
  'Mongolian',
  'Myanmar',
  'Nko',
  'Oriya',
  'Sinhala',
  'Syriac',
  'Tamil',
  'Telugu',
  'Thaana',
  'Thai',
  'Tibetan',
  'Common',
  'Inherited',
] as const;

const PATTERNS = SCRIPTS.map((script) => ({
  script,
  pattern: new RegExp(`^\\p{Script=${script}}$`, 'u'),
}));

/** The Unicode script a character is written in, such as `Arabic`; `Unknown` for another. */
export function scriptOf(character: string): string {
  return PATTERNS.find(({ pattern }) => pattern.test(character))?.script ?? 'Unknown';
}

/** Tells the host the characters no served face draws, batched, each once. */
interface UnservedReport {
  /** A code point no served face draws, told once. */
  add: (code: number) => void;
  /** Stops telling, dropping what was not told yet. */
  stop(): void;
}

/**
 * The report of the characters no served face draws, through `fonts.unserved`: the characters found
 * during one task are told together after it, with their scripts in order of first use. A host
 * whose callback throws is told nothing more about them.
 */
export function createUnservedReport(fonts: FontsAdapter | undefined): UnservedReport {
  const told = new Set<number>();
  let pending: number[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const tell = () => {
    timer = null;
    const codes = pending;
    pending = [];
    if (stopped || codes.length === 0) return;
    const characters = String.fromCodePoint(...codes);
    const report: UnservedCharacters = {
      characters,
      scripts: [...new Set(Array.from(characters).map(scriptOf))],
    };
    try {
      fonts?.unserved?.(report);
    } catch {
      // The host's callback failing changes nothing the editor lays out.
    }
  };
  return {
    add(code) {
      if (stopped || !fonts?.unserved || told.has(code)) return;
      told.add(code);
      pending.push(code);
      timer ??= setTimeout(tell, 0);
    },
    stop() {
      stopped = true;
      pending = [];
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

/**
 * Tells the host each character a measurer finds no served face draws (`onMissing`); gives the
 * function that stops telling.
 */
export function reportUnserved(
  fonts: FontsAdapter,
  onMissing: (listener: (code: number) => void) => () => void,
): () => void {
  const report = createUnservedReport(fonts);
  const stop = onMissing(report.add);
  return () => {
    stop();
    report.stop();
  };
}
