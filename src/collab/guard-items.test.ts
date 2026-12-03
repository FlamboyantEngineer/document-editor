import * as Y from '@y/y';
import { expect, it } from 'vitest';
import { indexItems } from './guard-items.js';

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

// A root type and a nested one, each with live, deleted and embedded items from two writers.
function sharedTypes() {
  const ada = new Y.Doc();
  ada.clientID = 1;
  const grace = new Y.Doc();
  grace.clientID = 2;
  const root = ada.get('content');
  root.insert(0, 'Hello world');
  root.insert(5, [new Y.Type('¶')]);
  Y.applyUpdate(grace, Y.encodeStateAsUpdate(ada));
  grace.get('content').insert(3, 'XY');
  root.delete(0, 2);
  Y.applyUpdate(ada, Y.encodeStateAsUpdate(grace));
  root.delete(root.length - 1, 1);
  const nested = new Y.Type('cell');
  root.insert(4, [nested]);
  nested.insert(0, 'Cell text');
  nested.delete(2, 3);
  return { doc: ada, types: [root, nested] };
}

it('DOCE-COLLAB-6.10 DOCE-COLLAB-7.2 names every index of a long shared type as the Yjs helpers do', () => {
  const { doc, types } = sharedTypes();
  for (const type of types) {
    const items = indexItems(type);
    for (let index = 0; index <= type.length; index += 1) {
      for (const assoc of [0, -1]) {
        const expected = Y.relativePositionToJSON(
          Y.createRelativePositionFromTypeIndex(type, index, assoc),
        );
        const relative = items.toRelativeJSON(index, assoc);
        expect(plain(relative)).toEqual(plain(expected));
        const absolute = Y.createAbsolutePositionFromRelativePosition(
          Y.createRelativePositionFromJSON(relative),
          doc,
        );
        const id = (relative as { item?: { client: number; clock: number } }).item;
        if (!id) continue;
        const item = doc.store.getItem(Y.createID(id.client, id.clock)) as Y.Item;
        expect(items.indexOf(item, id.clock - item.id.clock, assoc)).toBe(absolute?.index);
      }
    }
    // A deleted item names the place it held.
    for (let item = type._start; item !== null; item = item.right) {
      if (!item.deleted) continue;
      for (const assoc of [0, -1]) {
        const absolute = Y.createAbsolutePositionFromRelativePosition(
          Y.createRelativePositionFromJSON({ ...typeOf(type), item: item.id, assoc }),
          doc,
        );
        expect(items.indexOf(item, 0, assoc)).toBe(absolute?.index);
      }
    }
  }
  doc.destroy();
});

function typeOf(type: Y.Type) {
  return type._item ? { type: type._item.id } : { tname: Y.findRootTypeKey(type) };
}
