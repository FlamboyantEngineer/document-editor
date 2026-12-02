---
'@flamboyantengineer/document-editor': minor
---

A suggestion that adds or deletes something with no text, such as a footnote marker, a picture, an equation or an empty paragraph, lists it in `Suggestion.objects`, and its card names it ("Delete footnote", "Add picture") with the text it shows, through the new `objectName` and `objectChange` labels, in place of an empty "Add". A footnote entry whose marker a suggestion inserts or deletes carries `data-footnote-suggestion`, so deleting a marker while suggesting shows its entry struck.
