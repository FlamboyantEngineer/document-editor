import type {
  LayoutBlock,
  LayoutRule,
  LayoutRules,
  SplitBlock,
  SplitContext,
} from './page-layout.js';
import { tableSource } from './table-split.js';

type Split = NonNullable<LayoutRule['split']>;

// Built-in splitters have their own finite domains, including table row ranges, linked code
// offsets and continuation placeholders whose node size need not decrease.
const builtIn = new WeakSet<Split>();

export function registerBuiltIn(rules: LayoutRules): LayoutRules {
  for (const { split } of Object.values(rules)) if (split) builtIn.add(split);
  return Object.freeze(rules);
}

function validGeometry(block: LayoutBlock) {
  return (
    block.height >= 0 && [block.height, block.marginTop, block.marginBottom].every(Number.isFinite)
  );
}

function units(block: LayoutBlock, rules: LayoutRules) {
  const measure = rules[block.node.type.name]?.splitUnits;
  const value = measure ? measure(block) : block.node.nodeSize;
  return Number.isSafeInteger(value) && value > 0 ? value : Number.NaN;
}

/** Check custom split results before they enter the queue, also when splitting nested children. */
export function checkedSplit(
  block: LayoutBlock,
  height: number,
  context: SplitContext,
): SplitBlock | null {
  const name = tableSource(block).node.type.name;
  const rule = Object.hasOwn(context.rules, name) ? context.rules[name] : undefined;
  const split = rule?.split;
  if (!split || rule?.size) return null;
  const parts = split(block, height, context);
  if (!parts || builtIn.has(split)) return parts;
  if (!validGeometry(parts.head) || !parts.tail.every(validGeometry)) {
    throw new RangeError(`Layout rule "${name}" returned invalid fragment geometry`);
  }
  const left = parts.tail.reduce((sum, part) => sum + units(part, context.rules), 0);
  if (!parts.tail.length || !(left < units(block, context.rules))) {
    throw new RangeError(
      `Layout rule "${name}" split made no progress. Return a smaller tail or define splitUnits.`,
    );
  }
  return parts;
}
