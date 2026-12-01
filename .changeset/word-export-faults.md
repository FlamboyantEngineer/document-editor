---
'@flamboyantengineer/document-editor': minor
---

The Word writer's files are valid against the WordprocessingML schema (a numbering level's suffix came after its text) and open in word processors that refused a comment inside a footnote: a thread on a footnote's text is now around the footnote's reference. Paragraphs are numbered only where the template switches paragraph numbering on, so no body paragraph shows a number under the base template. A signature writes its signer's name on an underlined line, a variable writes the host's value, else the document's stored value, else nothing, and tables, code, figures and equations in page headers and footers take no label and move no counter. `writeDocx` takes `onLeftOut`, called with each node it cannot write (`LeftOutNode`), and `variableValue` gives a variable's value without the braces fallback.
