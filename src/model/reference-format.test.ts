import { describe, expect, it } from 'vitest';
import {
  findReferenceFormatError,
  formatReference,
  getReferenceBaseline,
  listReferenceFormatKeys,
  readReferenceBaseline,
  type ReferenceBaseline,
} from './index.js';
import { normalizeStructuredRevision, referenceFormatKeyForMark } from './reference-format.js';

const TARGET = {
  id: 'f3',
  kind: 'figure',
  stable: true,
  numbering: '3',
  title: 'Flow',
  label: 'Fig 3',
};

const BASELINE: ReferenceBaseline = {
  version: 1,
  documentId: 'd2',
  numbering: 'DOC-2',
  title: 'Design',
  revision: { majorRevision: 'B', minorRevision: null },
  revisionLabel: 'Rev B',
  target: TARGET,
  defaultLabel: 'DOC-2 Design',
};

const mark = (refType: string, referenceBaseline: ReferenceBaseline | null) => ({
  refType,
  referenceBaseline,
});

describe('reference formats', () => {
  it('DOCE-SCHEMA-4.1 lists the internal keys and each external type with its target kinds', () => {
    const keys = listReferenceFormatKeys(['catalogue']);
    expect(keys.slice(0, 5)).toEqual([
      'internal-heading',
      'internal-figure',
      'internal-table',
      'internal-codeblock',
      'internal-equation',
    ]);
    expect(keys).toContain('external-document-table');
    expect(keys).toContain('catalogue');
    expect(keys).toContain('catalogue-equation');
    expect(keys).toHaveLength(17);
  });

  it('DOCE-SCHEMA-4.1 refines an external reference by its target and falls back to its type', () => {
    const keys = new Set(listReferenceFormatKeys());
    expect(referenceFormatKeyForMark(mark('external-document', BASELINE), keys)).toBe(
      'external-document-figure',
    );
    const odd = { ...BASELINE, target: { ...TARGET, kind: 'poster' } };
    expect(referenceFormatKeyForMark(mark('external-document', odd), keys)).toBe(
      'external-document',
    );
    expect(referenceFormatKeyForMark(mark('internal-table', BASELINE), keys)).toBe(
      'internal-table',
    );
    expect(referenceFormatKeyForMark(mark('', null), keys)).toBe('internal-heading');
    expect(referenceFormatKeyForMark(mark('unknown', null), keys)).toBeNull();
  });

  it('DOCE-SCHEMA-4.2 reads recorded citation data and rejects anything malformed', () => {
    expect(readReferenceBaseline(JSON.stringify(BASELINE))).toEqual(BASELINE);
    expect(readReferenceBaseline({ ...BASELINE, version: 2 })).toBeNull();
    expect(readReferenceBaseline({ ...BASELINE, target: { id: 'x' } })).toBeNull();
    expect(readReferenceBaseline('{not json')).toBeNull();
    expect(getReferenceBaseline({ attrs: { referenceBaseline: { ...BASELINE } } })).toEqual(
      BASELINE,
    );
    expect(getReferenceBaseline({ attrs: { referenceBaseline: 3 } })).toBeNull();
    expect(normalizeStructuredRevision({ majorRevision: ' C ', minorRevision: '' })).toEqual({
      majorRevision: 'C',
      minorRevision: null,
    });
    expect(normalizeStructuredRevision({ minorRevision: '1' })).toBeNull();
  });

  it('DOCE-SCHEMA-4.2 rejects malformed optional citation data', () => {
    for (const invalid of [
      { bibliographyLabel: 12 },
      { revisionId: false },
      { revisionRootId: [] },
      { target: false },
    ]) {
      expect(readReferenceBaseline({ ...BASELINE, ...invalid })).toBeNull();
    }
  });

  it('DOCE-SCHEMA-4.3 uses the fallback for an unconfigured host reference type', () => {
    const refType = 'toString';
    expect(listReferenceFormatKeys([refType])).toContain(refType);
    expect(formatReference({ refType, baseline: BASELINE, formats: {}, wholeDocument: true })).toBe(
      BASELINE.defaultLabel,
    );
  });

  it('DOCE-SCHEMA-4.3 formats a reference from its template tokens, as text', () => {
    const formats = {
      'external-document-figure': '{{ref.title}} in {{doc.numbering}} {{ref.revision}}',
    };
    expect(formatReference({ refType: 'external-document', baseline: BASELINE, formats })).toBe(
      'Flow in DOC-2',
    );
    expect(
      formatReference({
        refType: 'external-document',
        baseline: BASELINE,
        formats,
        includeRevision: true,
      }),
    ).toBe('Flow in DOC-2 Rev B');
    expect(
      formatReference({
        refType: 'external-document',
        baseline: BASELINE,
        formats: { 'external-document': '<b>{{doc.title}}</b>' },
        wholeDocument: true,
      }),
    ).toBe('<b>Design</b>');
  });

  it('DOCE-SCHEMA-4.3 falls back to the default label when a format is missing or invalid', () => {
    expect(findReferenceFormatError('{{ref.title}}')).toBeNull();
    expect(findReferenceFormatError('{{ref.owner}}')).toMatch(/Use only/);
    expect(findReferenceFormatError('x'.repeat(2001))).toMatch(/2,000/);
    const invalid = { 'external-document-figure': '{{ref.owner}}' };
    expect(
      formatReference({ refType: 'external-document', baseline: BASELINE, formats: invalid }),
    ).toBe('DOC-2 Design');
    expect(
      formatReference({ refType: 'external-document', baseline: BASELINE, fallback: 'See DOC-2' }),
    ).toBe('See DOC-2');
  });
});
