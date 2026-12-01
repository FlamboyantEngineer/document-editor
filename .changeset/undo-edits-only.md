---
'@flamboyantengineer/document-editor': minor
---

Undo changes edits only: starting, resolving, opening and deleting comment threads stay out of the undo history, in a shared room too. Undoing an accept or a reject brings the suggestion back, opens its thread again and takes back its decision through the comment store's new optional `undecide(documentId, threadId)`, which the memory and room stores implement; a redo records the decision again.
