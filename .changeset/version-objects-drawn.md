---
'@flamboyantengineer/document-editor': minor
---

Draw objects in a version comparison as what changed. An equation whose text changed, a mention's person or a picture's source is marked whole on the object, not in its words. A figure whose picture changed, a display equation, a rule or a page break is marked whole, with a bar beside it and an outline on the object. A deleted footnote marker shows the number it had, struck. Deleted figures and equations no longer take a caption or equation number. `VersionChange` gains `changedObjects`, `previousObjects` and `previousNoteNumbers`.
