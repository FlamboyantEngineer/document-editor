---
'@flamboyantengineer/document-editor': minor
---

Boolean props name a state or a shown part (review API-6, coding guideline N5), and props are no longer marked `readonly` (API-10, N4, now linted):

- `DocumentEditor`: `editable` → `isEditable`, `active` → `isActive`, `suggesting` → `isSuggesting`, `scrollable` → `isScrollable`, `tableHandles` → `showTableHandles`, `authorship` → `showAuthorship`, `linkCard` → `showLinkCard`, `formattingMarks` → `showFormattingMarks`, `caretBlock` → `showCaretBlock`; `slashMenu={{ emptyLineButton }}` → `showEmptyLineButton`.
- `find` is a choice, `DocumentFindMode`: `'bar'` (was `true`), `'pane'`, or `'none'` (was `false`, the default).
- The session's editor props (`DocumentSessionEditorProps`): `editable`, `suggesting` → `isEditable`, `isSuggesting`.
- `DocumentContributors`: `authorship` → `showAuthorship`, `onAuthorshipChange` → `onShowAuthorshipChange`; `DocumentSidePanel` `onAuthorshipChange` → `onShowAuthorshipChange`.
- `ConnectionStatus` `editable` → `isEditable`; `TemplateEditor` `showsScopePicker` → `showScopePicker`.

Parts the host turns on and may shape keep taking `true` or their options (`toolbar`, `menubar`, `statusBar`, `contextMenu`, `overview`, `debug`, `repairIds`).
