// The blocks of the regression set the pages' text layout engine leaves to the DOM (DOCE-LABS-8.11):
// every stored document laid out by the engine block by block, as the pages lay it out, with the
// number of blocks it refuses and why. The counts are pinned: a change that refuses more fails, and
// so does one that refuses fewer, so the pull request that lowers a count writes the new one.

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFixture, readTemplateFixture } from '../../test/stored-file-fixtures.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  type DocumentFile,
  readDocumentFile,
  resolveTemplateFile,
  type TemplateFile,
} from '../model/index.js';
import { sectionScope } from '../model/pagination/document-pages.js';
import { isString } from '../utils/value-guards.js';
import { createPagesTextEngine } from './text-engine.js';

const SET = join(import.meta.dirname, '../../test/fixtures/documents');

const jsonFiles = (dir: string) =>
  readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => ({ name: file.slice(0, -'.json'.length), path: join(dir, file) }));

const TEMPLATES = new Map<string, TemplateFile>([
  [BASE_TEMPLATE_ID, BASE_TEMPLATE],
  ...jsonFiles(join(SET, 'templates')).map(({ path }) => {
    const template = readTemplateFixture(path);
    return [template.id, template] as const;
  }),
]);

// A stored document's template, resolved on the set's templates over the base template.
function templateOf(file: DocumentFile): TemplateFile {
  const pin = file.template;
  const id = (isString(pin) ? pin : pin?.id) ?? BASE_TEMPLATE_ID;
  const own = TEMPLATES.get(id) ?? BASE_TEMPLATE;
  return resolveTemplateFile(own, {
    loadTemplate: (each) => TEMPLATES.get(each) ?? null,
    baseTemplateId: BASE_TEMPLATE_ID,
  });
}

/** What the engine leaves to the DOM in a document: how many blocks, and how many for each reason. */
interface Refusals {
  readonly laid: number;
  readonly refused: number;
  readonly reasons: Readonly<Record<string, number>>;
}

// Lays a stored document out block by block, each page section's content blocks in its scope.
function refusalsOf(file: DocumentFile): Refusals {
  const template = templateOf(file);
  const { doc } = readDocumentFile(file, documentSchema);
  const engine = createPagesTextEngine({
    template,
  });
  engine.number(doc);
  doc.forEach((section) => {
    const scope = sectionScope(section);
    section.descendants((node) => {
      if (node.type.name !== 'page_content') return true;
      node.forEach((block) => engine.measureBlock(block, scope));
      return false;
    });
  });
  const { laid, refused, reasons } = engine.stats();
  engine.destroy();
  return {
    laid,
    refused,
    reasons: Object.fromEntries([...reasons].sort(([a], [b]) => a.localeCompare(b))),
  };
}

// The blocks each document leaves to the DOM today, and why, over the whole set (1148 laid): none,
// since template variables in the text are laid out too (DOCE-PAGINATION-11.13). A count may only
// go down, so a change that refuses a block fails.
const REFUSED_BY_DOCUMENT: Readonly<Record<string, number>> = {};

const REFUSED_BY_REASON: Readonly<Record<string, number>> = {};

beforeEach(() => {
  installFakeCanvas();
});

const counts = () =>
  jsonFiles(SET).map(({ name, path }) => ({ name, ...refusalsOf(readDocumentFixture(path)) }));

describe('the blocks the pages text layout engine leaves to the DOM', () => {
  it('DOCE-LABS-8.11 refuses no more and no fewer blocks of each document than pinned', () => {
    const all = counts();
    expect(all).toHaveLength(62);
    const refused = Object.fromEntries(
      all.filter(({ refused }) => refused > 0).map(({ name, refused }) => [name, refused]),
    );
    expect(refused).toEqual(REFUSED_BY_DOCUMENT);
    const reasons: Record<string, number> = {};
    for (const each of all)
      for (const [reason, count] of Object.entries(each.reasons))
        reasons[reason] = (reasons[reason] ?? 0) + count;
    expect(reasons).toEqual(REFUSED_BY_REASON);
  });
});
