---
'@flamboyantengineer/document-editor': patch
---

A Shift shortcut never falls back to the same key without Shift: with Caps Lock on, Ctrl+Shift+Z after the last redo no longer undoes, and Ctrl+Shift+S no longer saves. The document's keymap matches Mod as Cmd on a Mac and Ctrl elsewhere, and a plain letter names its own key on every layout (`createShortcuts` takes the platform).
