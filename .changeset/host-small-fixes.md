---
'@flamboyantengineer/document-editor': minor
---

`browserPrint` keeps its frame until the print says it ended (at most ten minutes), however long the dialog stays open. `useScriptCheck` reports a failed check (`isUnavailable`) and the script editor says the script could not be checked (`isCheckUnavailable`, `de-script-editor__check`, label `scriptCheckUnavailable`) instead of showing a clean script.

Running a document's scripts writes the document once per run instead of once per script block. Format change attributes and a room thread's comments posted at the same time are ordered by code point, not by the browser's collation, so every writer compares them alike.
