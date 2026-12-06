---
'@flamboyantengineer/document-editor': minor
---

Every public result has one shape, `{ ok: true, value } | { ok: false, error }`, with each area's own `error.kind` (review API-8, TS12):

- `applyEdits` (`AutomationResult`): `result.tr` and `result.threads` move to `result.value` (`AutomationApplied`).
- `applyStoredEdits` (`StoredEditResult`): `content`, `baseRevision` and `threads` move to `result.value` (`StoredEdit`).
- `readDocx` (`DocxRead`): the document, warnings, comments, images, pages, title and counts move to `result.value` (`DocxImport`); a failure is `error: { kind, message }` (`ImportError`). `ImportFailure` is now `ImportErrorKind`.
- `printSnapshot` (`HeadlessPrintResult`): `pdf` and `failedImages` move to `result.value`; a timeout is `error: { kind: 'timeout' }`.
- `runSelectionAction` (`SelectionActionResult`): `threads` moves to `result.value`; a failure is `error: { kind }` (`SelectionActionError`, was `SelectionActionFailure` with `reason`), and the provider's or the batch's own error is `error.cause`.

`readMarkdown` cannot fail and keeps giving its value directly.
