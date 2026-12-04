---
'@flamboyantengineer/document-editor': minor
---

Host adapter, session store and pagination types declare their callable members as function properties (`load: (documentId: string) => …`) instead of method signatures, because the editor calls them detached from their object. The members, their names and their parameters are the same. Under `strictFunctionTypes` an implementation's parameters are now checked strictly: an adapter whose member accepts a narrower parameter type than the one declared no longer compiles. An adapter member must not rely on `this`.
