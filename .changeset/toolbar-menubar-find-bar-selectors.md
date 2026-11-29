---
'@flamboyantengineer/document-editor': minor
---

The toolbar, the menubar, the find bar and the selection toolbar read what they show from the editor's store, so a letter typed inside a word draws none of them. A closed menubar menu builds no entries: `DocumentMenu.entries` is now a function of the editor context (`(context) => entries`), so a host's menubar `arrange` calls it rather than reading an array. A toolbar `custom` item may give a `control` element in place of `render(context)`: it reads what it shows itself (`useDocumentEditorState`) and draws only when that changes, while a `render` item still draws for every state.
