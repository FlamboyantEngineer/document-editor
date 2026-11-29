---
'@flamboyantengineer/document-editor': patch
---

The menubar keeps which of its menus is open from the base library's report (`MenubarMenu` `onOpenChange`) instead of noting it while it draws, so an interrupted or repeated render cannot leave it following states with every menu closed. Takes ui-components with that report.
