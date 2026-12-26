import {
  type AttributeSpec,
  type Attrs,
  DOMSerializer,
  type MarkType,
  type Node,
  type NodeType,
  type ParseRule,
  type Schema,
} from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { expectJsonSnapshot } from '../../../test/json-snapshot.js';
import { expectPresent } from '../../../test/narrowing.js';
import {
  type Fields,
  isBoolean,
  isFunction,
  isMissing,
  isNumber,
  isString,
  type JsonValue,
} from '../../utils/value-guards.js';
import { createDocumentSchema, DOCUMENT_MARK_ORDER, DOCUMENT_NODE_ORDER } from '../index.js';

// The schema's fingerprint: everything about each type that decides how stored and pasted
// documents read and write. A change to it is a change to the stored contract (DOCE-FORMAT-7.1).

/** A parse rule as data: its fields, with functions reduced to whether they are present. */
function parseRuleFingerprint(rule: ParseRule): Fields {
  return Object.fromEntries(
    Object.entries(rule)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, isFunction(value) ? 'function' : value]),
  );
}

type AttrSpecs = Readonly<Record<string, AttributeSpec>> | undefined;

/** Each attribute's default (none when it is required) and the kinds of value it takes. */
function attrFingerprints(specs: AttrSpecs) {
  return Object.fromEntries(
    Object.entries(specs ?? {}).map(([name, attr]) => {
      const given = 'default' in attr ? { default: attr.default ?? null } : { required: true };
      if (attr.validate === undefined) return [name, given];
      return [name, { ...given, validate: isFunction(attr.validate) ? 'function' : attr.validate }];
    }),
  );
}

/** Whether a value is of a kind an attribute's `validate` string allows. */
function isValid<V>(attr: AttributeSpec, value: V): boolean {
  if (!isString(attr.validate)) return 'default' in attr || value !== undefined;
  return attr.validate.split('|').includes(kindOf(value));
}

// A value's kind as a `validate` string names it.
function kindOf<V>(value: V): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (isString(value)) return 'string';
  if (isNumber(value)) return 'number';
  if (isBoolean(value)) return 'boolean';
  return isFunction(value) ? 'function' : 'object';
}

/**
 * Samples for attributes whose kind a generic sample does not meet: a cell's alignments and a
 * figure's or an image's size are written only as values of their kind.
 */
const SAMPLES: ReadonlyMap<string, JsonValue> = new Map<string, JsonValue>([
  ['colwidth', [120]],
  ['textAlign', 'center'],
  ['verticalAlign', 'top'],
  ['width', 320],
  ['height', 200],
  ['templateImageWidth', 160],
  ['templateImageHeight', 96],
]);

/** A value unlike an attribute's default, of a kind it takes, so its markup shows where it goes. */
function sampleValue(name: string, attr: AttributeSpec): JsonValue {
  const sample = SAMPLES.get(name);
  if (sample !== undefined) return sample;
  const kinds = isString(attr.validate) ? attr.validate.split('|') : [];
  const fallback: unknown = attr.default;
  if (isBoolean(fallback) || (isMissing(fallback) && kinds.includes('boolean'))) return !fallback;
  if (isNumber(fallback)) return fallback + 2;
  if (isMissing(fallback) && kinds.includes('number')) return 2;
  if (Array.isArray(fallback) && fallback.every(isNumber)) return [...fallback, 2];
  return `sample-${name}`;
}

/** Every attribute at its default, or at a sample value where the default is not valid. */
function defaultAttrs(specs: AttrSpecs): Attrs {
  return Object.fromEntries(
    Object.entries(specs ?? {}).map(([name, attr]) => [
      name,
      isValid(attr, attr.default) ? attr.default : sampleValue(name, attr),
    ]),
  );
}

/** Every attribute set away from its default. */
function filledAttrs(specs: AttrSpecs): Attrs {
  return Object.fromEntries(
    Object.entries(specs ?? {}).map(([name, attr]) => [name, sampleValue(name, attr)]),
  );
}

function render(spec: Parameters<typeof DOMSerializer.renderSpec>[1]): string {
  const container = document.createElement('div');
  container.append(DOMSerializer.renderSpec(document, spec).dom);
  return container.innerHTML;
}

function nodeMarkup(type: NodeType, attrs: Attrs): string | null {
  if (!type.spec.toDOM) return null;
  const node: Node = type.createAndFill(attrs) ?? type.create(attrs);
  return render(type.spec.toDOM(node));
}

function markMarkup(type: MarkType, attrs: Attrs): string | null {
  if (!type.spec.toDOM) return null;
  return render(type.spec.toDOM(type.create(attrs), true));
}

const NODE_FLAGS = [
  'inline',
  'atom',
  'code',
  'defining',
  'definingAsContext',
  'definingForContent',
  'isolating',
  'selectable',
  'draggable',
  'whitespace',
  'leafText',
] as const;

function nodeFingerprint(type: NodeType, ordinal: number) {
  const { spec } = type;
  return {
    name: type.name,
    ordinal,
    group: spec.group ?? null,
    content: spec.content ?? null,
    marks: spec.marks ?? null,
    flags: Object.fromEntries(
      NODE_FLAGS.flatMap((flag) =>
        spec[flag] === undefined ? [] : [[flag, isFunction(spec[flag]) ? 'function' : spec[flag]]],
      ),
    ),
    attrs: attrFingerprints(spec.attrs),
    parseDOM: (spec.parseDOM ?? []).map(parseRuleFingerprint),
    toDOM: {
      defaults: nodeMarkup(type, defaultAttrs(spec.attrs)),
      filled: nodeMarkup(type, filledAttrs(spec.attrs)),
    },
  };
}

function markFingerprint(type: MarkType, ordinal: number) {
  const { spec } = type;
  return {
    name: type.name,
    ordinal,
    inclusive: spec.inclusive ?? null,
    excludes: spec.excludes ?? null,
    group: spec.group ?? null,
    spanning: spec.spanning ?? null,
    attrs: attrFingerprints(spec.attrs),
    parseDOM: (spec.parseDOM ?? []).map(parseRuleFingerprint),
    toDOM: {
      defaults: markMarkup(type, defaultAttrs(spec.attrs)),
      filled: markMarkup(type, filledAttrs(spec.attrs)),
    },
  };
}

function schemaFingerprint(schema: Schema) {
  return {
    topNode: schema.topNodeType.name,
    nodes: Object.values(schema.nodes).map((type, index) => nodeFingerprint(type, index)),
    marks: Object.values(schema.marks).map((type, index) => markFingerprint(type, index)),
  };
}

describe('schema fingerprint', () => {
  it('DOCE-FORMAT-7.1 DOCE-EMBEDS-1.1 matches the committed fingerprint of the document schema', async () => {
    await expectJsonSnapshot(
      schemaFingerprint(documentSchema),
      './schema-fingerprint.snapshot.json',
    );
  });

  it('DOCE-FORMAT-7.1 fingerprints every built-in type in its documented order', () => {
    const { nodes, marks } = schemaFingerprint(documentSchema);
    expect(nodes.map(({ name }) => name)).toEqual(
      Object.entries(DOCUMENT_NODE_ORDER)
        .sort(([, a], [, b]) => a - b)
        .map(([name]) => name),
    );
    expect(marks.map(({ name }) => name)).toEqual(Object.keys(DOCUMENT_MARK_ORDER));
  });

  it('DOCE-FORMAT-7.1 changes when an attribute default, a parse tag or the markup changes', () => {
    const base = schemaFingerprint(documentSchema);
    const refined = (refine: (spec: Fields) => Fields) =>
      schemaFingerprint(
        createDocumentSchema({
          extensions: [
            {
              name: 'drift',
              refineNode: (name, spec) => (name === 'heading' ? refine(spec) : spec),
            },
          ],
        }),
      );
    const defaults = refined((spec) => ({
      ...spec,
      attrs: { ...expectPresent(spec.attrs), level: { default: 3 } },
    }));
    const tags = refined((spec) => ({ ...spec, parseDOM: [{ tag: 'h7' }] }));
    const markup = refined((spec) => ({ ...spec, toDOM: () => ['h6', 0] }));
    for (const drifted of [defaults, tags, markup]) expect(drifted).not.toEqual(base);
  });
});
