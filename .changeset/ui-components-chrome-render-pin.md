---
'@flamboyantengineer/document-editor': patch
---

Takes `@flamboyantengineer/ui-components` at 00556bf. Its scroll frame commits nothing for content changes that move nothing, annotation cards draw only when their own content changes, and tab lists commit once when drawn again unchanged. `MenubarMenu` can now take its entries as a function that builds them only while the menu is open.

Abbreviations refreshed on opening are written in the view that shows the document: a view that does not show it yet when the glossary answers writes nothing, and the next view refreshes them.
