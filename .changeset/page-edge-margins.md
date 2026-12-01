---
'@flamboyantengineer/document-editor': minor
---

The pages mark each block whose margin meets an edge the layout lays out without it with `data-edge` (`start`, `end` or both): a page's first and last block, every header and footer block, a column's ends, and each first or last block inside them at any depth. The viewer, print and the static render draw the same marks, and the reference stylesheet zeroes those margins with one rule, so a title or a custom-style paragraph at a page's top or bottom, and a nested list continued at a page's top, no longer draw space the layout did not plan. A custom style's spacing no longer applies to a paragraph in a list item or a table cell.
