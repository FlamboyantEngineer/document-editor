---
'@flamboyantengineer/document-editor': patch
---

Store-mode saving keeps off the writer's keys. A save writes the document once, for its measure, its request and its new baseline; the missing-id repair is looked for with a walk that stops at the first element without an id, instead of building the repaired document; a change is measured when its save comes rather than on the key. On a 60-page document the work after the host answers drops from about 190 ms to 0.1 ms and the first key after a save from about 26 ms to 0.6 ms. The status may read `dirty` until the autosave pause ends after a change that leaves the document clean.
