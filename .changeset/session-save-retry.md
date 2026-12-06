---
'@flamboyantengineer/document-editor': patch
---

A store-mode save the host could not take (`unavailable`, or a rejected request) is tried again by itself: after 2 seconds, doubling up to a minute, at once when the page shows again, and from the first pause after the writer's next edit. Before, it waited for the next edit, so a writer who stopped typing during an outage kept unsaved changes. Refusals such as `denied` still wait for the writer.
