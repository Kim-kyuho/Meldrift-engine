import { safeStyle, safeUrl } from './inline.js';

// Elements whose content is not document text, or is unsafe to keep.
const DROPPED = /^(SCRIPT|STYLE|TEMPLATE|IFRAME|FRAME|FRAMESET|OBJECT|EMBED|NOSCRIPT|SVG|MATH|IMG|PICTURE|VIDEO|AUDIO|CANVAS|HEAD|TITLE|META|LINK|BASE|BUTTON|SELECT|TEXTAREA)$/;
// The same formats written with the elements the editor uses.
const RENAMED: Record<string, string> = { B: 'STRONG', I: 'EM', S: 'DEL', STRIKE: 'DEL', DIV: 'P' };
const BLOCKS = /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR|NAV|ASIDE|SECTION)$/;
const INLINE = /^(STRONG|EM|DEL|MARK|CODE|A|BR|U|SMALL|SUP|SUB|KBD|RUBY|RT|SPAN|INPUT)$/;
const ID = /^[\p{L}\p{N}_-]{1,100}$/u;

function copyAttributes(from: Element, to: Element): boolean {
  const value = (name: string) => from.getAttribute(name);
  const keep = (name: string, pattern: RegExp) => {
    const current = value(name);
    if (current !== null && pattern.test(current)) to.setAttribute(name, current);
  };
  switch (to.tagName) {
    case 'A': {
      const href = value('href');
      if (href === null || !safeUrl(href)) return false;
      to.setAttribute('href', href);
      keep('title', /^[^\u0000]*$/);
      keep('class', /^footnote-backref$/);
      keep('aria-label', /^[^\u0000]*$/);
      break;
    }
    case 'OL':
      keep('start', /^\d{1,9}$/);
      if (from.hasAttribute('reversed')) to.setAttribute('reversed', '');
      break;
    case 'LI':
      keep('class', /^toc-level-[1-6]$/);
      keep('id', ID);
      break;
    case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': case 'SUP':
      keep('id', ID);
      break;
    case 'INPUT':
      if ((value('type') || '').toLowerCase() !== 'checkbox') return false;
      to.setAttribute('type', 'checkbox');
      if (from.hasAttribute('checked')) to.setAttribute('checked', '');
      break;
    case 'ASIDE':
      keep('class', /^callout callout-(note|tip|important|warning|caution)$/);
      break;
    case 'P':
      keep('class', /^callout-title$/);
      break;
    case 'NAV':
      keep('class', /^table-of-contents$/);
      keep('aria-label', /^[^\u0000]*$/);
      break;
    case 'SECTION':
      keep('class', /^footnotes$/);
      break;
    case 'SPAN': {
      const style = safeStyle(value('style') || '');
      if (style === null) return false;
      to.setAttribute('style', style);
      break;
    }
  }
  return true;
}

/** Code text with line breaks, without any highlighting markup. */
function codeText(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue || '';
  if (node.nodeName === 'BR') return '\n';
  return Array.from(node.childNodes, codeText).join('');
}

function cleanChildren(doc: Document, from: Node, to: Node) {
  for (const child of Array.from(from.childNodes)) {
    if (child.nodeType === 3) {
      to.appendChild(doc.createTextNode(child.nodeValue || ''));
      continue;
    }
    if (child.nodeType !== 1) continue;
    const source = child as Element;
    const tag = RENAMED[source.tagName] || source.tagName;
    if (DROPPED.test(tag)) continue;
    if (tag === 'PRE') {
      const pre = doc.createElement('pre');
      const code = doc.createElement('code');
      const language = /(?:^|\s)(language-[\w#+.-]+)/.exec(source.querySelector('code')?.getAttribute('class') || '');
      if (language) code.className = language[1];
      code.textContent = codeText(source);
      pre.append(code);
      to.appendChild(pre);
      continue;
    }
    if (!BLOCKS.test(tag) && !INLINE.test(tag)) {
      // Unknown wrappers (tables, labels, editor-specific spans) keep only their content.
      cleanChildren(doc, source, to);
      continue;
    }
    const target = doc.createElement(tag.toLowerCase());
    if (!copyAttributes(source, target)) {
      if (tag !== 'INPUT') cleanChildren(doc, source, to);
      continue;
    }
    if (tag === 'CODE') target.textContent = source.textContent;
    else if (tag !== 'BR' && tag !== 'HR' && tag !== 'INPUT') cleanChildren(doc, source, target);
    to.appendChild(target);
  }
}

function isBlock(node: Node): boolean {
  return node.nodeType === 1 && BLOCKS.test((node as Element).tagName);
}

function isEmpty(element: Element): boolean {
  return !element.textContent && !element.querySelector('br, input, hr');
}

/** Wrap inline content that sits directly in a container of blocks. */
function wrapLooseInline(doc: Document, container: Node, tag: 'p' | 'ul') {
  let run: Element | null = null;
  for (const child of Array.from(container.childNodes)) {
    const looseItem = tag === 'ul' && child.nodeName === 'LI';
    if ((tag === 'p' && isBlock(child)) || (tag === 'ul' && !looseItem)) {
      run = null;
      continue;
    }
    if (tag === 'p' && child.nodeType === 3 && !(child.nodeValue || '').trim() && !run) {
      // Formatting whitespace between blocks.
      child.remove();
      continue;
    }
    if (!run) {
      run = doc.createElement(tag);
      container.insertBefore(run, child);
    }
    run.appendChild(child);
  }
}

/**
 * Convert stored HTML (from this editor or another one, such as Tiptap) into
 * the structure the editor edits. Only the elements and attributes the editor
 * produces are kept; anything else keeps its text or is removed.
 */
export function importHTML(html: string, doc: Document): DocumentFragment {
  // Template content is inert: scripts do not run and resources do not load.
  const template = doc.createElement('template');
  template.innerHTML = html;
  const fragment = doc.createDocumentFragment();
  cleanChildren(doc, template.content, fragment);

  // A div that held blocks only grouped them.
  fragment.querySelectorAll('p').forEach(paragraph => {
    if (Array.from(paragraph.children).some(isBlock)) paragraph.replaceWith(...Array.from(paragraph.childNodes));
  });
  // List items hold their text directly; separate paragraphs become lines.
  fragment.querySelectorAll('li').forEach(item => {
    let previous = false;
    for (const child of Array.from(item.childNodes)) {
      if (child.nodeName !== 'P' || (child as Element).className) {
        if (child.nodeType !== 3 || (child.nodeValue || '').trim()) previous = false;
        continue;
      }
      if (previous) item.insertBefore(doc.createElement('br'), child);
      (child as Element).replaceWith(...Array.from(child.childNodes));
      previous = true;
    }
  });
  wrapLooseInline(doc, fragment, 'ul');
  fragment.querySelectorAll('blockquote, aside, section').forEach(container => wrapLooseInline(doc, container, 'p'));
  wrapLooseInline(doc, fragment, 'p');

  fragment.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li').forEach(block => {
    if (isEmpty(block)) block.append(doc.createElement('br'));
  });
  fragment.querySelectorAll('blockquote, aside').forEach(container => {
    if (container.children.length) return;
    const paragraph = doc.createElement('p');
    paragraph.append(doc.createElement('br'));
    container.append(paragraph);
  });
  fragment.querySelectorAll('pre > code').forEach(code => {
    if (!code.textContent) code.append(doc.createElement('br'));
  });
  return fragment;
}
