---
'@flamboyantengineer/document-editor': minor
---

Record a suggested paragraph break on the block after it (`suggestionBreak`) instead of copying text into suggested halves: Enter while suggesting splits the block for real, a join records the break taken away, and a decision only clears the record or joins the two blocks, so two readers deciding one split or join at once keep each word once. Blocks after a suggested break carry `data-suggestion-break-change` for styling.
