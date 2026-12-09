import type { Node } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { type DocumentFile, readDocumentFile } from '../model/index.js';
import { compareVersions, type VersionChange } from './version-compare.js';
import { countVersionChanges } from './version-scope.js';

const file: DocumentFile = {
  formatVersion: 1,
  language: 'en',
  sections: [
    {
      name: 'cover',
      header: {
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'e0000001' },
            content: [{ type: 'text', text: 'Station survey, draft' }],
          },
        ],
      },
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: 'One.' }] },
      ],
    },
    {
      name: 'body',
      content: [
        {
          type: 'script',
          attrs: { id: 'a0000002', source: 'output()' },
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'a0000003' },
              content: [{ type: 'text', text: 'Output.' }],
            },
          ],
        },
      ],
    },
  ],
};

const older = readDocumentFile(file, documentSchema).doc;

const changed = (change: (tr: Transaction) => Transaction): Node =>
  change(EditorState.create({ doc: older }).tr).doc;

// Where the nth section starts, and where the script block is.
function positionOf(name: string, nth = 0): number {
  let found = -1;
  let seen = 0;
  older.descendants((node, pos) => {
    if (found < 0 && node.type.name === name && seen++ === nth) found = pos;
    return found < 0;
  });
  return found;
}

const settingsOf = (changes: readonly VersionChange[]) =>
  changes.flatMap((change) =>
    change.kind === 'settings' && change.setting ? [change.setting] : [],
  );

describe('version settings', () => {
  it('DOCE-VERSIONS-1.14 reports each document setting that changed, before every block', () => {
    const newer = changed((tr) =>
      tr
        .setDocAttribute('language', 'fr')
        .setDocAttribute('direction', 'rtl')
        .setDocAttribute('values', { 'document.title': 'Other title' }),
    );
    const changes = compareVersions(older, newer);
    expect(settingsOf(changes).map((setting) => `${setting.place} ${setting.name}`)).toEqual([
      'document language',
      'document direction',
      'document values',
    ]);
    expect(changes[0]).toMatchObject({
      kind: 'settings',
      previousText: 'en',
      text: 'fr',
      parts: [],
    });
    expect(countVersionChanges(changes)).toMatchObject({ settings: 3, total: 3 });
  });

  it('DOCE-VERSIONS-1.14 reports a section’s name, editing and own header, the header by its text', () => {
    const at = positionOf('page_section');
    const section = older.nodeAt(at);
    const header = {
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'e0000001' },
          content: [{ type: 'text', text: 'Station survey, FINAL' }],
        },
      ],
    };
    expect(section?.attrs.pageHeader).not.toBeNull();
    const newer = changed((tr) =>
      tr
        .setNodeAttribute(at, 'sectionName', 'appendix')
        .setNodeAttribute(at, 'editable', false)
        .setNodeAttribute(at, 'pageHeader', { ...section?.attrs.pageHeader, ...header }),
    );
    const changes = compareVersions(older, newer);
    expect(settingsOf(changes)).toEqual([
      { place: 'section', section: 0, sectionName: 'appendix', name: 'sectionName' },
      { place: 'section', section: 0, sectionName: 'appendix', name: 'editable' },
      { place: 'section', section: 0, sectionName: 'appendix', name: 'pageHeader' },
    ]);
    const headerChange = changes.find((change) => change.setting?.name === 'pageHeader');
    expect(headerChange).toMatchObject({
      previousText: 'Station survey, draft',
      text: 'Station survey, FINAL',
    });
    expect(headerChange?.segments.filter((segment) => segment.kind !== 'kept')).toEqual([
      { kind: 'deleted', text: 'draft' },
      { kind: 'inserted', text: 'FINAL' },
    ]);
  });

  it('DOCE-VERSIONS-1.14 reports nothing for versions whose settings match', () => {
    expect(
      settingsOf(
        compareVersions(
          older,
          changed((tr) => tr.insertText('x', 3)),
        ),
      ),
    ).toEqual([]);
  });

  it('DOCE-VERSIONS-1.10 counts a script’s signatures as its change, never its run time', () => {
    const at = positionOf('script_block');
    const signed = changed((tr) =>
      tr.setNodeAttribute(at, 'signatures', [{ name: 'Ada', signedAt: '2026-01-01' }]),
    );
    expect(compareVersions(older, signed).map((change) => change.kind)).toEqual(['modification']);
    const rerun = changed((tr) => tr.setNodeAttribute(at, 'renderedAt', '2026-01-02T00:00:00Z'));
    expect(compareVersions(older, rerun)).toEqual([]);
    expect(compareVersions(older, rerun, { generated: true })).toEqual([]);
  });
});
