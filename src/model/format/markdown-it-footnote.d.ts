// markdown-it-footnote ships no types: the plugin, as markdown-it's `use` takes it. It is declared
// as a function of markdown-it's parser, as Oxlint's type checker error-types the plugin when it
// is declared through markdown-it's `PluginSimple` alias.
declare module 'markdown-it-footnote' {
  import type { MarkdownIt } from 'markdown-it';

  function footnote(md: MarkdownIt): void;
  export = footnote;
}
