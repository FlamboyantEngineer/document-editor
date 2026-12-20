---
'@flamboyantengineer/document-editor': minor
---

Comments take images when the host has an `assets` adapter: the comment boxes of the margin and the comments panel add, paste and drop images, stored through `assets.upload` and written into the comment as `![alt|size](asset:<id>)`, and comments show them from `assets.resolveUrl`, in rows, at a size or inside a sentence. `commentImageSource(assetId, snapshotId?)` gives the source a host or an assistant writes an image it stored itself with. Update the UI Components peer from `0b82678` to `f8f0b89`; the [migration guide](../docs/MIGRATION.md#moving-from-0b82678-to-f8f0b89) covers what a host can see.
