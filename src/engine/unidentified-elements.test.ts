// hasUnidentifiedElements tells what withElementIds would do, without making its document
// (DOCE-SESSION-2.1).
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readRegressionDocument } from '../../test/stored-fixtures.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { stringOrNull } from './attr-values.js';
import { forEachStoredElement, withElementIds } from './element-ids.js';
import { hasUnidentifiedElements } from './unidentified-elements.js';

const schema = createDocumentSchema();
const names = readdirSync(join(import.meta.dirname, '../../test/fixtures/documents'))
  .filter((name) => name.endsWith('.json'))
  .map((name) => name.slice(0, -'.json'.length));

// The positions of the document's stored elements.
function identifiedPositions(doc: ProseMirrorNode): number[] {
  const positions: number[] = [];
  forEachStoredElement(doc, (_node, pos) => positions.push(pos));
  return positions;
}

// The document with one element's id set to `id`.
const withId = (doc: ProseMirrorNode, pos: number, id: string | null) =>
  new Transform(doc).setNodeAttribute(pos, 'dataId', id).doc;

describe('hasUnidentifiedElements', () => {
  it.each(names)('DOCE-SESSION-2.1 agrees with withElementIds on %s and its broken ids', (name) => {
    const { doc } = readDocumentFile(readRegressionDocument(name), schema, { unknown: 'keep' });
    const repaired = withElementIds(doc);
    expect(hasUnidentifiedElements(doc)).toBe(repaired !== doc);
    expect(hasUnidentifiedElements(repaired)).toBe(false);
    const positions = identifiedPositions(repaired);
    const first = positions[0];
    const last = positions.at(-1);
    if (first === undefined || last === undefined) return;
    for (const pos of [first, last]) {
      expect(hasUnidentifiedElements(withId(repaired, pos, null))).toBe(true);
      expect(hasUnidentifiedElements(withId(repaired, pos, 'not an id'))).toBe(true);
    }
    const copied = withId(repaired, last, stringOrNull(repaired.nodeAt(first)?.attrs.dataId));
    expect(hasUnidentifiedElements(copied)).toBe(first !== last);
  });
});
