---
'@flamboyantengineer/document-editor': patch
---

Template validation reports margins that leave fewer than ten characters of text across, pages with room for fewer than three lines, font sizes below 1pt or whose line does not fit the page, line heights outside 0.5 to 5, and indentation or spacing larger than the room for text (DOCE-FORMAT-2.5). A section that breaks a bound as the template's own pages do is not reported again.
