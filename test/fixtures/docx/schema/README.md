# WordprocessingML schema

The transitional WordprocessingML schema of Office Open XML (ECMA-376, ISO/IEC 29500), with the DrawingML, math, shared types and relationship schemas it imports. [`../../../word-schema.ts`](../../../word-schema.ts) validates the parts the Word writer writes against it (`wordSchemaErrors`), as a word processor's strict reader reads them: element order, required attributes and value types. Word's later extension attributes (`w14:`, `w15:`), which markup compatibility lets a reader ignore, are left out before validating, and the comments' extension part, which is in a namespace of its own, is not validated.

The files are the published schemas, unchanged. Only tests read them.
