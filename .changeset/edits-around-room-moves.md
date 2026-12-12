---
'@flamboyantengineer/document-editor': minor
---

In a room that holds moved table rows, section breaks or swapped layouts, an edit is written place by place around them, so that footnotes, list changes, outdent, layout presets, a paragraph before a block, added and split rows and other actions are no longer taken back with the merge notice. A change that still cannot be written around them is taken back with the new `unplaced` refusal reason and its own notice. A refused change is taken back by undoing its own steps, so a change made before the take-back is kept whole. A deletion made while another writer's move waits is kept. A layout preset on a selected block now goes below that block in its own section.
