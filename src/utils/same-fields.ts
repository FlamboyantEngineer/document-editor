// Whether two objects hold the same values, each compared with `Object.is`: the comparison a part
// reading a few values from the editor (`useEditorPart`) draws again by.

export function sameFields<T extends object>(a: T, b: T): boolean {
  let count = 0;
  for (const key in a) {
    if (!Object.hasOwn(a, key)) continue;
    if (!Object.hasOwn(b, key) || !Object.is(a[key], b[key])) return false;
    count += 1;
  }
  return count === Object.keys(b).length;
}
