---
'@flamboyantengineer/document-editor': minor
---

Suggest mode deletes equation blocks, code blocks and linked code as whole blocks, as it does figures and tables, and a code block suggested whole is stored on the code block. Select All then Delete while suggesting now covers them, and the text blocks of lists and quotes too. A decision that removes every text block of a list, list item or quote removes the list, item or quote with them. An equation block or captionless code block deleted alone while suggesting is refused with the `object` reason.
