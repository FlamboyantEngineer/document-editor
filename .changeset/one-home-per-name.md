---
'@flamboyantengineer/document-editor': minor
---

Each exported name has one home (DOCE-ENTRY-3.1). The `.` entry no longer re-exports `./model`, `./host`, `./document`, `./import` or `./collab`: import the document model and stored format from `./model`, the host contracts from `./host`, whole-document operations (`compareVersions`, `mergeDocuments`, `listSuggestions`, `documentOutline`, `applyEdits`, …) from `./document`, `readMarkdown`, `composeDocumentFile`, `createDocumentFile` and `findAppendixSection` from `./import` only, and `ConnectionGate`/`ConnectionPhase` from `./collab`. `npm run check:entries` fails when a name is exported by two entries.
