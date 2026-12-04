import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FontsAdapter, HostResult, UnservedCharacters } from '../host/adapters.js';
import { createUnservedReport, scriptOf } from './unserved-characters.js';

const ok = <T>(value: T): HostResult<T> => ({ ok: true, value });

function adapter(told: UnservedCharacters[], unserved = true): FontsAdapter {
  const fontsAdapter: FontsAdapter = { load: () => Promise.resolve(ok([])) };
  if (unserved) fontsAdapter.unserved = (report: UnservedCharacters) => void told.push(report);
  return fontsAdapter;
}

afterEach(() => vi.useRealTimers());

describe('the characters no served face draws', () => {
  it('DOCE-HOST-1.14.3 names the script each character is written in', () => {
    expect(['ب', 'א', 'あ', '中', 'a', '☃', '́', 'ሰ'].map(scriptOf)).toEqual([
      'Arabic',
      'Hebrew',
      'Hiragana',
      'Han',
      'Latin',
      'Common',
      'Inherited',
      'Ethiopic',
    ]);
  });

  it('DOCE-HOST-1.14.3 tells the host the characters found together, each once, with their scripts', () => {
    vi.useFakeTimers();
    const told: UnservedCharacters[] = [];
    const report = createUnservedReport(adapter(told));
    for (const character of 'بتب☃') report.add(character.codePointAt(0) ?? 0);
    expect(told).toEqual([]);
    vi.runAllTimers();
    expect(told).toEqual([{ characters: 'بت☃', scripts: ['Arabic', 'Common'] }]);
    report.add('ب'.codePointAt(0) ?? 0);
    report.add('ש'.codePointAt(0) ?? 0);
    vi.runAllTimers();
    expect(told).toEqual([
      { characters: 'بت☃', scripts: ['Arabic', 'Common'] },
      { characters: 'ש', scripts: ['Hebrew'] },
    ]);
  });

  it('DOCE-HOST-1.14.3 tells nothing to a host without the callback, nor after it stops, and survives a throwing callback', () => {
    vi.useFakeTimers();
    const silent: UnservedCharacters[] = [];
    const without = createUnservedReport(adapter(silent, false));
    without.add(0x06_28);
    vi.runAllTimers();
    expect(silent).toEqual([]);
    const told: UnservedCharacters[] = [];
    const stopped = createUnservedReport(adapter(told));
    stopped.add(0x06_28);
    stopped.stop();
    vi.runAllTimers();
    expect(told).toEqual([]);
    const throwing = createUnservedReport({
      load: () => Promise.resolve(ok([])),
      unserved: () => {
        throw new Error('host failure');
      },
    });
    throwing.add(0x06_28);
    expect(() => vi.runAllTimers()).not.toThrow();
  });
});
