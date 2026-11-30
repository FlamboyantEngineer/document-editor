// Whether two objects hold the same values, each compared with `Object.is`: the comparison a part
// reading a few values from the editor (`useEditorPart`) draws again by.

export function sameFields<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[];
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]))
  );
}
