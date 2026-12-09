---
'@flamboyantengineer/document-editor': minor
---

Pastes always fit the document: code lines copied across a line end paste into an empty paragraph as a code block instead of throwing, HTML another editor cut open is read as whole content, and a copy to the end of a page pastes into a list item. The clipboard reads open depths (`data-pm-slice`) only from its own copies, which its serializer stamps, and its parser closes and checks what it parses. `createClipboard` now takes the schema first: `createClipboard(schema, { filters, template })`.
