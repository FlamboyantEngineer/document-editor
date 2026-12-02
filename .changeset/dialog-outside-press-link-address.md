---
'@flamboyantengineer/document-editor': patch
---

A press outside an editor dialog (`EditorModal`) no longer closes it once one of its fields has been changed, so a stray click keeps what the writer typed; Cancel, Escape and the close button still close it. The link dialog takes only a whole web, mail or telephone address and otherwise stays open with the new `linkAddressInvalid` error.
