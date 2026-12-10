---
'@flamboyantengineer/document-editor': minor
---

Lines holding a tab are drawn as the engine laid them out (issue 803): a centred or right-aligned line with a tab is drawn whole inside the new `de-forced-lines__shifted` hook, moved in by `--de-line-indent`, so the browser keeps its tab stops, and a tab inside a subscript, superscript or text of another size stops at the paragraph's tab stops, as Chromium counts them. Pretext is pinned to the fork's 1.0.0-fe.12, which takes the paragraph's font for tab stops (`blockFont`, fe.11) and kerns across items between left-to-right letters in a paragraph that also holds right-to-left text (fe.12).
