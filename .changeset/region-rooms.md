---
'@flamboyantengineer/document-editor': minor
---

Headers, footers and footnote areas are drawn in the room the layout plans (DOCE-PAGINATION-10.6, DOCE-LABS-8.13).

- `validateTemplateFile` now reports a template whose margins, header and footer leave no room for a line of text, so a stored template that passed before can fail (DOCE-FORMAT-2.4). Pass the resolved template it inherits as `parent`; without one, the base template stands in for the settings it does not set.
- A footnote number counted on its page is drawn in a `de-forced-lines__digits` box with `data-digits`, in the pages, the viewer and a print from the layout. A host's sheet makes the box one digit wide and an em tall with as much margin taken off, and compresses two or more digits toward it (`labs/reference/document.css`).
- Node decorations and custom styles in a header or footer are drawn on every page's copy of it and in the static drawing. A caption in a header or footer draws no number. Pages carry `data-debug-footnotes` while debugging.
- A host's sheet scopes its block and text styles to `.pm-page-content`, `.pm-page-header` and `.pm-page-footer` together, and its inline styles to `.pm-page-footnotes` too. It puts the rule that takes a region block's margins away after those styles. A footnote entry's number takes no line height.
