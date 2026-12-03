---
'@flamboyantengineer/document-editor': patch
---

The room guard does less work per change on large rooms. It checks a reading against the schema only where the change made new nodes, and it keeps its anchor positions and capture while the shadow's content stays the same. It also reads each reading's suggested deletions and footnote markers once.
