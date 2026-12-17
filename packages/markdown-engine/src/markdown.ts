/** The syntax that wraps an inline format: the one it was written with, or a default for its element. */
export function formatSyntax(node: Element): [string, string] | null {
  const sourceOpen = node.getAttribute('data-meldrift-source-open');
  const sourceClose = node.getAttribute('data-meldrift-source-close');
  if (sourceOpen !== null && sourceClose !== null) return [sourceOpen, sourceClose];
  switch (node.tagName) {
    case 'STRONG': case 'B': return ['**', '**'];
    case 'EM': case 'I': return ['*', '*'];
    case 'S': case 'STRIKE': case 'DEL': return ['~~', '~~'];
    case 'MARK': return ['==', '=='];
    case 'CODE': {
      const runs = (node.textContent || '').match(/`+/g) || [];
      let longest = 0;
      for (const run of runs) longest = Math.max(longest, run.length);
      const delimiter = '`'.repeat(longest + 1);
      return [delimiter, delimiter];
    }
    case 'A': {
      const href = node.getAttribute('href');
      if (href === null) return null;
      const title = node.getAttribute('title');
      return ['[', `](${href}${title === null ? '' : ` "${title.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`})`];
    }
    case 'SUB': return ['~', '~'];
    case 'SUP': return ['^', '^'];
    case 'SPAN': {
      const style = node.getAttribute('style');
      return style === null ? null : [`<span style="${style}">`, '</span>'];
    }
    case 'U': case 'SMALL': case 'KBD': case 'RUBY': case 'RT': case 'FONT': {
      const name = node.tagName.toLowerCase();
      return [`<${name}>`, `</${name}>`];
    }
    default: return null;
  }
}

// A line break inside a paragraph, list item or heading.
const LINE_BREAK = '\\\n';

function escapeText(text: string): string {
  // A newline in text is only a soft wrap; line breaks are <br> elements.
  return text.replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').replace(/\n/g, ' ')
    .replace(/[\\`*_[\]<~^]/g, '\\$&')
    .replace(/==/g, '=\\=')
    .replace(/:(?=[a-z\d_+-]+:)/gi, '\\:');
}

/** Text that would start a block at the beginning of a line stays text. */
function escapeLineStart(line: string): string {
  if (/^(?:#{1,6}(?:\s|$)|>|[-+](?:\s|$)|-{3,}\s*$)/.test(line)) return `\\${line}`;
  const ordered = /^\d{1,9}(?=[.)](?:\s|$))/.exec(line);
  return ordered ? `${ordered[0]}\\${line.slice(ordered[0].length)}` : line;
}

function inline(node: Node): string {
  return inlineNodes(Array.from(node.childNodes));
}

function inlineNodes(nodes: Node[]): string {
  let output = '';
  for (const child of nodes) {
    if (child.nodeType === 3) {
      output += escapeText(child.nodeValue || '');
      continue;
    }
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (element.tagName === 'BR') { output += LINE_BREAK; continue; }
    if (element.tagName === 'INPUT') continue;
    if (element.tagName === 'SUP' && /^fnref-/.test(element.id)) { output += `[^${element.textContent}]`; continue; }
    const syntax = element.hasAttribute('data-meldrift-syntax-suppressed') ? null : formatSyntax(element);
    if (element.tagName === 'CODE' && syntax) output += syntax[0] + (element.textContent || '').replace(/[\u200b\ufeff]/g, '') + syntax[1];
    else if (syntax) output += syntax[0] + inline(element) + syntax[1];
    else output += inline(element);
  }
  return output;
}

/** Lines of inline content; a placeholder break at the end is not content. */
function lines(content: string): string[] {
  let text = content.endsWith(LINE_BREAK) ? content.slice(0, -LINE_BREAK.length) : content;
  if (text.endsWith(LINE_BREAK)) {
    // Markdown cannot end a paragraph with a line break; keep empty last lines as HTML.
    let end = text.length;
    while (text.slice(0, end).endsWith(LINE_BREAK)) end -= LINE_BREAK.length;
    text = `${text.slice(0, end)}${'<br>'.repeat((text.length - end) / LINE_BREAK.length + 1)}`;
  }
  return text.split('\n').map(line => escapeLineStart(line.trim()));
}

function prefixed(content: string[], prefix: string, rest = prefix): string[] {
  return content.map((line, index) => {
    const lead = index ? rest : prefix;
    return line ? lead + line : lead.trimEnd();
  });
}

function listItem(item: Element, marker: string): string[] {
  let content = '';
  const nested: string[] = [];
  let paragraphs = 0;
  for (const child of Array.from(item.childNodes)) {
    if (child.nodeName === 'UL' || child.nodeName === 'OL') nested.push(...list(child as Element));
    else if (child.nodeName === 'P') content += (paragraphs++ ? LINE_BREAK : '') + inline(child);
    else if (child.nodeName !== 'INPUT') content += inlineNodes([child]);
  }
  const box = item.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null;
  const task = box ? (box.checked || box.hasAttribute('checked') ? '[x] ' : '[ ] ') : '';
  const text = lines(content.replace(/^\s+/, ''));
  const indent = ' '.repeat(marker.length);
  return [...prefixed(text, marker + task, indent), ...nested.map(line => line ? indent + line : line)];
}

function list(element: Element): string[] {
  const ordered = element.tagName === 'OL';
  let number = ordered ? Number(element.getAttribute('start') || 1) : 0;
  const output: string[] = [];
  for (const item of Array.from(element.children)) {
    if (item.tagName !== 'LI') continue;
    output.push(...listItem(item, ordered ? `${number++}. ` : '- '));
  }
  return output;
}

function codeBlock(pre: Element): string[] {
  const code = pre.querySelector(':scope > code') || pre;
  const text = (code.textContent || '').replace(/[\u200b\ufeff]/g, '').replace(/\n$/, '');
  const language = /(?:^|\s)language-(\S+)/.exec(code.getAttribute('class') || '')?.[1] || '';
  let longest = 2;
  for (const run of text.match(/`+/g) || []) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(longest + 1);
  return [fence + language, ...(text ? text.split('\n') : []), fence];
}

function block(element: Element): string[] {
  const tag = element.tagName;
  if (/^H[1-6]$/.test(tag)) return [`${'#'.repeat(Number(tag[1]))} ${inline(element).split(LINE_BREAK).join(' ').replace(/\n/g, ' ').trim()}`];
  switch (tag) {
    case 'UL': case 'OL': return list(element);
    case 'BLOCKQUOTE': return prefixed(serializeBlocks(element), '> ');
    case 'PRE': return codeBlock(element);
    case 'HR': return ['---'];
    case 'NAV': return element.classList.contains('table-of-contents') ? ['[toc]'] : lines(inline(element));
    case 'ASIDE': {
      const kind = /callout-(note|tip|important|warning|caution)/.exec(element.className)?.[1];
      if (!kind) return serializeBlocks(element);
      const body = serializeBlocks(element, child => !child.classList.contains('callout-title'));
      return [`> [!${kind.toUpperCase()}]`, ...prefixed(body, '> ')];
    }
    case 'SECTION': {
      if (!element.classList.contains('footnotes')) return serializeBlocks(element);
      const notes: string[] = [];
      element.querySelectorAll('li[id^="fn-"]').forEach(item => {
        const copy = item.cloneNode(true) as Element;
        copy.querySelectorAll('a.footnote-backref').forEach(back => back.remove());
        const text = lines(inline(copy).replace(/\s+$/, ''));
        notes.push(...prefixed(text, `[^${item.id.replace(/^fn-(\d+).*$/, '$1')}]: `, '    '));
      });
      return notes;
    }
    default: {
      const content = lines(inline(element));
      // An empty paragraph keeps its line as an explicit break.
      return content.join('') ? content : ['<br>'];
    }
  }
}

function serializeBlocks(container: Element, include: (child: Element) => boolean = () => true): string[] {
  const output: string[] = [];
  for (const child of Array.from(container.childNodes)) {
    let content: string[];
    if (child.nodeType === 3) {
      if (!(child.nodeValue || '').trim()) continue;
      content = lines(escapeText(child.nodeValue || ''));
    } else if (child.nodeType === 1 && include(child as Element)) content = block(child as Element);
    else continue;
    if (output.length) output.push('');
    output.push(...content);
  }
  return output;
}

/** One line of an inline editor; a break at its end only holds the caret on an empty last line. */
function inlineLine(content: string): string {
  const text = content.endsWith(LINE_BREAK) ? content.slice(0, -LINE_BREAK.length) : content;
  return text.replace(/\\\n/g, '\n');
}

/**
 * Serialize an inline editor's content, such as a table cell: inline Markdown
 * with a newline for each line break. Block syntax is text, so it is not escaped.
 */
export function serializeInlineMarkdown(root: Element): string {
  const lines: string[] = [];
  // Text a browser typed outside the paragraph is a line of its own.
  let loose: Node[] = [];
  const flush = () => {
    const content = inlineNodes(loose);
    if (content.trim()) {
      lines.push(inlineLine(content));
    }
    loose = [];
  };
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === 1 && /^(P|DIV)$/.test((child as Element).tagName)) {
      flush();
      // An empty paragraph beside that text only holds the caret.
      const line = inlineLine(inline(child));
      if (line || root.childNodes.length === 1) {
        lines.push(line);
      }
    } else {
      loose.push(child);
    }
  }
  flush();
  return lines.join('\n');
}

/** Serialize editor content to Markdown that compileMarkdown renders back to the same document. */
export function serializeMarkdown(root: Element): string {
  const output = serializeBlocks(root).join('\n');
  return output ? `${output}\n` : '';
}
