import { describe, expect, it } from 'vitest';
import { detectCodeLanguage } from './linked-code.js';

describe('linked code', () => {
  it("DOCE-OBJECTS-1.2 reads a language from the URL's file extension", () => {
    expect(detectCodeLanguage('https://example.com/src/clock.ts#L2-L3')).toBe('typescript');
    expect(detectCodeLanguage('https://example.com/a/Main.JAVA')).toBe('java');
    expect(detectCodeLanguage('https://example.com/run.py?raw=1')).toBe('python');
    expect(detectCodeLanguage('https://example.com/lib/table.hpp')).toBe('cpp');
    expect(detectCodeLanguage('https://example.com/README')).toBeNull();
    expect(detectCodeLanguage('https://example.com/.env')).toBeNull();
    expect(detectCodeLanguage('https://example.com/notes.txt')).toBeNull();
  });
});
