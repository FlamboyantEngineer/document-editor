---
'@flamboyantengineer/document-editor': patch
---

Each comment card's reply box is a plain text area until the reader clicks or tabs into it, then the mention field with the draft and the focus (DOCE-COMMENTS-3.9), so a document beside hundreds of threads loads without an editor per card. Every card stays drawn. Takes ui-components 13afd95 (`deferMentions`; its text area keeping focus and typing until the mention field holds focus; and its reference and shadcn/ui sheets giving that text area no width of its own). A host's own sheet gives the stand-in, `textarea.ui-comment-composer__field`, the same (`width: 0; min-width: 100%`), or a card sized to its text widens as it opens and a press on its controls can miss.
