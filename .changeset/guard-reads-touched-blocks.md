---
'@flamboyantengineer/document-editor': patch
---

A room's write guard judges a change on the blocks it touched and one on either side, moving the element id counts it keeps on with each change, and the flow replay keeps where each container's blocks stand: one typed letter in a room of 299,000 positions costs the guard about 1.5 ms where it cost 8 to 18 ms. A change whose blocks share a suggestion, thread or footnote id with blocks outside them is still judged whole.
