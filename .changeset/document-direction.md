---
'@flamboyantengineer/document-editor': minor
---

A document's text runs in one direction, a setting: the document's own (`direction`, `ltr` or `rtl`, stored beside its language), else its template's (`direction`, offered in the template editor as Text direction), else left to right (`documentDirection`). Paragraphs no longer take a direction from their first strong letter: right-to-left text in a left-to-right document is laid out as the document's other paragraphs are and runs right to left only within itself. The editor's content, the viewer (`PagesLayout.direction`), print and snapshots carry the document's `dir`. The per-paragraph direction code and its Unicode data are removed.
