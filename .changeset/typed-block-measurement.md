---
'@flamboyantengineer/document-editor': minor
---

`LayoutBlock.measurement` is typed: a `BlockMeasurement`, which is a `TextMeasurement`, a `ContainerMeasurement` or a `RowsMeasurement`, told apart by its `kind` (`'text'`, `'container'` or `'rows'`). A `LayoutRule.split` reads `block.measurement?.kind` in place of `isTextMeasurement` and `isContainerMeasurement`, which are removed. A caller that lays out blocks of its own with `layoutPages` and needs data of its own for its rules carries it on the block, which the layout keeps through its splits, not on `measurement`. `containerOverhead` takes any measurement and gives 0 for one that is not a container's.
