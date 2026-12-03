import { renderBlocks } from './blocks.js';
import { renderInline } from './inline.js';

export { createEditor } from './editor.js';
export { codeLanguages } from './code-language.js';

function normalizeMarkdown(markdown: string): string {
  if (typeof markdown !== 'string') {
    throw new TypeError('Markdown input must be a string');
  }

  return markdown.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD');
}

/** Compile text-focused Markdown into an HTML fragment. */
export function compileMarkdown(markdown: string): string {
  return renderBlocks(normalizeMarkdown(markdown));
}

/** Compile only inline Markdown, such as a table cell, into HTML. Block syntax stays text. */
export function compileInlineMarkdown(markdown: string): string {
  return renderInline(normalizeMarkdown(markdown));
}
