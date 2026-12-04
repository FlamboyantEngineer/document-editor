/**
 * A value of a read-only type while it is being built: its fields can be set one statement at a
 * time, and the finished value is assignable to the read-only type.
 */
export type Writable<T> = { -readonly [Field in keyof T]: T[Field] };
