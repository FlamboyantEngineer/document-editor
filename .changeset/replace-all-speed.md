---
'@flamboyantengineer/document-editor': patch
---

Replace all is about five times faster on a long document: the ranges a change of many steps inserted or touched are mapped to its end together rather than through every later step, the contributor marks are read in one walk, each search is found again after a replace all instead of following thousands of replacements as typing, and the matches it may replace are read in one walk.
