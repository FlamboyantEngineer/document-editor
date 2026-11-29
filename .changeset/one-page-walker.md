---
'@flamboyantengineer/document-editor': patch
---

Walk a paged document's pages once and keep what each page alone decides by its node: a keystroke reads again only the page it changed for the split parts that continue on another page, the hidden split breaks and the hidden repeated header and footer, and the view skips the pages whose sets it already drew.
