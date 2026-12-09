---
'@flamboyantengineer/document-editor': minor
---

While suggesting, typing, pasting or deleting inside a code block is now suggested in place, in the same block. Code text takes suggestion marks as prose does: typed text is a suggested insertion and deleted text stays struck. Before, typed code went in unsuggested and deleting did nothing. The Word and Markdown writers write code as its suggestions leave it (`writtenCode`). In an equation's source or a variable, which take no suggestion marks, an edit is refused with the new refusal reason `unmarked`, and the banner says why. Deleting a code block with no caption is now suggested too, since its code names the writer.
