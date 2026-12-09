---
'@flamboyantengineer/document-editor': patch
---

The element ids keep a count of each id as the document changes and read only the elements a change touched (review ID-3): an Enter on a 300-page document no longer walks every element and every table, so the element ids' share of it falls from about 6 ms to under 1 ms. An id an untouched element holds stays that element's; a touched element holding it gets a fresh one.
