// Type predicates for the primitive shapes a value read from outside the editor may take: JSON,
// a DOM event's detail, a stored record, a host's answer. Readers and validators narrow through
// them, so each check states the type it proves.

/** Whether a value is a string. */
export const isString = (value: unknown): value is string => typeof value === 'string';

/** Whether a value is a number, `NaN` and the infinities included. */
export const isNumber = (value: unknown): value is number => typeof value === 'number';

/** Whether a value is `true` or `false`. */
export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

/** Whether a value can be called. */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- the predicate proves only that the value is callable, as typeof does.
export const isFunction = (value: unknown): value is Function => typeof value === 'function';
