/** A promise and the function that settles it. */
export interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

/** Lets a test finish an asynchronous request on demand. */
export function deferred<T>(): Deferred<T> {
  const resolvers: ((value: T) => void)[] = [];
  const promise = new Promise<T>((done) => {
    resolvers.push(done);
  });
  const [resolve] = resolvers;
  if (!resolve) throw new Error('A promise runs its executor at once.');
  return { promise, resolve };
}
