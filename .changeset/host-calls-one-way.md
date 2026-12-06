---
'@flamboyantengineer/document-editor': minor
---

Every asynchronous host adapter method answers a `HostResult`: `IdentityAdapter.findPeople` and `resolvePeople`, `MentionsAdapter.find`, `ProoferAdapter.check`, `addWord` and `ignoreRule`, and `ExportRequest.snapshot` no longer answer bare values. The editor asks every adapter through one helper that reads a throw or a rejection as `unavailable`, and a lint rule (`ui/host-calls`) keeps it so. A proofer's failure `reason` is its `HostError` message.
