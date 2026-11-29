---
'@flamboyantengineer/document-editor': patch
---

The list joins and the comment anchors map a transaction's changed ranges only through the later steps that move positions, so a transaction of many steps, such as giving every element its id, is no longer mapped once per pair of steps.
