// @vitest-environment node
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocumentFixture, readTemplateFixture } from '../../test/stored-file-fixtures.js';
import { createDocumentSchema, resolveTemplateFile } from '../model/index.js';
import {
  type Fields,
  isBoolean,
  isFields,
  isJsonValue,
  isNumber,
  isString,
} from '../utils/value-guards.js';
import { applyStoredEdits, describeDocument } from './automation.js';
import { AUTOMATION_SCHEMAS } from './automation-schemas.js';

// The JSON Schema keywords the schemas use, and the checks below make of them. A schema using any
// other keyword fails the first test, so no keyword goes unchecked.
type Schema = Fields;

const ANNOTATIONS = new Set(['$schema', 'title', 'description', '$defs']);

const TYPES = new Map<string, <V>(value: V) => boolean>([
  ['object', (value) => isFields(value)],
  ['array', (value) => Array.isArray(value)],
  ['string', (value) => isString(value)],
  ['integer', (value) => Number.isInteger(value)],
  ['boolean', (value) => isBoolean(value)],
  ['null', (value) => value === null],
]);
const isObjectValue = <V>(value: V) => isFields(value);

type Check = <V, K>(value: V, keyword: K, schema: Schema, root: Schema) => boolean;

const asSchemas = <V>(value: V): Schema[] => (Array.isArray(value) ? value.filter(isFields) : []);
const asRecord = <V>(value: V): Fields => (isFields(value) ? value : {});

const KEYWORDS = new Map<string, Check>([
  [
    'type',
    (value, type) =>
      (Array.isArray(type) ? type : [type]).some(
        (name) => isString(name) && TYPES.get(name)?.(value) === true,
      ),
  ],
  ['const', (value, constant) => Object.is(value, constant)],
  ['enum', (value, values) => Array.isArray(values) && values.includes(value)],
  ['minimum', (value, minimum) => !isNumber(value) || value >= Number(minimum)],
  ['minItems', (value, min) => !Array.isArray(value) || value.length >= Number(min)],
  [
    'required',
    (value, names) =>
      !isObjectValue(value) ||
      (Array.isArray(names) && names.every((name) => isString(name) && name in asRecord(value))),
  ],
  [
    'properties',
    (value, properties, _, root) =>
      !isObjectValue(value) ||
      Object.entries(asRecord(value)).every(
        ([name, each]) =>
          !(name in asRecord(properties)) ||
          valid(each, asRecord(asRecord(properties)[name]), root),
      ),
  ],
  [
    'additionalProperties',
    (value, allowed, schema) =>
      allowed !== false ||
      !isObjectValue(value) ||
      Object.keys(asRecord(value)).every((name) => name in asRecord(schema.properties ?? {})),
  ],
  [
    'items',
    (value, items, _, root) =>
      !Array.isArray(value) || value.every((each) => valid(each, asRecord(items), root)),
  ],
  [
    'oneOf',
    (value, schemas, _, root) =>
      asSchemas(schemas).filter((each) => valid(value, each, root)).length === 1,
  ],
  [
    'anyOf',
    (value, schemas, _, root) => asSchemas(schemas).some((each) => valid(value, each, root)),
  ],
  [
    '$ref',
    (value, ref, _, root) => {
      const name = String(ref).replace('#/$defs/', '');
      return valid(value, asRecord(asRecord(root.$defs)[name]), root);
    },
  ],
]);

function valid<V>(value: V, schema: Schema, root: Schema = schema): boolean {
  return Object.entries(schema).every(
    ([keyword, argument]) =>
      ANNOTATIONS.has(keyword) || KEYWORDS.get(keyword)?.(value, argument, schema, root) === true,
  );
}

// Every keyword a schema uses, at any depth.
function keywords(schema: Schema, found = new Set<string>()): Set<string> {
  for (const [keyword, argument] of Object.entries(schema)) {
    found.add(keyword);
    const nested =
      keyword === 'properties' || keyword === '$defs'
        ? Object.values(asRecord(argument))
        : keyword === 'items'
          ? [argument]
          : keyword === 'oneOf' || keyword === 'anyOf'
            ? asSchemas(argument)
            : [];
    for (const each of nested) keywords(asRecord(each), found);
  }
  return found;
}

const schema = createDocumentSchema();
const FIXTURES = 'test/fixtures/documents';
const documentFixture = (name: string) => readDocumentFixture(join(FIXTURES, `${name}.json`));
const templateFixture = (id: string) => readTemplateFixture(join(FIXTURES, `templates/${id}.json`));
const documents = readdirSync(FIXTURES)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length));

const { applyEdits, documentDescription, editError } = AUTOMATION_SCHEMAS;

const SAMPLE_EDITS = [
  { op: 'insertText', at: { elementId: 'a1a1a1a1', from: 4 }, text: 'fault ' },
  { op: 'replaceText', at: { elementId: 'a1a1a1a1', from: 0, to: 3, expect: 'The' }, text: 'A' },
  { op: 'deleteText', at: { elementId: 'a1a1a1a1' } },
  { op: 'comment', at: { elementId: 'a1a1a1a1' }, text: 'Check this' },
  {
    op: 'insertBlocks',
    after: 'a1a1a1a1',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Bold', marks: [{ type: 'strong' }] }],
      },
    ],
  },
  { op: 'replaceBlock', elementId: 'a1a1a1a1', content: [{ type: 'horizontal_rule' }] },
  { op: 'deleteBlock', elementId: 'a1a1a1a1' },
  { op: 'setAttrs', elementId: 'a1a1a1a1', attrs: { level: 2 } },
];

describe('automation schemas', () => {
  it('DOCE-AUTOMATION-4.5 uses only the keywords the samples are checked with', () => {
    const known = new Set([...ANNOTATIONS, ...KEYWORDS.keys()]);
    for (const each of Object.values(AUTOMATION_SCHEMAS)) {
      expect([...keywords(each)].filter((keyword) => !known.has(keyword))).toEqual([]);
    }
  });

  it('DOCE-AUTOMATION-4.5 accepts every kind of edit and refuses malformed ones', () => {
    expect(valid({ revision: 'r1', mode: 'suggest', edits: SAMPLE_EDITS }, applyEdits)).toBe(true);
    for (const edit of SAMPLE_EDITS)
      expect(valid({ edits: [edit] }, applyEdits), edit.op).toBe(true);
    const malformed = [
      {},
      { edits: [] },
      { edits: [{ op: 'insertText', at: { elementId: 'a1a1a1a1' } }] },
      { edits: [{ op: 'insertText', at: { from: 1 }, text: 'x' }] },
      { edits: [{ op: 'insertText', at: { elementId: 'a1a1a1a1', from: -1 }, text: 'x' }] },
      { edits: [{ op: 'insertBlocks', content: [{ type: 'paragraph' }] }] },
      { edits: [{ op: 'replaceBlock', elementId: 'a1a1a1a1', content: [{ text: 'x' }] }] },
      { edits: [{ op: 'move', elementId: 'a1a1a1a1' }] },
      { edits: [{ op: 'deleteBlock', elementId: 'a1a1a1a1', extra: true }] },
      { mode: 'force', edits: [SAMPLE_EDITS[0]] },
    ];
    for (const sample of malformed)
      expect(valid(sample, applyEdits), JSON.stringify(sample)).toBe(false);
  });

  it.each(documents)('DOCE-AUTOMATION-4.5 describes %s as the description schema says', (name) => {
    const content = documentFixture(name);
    const template = resolveTemplateFile(templateFixture(`${content.template?.id}`), {
      loadTemplate: (id) => templateFixture(id),
    });
    const description = describeDocument({ content, revision: 'r1' }, { schema, template });
    expect(isJsonValue(description)).toBe(true);
    expect(valid(description, documentDescription)).toBe(true);
  });

  it('DOCE-AUTOMATION-4.5 gives refusals as the error schema says', () => {
    const content = documentFixture('minimal-paragraph');
    const options = {
      schema,
      revision: 'r1',
      actor: { id: 'agent-1', kind: 'agent' as const },
      mode: 'direct' as const,
    };
    const errors = [
      applyStoredEdits({ content, revision: 'r2' }, [], options),
      applyStoredEdits(
        { content, revision: 'r1' },
        [{ op: 'deleteBlock', elementId: 'gone' }],
        options,
      ),
    ].map((result) => (result.ok ? null : result.error));
    expect(errors.map((error) => error?.kind)).toEqual(['conflict', 'not-found']);
    for (const error of errors) expect(valid(error, editError)).toBe(true);
    expect(valid({ kind: 'conflict', index: 0, message: 'x' }, editError)).toBe(false);
  });
});
