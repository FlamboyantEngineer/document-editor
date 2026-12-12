---
'@flamboyantengineer/document-editor': minor
---

Use the paged view's full EditorState when calling `getPageMetrics`. Each projection now keeps its own measurements. Session and historical editor props include the document's `templatePin`. When constructing those props yourself, supply the stored pin or `null` for the base template.

Preserve optional `conflicts` when storing drafts. Unresolved choices now survive reopening and block a save until the writer settles them. History follows live permissions, and changing a room's `fieldKey` opens the selected field.

Long sections paginate without shifting the remaining blocks on each step. Counts, proofing and search reuse unchanged content. Imports repair unsupported structure and out-of-range values with warnings. The document file format stays at version 1.
