---
'@flamboyantengineer/document-editor': minor
---

`browserPrint` keeps its frame until the print says it ended (at most ten minutes), however long the dialog stays open. `useScriptCheck` reports a failed check (`isUnavailable`) and the script editor says the script could not be checked (`isCheckUnavailable`, `de-script-editor__check`, label `scriptCheckUnavailable`) instead of showing a clean script.
