// @vitest-environment node
import { Doc } from '@y/y';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { readDocumentFile } from '../model/index.js';
import type { JsonValue } from '../utils/value-guards.js';
import { CONTENT_TYPE, readContent, writeContent } from './delta.js';
import { createRoomChangeGuard } from './room-change-guard.js';

function shadow(edit = true) {
  const doc = new Doc();
  const root = doc.get(CONTENT_TYPE);
  const content = ['one', 'two'].map((text, i) => ({
    type: 'paragraph',
    attrs: { id: 'ff00000' + String(i) },
    content: [{ type: 'text', text }],
  }));
  writeContent(
    root,
    readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, schema).doc,
  );
  const guard = createRoomChangeGuard(doc, {
    schema,
    permissions: (actor) => ({
      edit: edit && actor.id === 'Ada',
      suggest: true,
      comment: true,
      decide: false,
    }),
  });
  const check = (value: JsonValue, key = '#placements.v1.1.ff000001') => {
    const transaction = doc.transact((tr) => {
      root.setAttr(key, value);
      return tr;
    });
    return guard.check({ actor: { id: 'Ada' }, capabilities: new Set(), transaction });
  };
  const remove = (key: string) => {
    const transaction = doc.transact((tr) => {
      root.deleteAttr(key);
      return tr;
    });
    return guard.check({ actor: { id: 'Grace' }, capabilities: new Set(), transaction });
  };
  return { root, guard, check, remove };
}

const split = { kind: 'split', id: 'ff000001', name: null };
describe('DOCE-COLLAB-7.2 DOCE-COLLAB-4.9 validates shared move records', () => {
  it('allows an editor and keeps the guard reading in sync', () => {
    const { root, guard, check } = shadow();
    expect(check(split)).toBe(true);
    expect(guard.verify()).toBe(true);
    expect(readContent(schema, root)?.childCount).toBe(2);
  });
  it('refuses an otherwise valid placement by a writer who can only suggest and comment', () => {
    expect(shadow(false).check(split)).toBe(false);
  });
  it('prevents a commenter clearing an admitted move', () => {
    const { check, remove } = shadow();
    expect(check(split)).toBe(true);
    expect(remove('#placements.v1.1.ff000001')).toBe(false);
  });
  it('treats a vanished target as a recoverable conflict', () => {
    expect(shadow().check({ ...split, id: 'eeeeeeee' }, '#placements.v1.1.eeeeeeee')).toBe(
      'conflict',
    );
  });
  it('rejects an incompatible version on admission and on reopen', () => {
    const { root, check } = shadow();
    expect(check(split, '#placements.v2')).toBe(false);
    expect(() => readContent(schema, root)).toThrow(/version/);
  });
  const invalid: { value: JsonValue }[] = [
    { value: { ...split, payload: 'not a placement' } },
    { value: { ...split, id: 'invalid' } },
    { value: { kind: 'columns', id: 'ff000001', preset: 'missing' } },
    { value: { kind: 'rows', id: 'ff000001', order: ['ff000000', 'ff000000'] } },
    { value: Array.from({ length: 129 }, () => split) },
  ];
  it.each(invalid)('refuses an invalid instruction, case %#', ({ value }) => {
    expect(shadow().check(value)).toBe(false);
  });
});
