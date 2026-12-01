---
'@flamboyantengineer/document-editor': patch
---

Accepting or rejecting every suggestion no longer deletes text nobody suggested deleting. Text two writers suggested deleting alike (or inserting alike) carries two suggestions of one kind; deciding both now removes it once instead of twice, so the text after it stays. Accepting both insertions credits the text to the first writer.
