/**
 * Builds a row type's column list from an object with exactly one key per
 * column. `satisfies Record<keyof Row, true>` makes the compiler reject a
 * missing *or* an extra key, so the list can never drift from the type; the
 * database tests then compare the list with the live table.
 */
export function columnsOf<Row>(keys: { readonly [K in keyof Row]-?: true }): readonly (keyof Row &
  string)[] {
  return Object.freeze(Object.keys(keys)) as readonly (keyof Row & string)[];
}
