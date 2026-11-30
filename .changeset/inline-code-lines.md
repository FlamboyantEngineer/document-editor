---
'@flamboyantengineer/document-editor': minor
---

Inline code never grows its line, however large its font, in the page content, headers, footers and footnote areas (DOCE-PAGINATION-9.3), as subscripts, superscripts, footnote markers and entry numbers already do not. The layout engine gives code no box of its own font on the line, and a host's sheet draws inline code with `line-height: 0`. Pages laid out before lay out again: the layout key moves.
