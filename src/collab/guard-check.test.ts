// A guard checks each reading against the schema where a change made new nodes (DOCE-COLLAB-7.2):
// a node a change leaves alone stays valid, and every node whose content changed is new, so a node
// left behind by what changed around it is checked through its new parent.
import { type Attrs, Node, type NodeType } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { checkReading } from './guard-check.js';

function nodeType(name: string): NodeType {
  const type = schema.nodes[name];
  if (!type) throw new Error(`No ${name} node in the schema.`);
  return type;
}

const paragraph = (text: string): Node => nodeType('paragraph').create(null, schema.text(text));
const cell = (text: string): Node => nodeType('table_cell').create(null, paragraph(text));
const row = (...texts: string[]): Node => nodeType('table_row').create(null, texts.map(cell));

// A copy of a node with other attributes, built with ProseMirror's own constructor, which checks
// nothing, so it holds what the schema would refuse.
function builtPast(node: Node, attrs: Attrs): Node {
  const built: unknown = Reflect.construct(Node, [node.type, attrs, node.content, node.marks]);
  return expectInstance(built, Node);
}

describe('the guard’s check of a reading', () => {
  it('DOCE-COLLAB-7.2 takes a reading that keeps nodes it found valid before', () => {
    const [first, second] = [nodeType('list_item'), nodeType('list_item')].map((type, index) =>
      type.create(null, paragraph(`Item ${String(index + 1)}`)),
    );
    const list = nodeType('bullet_list').create(null, [
      expectPresent(first),
      expectPresent(second),
    ]);
    expect(() => checkReading(list)).not.toThrow();
    // The second item, left alone, in a list the change made new.
    expect(() =>
      checkReading(nodeType('bullet_list').create(null, [expectPresent(second)])),
    ).not.toThrow();
  });

  it('DOCE-COLLAB-7.2 refuses a list whose items all went, though each item was valid', () => {
    const item = nodeType('list_item').create(null, paragraph('Only item'));
    checkReading(nodeType('bullet_list').create(null, [item]));
    expect(() => checkReading(nodeType('bullet_list').create(null, []))).toThrow(RangeError);
  });

  it('DOCE-COLLAB-7.2 refuses a table’s caption holder that lost its table', () => {
    const caption = nodeType('table_caption').create(null, schema.text('Results'));
    const table = nodeType('table').create(null, [row('A', 'B'), row('C', 'D')]);
    const figure = nodeType('table_figure');
    checkReading(figure.create(null, [caption, table]));
    expect(() => checkReading(figure.create(null, [caption]))).toThrow(RangeError);
  });

  it('DOCE-COLLAB-7.2 refuses a table left with no rows, and takes one left with fewer', () => {
    const [kept, gone] = [row('A', 'B'), row('C', 'D')];
    const table = nodeType('table');
    checkReading(table.create(null, [kept, gone]));
    expect(() => checkReading(table.create(null, [kept]))).not.toThrow();
    expect(() => checkReading(table.create(null, []))).toThrow(RangeError);
  });

  it('DOCE-COLLAB-7.2 refuses a mark a new node’s content may not carry', () => {
    const strong = schema.marks['strong']?.create();
    if (!strong) throw new Error('No strong mark in the schema.');
    const code = nodeType('code_block').create(null, schema.text('let a = 1;', [strong]));
    expect(() => checkReading(code)).toThrow(RangeError);
  });

  it('DOCE-COLLAB-7.2 refuses a node with an attribute its type does not define', () => {
    const plain = paragraph('Plain text');
    checkReading(plain);
    // Built past the schema, as no change the replay reads makes it.
    const odd = builtPast(plain, { ...plain.attrs, unknown: 'x' });
    expect(() => checkReading(odd)).toThrow(RangeError);
    expect(() => odd.check()).toThrow(RangeError);
  });

  it('DOCE-COLLAB-7.2 refuses a value an attribute’s validator refuses', () => {
    const item = nodeType('list_item').create(null, paragraph('Checked item'));
    checkReading(item);
    // Built past the schema: creating the item runs the `checked` validator, which refuses it.
    const odd = builtPast(item, { ...item.attrs, checked: 'yes' });
    expect(() => checkReading(nodeType('bullet_list').create(null, odd))).toThrow(
      /for attribute checked/,
    );
  });
});
