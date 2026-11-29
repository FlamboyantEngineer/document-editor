---
'@flamboyantengineer/document-editor': minor
---

Side panels draw only what changed. A `DocumentSidePanel` written inline draws again only when what it is given says something new, and its panes only when what they show changes, so a letter typed inside a word draws nothing in the panels. The outline finds its headings from entries kept by block (`outlineHeadings`) instead of walking the document, and the contributors pane counts writers by block.

Breaking: a pane's `render` takes no editor context, nor do the properties' `render`, `renderRows` and `renderActions`; content that shows something of the editor reads it with `useDocumentEditorState`. `DocumentOutline`, `DocumentSearchPane`, `DocumentProperties` and `DocumentContributors` lose their `context` prop and read the editor they are inside.
