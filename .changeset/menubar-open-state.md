---
'@flamboyantengineer/document-editor': patch
---

The menubar keeps which of its menus is open from the base library's report (`MenubarMenu` `onOpenChange`) instead of noting it while it draws, so an interrupted or repeated render cannot leave it following states with every menu closed. A menu that leaves the bar while open counts as closed. Takes ui-components at cb1636f, which brings that report (#146), a scroll fix for a reader's one-pixel first step from the end of a message scroller, and its third review's fixes (#144: collection state, focus back to the editor after a toolbar control's popover closes, numeric edge cases).
