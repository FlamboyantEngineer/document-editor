---
'@flamboyantengineer/document-editor': minor
---

Typing with a search open costs the same however many matches the document holds: the matches are kept in runs (`SearchState.list`, read with `matchAt`; `matches` is built when first read), only the typed blocks are searched again, and the pages redraw search marks only where they changed. Above a thousand matches a search marks only those near what the reader sees, and the current one. The find bar searches what the writer types after the box has drawn the key, latest query only. `anyReplaceable(state, list)` tells whether any match may be replaced.
