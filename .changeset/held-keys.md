---
'@flamboyantengineer/document-editor': patch
---

On a machine too slow to keep up with a held key, the pages take each key that waited for the page without drawing it, and draw them once; the host's state follows them in one render. Where the browser reports no waiting input, every key is drawn as it comes, as before.
