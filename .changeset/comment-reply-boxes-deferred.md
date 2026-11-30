---
'@flamboyantengineer/document-editor': patch
---

Each comment card's reply box is a plain text area until the reader clicks or tabs into it, then the mention field with the draft and the focus (DOCE-COMMENTS-3.9), so a document beside hundreds of threads loads without an editor per card. Every card stays drawn. Takes ui-components f1a99b5 (`deferMentions`, and its text area keeping focus and typing until the mention field holds focus).
