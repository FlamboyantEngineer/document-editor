---
'@flamboyantengineer/document-editor': minor
---

Markdown comments typeset `$…$` inline and `$$…$$` display math, with the host's `renderMath`, else the `UiProvider`'s math renderer, else KaTeX, as the editor's own math does. `math: false` keeps the dollars as text, and plain comments never read math. The editor now requires UI Components `6a309b4`.
