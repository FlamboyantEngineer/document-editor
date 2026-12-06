import { describe, expect, it } from 'vitest';
import { keyOf, readRecordThreads } from './comment-records.js';

describe('room comment records', () => {
  it('DOCE-COMMENTS-2.20 orders comments of one time by id by code point, whatever the locale', () => {
    const at = '2026-01-01T00:00:00.000Z';
    const comment = (text: string) => ({ author: 'ada', text, createdAt: at });
    const records = new Map<string, unknown>([
      [keyOf(['thread', 't1']), { quote: 'Text' }],
      [keyOf(['entry', 't1', 'a']), comment('lower')],
      [keyOf(['entry', 't1', 'B']), comment('upper')],
    ]);
    const [thread] = readRecordThreads(records);
    // A locale's order puts `a` before `B`; code points put `B` (66) before `a` (97).
    expect(thread?.entries.map((entry) => entry.id)).toEqual(['B', 'a']);
  });
});
