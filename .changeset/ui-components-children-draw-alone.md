---
'@flamboyantengineer/document-editor': patch
---

Takes ui-components at 2f2052e (#147): a `ScrollRegion` or an `Announcer` drawn again with only new children draws itself alone, so the editor can hand its document down through them without drawing their scroll overview, overlay scrollbars or live regions on every change.
