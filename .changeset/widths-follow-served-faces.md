---
'@flamboyantengineer/document-editor': minor
---

Pages keep their text widths across engine rebuilds and measure again only with new faces. An engine made again for another template, language or setting reads no width it read before, and leaves the other editors on the page theirs (Pretext fork 1.0.0-fe.9). Served fonts measure through a new width source each time faces arrive, by a request or a retry of their own, forget the widths of the one before, and tell the editor's engine through `ServedFonts.watch`, so text laid out before a face arrived is laid out again with it. Served fonts that go forget their widths.
