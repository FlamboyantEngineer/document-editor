---
'@flamboyantengineer/document-editor': minor
---

Joining paragraphs while suggesting is recorded as a suggestion. Backspace at a paragraph's start, Delete at its end, a deletion across paragraphs and text typed over such a selection suggest the paragraphs deleted and the joined paragraph inserted after them, as a split is suggested the other way round; accepting leaves the joined paragraph with the first paragraph's element id, rejecting leaves the paragraphs. A join that cannot be recorded (an empty paragraph, a block already suggested, or joined text that would carry another writer's suggestion) is refused with the new `join` refusal reason instead of doing nothing. `listSuggestions` puts a line break between the text of different blocks, and the suggestion card names a join ("Join the paragraphs", new `join` label) and shows a change across blocks among the words it keeps, a break shown by the new `blockBreak` label.
