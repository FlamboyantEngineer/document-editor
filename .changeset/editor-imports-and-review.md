---
'@flamboyantengineer/document-editor': minor
---

**Breaking import change.** Keep React components and store sessions at the package root. Move commands, plugins, statistics and view-only decorations to `@flamboyantengineer/document-editor/engine`, and page layout, projections and metrics to `@flamboyantengineer/document-editor/pagination`. See the [migration guide](../docs/MIGRATION.md#editing-and-page-layout-imports). Stored documents stay compatible.

Search reuses result previews as the selection moves, and reviewing suggestions skips repeated lookups of unchanged text. Plain-text copy preserves mention labels and line breaks. Table paste respects the destination headers. Late comment replies no longer reopen resolved or deleted threads. A picker or debug pane that fails to load shows a localized message and retries when reopened.
