// @y/y 14.0.0-rc.23 (rc.30 too) names `Transaction` in Doc.d.ts and `ContentIds` in updates.d.ts
// without importing them, so TypeScript looks both up in the global scope and types
// `Doc.transact`'s transaction and `createContentIdsFromUpdate`'s result as errors. These global
// aliases are the imports those files lack; delete this file once @y/y imports them itself.

import type { ContentIds as YContentIds, Transaction as YTransaction } from '@y/y';

declare global {
  type Transaction = YTransaction;
  type ContentIds = YContentIds;
}
