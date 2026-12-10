---
'@flamboyantengineer/document-editor': patch
---

Reading a stored document reports a table cell's text colour or background that is not a colour (a hex colour, a colour's name or a colour function of numbers) as a problem, instead of keeping it and writing it into the cell's style.
