---
'@flamboyantengineer/document-editor': patch
---

`./host` takes the asset, completion, export and script adapter types from their own modules rather than through `adapters.ts`, and `npm run check:entries` fails on an `export *` that takes all of a module that is not a barrel (DOCE-ENTRY-3.2). `./host` now also exports `AssetSearchOptions`, the options `AssetAdapter.search` takes.
