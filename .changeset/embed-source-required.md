---
'@flamboyantengineer/document-editor': minor
---

An embed's `source` is a required attribute, so ProseMirror never wraps pasted content, such as a bare code block, in an embed of its own making that the stored format cannot read back. Make embeds with `insertEmbed` or `createEmbedNode`, or give `source` when creating the node yourself.
