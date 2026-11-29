---
'@flamboyantengineer/document-editor': patch
---

Internal simplification, with no change to pages, sizes or layout keys: the pages' text engine and its block layout declare every member they always have, a projection without a text layout holds a constant holder that fails with `no-engine`, and the always-empty refused text atoms option and the unused before-paint schedule are gone.
