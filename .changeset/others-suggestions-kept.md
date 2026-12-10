---
'@flamboyantengineer/document-editor': patch
---

In a shared room, writers act at another writer's pending suggestions without being cut off: select all then type or paste, pasting tables, code blocks and lists, inserting a footnote, an equation or a paste at the end of another writer's format change, and every command and paste of a writer who may edit but not decide, are admitted as suggestions or refused by the editor with a reason (`othersMove`). A decider's paste inside another writer's insertion goes after it. Update references leaves a reference holding a pending suggestion alone, a pasted footnote mark is suggested with its entry, and the guard reads a cell that became a header cell, or a heading made a paragraph, as the same block.
