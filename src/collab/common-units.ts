// The units two runs share when they differ by too many edits for Myers' search, as when another
// writer deleted most of a long flow and kept a few words in it (DOCE-COLLAB-4.8): read from the
// table of longest common subsequences, whose size is the product of the two lengths, so a long run
// against a short one stays cheap.

// The most cells the table may hold.
const MAX_CELLS = 4_000_000;

/**
 * The units `a` and `b` share, as index pairs in increasing order, as many as any common
 * subsequence holds; null when the table would hold more than `MAX_CELLS` cells.
 */
export function tableMatches(
  a: readonly string[],
  b: readonly string[],
): [number, number][] | null {
  const columns = b.length + 1;
  if ((a.length + 1) * columns > MAX_CELLS) return null;
  // The length of the longest common subsequence of the two runs' ends from each pair of indexes.
  const table = new Uint32Array((a.length + 1) * columns);
  const at = (x: number, y: number): number => {
    const length = table[x * columns + y];
    if (length === undefined) throw new RangeError(`Cell ${x}, ${y} is out of the table.`);
    return length;
  };
  for (let x = a.length - 1; x >= 0; x -= 1)
    for (let y = b.length - 1; y >= 0; y -= 1)
      table[x * columns + y] =
        a[x] === b[y] ? at(x + 1, y + 1) + 1 : Math.max(at(x + 1, y), at(x, y + 1));
  const pairs: [number, number][] = [];
  let x = 0;
  let y = 0;
  while (x < a.length && y < b.length) {
    if (a[x] === b[y]) pairs.push([x++, y++]);
    else if (at(x + 1, y) >= at(x, y + 1)) x += 1;
    else y += 1;
  }
  return pairs;
}
