---
'@flamboyantengineer/document-editor': minor
---

The `.` entry lists its names and exports 781 (was 897): only the names a spec makes public, and the types they show. Internal now: the ProseMirror plugin keys (`paginationKey`, `searchKey`, `suggestionsKey`, `presenceKey`, … 23 in all), the `DEFAULT_*_LABELS` objects, meta constants (`REMOTE_META`, `SYSTEM_META`, `DERIVED_META`, `LAYOUT_NOW_META`), and helpers such as `changeLinesOf`, `canonicalDecorations`, `createShortcuts`, `createScripts`, `createChecklists`, `selectBody`, `tableKeys`, `resolveServedTemplate` and `viewOnlyHooksOf`. `applyScriptOutputs`, used nowhere, is removed. `createElementId` and `ELEMENT_ID_PATTERN` move to `./model`. `npm run check:entries` now also fails on an exported name no spec makes public (DOCE-ENTRY-3.2).
