---
'@flamboyantengineer/document-editor': patch
---

`./host` takes the asset, completion, export and script adapter types from their own modules rather than through `adapters.ts`, and `npm run check:entries` fails on an `export *` that takes all of a module that is not a barrel (DOCE-ENTRY-3.2). `AssetSearchOptions`, used only by its own module, is no longer exported. No public name changes.
