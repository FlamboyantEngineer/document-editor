// The keys of a table the editor declares, such as its toolbar groups, as the table's own keys.

/** The own keys of `table`, in order, each typed as one of its keys. */
export function keysOf<Table extends { readonly [key: string]: Value }, Value>(
  table: Table,
): Extract<keyof Table, string>[] {
  return Object.keys(table).filter((key): key is Extract<keyof Table, string> =>
    Object.hasOwn(table, key),
  );
}
