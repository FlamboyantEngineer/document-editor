import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_COUNTER_STYLE_CSS,
  formatCounterValue,
  formatRoman,
  mergeTemplateSettings,
  OBJECT_CONTEXT_COUNTER_STYLE_CSS,
  parseNumberingStyle,
  parseRoman,
  resolveCssCounterStyleToken,
  ROMAN_COUNTER_STYLE_CSS,
  type TemplateStyles,
} from '../index.js';
import {
  canOmitObjectContextLevel,
  resolveCounterStyleToken,
  resolveObjectContextCounterStyle,
  resolveObjectContextSeparatorCounterStyle,
} from './numbering-format.js';

describe('numbering formats', () => {
  it('DOCE-NUMBERING-1.1 reads one level per character with the text after it', () => {
    expect(parseNumberingStyle('1.a)')).toEqual({
      levels: [
        { token: '1', separator: '.' },
        { token: 'a', separator: ')' },
      ],
      trailingSeparator: ')',
      hasTrailingSeparator: true,
    });
    expect(parseNumberingStyle('IA').levels.map((level) => level.token)).toEqual(['I', 'A']);
    expect(parseNumberingStyle('').levels).toEqual([{ token: '1', separator: '' }]);
  });

  it('DOCE-NUMBERING-1.2 names a counter style for each format character', () => {
    expect(resolveCounterStyleToken('1')).toBe('decimal');
    expect(resolveCounterStyleToken('a')).toBe('lower-alpha');
    expect(resolveCounterStyleToken('A')).toBe('upper-alpha');
    expect(resolveCounterStyleToken('I')).toBe('upper-roman');
    expect(resolveCounterStyleToken('i')).toBe('lower-roman');
    expect(resolveCounterStyleToken('R')).toBe('upper-alpha');
    expect(resolveCounterStyleToken('7')).toBe('decimal');
    expect(resolveCounterStyleToken('?')).toBe('decimal');
    expect(resolveCssCounterStyleToken('i')).toBe('de-lower-roman');
    expect(resolveCssCounterStyleToken('a')).toBe('lower-alpha');
  });

  it('DOCE-NUMBERING-1.3 writes and reads roman numerals past 3999', () => {
    expect(formatRoman(4000)).toBe('MMMM');
    expect(formatRoman(1994, 'lower')).toBe('mcmxciv');
    expect(() => formatRoman(0)).toThrow(RangeError);
    expect(parseRoman('MCMXCIV')).toBe(1994);
    expect(parseRoman('MMMM')).toBe(4000);
    expect(parseRoman('IIII')).toBeNull();
    expect(parseRoman('Mi')).toBeNull();
    expect(parseRoman(4)).toBeNull();
  });

  it('DOCE-NUMBERING-1.4 prints a counter in a format character style', () => {
    expect(formatCounterValue(27, 'A')).toBe('AA');
    expect(formatCounterValue(3, 'i')).toBe('iii');
    expect(formatCounterValue(12, '1')).toBe('12');
    expect(formatCounterValue(1.5, '1')).toBe('1');
    expect(formatCounterValue(0, 'a')).toBe('a');
  });

  it('DOCE-NUMBERING-1.5 defines the counter styles the numbering CSS uses', () => {
    expect(ROMAN_COUNTER_STYLE_CSS).toContain('@counter-style de-upper-roman');
    expect(ROMAN_COUNTER_STYLE_CSS).toContain('@counter-style de-lower-roman');
    expect(ROMAN_COUNTER_STYLE_CSS).toContain('range: 1 infinite');
    expect(resolveObjectContextCounterStyle('de-upper-roman')).toBe('de-context-upper-roman');
    expect(resolveObjectContextCounterStyle('decimal')).toBe('de-context-decimal');
    expect(OBJECT_CONTEXT_COUNTER_STYLE_CSS).toContain('@counter-style de-context-upper-roman');
    expect(resolveObjectContextSeparatorCounterStyle('.')).toBe('de-context-separator-dot');
    expect(resolveObjectContextSeparatorCounterStyle('§')).toBeNull();
    expect(canOmitObjectContextLevel('')).toBe(true);
    expect(canOmitObjectContextLevel('-')).toBe(true);
    expect(canOmitObjectContextLevel('§')).toBe(false);
    expect(DOCUMENT_COUNTER_STYLE_CSS).toBe(
      `${ROMAN_COUNTER_STYLE_CSS}\n${OBJECT_CONTEXT_COUNTER_STYLE_CSS}`,
    );
  });

  it('DOCE-NUMBERING-1.5 has the reference stylesheet define every counter style the numbering uses', () => {
    const reference = readFileSync(join(process.cwd(), 'labs/reference/document.css'), 'utf8');
    const names = [...DOCUMENT_COUNTER_STYLE_CSS.matchAll(/@counter-style ([\w-]+)/g)].map(
      (match) => match[1] ?? '',
    );
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) expect(reference).toContain(`@counter-style ${name} {`);
  });
});

describe('section numbering formats', () => {
  it('DOCE-NUMBERING-1.6 lets a section format override the document format', () => {
    const merged = mergeTemplateSettings<TemplateStyles>(
      { table: { numbering: { format: '1.', prefix: 'Table ' } } },
      { table: { numbering: { format: 'A-1', prefix: null } } },
    );
    expect(merged.table?.numbering).toEqual({ format: 'A-1', prefix: 'Table ' });
    expect(
      mergeTemplateSettings<TemplateStyles>(
        { table: { numbering: { format: '1.' } } },
        { table: { numbering: { format: '' } } },
      ).table?.numbering?.format,
    ).toBe('');
  });
});
