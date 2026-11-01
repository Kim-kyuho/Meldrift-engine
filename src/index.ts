import { renderBlocks } from './blocks.js';

export { createEditor } from './editor.js';
export { codeLanguages } from './code-language.js';

/** Compile text-focused Markdown into an HTML fragment. */
export function compileMarkdown(markdown: string): string {
  if (typeof markdown !== 'string') {
    throw new TypeError('Markdown input must be a string');
  }

  return renderBlocks(markdown.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD'));
}
