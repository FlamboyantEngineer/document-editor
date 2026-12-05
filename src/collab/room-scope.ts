import { Doc, type Type } from '@y/y';

/** Independent document fields sharing one room and transport. */
export interface RoomScope {
  readonly key?: string | undefined;
  readonly content: Type;
  readonly meta: Type;
  readonly comments: Type;
  /** Awareness field reserved for this document's presence. */
  readonly presence: string;
}

const rootName = (kind: string, key?: string) =>
  key === undefined ? kind : `field:${JSON.stringify(key)}:${kind}`;

/** Resolves a document's shared handles; omitting a key keeps the whole-document format. */
export function createRoomScope(doc: Doc, key?: string): RoomScope {
  if (key === '') throw new Error('A field key must not be empty.');
  return {
    key,
    content: doc.get(rootName('content', key)),
    meta: doc.get(rootName('meta', key)),
    comments: doc.get(rootName('comments', key)),
    presence: key === undefined ? '' : rootName('presence', key),
  };
}

function nameOf(type: Type, expected: string): string {
  if (!(type.doc instanceof Doc))
    throw new Error('A field handle must be attached to a shared document.');
  if (type.doc.share.get(expected) === type) return expected;
  // A host can provide top-level handles with names of its own.
  for (const [name, shared] of type.doc.share) if (shared === type) return name;
  throw new Error('Field handles must be top-level shared types.');
}

/** Resolves the same field in a cloned or restored room. */
export function resolveRoomScope(doc: Doc, scope?: RoomScope): RoomScope {
  if (!scope) return createRoomScope(doc);
  const types = [scope.content, scope.meta, scope.comments];
  if (types.some((type) => type.doc !== scope.content.doc))
    throw new Error('All field handles must belong to the same shared document.');
  if (new Set(types).size !== 3) throw new Error('Field namespaces must be distinct.');
  const content = nameOf(scope.content, rootName('content', scope.key));
  const meta = nameOf(scope.meta, rootName('meta', scope.key));
  const comments = nameOf(scope.comments, rootName('comments', scope.key));
  if (scope.content.doc === doc) return scope;
  return {
    key: scope.key,
    content: doc.get(content),
    meta: doc.get(meta),
    comments: doc.get(comments),
    presence: scope.presence,
  };
}
