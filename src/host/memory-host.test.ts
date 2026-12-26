import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DocumentFile } from '../model/index.js';
import { isMissing, isString } from '../utils/value-guards.js';
import { FULL_CAPABILITIES, READ_ONLY_CAPABILITIES } from './capabilities.js';
import type { CommentThread } from './comment-adapters.js';
import { createMemoryHost } from './memory-host.js';

const CONTENT: DocumentFile = {
  formatVersion: 1,
  sections: [{ content: [{ type: 'paragraph' }] }],
};

describe('createMemoryHost', () => {
  it('DOCE-HOST-1.1 DOCE-HOST-3.1 is a complete host with a default reader', async () => {
    const host = createMemoryHost();
    expect(host.identity.currentPerson()).toEqual({ id: 'reader', name: 'Reader' });
    await expect(host.permissions.capabilities('any')).resolves.toEqual({
      ok: true,
      value: FULL_CAPABILITIES,
    });
    expect(host.templates).toBeDefined();
    expect(host.assets).toBeDefined();
    expect(host.comments).toBeDefined();
    expect(host.feedback).toBeUndefined();
  });

  it('DOCE-HOST-1.2 resolves a missing document to a not-found result', async () => {
    const result = await createMemoryHost().documents.load('missing');
    expect(result).toMatchObject({ ok: false, error: { kind: 'not-found' } });
  });

  it('DOCE-HOST-1.3 accepts a save on the stored revision and refuses a stale one', async () => {
    const { documents } = createMemoryHost({ documents: [{ id: 'a', content: CONTENT }] });
    const first = await documents.save('a', { content: CONTENT, baseRevision: 'rev-1' });
    expect(first).toEqual({ ok: true, value: { revision: 'rev-2', sequence: 2 } });
    const stale = await documents.save('a', { content: CONTENT, baseRevision: 'rev-1' });
    expect(stale).toMatchObject({ ok: false, error: { kind: 'conflict' } });
    await expect(documents.load('a')).resolves.toMatchObject({
      value: { revision: 'rev-2', sequence: 2 },
    });
  });

  it('DOCE-HOST-1.32 passes its functions on unbound, and a refused save carries the stored document', async () => {
    const { documents, versions } = createMemoryHost({
      documents: [{ id: 'a', content: CONTENT }],
    });
    // Each member is a function of its own: taken off the adapter, it still works.
    const { load, save } = documents;
    expect(await save('a', { content: CONTENT, baseRevision: 'rev-1' })).toMatchObject({
      ok: true,
    });
    const stale = await save('a', { content: CONTENT, baseRevision: 'rev-1' });
    expect(stale).toMatchObject({
      ok: false,
      error: { kind: 'conflict', current: { revision: 'rev-2', content: CONTENT } },
    });
    expect(await load('a')).toMatchObject({ ok: true, value: { revision: 'rev-2' } });
    const list = versions?.list;
    expect(await list?.('a')).toMatchObject({ ok: true });
  });

  it('DOCE-HOST-3.2 returns copies and shares nothing between hosts', async () => {
    const options = { documents: [{ id: 'a', content: CONTENT }] };
    const host = createMemoryHost(options);
    const loaded = await host.documents.load('a');
    if (!loaded.ok) throw new Error('The document should load.');
    loaded.value.content.sections = [];
    await expect(host.documents.load('a')).resolves.toMatchObject({ value: { content: CONTENT } });

    await host.documents.save('a', {
      content: { formatVersion: 1, sections: [] },
      baseRevision: 'rev-1',
    });
    const other = await createMemoryHost(options).documents.load('a');
    expect(other).toMatchObject({ value: { revision: 'rev-1', content: CONTENT } });
  });

  it('DOCE-HOST-3.2 returns template copies', async () => {
    const host = createMemoryHost({ templates: [{ formatVersion: 1, id: 't', name: 'Report' }] });
    const first = await host.templates?.load('t');
    if (!first?.ok) throw new Error('The template should load.');
    first.value.template.name = 'Changed';
    await expect(host.templates?.load('t')).resolves.toMatchObject({
      value: { template: { name: 'Report' }, revision: 'rev-1', sequence: 1 },
    });
  });

  it('DOCE-TEMPLATES-11.2 loads the revision a document pins, or the latest', async () => {
    const host = createMemoryHost({
      templates: [
        { formatVersion: 1, id: 't', name: 'First' },
        { formatVersion: 1, id: 't', name: 'Second' },
      ],
    });
    await expect(host.templates?.load('t')).resolves.toMatchObject({
      value: { template: { name: 'Second' }, revision: 'rev-2' },
    });
    await expect(host.templates?.load('t', { revision: 'rev-1' })).resolves.toMatchObject({
      value: { template: { name: 'First' }, revision: 'rev-1' },
    });
    await expect(host.templates?.load('t', { revision: 'rev-9' })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not-found' },
    });
  });

  it('DOCE-HOST-3.3 finds and resolves people, including the reader', async () => {
    const { identity } = createMemoryHost({
      person: { id: 'p1', name: 'Ada Lovelace' },
      people: [{ id: 'p2', name: 'Grace Hopper' }],
    });
    await expect(identity.findPeople('  HOP ')).resolves.toEqual({
      ok: true,
      value: [{ id: 'p2', name: 'Grace Hopper' }],
    });
    const found = await identity.findPeople('a');
    expect(found.ok && found.value).toHaveLength(2);
    await expect(identity.resolvePeople(['p1', 'unknown'])).resolves.toEqual({
      ok: true,
      value: [{ id: 'p1', name: 'Ada Lovelace' }],
    });
  });

  it('DOCE-HOST-3.2 keeps each memory host’s identity records detached', async () => {
    const person = { id: 'ada', name: 'Ada Lovelace' };
    const people = [{ id: 'grace', name: 'Grace Hopper' }];
    const first = createMemoryHost({ person, people });
    const second = createMemoryHost({ person, people });
    person.name = 'Changed at source';
    first.identity.currentPerson().name = 'Changed by caller';
    const found = await first.identity.findPeople('Grace');
    if (!found.ok || !found.value[0]) throw new Error('No match for Grace.');
    found.value[0].name = 'Changed after search';

    expect(first.identity.currentPerson()).toEqual({ id: 'ada', name: 'Ada Lovelace' });
    expect(second.identity.currentPerson()).toEqual({ id: 'ada', name: 'Ada Lovelace' });
    await expect(second.identity.resolvePeople(['grace'])).resolves.toEqual({
      ok: true,
      value: [{ id: 'grace', name: 'Grace Hopper' }],
    });
  });

  it('DOCE-HOST-1.5 adds a reply once for the id the editor chose, however often it is retried', async () => {
    const { comments } = createMemoryHost({ person: { id: 'p1', name: 'Ada' } });
    if (!comments) throw new Error('The host should keep comments.');
    await comments.create('doc', { id: 't1', quote: 'blue', text: 'Why?' });
    await comments.reply('doc', { threadId: 't1', text: 'Because.', id: 'r1' });
    const again = await comments.reply('doc', { threadId: 't1', text: 'Because.', id: 'r1' });
    expect(again.ok && again.value.entries.map((entry) => entry.id)).toEqual(['comment-1', 'r1']);
  });

  it('DOCE-HOST-1.5 keeps a replayed reply unchanged for version snapshots and subscribers', async () => {
    let time = 0;
    const { comments } = createMemoryHost({ comments: { now: () => new Date(time++) } });
    if (!comments) throw new Error('The host should keep comments.');
    await comments.create('doc', { id: 't1', quote: 'blue', text: 'Why?' });
    const reply = { threadId: 't1', text: 'Because.', id: 'r1' };
    const first = await comments.reply('doc', reply);
    const listener = vi.fn();
    comments.subscribe?.('doc', listener);
    expect(await comments.reply('doc', reply)).toEqual(first);
    expect(listener).not.toHaveBeenCalled();
  });

  it('DOCE-HOST-1.5 keeps generated reply ids distinct from stored entries', async () => {
    const { comments } = createMemoryHost({
      comments: {
        threads: {
          doc: [
            {
              id: 't1',
              state: 'open',
              quote: '',
              suggestion: null,
              entries: [
                { id: 'comment-1', author: 'author', text: 'Existing', createdAt: '2026-01-01' },
              ],
            },
          ],
        },
      },
    });
    if (!comments) throw new Error('The host should keep comments.');
    const result = await comments.reply('doc', { threadId: 't1', text: 'New reply' });
    expect(result.ok && new Set(result.value.entries.map(({ id }) => id)).size).toBe(2);
  });

  it.each(['create', 'update'] as const)(
    'DOCE-HOST-3.2 isolates caller-owned comment targets after %s',
    async (operation) => {
      const { comments } = createMemoryHost();
      if (!comments?.update) throw new Error('The host should keep comment targets.');
      const target = {
        ranges: [{ element: 'p-1', start: 2, end: 6, text: 'blue' }],
        quote: 'blue',
      };
      await comments.create('doc', {
        id: 't1',
        quote: 'blue',
        text: 'Why?',
        target: operation === 'create' ? target : undefined,
      });
      if (operation === 'update') await comments.update('doc', 't1', { target });
      target.ranges.splice(0, 1);
      await expect(comments.list('doc')).resolves.toMatchObject({
        value: [{ target: { ranges: [{ text: 'blue' }] } }],
      });
    },
  );

  it('DOCE-HOST-1.5 DOCE-HOST-3.4 keeps comment threads, attributed to the reader', async () => {
    const { comments } = createMemoryHost({
      person: { id: 'p1', name: 'Ada' },
      comments: { now: () => new Date('2026-01-02T03:04:05Z') },
    });
    if (!comments) throw new Error('The host should keep comments.');
    const created = await comments.create('doc', { id: 't1', quote: 'blue', text: 'Why?' });
    expect(created).toEqual({
      ok: true,
      value: {
        id: 't1',
        state: 'open',
        quote: 'blue',
        suggestion: null,
        entries: [
          { id: 'comment-1', author: 'p1', text: 'Why?', createdAt: '2026-01-02T03:04:05.000Z' },
        ],
        author: 'p1',
        createdAt: '2026-01-02T03:04:05.000Z',
        updatedAt: '2026-01-02T03:04:05.000Z',
      },
    });
    await comments.reply('doc', { threadId: 't1', text: 'Because.' });
    await comments.setState('doc', 't1', 'resolved');
    const listed = await comments.list('doc');
    expect(listed).toMatchObject({
      value: [{ state: 'resolved', entries: [{ text: 'Why?' }, { text: 'Because.' }] }],
    });
    await expect(comments.list('other')).resolves.toEqual({ ok: true, value: [] });
  });

  it('DOCE-HOST-1.5 keeps a thread record as given and stamps who resolved it', async () => {
    const { comments } = createMemoryHost({
      person: { id: 'p1', name: 'Ada' },
      comments: { now: () => new Date('2026-01-02T03:04:05Z') },
    });
    if (!comments) throw new Error('The host should keep comments.');
    const target = { ranges: [{ element: 'p-1', start: 2, end: 6, text: 'blue' }], quote: 'blue' };
    await comments.create('doc', { id: 't1', quote: 'blue', text: 'Why?', target });
    await comments.create('doc', { id: 'd1', quote: '', text: 'Overall fine', scope: 'document' });
    await comments.create('doc', {
      id: 's1',
      quote: 'red',
      text: '',
      suggestion: 'sug-1',
      change: { kind: 'insert', inserted: 'red' },
      automatic: true,
    });
    await comments.setState('doc', 't1', 'resolved');
    const listed = await comments.list('doc');
    expect(listed).toMatchObject({
      value: [
        { id: 't1', target, resolvedBy: 'p1', resolvedAt: '2026-01-02T03:04:05.000Z' },
        { id: 'd1', scope: 'document' },
        { id: 's1', entries: [], automatic: true, change: { kind: 'insert', inserted: 'red' } },
      ],
    });
    await comments.setState('doc', 't1', 'open');
    await expect(comments.list('doc')).resolves.toMatchObject({
      value: [{ id: 't1', resolvedBy: undefined, resolvedAt: undefined }, {}, {}],
    });
  });

  it('DOCE-HOST-1.10 records a decision, updates a thread and reacts to a thread', async () => {
    const { comments } = createMemoryHost({
      person: { id: 'p1', name: 'Ada' },
      comments: { now: () => new Date('2026-01-02T03:04:05Z') },
    });
    if (!comments?.decide || !comments.update || !comments.react) {
      throw new Error('The memory store should decide, update and react.');
    }
    await comments.create('doc', { id: 's1', quote: 'red', text: '', suggestion: 'sug-1' });
    await comments.update('doc', 's1', {
      quote: 'reds',
      change: { kind: 'insert', inserted: 'reds' },
    });
    await comments.react('doc', { threadId: 's1', emoji: '👍', reacted: true });
    const decided = await comments.decide('doc', {
      threadId: 's1',
      suggestion: 'sug-2',
      decision: 'reject',
      dependsOn: 'sug-1',
    });
    expect(decided).toMatchObject({
      ok: true,
      value: {
        state: 'resolved',
        quote: 'reds',
        change: { inserted: 'reds' },
        reactions: { '👍': ['p1'] },
        decision: {
          decision: 'reject',
          suggestion: 'sug-2',
          dependsOn: 'sug-1',
          by: 'p1',
          at: '2026-01-02T03:04:05.000Z',
        },
      },
    });
    // DOCE-COMMENTS-2.42: undoing the decision takes it back and opens the thread again.
    const undone = await comments.undecide?.('doc', 's1');
    expect(undone).toMatchObject({ ok: true, value: { state: 'open', resolvedBy: undefined } });
    expect(undone?.ok && undone.value.decision).toBeFalsy();
    await expect(
      comments.decide('doc', { threadId: 'missing', suggestion: 'x', decision: 'accept' }),
    ).resolves.toMatchObject({ ok: false, error: { kind: 'not-found' } });
  });

  it('DOCE-COMMENTS-2.46 keeps the state a decision found, and goes back to it when the decision is taken back', async () => {
    let minute = 0;
    const { comments } = createMemoryHost({
      person: { id: 'p1', name: 'Ada' },
      comments: { now: () => new Date(Date.UTC(2026, 0, 2, 3, (minute += 1))) },
    });
    if (!comments?.decide || !comments.undecide) throw new Error('The store should decide.');
    await comments.create('doc', { id: 's1', quote: 'red', text: 'Sure?', suggestion: 'sug-1' });
    const resolved = await comments.setState('doc', 's1', 'resolved');
    const { resolvedAt } = resolved.ok ? resolved.value : { resolvedAt: undefined };
    const decided = await comments.decide('doc', {
      threadId: 's1',
      suggestion: 'sug-1',
      decision: 'accept',
    });
    expect(decided).toMatchObject({
      ok: true,
      value: { decision: { before: { state: 'resolved', by: 'p1', at: resolvedAt } } },
    });
    await expect(comments.undecide('doc', 's1')).resolves.toMatchObject({
      ok: true,
      value: { state: 'resolved', resolvedBy: 'p1', resolvedAt, decision: undefined },
    });
    // A thread somebody opened since the decision stays open.
    await comments.decide('doc', { threadId: 's1', suggestion: 'sug-1', decision: 'accept' });
    await comments.setState('doc', 's1', 'open');
    await expect(comments.undecide('doc', 's1')).resolves.toMatchObject({
      ok: true,
      value: { state: 'open', decision: undefined },
    });
  });

  it('DOCE-HOST-3.4 refuses a duplicate thread and reports a missing one', async () => {
    const { comments } = createMemoryHost();
    if (!comments) throw new Error('The host should keep comments.');
    await comments.create('doc', { id: 't1', quote: 'blue', text: 'One' });
    await expect(comments.create('doc', { id: 't1', quote: 'blue', text: 'Two' })).resolves.toEqual(
      {
        ok: false,
        error: { kind: 'conflict' },
      },
    );
    await expect(comments.reply('doc', { threadId: 'missing', text: 'Hi' })).resolves.toMatchObject(
      {
        ok: false,
        error: { kind: 'not-found' },
      },
    );
    await expect(comments.remove('doc', 't1')).resolves.toEqual({ ok: true, value: null });
    await expect(comments.remove('doc', 't1')).resolves.toMatchObject({ ok: false });
  });

  it('DOCE-HOST-3.2 returns comment thread copies', async () => {
    const thread: CommentThread = {
      id: 't1',
      state: 'open',
      quote: 'q',
      suggestion: null,
      entries: [],
    };
    const { comments } = createMemoryHost({ comments: { threads: { doc: [thread] } } });
    const listed = await comments?.list('doc');
    if (!listed?.ok) throw new Error('The threads should list.');
    listed.value[0]?.entries.push({ id: 'x', author: 'a', text: 'b', createdAt: '' });
    await expect(comments?.list('doc')).resolves.toMatchObject({ value: [{ entries: [] }] });
  });

  it('DOCE-HOST-1.6 DOCE-HOST-3.5 keeps each saved version, newest first', async () => {
    const host = createMemoryHost({
      person: { id: 'p1', name: 'Ada' },
      documents: [{ id: 'a', content: CONTENT }],
      now: () => new Date('2026-01-02T03:04:05Z'),
    });
    const changed: DocumentFile = { formatVersion: 1, sections: [] };
    await host.documents.save('a', { content: changed, baseRevision: 'rev-1' });
    const listed = await host.versions?.list('a');
    expect(listed).toEqual({
      ok: true,
      value: [
        {
          revision: 'rev-2',
          sequence: 2,
          savedAt: '2026-01-02T03:04:05.000Z',
          author: 'p1',
          label: null,
          template: null,
          threads: 0,
        },
        {
          revision: 'rev-1',
          sequence: 1,
          savedAt: '2026-01-02T03:04:05.000Z',
          author: 'p1',
          label: null,
          template: null,
          threads: 0,
        },
      ],
    });
    await expect(host.versions?.load('a', 'rev-1')).resolves.toEqual({ ok: true, value: CONTENT });
    await expect(host.versions?.load('a', 'rev-9')).resolves.toMatchObject({ ok: false });
    await expect(host.documents.load('a')).resolves.toMatchObject({ value: { content: changed } });
  });

  it('DOCE-HOST-1.4 keeps library source away from browser storage', () => {
    const config = readFileSync(join(process.cwd(), 'eslint.config.js'), 'utf8');
    expect(config).toContain("'localStorage', 'sessionStorage'");
  });

  it('DOCE-HOST-1.8 DOCE-HOST-3.6 resolves linked code to the lines a URL names', async () => {
    const source = ['one', 'two', 'three', 'four'].join('\n');
    const host = createMemoryHost({ code: { 'https://example.com/a.ts': source } });
    await expect(host.codeSource?.resolve('https://example.com/a.ts#L2-L3')).resolves.toEqual({
      ok: true,
      value: { code: 'two\nthree', startLine: 2 },
    });
    await expect(host.codeSource?.resolve('https://example.com/a.ts')).resolves.toMatchObject({
      ok: true,
      value: { startLine: 1 },
    });
    const missing = await host.codeSource?.resolve('https://example.com/b.ts');
    expect(missing?.ok).toBe(false);
  });

  it('DOCE-HOST-1.9 DOCE-HOST-3.7 DOCE-REFERENCES-3.2 searches, adds and resolves glossary entries and citations', async () => {
    const host = createMemoryHost({
      now: () => new Date('2026-02-01T00:00:00Z'),
      citations: [
        {
          refType: 'external-document',
          label: 'Power interface specification',
          baseline: {
            version: 1,
            documentId: 'doc-1',
            numbering: 'SPEC-1',
            title: 'Power interface specification',
            revision: null,
            revisionLabel: '',
            target: null,
            defaultLabel: 'SPEC-1',
          },
        },
      ],
    });
    const created = await host.glossary?.create({
      abbreviation: ' GSE ',
      expansion: 'Ground support equipment',
    });
    expect(created).toMatchObject({
      ok: true,
      value: { abbreviation: 'GSE', createdAt: '2026-02-01T00:00:00.000Z' },
    });
    const id = created?.ok ? created.value.id : '';
    const found = await host.glossary?.search('ground');
    expect(found?.ok && found.value.map((entry) => entry.id)).toEqual([id]);
    const resolved = await host.glossary?.resolve([id, 'missing']);
    expect(resolved?.ok && resolved.value).toHaveLength(1);
    // An entry that reads as one the glossary has is refused as a conflict (DOCE-REFERENCES-3.2).
    const again = await host.glossary?.create({
      abbreviation: 'gse',
      expansion: 'ground support equipment',
    });
    expect(again).toMatchObject({ ok: false, error: { kind: 'conflict' } });
    const citations = await host.references?.search('power');
    expect(citations?.ok && citations.value.map((citation) => citation.label)).toEqual([
      'Power interface specification',
    ]);
    const current = await host.references?.resolve?.([
      { documentId: 'doc-1', targetId: null },
      { documentId: 'gone', targetId: null },
    ]);
    expect(
      current?.ok &&
        current.value.map((each) => (isMissing(each) || isString(each) ? each : each.numbering)),
    ).toEqual(['SPEC-1', null]);
  });

  it('DOCE-HOST-3.7 preserves seeded glossary entries when the reader creates another entry', async () => {
    const seeded = {
      id: 'glossary-2',
      abbreviation: 'JS',
      expansion: 'JavaScript',
      archivedAt: null,
      createdBy: 'grace',
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    };
    const host = createMemoryHost({ person: { id: 'ada', name: 'Ada' }, glossary: [seeded] });
    const created = await host.glossary?.create({ abbreviation: 'TS', expansion: 'TypeScript' });

    expect(created).toMatchObject({ ok: true, value: { createdBy: 'ada' } });
    expect(created?.ok && created.value.id).not.toBe(seeded.id);
    await expect(host.glossary?.resolve([seeded.id])).resolves.toEqual({
      ok: true,
      value: [seeded],
    });
  });

  it("DOCE-HOST-1.9 DOCE-REFERENCES-1.11 lists a cited document's targets and resolves a citation of one", async () => {
    const heading = {
      id: 'h1',
      kind: 'heading',
      stable: true,
      numbering: '1.',
      title: 'Scope',
      label: '1. Scope',
    };
    const host = createMemoryHost({
      citations: [
        {
          refType: 'external-document',
          label: 'Power interface specification',
          baseline: {
            version: 1,
            documentId: 'doc-1',
            numbering: 'SPEC-1',
            title: 'Power interface specification',
            revision: null,
            revisionLabel: '',
            target: null,
            defaultLabel: 'SPEC-1',
          },
        },
      ],
      citationTargets: { 'doc-1': [heading] },
    });
    const targets = await host.references?.targets?.('doc-1');
    expect(targets).toEqual({ ok: true, value: [heading] });
    expect((await host.references?.targets?.('gone'))?.ok).toBe(false);
    const resolved = await host.references?.resolve?.([
      { documentId: 'doc-1', targetId: 'h1' },
      { documentId: 'doc-1', targetId: 'h9' },
    ]);
    expect(
      resolved?.ok &&
        resolved.value.map((each) => (isMissing(each) || isString(each) ? each : each.target)),
    ).toEqual([heading, 'broken']);
  });

  it('DOCE-HOST-3.8 adds and withdraws reactions for every host reaction name', async () => {
    const { comments } = createMemoryHost({ person: { id: 'p1', name: 'Ada' } });
    if (!comments?.react) throw new Error('The host should react to comments.');
    await comments.create('doc', { id: 't1', quote: 'blue', text: 'Why?' });
    for (const emoji of ['constructor', '__proto__', 'toString']) {
      const reaction = { threadId: 't1', emoji };
      const added = await comments.react('doc', { ...reaction, reacted: true });
      expect(added.ok && Object.entries(added.value.reactions ?? {})).toEqual([[emoji, ['p1']]]);
      const removed = await comments.react('doc', { ...reaction, reacted: false });
      expect(removed.ok && Object.entries(removed.value.reactions ?? {})).toEqual([]);
    }
  });

  it('DOCE-HOST-1.10 DOCE-HOST-3.8 DOCE-COMMENTS-2.32 edits, deletes and reacts to comments, telling subscribers', async () => {
    const { comments } = createMemoryHost({
      person: { id: 'p1', name: 'Ada' },
      comments: { now: () => new Date('2026-01-02T03:04:05Z') },
    });
    if (!comments?.edit || !comments.removeEntry || !comments.react || !comments.subscribe) {
      throw new Error('The host should change comments and tell subscribers.');
    }
    const seen: number[] = [];
    const stop = comments.subscribe('doc', (threads) => seen.push(threads.length));
    await comments.create('doc', { id: 't1', quote: 'blue', text: 'Why?' });
    await comments.reply('doc', { threadId: 't1', text: 'Because.' });
    const edited = await comments.edit('doc', {
      threadId: 't1',
      entryId: 'comment-2',
      text: 'So.',
    });
    expect(edited).toMatchObject({
      value: { entries: [{}, { text: 'So.', editedAt: '2026-01-02T03:04:05.000Z' }] },
    });
    const reacted = await comments.react('doc', {
      threadId: 't1',
      entryId: 'comment-1',
      emoji: '👍',
      reacted: true,
    });
    expect(reacted).toMatchObject({ value: { entries: [{ reactions: { '👍': ['p1'] } }, {}] } });
    const removed = await comments.removeEntry('doc', { threadId: 't1', entryId: 'comment-2' });
    // A deleted reply stays as a record of it, deleted by the reader and now.
    expect(removed.ok && removed.value.entries[1]).toMatchObject({
      text: 'So.',
      deletedBy: 'p1',
      deletedAt: '2026-01-02T03:04:05.000Z',
    });
    stop();
    await comments.reply('doc', { threadId: 't1', text: 'Unseen.' });
    expect(seen).toEqual([1, 1, 1, 1, 1]);
  });
  it('DOCE-HOST-1.11 DOCE-HOST-3.9 runs scripts with the function given, a throw a failure', async () => {
    expect(createMemoryHost().scripts).toBeUndefined();
    const host = createMemoryHost({
      scriptVocabulary: [{ name: 'render', kind: 'object' }],
      checkScript: (source) => (source === 'bad' ? [{ message: 'Bad', line: 1 }] : []),
      scripts: ({ purpose, source, document }) => {
        if (source === 'fail') throw new Error('Broken');
        return [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: `${purpose} ${String(document.sections.length)}` }],
          },
        ];
      },
    });
    expect(host.scripts?.inputsKey).toBeUndefined();
    await expect(
      host.scripts?.run({ purpose: 'stored', blockId: 'b', source: 'count', document: CONTENT }),
    ).resolves.toEqual({
      ok: true,
      value: {
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'stored 1' }] }],
        provenance: null,
      },
    });
    await expect(
      host.scripts?.run({ purpose: 'run', blockId: 'b', source: 'fail', document: CONTENT }),
    ).resolves.toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'Broken' },
    });
    expect(host.scripts?.vocabulary).toEqual([{ name: 'render', kind: 'object' }]);
    await expect(host.scripts?.check?.('bad')).resolves.toEqual({
      ok: true,
      value: [{ message: 'Bad', line: 1 }],
    });
  });

  it('DOCE-HOST-1.11 DOCE-HOST-3.9 records and gives the inputs key of a script', async () => {
    const host = createMemoryHost({
      scripts: () => [],
      scriptInputsKey: ({ blockId, source }) => `${blockId}:${source}`,
    });
    const request = { blockId: 'b', source: 'count', document: CONTENT };
    await expect(host.scripts?.inputsKey?.(request)).resolves.toEqual({
      ok: true,
      value: 'b:count',
    });
    await expect(host.scripts?.run({ ...request, purpose: 'run' })).resolves.toEqual({
      ok: true,
      value: { content: [], provenance: { inputs: 'b:count' } },
    });
  });
});

describe('createMemoryHost session parts', () => {
  it('DOCE-HOST-1.16 tells subscribers of saves, version changes and capabilities', async () => {
    const host = createMemoryHost({ documents: [{ id: 'a', content: CONTENT }] });
    const saves: string[] = [];
    const versionChanges: number[] = [];
    const capabilities: boolean[] = [];
    const stop = host.documents.subscribe?.('a', (state) => saves.push(state.revision));
    host.versions?.subscribe?.('a', () => versionChanges.push(1));
    host.permissions.subscribe?.('a', (next) => capabilities.push(next.edit));
    await host.documents.save('a', { content: CONTENT, baseRevision: 'rev-1' });
    stop?.();
    await host.documents.save('a', { content: CONTENT, baseRevision: 'rev-2' });
    expect(saves).toEqual(['rev-2']);
    expect(versionChanges).toHaveLength(2);
    host.memory.setCapabilities(READ_ONLY_CAPABILITIES);
    expect(capabilities).toEqual([false]);
    await expect(host.permissions.capabilities('a')).resolves.toEqual({
      ok: true,
      value: READ_ONLY_CAPABILITIES,
    });
  });

  it('DOCE-HOST-1.17 refuses a stale save with the stored document', async () => {
    const host = createMemoryHost({ documents: [{ id: 'a', content: CONTENT }] });
    await host.documents.save('a', { content: CONTENT, baseRevision: 'rev-1' });
    const stale = await host.documents.save('a', { content: CONTENT, baseRevision: 'rev-1' });
    expect(stale).toEqual({
      ok: false,
      error: {
        kind: 'conflict',
        current: { id: 'a', revision: 'rev-2', sequence: 2, content: CONTENT },
      },
    });
  });

  it('DOCE-HOST-1.18 names, renames and restores versions', async () => {
    const host = createMemoryHost({ documents: [{ id: 'a', content: CONTENT }] });
    const versions = host.versions;
    if (!versions?.create || !versions.rename || !versions.restore) throw new Error('No versions.');
    const changed: DocumentFile = { formatVersion: 1, sections: [] };
    const named = await versions.create('a', { content: changed, label: 'Draft' });
    expect(named).toMatchObject({ ok: true, value: { revision: 'rev-2', label: 'Draft' } });
    await expect(versions.rename('a', 'rev-2', 'Final')).resolves.toMatchObject({
      value: { label: 'Final' },
    });
    await expect(versions.restore('a', 'rev-1')).resolves.toEqual({
      ok: true,
      value: { revision: 'rev-3', sequence: 3 },
    });
    // Naming the content the document holds names its latest saved state.
    await expect(
      versions.create('a', { content: CONTENT, label: 'Restored' }),
    ).resolves.toMatchObject({ value: { revision: 'rev-3', label: 'Restored' } });
    const listed = await versions.list('a');
    expect(listed.ok && listed.value.map(({ label }) => label)).toEqual([
      'Restored',
      'Final',
      null,
    ]);
  });

  it('DOCE-HOST-1.19 keeps one draft per document and mode, as copies', async () => {
    const { drafts } = createMemoryHost();
    const draft = {
      mode: 'store' as const,
      content: CONTENT,
      baseRevision: 'rev-1',
      savedAt: '2026-01-01T00:00:00.000Z',
    };
    await drafts.put('a', draft);
    draft.baseRevision = 'changed';
    await expect(drafts.get('a', 'store')).resolves.toMatchObject({
      value: { baseRevision: 'rev-1' },
    });
    await expect(drafts.get('a', 'room')).resolves.toEqual({ ok: true, value: null });
    await drafts.clear('a', 'store');
    await expect(drafts.get('a', 'store')).resolves.toEqual({ ok: true, value: null });
  });

  it('DOCE-HOST-1.20 DOCE-HOST-3.10 tells lifecycle subscribers what the controls emit', () => {
    const host = createMemoryHost();
    const events: string[] = [];
    const stop = host.lifecycle.subscribe((event) => events.push(event));
    host.memory.emitLifecycle('hidden');
    stop();
    host.memory.emitLifecycle('leaving');
    expect(events).toEqual(['hidden']);
  });

  it('DOCE-HOST-3.10 delays store requests and fails the next ones as asked', async () => {
    vi.useFakeTimers();
    try {
      const host = createMemoryHost({ documents: [{ id: 'a', content: CONTENT }] });
      host.memory.setLatency(200);
      host.memory.failNext('documents.save', { kind: 'unavailable' });
      let done = false;
      const failed = host.documents
        .save('a', { content: CONTENT, baseRevision: 'rev-1' })
        .finally(() => {
          done = true;
        });
      await vi.advanceTimersByTimeAsync(150);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(50);
      await expect(failed).resolves.toEqual({ ok: false, error: { kind: 'unavailable' } });
      const saved = host.documents.save('a', { content: CONTENT, baseRevision: 'rev-1' });
      await vi.advanceTimersByTimeAsync(200);
      await expect(saved).resolves.toMatchObject({ ok: true });
    } finally {
      vi.useRealTimers();
    }
  });
});
