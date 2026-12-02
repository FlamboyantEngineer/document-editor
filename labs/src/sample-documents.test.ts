// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkStoredIds, type DocumentFile } from '../../src/model/index.js';
import { sampleId } from './sample-ids.js';
import { fixture, type Workload } from './spikes/pretext/fixtures.js';
import { reviewDocument, sectionsDocument } from './stress/scale-documents.js';
import { longDocument, paginationDocument, tablesDocument } from './stress/stress-documents.js';
import { VERSION_CASES } from './version-cases.js';

// The ids of another form, or repeated, in a sample; a sample may leave an element without one.
const wrongIds = (file: DocumentFile) =>
  checkStoredIds(file).filter((problem) => problem.problem !== 'missing');

const WORKLOADS: Workload[] = [
  'examples',
  'short',
  'medium',
  'long',
  'unsupported',
  'stress-fragments',
  'stress-text',
  'stress-distinct',
  'stress-lists',
  'stress-mixed',
  'stress-pagination',
];

describe('DOCE-LABS-1.8 sample documents with valid element ids', () => {
  it('DOCE-LABS-1.8 names a sample element by eight hexadecimal digits, the same for each name', () => {
    expect(sampleId('h1')).toMatch(/^[a-f0-9]{8}$/u);
    expect(sampleId('h1')).toBe(sampleId('h1'));
    const names = Array.from({ length: 5000 }, (_, index) => `workload-${String(index)}`);
    expect(new Set(names.map(sampleId)).size).toBe(names.length);
  });

  it('DOCE-LABS-1.8 gives both versions of every version case valid ids', () => {
    for (const [name, { older, newer }] of Object.entries(VERSION_CASES)) {
      expect({ name, older: wrongIds(older), newer: wrongIds(newer) }).toEqual({
        name,
        older: [],
        newer: [],
      });
    }
  });

  it('DOCE-LABS-1.8 gives every page-text workload and stress document valid ids', () => {
    for (const name of WORKLOADS)
      expect({ name, ids: wrongIds(fixture(name)) }).toEqual({ name, ids: [] });
    for (const file of [
      longDocument(2),
      tablesDocument(2),
      paginationDocument(),
      sectionsDocument(2, 40),
      reviewDocument(40, 4).file,
    ])
      expect(wrongIds(file)).toEqual([]);
  });
});
