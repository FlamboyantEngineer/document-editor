---
'@flamboyantengineer/document-editor': minor
---

Every asynchronous adapter method takes its abort signal in a trailing options object (`HostCallOptions`): `load(id, { signal })`, `assets.upload(file, { signal, current })`, `diagrams.edit(diagram, { signal, onSave })`, `scripts.check(source, { signal, context })`. Completions, selection actions and exports get it beside their request (`complete(context, { signal })`, `run(request, { signal })`); `ExportRequest.signal` and the request's `signal` are gone. `pdfExport`'s `print` and `save` and `createLinkedSpreadsheetAdapter`'s loader take the same options. `permissions.capabilities` answers a `HostResult`; a failure opens the document read-only.
