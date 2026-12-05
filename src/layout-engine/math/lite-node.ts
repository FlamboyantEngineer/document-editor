// The nodes MathJax's lite adaptor converts markup to, checked as they come back from it.

import { type Fields, isFields, isString } from '../../utils/value-guards.js';

/** The subset of MathJax's lite adaptor's nodes the drawing is read from. */
export interface LiteNode {
  readonly kind: string;
  readonly value?: string;
  readonly attributes?: Fields;
  readonly children?: readonly LiteNode[];
}

const isLiteNode = <V>(value: V): value is V & LiteNode => isFields(value) && isString(value.kind);

/** The node MathJax converted markup to; throws for anything else. */
export function liteNodeOf<V>(value: V): LiteNode {
  if (!isLiteNode(value)) throw new Error('MathJax converted the markup to no node.');
  return value;
}
