import { renderBlocks } from './blocks.js';
import { renderInline } from './inline.js';
import { codeLanguages, createCodeLanguagePicker } from './code-language.js';
import { importHTML } from './html.js';
import { formatSyntax, serializeInlineMarkdown, serializeMarkdown } from './markdown.js';

export interface EditorOptions {
  /** Initial Markdown. */
  content?: string;
  /** Initial HTML, such as a previous getHTML() result. Used instead of `content` when given. */
  html?: string;
  onChange?: (html: string) => void;
  /** Languages suggested below a code block. Any other name can still be typed. */
  codeLanguages?: readonly string[];
  /**
   * Edit inline Markdown only, such as a table cell: inline formats change as they are typed,
   * block syntax stays text, Enter breaks the line, and Markdown uses newlines for line breaks.
   */
  inline?: boolean;
}

export interface Editor {
  getHTML(): string;
  setMarkdown(markdown: string): void;
  /** The document as Markdown, keeping the syntax each format was written with. */
  getMarkdown(): string;
  /** Load stored HTML for editing; formats show Markdown syntax at the caret. */
  setHTML(html: string): void;
  exec(command: string, value?: string): boolean;
  /** Break the line at the caret, as Shift+Enter does. */
  insertLineBreak(): boolean;
  destroy(): void;
}

type Point = { path: number[]; offset: number };

// The commands an inline editor runs; it has no blocks.
const INLINE_COMMANDS = new Set(['bold', 'italic', 'underline', 'strikeThrough', 'code', 'highlight', 'link', 'clearFormat']);

// Quotes, callouts and code blocks keep their rendered text without source markers.
const UNREVEALED_SYNTAX = 'blockquote, pre, aside.callout';
type Snapshot = { html: string; key: string; anchor: Point | null; focus: Point | null };

function safeUrl(value: string): boolean {
  if (!value || /[\u0000-\u0020\u007f-\u009f\\]/.test(value)) return false;
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(value);
  return !scheme || /^(https?|mailto|tel)$/i.test(scheme[1]);
}

/** Attach the editor to an element in the browser. */
export function createEditor(element: HTMLElement, options: EditorOptions = {}): Editor {
  const doc = element.ownerDocument;
  const inline = options.inline === true;
  const previousAttributes = ['contenteditable', 'role', 'aria-multiline'].map(name => element.getAttribute(name));
  let composing = false;
  let destroyed = false;
  let fullSelectionDeleted = false;
  let compositionEndedAt = -Infinity;
  // A plain Left/Right Arrow that the browser is about to perform natively.
  let arrowEntry: { backward: boolean; revealed: Set<HTMLElement> } | null = null;
  let undoStack: Snapshot[] = [];
  let redoStack: Snapshot[] = [];

  element.setAttribute('contenteditable', 'true');
  element.setAttribute('role', 'textbox');
  element.setAttribute('aria-multiline', 'true');

  // WebKit can keep typing in the preceding format at an empty boundary. A
  // temporary character gives the caret a real, unformatted position.
  function clearEscapeCaretMarkers(root: ParentNode, removeEmpty: boolean) {
    root.querySelectorAll<HTMLElement>('[data-meldrift-escape-caret]').forEach(marker => {
      const walker = doc.createTreeWalker(marker, 4 /* SHOW_TEXT */);
      while (walker.nextNode()) {
        const text = walker.currentNode as Text;
        const index = text.data.indexOf('\u200b');
        if (index !== -1) { text.deleteData(index, 1); break; }
      }
      marker.removeAttribute('data-meldrift-escape-caret');
      const selection = doc.getSelection();
      const holdsCaret = !!selection?.rangeCount && (marker.contains(selection.anchorNode) || marker.contains(selection.focusNode));
      // An unused marker left elsewhere would remain in the HTML as an empty span.
      if (!marker.textContent && !marker.querySelector('br, img, input, hr') && (removeEmpty || !holdsCaret)) marker.remove();
      // Typed text no longer needs the wrapper.
      else if (marker.textContent && !marker.attributes.length) unwrapElement(marker);
    });
  }
  /** Replace an element with its children. Moving nodes resets a selection inside them, so keep it. */
  function unwrapElement(node: Element) {
    const parent = node.parentNode;
    if (!parent) return;
    const index = Array.prototype.indexOf.call(parent.childNodes, node);
    const selection = doc.getSelection();
    const inside = (target: Node | null) => !!target && node.contains(target);
    const keep = (target: Node, offset: number): [Node, number] => target === node ? [parent, index + offset] : [target, offset];
    const anchor = selection?.rangeCount && inside(selection.anchorNode) ? keep(selection.anchorNode!, selection.anchorOffset) : null;
    const focus = selection?.rangeCount && inside(selection.focusNode) ? keep(selection.focusNode!, selection.focusOffset) : null;
    node.replaceWith(...Array.from(node.childNodes));
    if ((anchor || focus) && selection?.rangeCount) {
      const [anchorNode, anchorOffset] = anchor || [selection.anchorNode!, selection.anchorOffset];
      const [focusNode, focusOffset] = focus || [selection.focusNode!, selection.focusOffset];
      selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    }
  }
  // Browsers wrap merged or retyped text in style spans or legacy tags (font,
  // b, i, ...), or add a style to a moved format, to keep its previous look,
  // e.g. when Backspace joins a paragraph to a heading. The user did not write
  // these.
  const STYLE_WRAPPERS = '[style], font, b, i, u, strike';
  let knownStyleWrappers: Set<Element> | null = null;
  function rememberStyleWrappers() {
    knownStyleWrappers = new Set(element.querySelectorAll(STYLE_WRAPPERS));
  }
  function removeBrowserStyleWrappers() {
    const known = knownStyleWrappers;
    knownStyleWrappers = null;
    if (!known) return;
    // Splitting a format, e.g. with Enter inside it, copies it; keep copies.
    const signature = (node: Element) => `${node.tagName} ${node.getAttribute('style') || ''}`;
    const existing = new Set(Array.from(known, signature));
    element.querySelectorAll(STYLE_WRAPPERS).forEach(node => {
      if (known.has(node) || existing.has(signature(node))) return;
      if (/^(SPAN|FONT|B|I|U|STRIKE)$/.test(node.tagName)) unwrapElement(node);
      else node.removeAttribute('style');
    });
  }
  function clearInlineSyntaxAttributes(root: ParentNode) {
    root.querySelectorAll<HTMLElement>('[data-meldrift-syntax-before], [data-meldrift-syntax-after]').forEach(node => {
      node.removeAttribute('data-meldrift-syntax-before');
      node.removeAttribute('data-meldrift-syntax-after');
    });
  }
  function stripInlineEditingMarkup(root: ParentNode) {
    root.querySelectorAll('[data-meldrift-delimiter]').forEach(node => node.remove());
    root.querySelectorAll<HTMLElement>('[data-meldrift-source-open], [data-meldrift-source-close], [data-meldrift-syntax-suppressed]').forEach(node => {
      node.removeAttribute('data-meldrift-source-open');
      node.removeAttribute('data-meldrift-source-close');
      node.removeAttribute('data-meldrift-syntax-suppressed');
    });
    clearInlineSyntaxAttributes(root);
  }
  // Shift+Enter lines are plain <br> line breaks once saved.
  function stripLineEditingMarkup(root: ParentNode) {
    root.querySelectorAll('[data-meldrift-soft-gap]').forEach(node => node.remove());
    root.querySelectorAll('[data-meldrift-soft-caret]').forEach(node => node.replaceWith(...Array.from(node.childNodes)));
    root.querySelectorAll('[data-meldrift-soft-line], [data-meldrift-soft-break], [contenteditable]').forEach(node => {
      node.removeAttribute('data-meldrift-soft-line');
      node.removeAttribute('data-meldrift-soft-break');
      node.removeAttribute('contenteditable');
    });
  }
  function outputHTML(): string {
    if (!element.querySelector('[data-meldrift-escape-caret], [data-meldrift-delimiter], [data-meldrift-source-open], [data-meldrift-syntax-suppressed], [data-meldrift-syntax-before], [data-meldrift-syntax-after], [data-meldrift-soft-gap], [data-meldrift-soft-caret], [data-meldrift-soft-line], [data-meldrift-soft-break], [contenteditable]')) return element.innerHTML;
    const copy = element.cloneNode(true) as HTMLElement;
    clearEscapeCaretMarkers(copy, true);
    stripInlineEditingMarkup(copy);
    stripLineEditingMarkup(copy);
    return copy.innerHTML;
  }
  const notify = () => {
    refreshTableOfContents();
    options.onChange?.(outputHTML());
  };
  function enableTasks() {
    element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach(input => {
      input.removeAttribute('disabled');
      input.setAttribute('contenteditable', 'false');
    });
    element.querySelectorAll<HTMLElement>('aside.callout > .callout-title').forEach(title => {
      title.setAttribute('contenteditable', 'false');
    });
  }
  /** One paragraph of inline Markdown. Newlines are line breaks, and a last empty line keeps its placeholder. */
  function inlineParagraph(markdown: string): string {
    const text = markdown.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD');
    const content = renderInline(text.replace(/\n/g, '<br>'), { annotate: true });
    const placeholder = !content || text.endsWith('\n') ? '<br>' : '';
    return `<p>${content}${placeholder}</p>`;
  }
  function setMarkdown(markdown: string) {
    // Annotated so that each format shows and keeps the syntax it was written with.
    if (inline) {
      element.innerHTML = inlineParagraph(markdown);
    } else {
      element.innerHTML = renderBlocks(markdown.replace(/\0/g, '\uFFFD'), { annotate: true }) || '<p><br></p>';
    }
    enableTasks();
    undoStack = [];
    redoStack = [];
    notify();
  }
  function getMarkdown(): string {
    const copy = element.cloneNode(true) as HTMLElement;
    clearEscapeCaretMarkers(copy, true);
    copy.querySelectorAll('[data-meldrift-delimiter]').forEach(node => node.remove());
    stripLineEditingMarkup(copy);
    return inline ? serializeInlineMarkdown(copy) : serializeMarkdown(copy);
  }
  function setHTML(html: string) {
    element.replaceChildren(importHTML(html, doc));
    if (!element.firstChild) element.innerHTML = '<p><br></p>';
    enableTasks();
    undoStack = [];
    redoStack = [];
    notify();
  }
  function selectionRange(expanded = false): Range | null {
    const selection = doc.getSelection();
    if (!selection || (!expanded && !selection.isCollapsed) || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return element.contains(range.startContainer) && element.contains(range.endContainer) ? range : null;
  }
  function placeCaret(node: Node, offset: number) {
    const selection = doc.getSelection();
    if (!selection) return;
    const range = doc.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  function point(node: Node | null, offset: number): Point | null {
    if (!node || !element.contains(node)) return null;
    // Empty text nodes disappear when innerHTML is restored. Represent a caret
    // in one as a position in its parent instead.
    if (node.nodeType === 3 && !node.nodeValue && node.parentNode) {
      const siblings = Array.from(node.parentNode.childNodes);
      offset = siblings.slice(0, siblings.indexOf(node as ChildNode)).filter(sibling => sibling.nodeType !== 3 || !!sibling.nodeValue).length;
      node = node.parentNode;
    }
    const path: number[] = [];
    while (node !== element && node.parentNode) {
      // Serialization removes empty text nodes and joins adjacent text nodes.
      // Count the nodes that will actually exist after restoring innerHTML.
      let index = 0;
      let inTextRun = false;
      for (const sibling of Array.from(node.parentNode.childNodes)) {
        if (sibling === node) break;
        if (sibling.nodeType === 3) {
          if (sibling.nodeValue && !inTextRun) index++;
          if (sibling.nodeValue) inTextRun = true;
        } else {
          index++;
          inTextRun = false;
        }
      }
      path.unshift(index);
      node = node.parentNode;
    }
    return { path, offset };
  }
  function snapshot(): Snapshot {
    const selection = doc.getSelection();
    return { html: element.innerHTML, key: outputHTML(), anchor: point(selection?.anchorNode || null, selection?.anchorOffset || 0), focus: point(selection?.focusNode || null, selection?.focusOffset || 0) };
  }
  function restore(state: Snapshot) {
    element.innerHTML = state.html;
    const locate = (p: Point | null): Node | null => {
      if (!p) return null;
      let node: Node = element;
      for (const index of p.path) {
        if (!node.childNodes[index]) return null;
        node = node.childNodes[index];
      }
      return node;
    };
    const a = locate(state.anchor), f = locate(state.focus), selection = doc.getSelection();
    if (a && f && state.anchor && state.focus && selection) {
      try { selection.setBaseAndExtent(a, state.anchor.offset, f, state.focus.offset); } catch { /* selection can be invalid after browser normalization */ }
    }
    notify();
  }
  function remember(state = snapshot()) {
    if (undoStack[undoStack.length - 1]?.key !== state.key) undoStack.push(state);
    if (undoStack.length > 200) undoStack.shift();
    redoStack = [];
  }
  function history(redo: boolean) {
    const source = redo ? redoStack : undoStack;
    const destination = redo ? undoStack : redoStack;
    const state = source.pop();
    if (!state) return;
    destination.push(snapshot());
    restore(state);
  }
  function editableBlock(range: Range): HTMLElement | null {
    let node = range.startContainer.nodeType === 1 ? range.startContainer as HTMLElement : range.startContainer.parentElement;
    while (node && node !== element) {
      if (/^(P|DIV|H[1-6]|LI|PRE)$/.test(node.tagName)) return node;
      node = node.parentElement;
    }
    return null;
  }
  function textBeforeCaret(range: Range, block: HTMLElement): string {
    const before = doc.createRange();
    before.selectNodeContents(block);
    before.setEnd(range.startContainer, range.startOffset);
    return before.toString().replace(/\u00a0/g, ' ');
  }
  function isPlainBlock(block: HTMLElement): boolean {
    return Array.from(block.childNodes).every(node => node.nodeType === 3 || node.nodeName === 'BR');
  }

  // Shift+Enter lines share one paragraph. Block rules typed on such a line
  // apply to that line alone, as if it were a paragraph of its own.
  const FENCE_LINE = /^```[\w-]*\s*$/;
  const RULE_LINE = /^(?:-{3,}|\*{3,}|_{3,})\s*$/;
  const LINE_MARKER = /^(#{1,6}|>|[-+*]|\d{1,9}[.)]) $/;
  type CaretLine = {
    before: Element | null;
    after: Element | null;
    text: string;
    textBeforeCaret: string;
    plain: boolean;
  };

  function lineBreaks(block: HTMLElement): Element[] {
    const breaks = Array.from(block.children).filter(child => child.tagName === 'BR');
    const last = breaks[breaks.length - 1];
    if (last) {
      // A final break only keeps an empty last line visible; it does not start a line.
      const rest = doc.createRange();
      rest.setStartAfter(last);
      rest.setEnd(block, block.childNodes.length);
      if (!rest.toString() && !rest.cloneContents().querySelector('br, img, input')) {
        breaks.pop();
      }
    }
    return breaks;
  }

  function caretLine(range: Range, block: HTMLElement): CaretLine {
    let before: Element | null = null;
    let after: Element | null = null;
    for (const lineBreak of lineBreaks(block)) {
      const lineStart = doc.createRange();
      lineStart.setStartAfter(lineBreak);
      if (lineStart.compareBoundaryPoints(0 /* START_TO_START */, range) <= 0) {
        before = lineBreak;
      } else {
        after = lineBreak;
        break;
      }
    }

    const line = doc.createRange();
    if (before) {
      line.setStartAfter(before);
    } else {
      line.setStart(block, 0);
    }
    if (after) {
      line.setEndBefore(after);
    } else {
      line.setEnd(block, block.childNodes.length);
    }
    const contents = line.cloneContents();
    contents.querySelectorAll('[data-meldrift-soft-gap]').forEach(node => node.remove());
    contents.querySelectorAll('[data-meldrift-soft-caret]').forEach(node => node.replaceWith(...Array.from(node.childNodes)));

    const beforeCaret = line.cloneRange();
    beforeCaret.setEnd(range.startContainer, range.startOffset);
    return {
      before,
      after,
      text: (contents.textContent || '').replace(/ /g, ' '),
      textBeforeCaret: beforeCaret.toString().replace(/ /g, ' '),
      plain: Array.from(contents.childNodes).every(node => node.nodeType === 3 || node.nodeName === 'BR'),
    };
  }

  /** Move the caret's line into a paragraph of its own; the lines after it go to another one. */
  function isolateLine(block: HTMLElement, line: CaretLine): HTMLElement {
    if (line.after) {
      splitAtLineBreak(block, line.after);
    }
    return line.before ? splitAtLineBreak(block, line.before) : block;
  }

  function splitAtLineBreak(block: HTMLElement, lineBreak: Element): HTMLElement {
    const tail = doc.createRange();
    tail.setStartAfter(lineBreak);
    tail.setEnd(block, block.childNodes.length);
    const paragraph = doc.createElement('p');
    paragraph.append(tail.extractContents());
    lineBreak.remove();

    // The editing markup of the removed break leads the new paragraph.
    for (let node = paragraph.firstChild; node; node = paragraph.firstChild) {
      if (node.nodeType === 3 && !node.nodeValue) {
        node.remove();
      } else if (node.nodeType === 1 && (node as HTMLElement).hasAttribute('data-meldrift-soft-gap')) {
        node.remove();
      } else if (node.nodeType === 1 && (node as HTMLElement).hasAttribute('data-meldrift-soft-caret')) {
        node.replaceWith(...Array.from(node.childNodes));
      } else {
        break;
      }
    }

    block.after(paragraph);
    for (const part of [block, paragraph]) {
      if (part.querySelector('br[data-meldrift-soft-line]')) {
        part.dataset.meldriftSoftBreak = part.dataset.meldriftSoftBreak || 'line';
      } else if (part.dataset.meldriftSoftBreak === 'line') {
        delete part.dataset.meldriftSoftBreak;
      }
      if (!part.textContent && !part.querySelector('br, img, input')) {
        part.append(doc.createElement('br'));
      }
    }
    return paragraph;
  }

  /** A block marker typed at the start of a Shift+Enter line turns only that line into the block. */
  function isolateMarkerLine(range: Range): Range | null {
    const block = editableBlock(range);
    if (!block || !/^(P|DIV)$/.test(block.tagName)) {
      return null;
    }
    const line = caretLine(range, block);
    const marker = LINE_MARKER.exec(line.textBeforeCaret);
    if ((!line.before && !line.after) || !marker) {
      return null;
    }
    // A heading keeps the text after its marker; the other blocks start empty.
    if (!marker[1].startsWith('#') && line.textBeforeCaret !== line.text) {
      return null;
    }

    const offset = textOffset(range.startContainer, range.startOffset);
    isolateLine(block, line);
    const [node, position] = textPoint(offset, false);
    placeCaret(node, position);
    return selectionRange();
  }
  function applyHeadingRule(range: Range): boolean {
    const block = editableBlock(range);
    // In a heading, the same marker changes its level.
    if (block && /^(P|DIV|H[1-6])$/.test(block.tagName)) {
      const prefix = doc.createRange();
      prefix.setStart(block, 0);
      prefix.setEnd(range.startContainer, range.startOffset);
      const marker = /^(#{1,6})[ \u00a0]$/.exec(prefix.toString());
      // WebKit may wrap editable text in spans. A wrapper is harmless here,
      // but a previous line break or embedded element means the marker is not
      // at the beginning of this block and must not convert the whole block.
      const prefixContents = prefix.cloneContents();
      if (!marker || prefixContents.querySelector('br, input, img, hr, [contenteditable="false"], a, code, p, div, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre')) return false;

      prefix.deleteContents();
      const heading = doc.createElement(`h${marker[1].length}`);
      for (const attr of Array.from(block.attributes)) heading.setAttribute(attr.name, attr.value);
      while (block.firstChild) heading.append(block.firstChild);
      if (!heading.firstChild || (!heading.textContent && !heading.querySelector('br, input, img'))) {
        heading.append(doc.createElement('br'));
      }
      block.replaceWith(heading);
      placeCaret(heading, 0);
      return true;
    }

    // An emptied contenteditable can contain a text node directly in the root,
    // especially after native deletion. Treat its first line as a paragraph.
    const node = range.startContainer;
    if (node.nodeType !== 3 || node.parentNode !== element) return false;
    for (let previous = node.previousSibling; previous; previous = previous.previousSibling) {
      if (previous.nodeType !== 3 || previous.nodeValue) return false;
    }
    const text = node as Text;
    const marker = /^(#{1,6})[ \u00a0]$/.exec(text.data.slice(0, range.startOffset));
    if (!marker || /[\r\n]/.test(text.data)) return false;
    text.deleteData(0, range.startOffset);
    const heading = doc.createElement(`h${marker[1].length}`);
    element.insertBefore(heading, text);
    let current: Node | null = text;
    while (current) {
      if (current.nodeType === 1 && /^(BR|P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|PRE|HR|NAV|ASIDE|SECTION|TABLE)$/.test((current as Element).tagName)) break;
      const next: Node | null = current.nextSibling;
      heading.append(current);
      current = next;
    }
    // A root-level BR terminates the line; the heading itself provides the
    // separation, so retain it only as an empty-heading placeholder.
    if (current?.nodeName === 'BR') current.parentNode?.removeChild(current);
    if (!heading.textContent && !heading.querySelector('br, input, img')) heading.append(doc.createElement('br'));
    placeCaret(heading, 0);
    return true;
  }
  function applyBlockRule(caret: Range): boolean {
    const range = isolateMarkerLine(caret) || caret;
    if (applyHeadingRule(range)) return true;
    const block = editableBlock(range);
    if (!block || !isPlainBlock(block)) return false;
    const text = (block.textContent || '').replace(/\u00a0/g, ' ');
    if (textBeforeCaret(range, block) !== text) return false;
    if (block.tagName === 'LI') {
      const task = /^\[([ xX])\] $/.exec(text);
      if (!task) return false;
      const checkbox = doc.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.setAttribute('contenteditable', 'false');
      if (task[1] !== ' ') checkbox.setAttribute('checked', '');
      block.replaceChildren(checkbox, doc.createTextNode(' '));
      placeCaret(block.lastChild!, 1);
      return true;
    }
    if (!/^(P|DIV)$/.test(block.tagName)) return false;
    const match = /^(#{1,6}|>|[-+*]|\d{1,9}[.)]) $/.exec(text);
    if (!match) return false;
    const marker = match[1];
    let target: HTMLElement;
    let wrapper: HTMLElement;
    if (marker[0] === '#') wrapper = target = doc.createElement(`h${marker.length}`);
    else if (marker === '>') {
      wrapper = doc.createElement('blockquote');
      target = doc.createElement('p');
      wrapper.append(target);
    } else {
      wrapper = doc.createElement(/^\d/.test(marker) ? 'ol' : 'ul');
      if (wrapper.tagName === 'OL' && parseInt(marker, 10) !== 1) (wrapper as HTMLOListElement).start = parseInt(marker, 10);
      target = doc.createElement('li');
      wrapper.append(target);
    }
    target.append(doc.createElement('br'));
    block.replaceWith(wrapper);
    placeCaret(target, 0);
    return true;
  }

  /** Refresh generated contents without replacing the editable document. */
  function refreshTableOfContents(): void {
    const contents = Array.from(element.querySelectorAll<HTMLElement>('nav.table-of-contents'));
    if (!contents.length) return;
    const counts = new Map<string, number>();
    // Generated heading anchors must not shadow footnotes or other IDs in the
    // document. Their existing links must keep pointing to the original node.
    const used = new Set(Array.from(element.querySelectorAll<HTMLElement>('[id]'))
      .filter(node => !/^H[1-6]$/.test(node.tagName) && !node.closest('nav.table-of-contents'))
      .map(node => node.id).filter(Boolean));
    const headings = Array.from(element.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'));
    const headingText = (heading: HTMLElement) => {
      const copy = heading.cloneNode(true) as HTMLElement;
      clearEscapeCaretMarkers(copy, true);
      stripInlineEditingMarkup(copy);
      copy.querySelectorAll('sup[id^="fnref-"]').forEach(node => node.remove());
      return copy.textContent || '';
    };
    for (const heading of headings) {
      const text = headingText(heading);
      const base = text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-') || 'heading';
      let count = counts.get(base) || 0;
      let id = count ? `${base}-${count}` : base;
      while (used.has(id)) id = `${base}-${++count}`;
      counts.set(base, count + 1);
      used.add(id);
      if (heading.id !== id) heading.id = id;
    }
    for (const nav of contents) {
      nav.setAttribute('contenteditable', 'false');
      nav.setAttribute('aria-label', '목차');
      const list = doc.createElement('ul');
      for (const heading of headings) {
        const item = doc.createElement('li');
        item.className = `toc-level-${heading.tagName.slice(1)}`;
        const link = doc.createElement('a');
        link.setAttribute('href', `#${heading.id}`);
        link.textContent = headingText(heading);
        item.append(link);
        list.append(item);
      }
      if (nav.innerHTML !== list.outerHTML) nav.replaceChildren(list);
    }
  }

  function canFinishCallout(range: Range): boolean {
    const block = editableBlock(range);
    if (!block || !/^(P|DIV)$/.test(block.tagName) || !isPlainBlock(block)) return false;
    const quote = block.parentElement;
    const text = (block.textContent || '').replace(/\u00a0/g, ' ');
    return quote?.tagName === 'BLOCKQUOTE' && quote.firstElementChild === block &&
      /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i.test(text) && textBeforeCaret(range, block) === text;
  }

  function applyDocumentRule(range: Range, finishCallout = false): boolean {
    const block = editableBlock(range);
    if (!block || !/^(P|DIV)$/.test(block.tagName) || !isPlainBlock(block)) return false;
    const text = block.textContent || '';
    if (textBeforeCaret(range, block) !== text.replace(/\u00a0/g, ' ')) return false;
    const quote = block.parentElement;
    const callout = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i.exec(text);
    if (finishCallout && callout && quote?.tagName === 'BLOCKQUOTE' && quote.firstElementChild === block) {
      const kind = callout[1].toLowerCase();
      const aside = doc.createElement('aside');
      aside.className = `callout callout-${kind}`;
      const title = doc.createElement('p');
      title.className = 'callout-title';
      title.setAttribute('contenteditable', 'false');
      title.textContent = kind[0].toUpperCase() + kind.slice(1);
      const body = doc.createElement('p');
      body.append(doc.createElement('br'));
      block.remove();
      aside.append(title, body);
      while (quote.firstChild) aside.append(quote.firstChild);
      quote.replaceWith(aside);
      placeCaret(body, 0);
      return true;
    }
    if (/^\[toc\]$/i.test(text) && block.parentElement === element) {
      const nav = doc.createElement('nav');
      nav.className = 'table-of-contents';
      const paragraph = doc.createElement('p');
      paragraph.append(doc.createElement('br'));
      block.replaceWith(nav, paragraph);
      placeCaret(paragraph, 0);
      return true;
    }
    return false;
  }
  function applyInlineRule(range: Range): boolean {
    const node = range.startContainer;
    if (node.nodeType !== 3 || !node.parentElement || node.parentElement.closest('code, pre, a')) return false;
    const before = (node.nodeValue || '').slice(0, range.startOffset);
    const rules: Array<{ pattern: RegExp; tag: string; link?: boolean; combined?: boolean; html?: boolean; emoji?: boolean }> = [
      { pattern: /\[([^\]\n]+)\]\(([^\s()]+)(?:[ \t]+"([^"\n]*)")?\)$/, tag: 'a', link: true },
      { pattern: /<(https?:\/\/[^<>\s]+)>$/i, tag: 'a', link: true },
      { pattern: /\*\*\*([^*\s](?:[^*\n]*?[^*\s])?)\*\*\*$/, tag: 'strong', combined: true },
      { pattern: /___([^_\s](?:[^_\n]*?[^_\s])?)___$/, tag: 'strong', combined: true },
      { pattern: /\*\*([^*\s](?:[^\n]*?[^*\s])?)\*\*$/, tag: 'strong' },
      { pattern: /__([^_\s](?:[^\n]*?[^_\s])?)__$/, tag: 'strong' },
      { pattern: /~~(\S(?:[^\n]*?\S)?)~~$/, tag: 'del' },
      { pattern: /==(\S(?:[^\n]*?\S)?)==$/, tag: 'mark' },
      { pattern: /`([^`\n]+)`$/, tag: 'code' },
      { pattern: /~([^~\s](?:[^~\n]*?[^~\s])?)~$/, tag: 'sub' },
      { pattern: /\^([^\^\s](?:[^\^\n]*?[^\^\s])?)\^$/, tag: 'sup' },
      { pattern: /<br\s*\/?>$/i, tag: 'html', html: true },
      { pattern: /<(u|small|sup|sub|kbd)>([^<>\n]*)<\/\1>$/i, tag: 'html', html: true },
      { pattern: /<span\s+style=(?:"[^"\n]*"|'[^'\n]*')>([^<>\n]*)<\/span>$/i, tag: 'html', html: true },
      { pattern: /<ruby>([^<>\n]*)<rt>([^<>\n]*)<\/rt><\/ruby>$/i, tag: 'html', html: true },
      { pattern: /:[a-z0-9_+-]+:$/i, tag: 'emoji', emoji: true },
      { pattern: /\*([^*\s](?:[^*\n]*?[^*\s])?)\*$/, tag: 'em' },
      { pattern: /_([^_\s](?:[^_\n]*?[^_\s])?)_$/, tag: 'em' },
    ];
    for (const rule of rules) {
      const match = rule.pattern.exec(before);
      if (!match || (match.index > 0 && before[match.index - 1] === '\\')) continue;
      // A shortcode may contain underscores. Do not turn a partial, still
      // unfinished shortcode into italic text before its closing colon.
      if ((rule.tag === 'em' || rule.tag === 'strong') && match[0][0] === '_' &&
          /(?:^|\s):[a-z\d_+-]*$/i.test(before.slice(0, match.index))) continue;
      if ((rule.tag === 'em' || rule.tag === 'strong' || rule.tag === 'sub') &&
          match.index > 0 && before[match.index - 1] === match[0][0]) continue;
      let replacement: Node;
      if (rule.emoji) {
        const rendered = renderInline(match[0]);
        if (rendered === match[0] || /[<&]/.test(rendered)) continue;
        replacement = doc.createTextNode(rendered);
      } else if (rule.html) {
        // The compiler owns the HTML allowlist. If it rejects a tag or style,
        // leave the typed source as text rather than inserting arbitrary HTML.
        const template = doc.createElement('template');
        template.innerHTML = renderInline(match[0]);
        if (template.content.childNodes.length !== 1 || template.content.firstChild?.nodeType !== 1) continue;
        replacement = template.content.firstChild;
      } else {
        const formatted = doc.createElement(rule.tag);
        if (rule.link) {
          const auto = match[0][0] === '<';
          const url = auto ? match[1] : match[2];
          if (!safeUrl(url)) continue;
          formatted.textContent = auto ? url : match[1];
          formatted.setAttribute('href', url);
          if (!auto && match[3] !== undefined) formatted.setAttribute('title', match[3]);
        } else if (rule.combined) {
          const emphasis = doc.createElement('em');
          emphasis.textContent = match[1];
          formatted.append(emphasis);
        } else formatted.textContent = match[1];
        replacement = formatted;
      }
      const replacementRange = doc.createRange();
      let sourceSyntax: [string, string] | null = null;
      if (replacement.nodeType === 1 && (replacement as HTMLElement).tagName !== 'BR') {
        if (rule.link) {
          const auto = match[0].startsWith('<');
          sourceSyntax = auto ? ['<', '>'] : ['[', match[0].slice(1 + match[1].length)];
        } else if (rule.html) {
          const openEnd = match[0].indexOf('>') + 1;
          const closeStart = match[0].lastIndexOf('</');
          if (openEnd && closeStart >= openEnd) sourceSyntax = [match[0].slice(0, openEnd), match[0].slice(closeStart)];
        } else if (!rule.emoji) {
          const start = match[0].indexOf(match[1]);
          if (start >= 0) sourceSyntax = [match[0].slice(0, start), match[0].slice(start + match[1].length)];
        }
        if (sourceSyntax) {
          (replacement as HTMLElement).dataset.meldriftSourceOpen = sourceSyntax[0];
          (replacement as HTMLElement).dataset.meldriftSourceClose = sourceSyntax[1];
          if (rule.combined) (replacement as HTMLElement).firstElementChild?.setAttribute('data-meldrift-syntax-suppressed', '');
        }
      }
      replacementRange.setStart(node, match.index);
      replacementRange.setEnd(node, range.startOffset);
      replacementRange.deleteContents();
      replacementRange.insertNode(replacement);
      const after = doc.createTextNode('');
      replacement.parentNode!.insertBefore(after, replacement.nextSibling);
      if (rule.html && /^<br\s*\/?>$/i.test(match[0])) {
        let following = after.nextSibling;
        while (following?.nodeType === 3 && !following.nodeValue) following = following.nextSibling;
        if (!following) after.parentNode!.appendChild(doc.createElement('br'));
      }
      if (sourceSyntax && replacement.nodeType === 1 && !(replacement as HTMLElement).closest(UNREVEALED_SYNTAX)) {
        const [, closing] = showInlineDelimiters(replacement as HTMLElement, sourceSyntax);
        placeCaret(closing.firstChild!, sourceSyntax[1].length);
      } else if (replacement.nodeType === 1 && (replacement as HTMLElement).tagName !== 'BR') {
        // Without visible delimiters, an empty text node after the format is
        // not a stable caret position; browsers would keep typing inside it.
        const caret = doc.createElement('span');
        caret.dataset.meldriftEscapeCaret = '';
        caret.append(doc.createTextNode('\u200b'));
        after.replaceWith(caret);
        placeCaret(caret.firstChild!, 1);
      } else placeCaret(after, 0);
      return true;
    }
    return false;
  }
  function transform() {
    const range = selectionRange();
    if (!range) {
      return;
    }
    if (inline) {
      applyInlineRule(range);
    } else {
      applyBlockRule(range) || applyDocumentRule(range) || applyInlineRule(range);
    }
  }
  function insertText(text: string) {
    const range = selectionRange(true);
    if (!range) return false;
    range.deleteContents();
    const node = doc.createTextNode(text);
    range.insertNode(node);
    placeCaret(node, text.length);
    return true;
  }
  function wrapSelection(tag: string, attributes?: Record<string, string>): boolean {
    const range = selectionRange(true);
    if (!range || range.collapsed) return false;
    const replacement = doc.createElement(tag);
    if (attributes) for (const [key, value] of Object.entries(attributes)) replacement.setAttribute(key, value);
    replacement.append(range.extractContents());
    range.insertNode(replacement);
    placeCaret(replacement.parentNode!, Array.prototype.indexOf.call(replacement.parentNode!.childNodes, replacement) + 1);
    return true;
  }
  // Text directly in a container is the whitespace between blocks; it moves
  // when blocks are restructured, so positions do not count it.
  const BLOCK_CONTAINERS = /^(UL|OL|BLOCKQUOTE|ASIDE|SECTION|NAV|TABLE|THEAD|TBODY|TR)$/;
  function contentTexts(): TreeWalker {
    return doc.createTreeWalker(element, 4 /* SHOW_TEXT */, {
      acceptNode(node) {
        const parent = node.parentElement;
        const content = !!parent && parent !== element && !BLOCK_CONTAINERS.test(parent.tagName) && !parent.closest('[data-meldrift-delimiter]');
        return content ? 1 /* ACCEPT */ : 2 /* REJECT */;
      },
    });
  }
  /** A position as the number of content characters before it, not counting shown syntax. */
  function textOffset(node: Node, offset: number): number {
    const boundary = doc.createRange();
    boundary.setStart(node, offset);
    const walker = contentTexts();
    let count = 0;
    while (walker.nextNode()) {
      const text = walker.currentNode as Text;
      if (text === node) return count + offset;
      if (boundary.comparePoint(text, 0) >= 0) return count;
      count += text.data.length;
    }
    return count;
  }
  /** The text position at a character offset; at a text boundary, the next or the previous text. */
  function textPoint(offset: number, forward: boolean): [Node, number] {
    const walker = contentTexts();
    let last: Text | null = null;
    while (walker.nextNode()) {
      const text = walker.currentNode as Text;
      if (offset < text.data.length || (offset === text.data.length && !forward)) return [text, offset];
      offset -= text.data.length;
      last = text;
    }
    return last ? [last, last.data.length] : [element, element.childNodes.length];
  }
  /**
   * A selection as character offsets. A caret in a block without text has no
   * offset of its own, so it is kept by the block's placeholder, which moves
   * with the block's content when the block is replaced.
   */
  type SavedSelection = [number, number] & { empty?: Node };
  function saveSelection(): SavedSelection | null {
    const range = selectionRange(true);
    if (!range) return null;
    const saved = [textOffset(range.startContainer, range.startOffset), textOffset(range.endContainer, range.endOffset)] as SavedSelection;
    const block = editableBlock(range);
    if (block && range.collapsed && !(block.textContent || '').replace(/\u200b/g, '')) saved.empty = block.firstChild ?? block;
    return saved;
  }
  function restoreSelection(saved: SavedSelection) {
    const selection = doc.getSelection();
    if (!selection) return;
    const empty = saved.empty;
    if (empty && element.contains(empty) && empty !== element) {
      if (empty.nodeType === 1 && !(empty as Element).matches('br')) placeCaret(empty, 0);
      else placeCaret(empty.parentNode!, Array.prototype.indexOf.call(empty.parentNode!.childNodes, empty));
      return;
    }
    const [start, end] = saved;
    const [startNode, startOffset] = textPoint(start, start !== end);
    const [endNode, endOffset] = start === end ? [startNode, startOffset] : textPoint(end, false);
    selection.setBaseAndExtent(startNode, startOffset, endNode, endOffset);
  }
  /** Shown syntax is not content; it comes back for the new selection. */
  function hideSyntax() {
    element.querySelectorAll('[data-meldrift-delimiter]').forEach(delimiter => delimiter.remove());
  }
  /** The block of the selection when it starts and ends in that one block. */
  function selectedBlock(): HTMLElement | null {
    const range = selectionRange(true);
    if (!range) return null;
    const end = range.cloneRange();
    end.collapse(false);
    const block = editableBlock(range);
    return block && block === editableBlock(end) ? block : null;
  }
  function closestIn(node: Node, selector: string, container: HTMLElement): HTMLElement | null {
    const found = (node.nodeType === 1 ? node as HTMLElement : node.parentElement)?.closest<HTMLElement>(selector);
    return found && container.contains(found) && found !== container ? found : null;
  }
  const INLINE_FORMATS = 'strong, b, em, i, u, del, s, strike, mark, code, sub, sup, small, kbd, span[style], font';
  function removeEmptyFormats(block: HTMLElement) {
    block.querySelectorAll<HTMLElement>(`${INLINE_FORMATS}, a`).forEach(format => {
      if (!format.textContent && !format.querySelector('br, img, input')) format.remove();
    });
  }
  function wrapOffsets(start: number, end: number, tag: string, selector: string) {
    const range = doc.createRange();
    range.setStart(...textPoint(start, true));
    range.setEnd(...textPoint(end, false));
    const contents = range.extractContents();
    contents.querySelectorAll(selector).forEach(format => format.replaceWith(...Array.from(format.childNodes)));
    const wrapper = doc.createElement(tag);
    wrapper.append(contents);
    range.insertNode(wrapper);
  }
  /** The character offsets of the word at a caret. */
  function wordAt(range: Range): [number, number] | null {
    const node = range.startContainer;
    if (node.nodeType !== 3) return null;
    const text = (node as Text).data, letter = /[\p{L}\p{N}_]/u;
    let start = range.startOffset, end = start;
    while (start > 0 && letter.test(text[start - 1])) start--;
    while (end < text.length && letter.test(text[end])) end++;
    if (start === end) return null;
    const base = textOffset(node, 0);
    return [base + start, base + end];
  }
  // Formats made empty at the caret to type into; removed if the caret leaves them unused.
  const emptyFormats = new Set<HTMLElement>();
  function dropUnusedFormats() {
    const range = selectionRange(true);
    for (const format of emptyFormats) {
      const used = (format.textContent || '').replace(/​/g, '');
      if (!used && element.contains(format) && range && format.contains(range.startContainer)) continue;
      emptyFormats.delete(format);
      if (!used) format.remove();
    }
  }
  /** Bold, italic and the other inline formats: on for the selection or word, or off where it already is. */
  function toggleInline(tag: string, selector: string): boolean {
    const block = selectedBlock();
    const saved = saveSelection();
    if (!block || !saved || block.tagName === 'PRE') return false;
    hideSyntax();
    restoreSelection(saved);
    const range = selectionRange(true)!;
    const owner = closestIn(range.commonAncestorContainer, selector, block);
    const [start, end] = saved;
    if (owner) {
      const from = textOffset(owner, 0), to = textOffset(owner, owner.childNodes.length);
      unwrapElement(owner);
      // Selected text inside a format leaves the rest of it formatted.
      if (start !== end && from < start) wrapOffsets(from, start, tag, selector);
      if (start !== end && end < to) wrapOffsets(end, to, tag, selector);
    } else if (start !== end) wrapOffsets(start, end, tag, selector);
    else {
      const word = wordAt(range);
      if (word) wrapOffsets(word[0], word[1], tag, selector);
      else {
        // Nothing to format: an empty format to type into, its syntax shown like Typora.
        const format = doc.createElement(tag);
        const caret = doc.createElement('span');
        caret.dataset.meldriftEscapeCaret = '';
        caret.append(doc.createTextNode('​'));
        format.append(caret);
        range.insertNode(format);
        placeCaret(caret.firstChild!, 1);
        emptyFormats.add(format);
        return true;
      }
    }
    removeEmptyFormats(block);
    block.normalize();
    restoreSelection(saved);
    return true;
  }
  /** Remove inline formats from the selection, or from around the caret. */
  function clearFormat(): boolean {
    const saved = saveSelection();
    if (!saved) return false;
    hideSyntax();
    restoreSelection(saved);
    const range = selectionRange(true)!;
    const formats = new Set<HTMLElement>();
    for (const node of [range.startContainer, range.endContainer]) {
      for (let format = closestIn(node, INLINE_FORMATS, element); format; format = closestIn(format.parentNode!, INLINE_FORMATS, element)) formats.add(format);
    }
    if (!range.collapsed) element.querySelectorAll<HTMLElement>(INLINE_FORMATS).forEach(format => { if (range.intersectsNode(format)) formats.add(format); });
    for (const format of formats) if (format.closest('pre')) formats.delete(format);
    if (!formats.size) return false;
    formats.forEach(format => unwrapElement(format));
    element.normalize();
    restoreSelection(saved);
    return true;
  }
  /** Write `[text](` around the selection or word, so typing the address and `)` makes the link; in a link, remove it. */
  function toggleLink(): boolean {
    const block = selectedBlock();
    const saved = saveSelection();
    if (!block || !saved || block.tagName === 'PRE') return false;
    hideSyntax();
    restoreSelection(saved);
    const range = selectionRange(true)!;
    const link = closestIn(range.commonAncestorContainer, 'a', block);
    if (link) {
      unwrapElement(link);
      block.normalize();
      restoreSelection(saved);
      return true;
    }
    const [start, end] = saved[0] === saved[1] ? wordAt(range) || saved : saved;
    if (start === end) {
      const text = doc.createTextNode('[](');
      range.insertNode(text);
      placeCaret(text, 1);
      return true;
    }
    const insert = (offset: number, forward: boolean, value: string) => {
      const at = doc.createRange();
      at.setStart(...textPoint(offset, forward));
      at.insertNode(doc.createTextNode(value));
    };
    insert(end, false, '](');
    insert(start, true, '[');
    block.normalize();
    restoreSelection([end + 3, end + 3]);
    return true;
  }
  function replaceBlock(block: HTMLElement, tag: string): HTMLElement {
    const next = doc.createElement(tag);
    while (block.firstChild) next.append(block.firstChild);
    if (!next.firstChild) next.append(doc.createElement('br'));
    block.replaceWith(next);
    return next;
  }
  /** Change a paragraph or heading to a heading level, or 0 for a paragraph; the same heading again makes a paragraph. */
  function setHeading(level: number): boolean {
    const block = selectedBlock();
    const saved = saveSelection();
    if (!block || !saved || !/^(P|DIV|H[1-6])$/.test(block.tagName)) return false;
    const tag = level && block.tagName !== `H${level}` ? `h${level}` : 'p';
    if (block.tagName !== tag.toUpperCase()) replaceBlock(block, tag);
    restoreSelection(saved);
    return true;
  }
  /** One heading level up (larger, from a paragraph to heading 6) or down (to a paragraph after heading 6). */
  function stepHeading(step: number): boolean {
    const block = selectedBlock();
    if (!block || !/^(P|DIV|H[1-6])$/.test(block.tagName)) return false;
    const level = /^H\d$/.test(block.tagName) ? Number(block.tagName[1]) : 7;
    const next = Math.min(7, Math.max(1, level + step));
    return next === level || setHeading(next === 7 ? 0 : next);
  }
  function toggleQuote(): boolean {
    const block = selectedBlock();
    const saved = saveSelection();
    if (!block || !saved) return false;
    const quote = closestIn(block, 'blockquote', element);
    if (quote) quote.replaceWith(...Array.from(quote.childNodes));
    else {
      let target: HTMLElement = block;
      // A list item is quoted with its whole list.
      while (target.parentElement && target.parentElement !== element && /^(LI|UL|OL)$/.test(target.tagName)) target = target.parentElement;
      if (target.tagName === 'DIV') target = replaceBlock(target, 'p');
      const wrapper = doc.createElement('blockquote');
      target.replaceWith(wrapper);
      wrapper.append(target);
    }
    restoreSelection(saved);
    return true;
  }
  function createTaskBox(): HTMLInputElement {
    const box = doc.createElement('input');
    box.type = 'checkbox';
    box.setAttribute('contenteditable', 'false');
    return box;
  }
  /** Remove a task checkbox and the space after it; returns whether there was one. */
  function removeTaskBox(item: HTMLElement): boolean {
    const box = item.querySelector(':scope > input[type="checkbox"]');
    if (!box) return false;
    const space = box.nextSibling;
    box.remove();
    if (space?.nodeType === 3 && (space as Text).data.startsWith(' ')) (space as Text).deleteData(0, 1);
    return true;
  }
  function listItemToParagraph(item: HTMLElement) {
    const list = item.parentElement!;
    const nested = Array.from(item.children).filter(child => /^(UL|OL)$/.test(child.tagName));
    nested.forEach(child => child.remove());
    const paragraph = replaceBlock(item, 'p');
    const following: Element[] = [];
    for (let next = paragraph.nextElementSibling; next; next = next.nextElementSibling) following.push(next);
    const rest = following.length ? list.cloneNode(false) as HTMLElement : null;
    if (rest) {
      rest.removeAttribute('start');
      rest.append(...following);
    }
    list.after(paragraph, ...nested, ...(rest ? [rest] : []));
    if (!list.children.length) list.remove();
  }
  /** Bulleted, numbered or task list: make the block a list item, change the list, or turn the item back into a paragraph. */
  function toggleList(kind: 'ul' | 'ol' | 'task'): boolean {
    const block = selectedBlock();
    const saved = saveSelection();
    if (!block || !saved || block.tagName === 'PRE') return false;
    const tag = kind === 'ol' ? 'OL' : 'UL';
    const start = textOffset(block, 0);
    // A checkbox adds a space before the text, and removing it takes one away.
    const shift = (by: number) => saved.forEach((offset, index) => { if (offset >= start) saved[index] = Math.max(start, offset + by); });
    if (block.tagName === 'LI') {
      const list = block.parentElement!;
      const isTask = !!block.querySelector(':scope > input[type="checkbox"]');
      const current = isTask ? 'task' : list.tagName.toLowerCase();
      if (current === kind) {
        if (removeTaskBox(block)) shift(-1);
        listItemToParagraph(block);
      } else if (kind === 'task') {
        block.prepend(createTaskBox(), doc.createTextNode(' '));
        shift(1);
      } else {
        if (removeTaskBox(block)) shift(-1);
        if (list.tagName !== tag) {
          const replacement = doc.createElement(tag);
          replacement.append(...Array.from(list.childNodes));
          list.replaceWith(replacement);
        }
      }
    } else if (/^(P|DIV|H[1-6])$/.test(block.tagName)) {
      const item = replaceBlock(block, 'li');
      if (kind === 'task') {
        item.prepend(createTaskBox(), doc.createTextNode(' '));
        shift(1);
      }
      const previous = item.previousElementSibling, next = item.nextElementSibling;
      if (previous?.tagName === tag) {
        previous.append(item);
        if (next?.tagName === tag) {
          previous.append(...Array.from(next.childNodes));
          next.remove();
        }
      } else {
        const list = doc.createElement(tag);
        item.replaceWith(list);
        list.append(item);
      }
    } else return false;
    restoreSelection(saved);
    return true;
  }
  /** Make the block a code block, or the code block paragraphs again. */
  function toggleCodeBlock(): boolean {
    const block = selectedBlock();
    if (!block) return false;
    if (block.tagName === 'PRE') {
      const lines = (block.textContent || '').replace(/​/g, '').replace(/\n$/, '').split('\n');
      const paragraphs = lines.map(line => {
        const paragraph = doc.createElement('p');
        paragraph.append(line ? doc.createTextNode(line) : doc.createElement('br'));
        return paragraph;
      });
      block.replaceWith(...paragraphs);
      placeCaret(paragraphs[0], 0);
      return true;
    }
    if (!/^(P|DIV|H[1-6])$/.test(block.tagName)) return false;
    hideSyntax();
    let text = '';
    const walker = doc.createTreeWalker(block, 5 /* SHOW_ELEMENT | SHOW_TEXT */);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === 3) text += (node as Text).data;
      else if (node.nodeName === 'BR') text += '\n';
    }
    text = text.replace(/​/g, '').replace(/\n$/, '');
    const pre = doc.createElement('pre'), code = doc.createElement('code');
    code.append(text ? doc.createTextNode(text) : doc.createElement('br'));
    pre.append(code);
    block.replaceWith(pre);
    placeCaret(code, code.childNodes.length);
    return true;
  }
  function insertRule(): boolean {
    const block = selectedBlock();
    if (!block || !/^(P|DIV|H[1-6])$/.test(block.tagName)) return false;
    const hr = doc.createElement('hr'), paragraph = doc.createElement('p');
    paragraph.append(doc.createElement('br'));
    if (!(block.textContent || '').replace(/​/g, '').trim() && !block.querySelector('img, input')) block.replaceWith(hr, paragraph);
    else block.after(hr, paragraph);
    placeCaret(paragraph, 0);
    return true;
  }
  /** Nest a list item under the item before it. */
  function indentItem(): boolean {
    const item = selectedBlock();
    const saved = saveSelection();
    const previous = item?.previousElementSibling;
    if (!item || !saved || item.tagName !== 'LI' || previous?.tagName !== 'LI') return false;
    let list = previous.lastElementChild;
    if (!list || !/^(UL|OL)$/.test(list.tagName)) {
      list = doc.createElement(item.parentElement!.tagName);
      previous.append(list);
    }
    list.append(item);
    restoreSelection(saved);
    return true;
  }
  /** Move a nested list item out to its parent list; the items after it become its own nested list. */
  function outdentItem(): boolean {
    const item = selectedBlock();
    const saved = saveSelection();
    const list = item?.parentElement;
    const parent = list?.parentElement;
    if (!item || !saved || !list || !parent || item.tagName !== 'LI' || parent.tagName !== 'LI') return false;
    const following: Element[] = [];
    for (let next = item.nextElementSibling; next; next = next.nextElementSibling) following.push(next);
    if (following.length) {
      const rest = doc.createElement(list.tagName);
      rest.append(...following);
      item.append(rest);
    }
    parent.after(item);
    if (!list.children.length) list.remove();
    restoreSelection(saved);
    return true;
  }
  const commands: Record<string, (value?: string) => boolean> = {
    bold: () => toggleInline('strong', 'strong, b'),
    italic: () => toggleInline('em', 'em, i'),
    underline: () => toggleInline('u', 'u'),
    strikeThrough: () => toggleInline('del', 'del, s, strike'),
    code: () => toggleInline('code', 'code'),
    highlight: () => toggleInline('mark', 'mark'),
    link: value => value === undefined ? toggleLink() : !!value && safeUrl(value) && wrapSelection('a', { href: value }),
    clearFormat,
    p: () => setHeading(0),
    h1: () => setHeading(1), h2: () => setHeading(2), h3: () => setHeading(3),
    h4: () => setHeading(4), h5: () => setHeading(5), h6: () => setHeading(6),
    headingUp: () => stepHeading(-1),
    headingDown: () => stepHeading(1),
    blockquote: toggleQuote,
    insertUnorderedList: () => toggleList('ul'),
    insertOrderedList: () => toggleList('ol'),
    taskList: () => toggleList('task'),
    codeBlock: toggleCodeBlock,
    pre: toggleCodeBlock,
    hr: insertRule,
    indent: indentItem,
    outdent: outdentItem,
  };
  function exec(command: string, value?: string): boolean {
    // A format chosen on purpose stays.
    emptiedBlock = null;
    const action = commands[command];
    if (inline && !INLINE_COMMANDS.has(command)) {
      return false;
    }
    if (!action || !selectionRange(true)) return false;
    const before = snapshot();
    if (!action(value)) return false;
    remember(before);
    updateInlineSyntax();
    notify();
    return true;
  }

  // Typora's shortcuts, except that a Mac strikes through, steps headings and makes
  // blocks with Control and a letter. Keys go by position so they work with any input language.
  const mac = /Mac|iPhone|iPad|iPod/.test(doc.defaultView?.navigator.platform || doc.defaultView?.navigator.userAgent || '');
  const PLAIN_SHORTCUTS: Record<string, string> = {
    b: 'bold', i: 'italic', u: 'underline', k: 'link', Backslash: 'clearFormat',
    0: 'p', 1: 'h1', 2: 'h2', 3: 'h3', 4: 'h4', 5: 'h5', 6: 'h6',
    BracketRight: 'indent', BracketLeft: 'outdent',
  };
  const HEADING_STEP_SHORTCUTS: Record<string, string> = { Equal: 'headingUp', Minus: 'headingDown' };
  const MAC_CONTROL_SHORTCUTS: Record<string, string> = {
    Backquote: 'code', t: 'strikeThrough', w: 'headingUp', e: 'headingDown',
    q: 'blockquote', o: 'insertOrderedList', u: 'insertUnorderedList', x: 'taskList', c: 'codeBlock',
  };
  // Browsers switch tabs with Command (Ctrl outside the Mac) and a digit before
  // the page sees the key, so headings also have Control digits on a Mac and
  // the keys Google Docs and Notion use.
  const HEADING_SHORTCUTS: Record<string, string> = { 0: 'p', 1: 'h1', 2: 'h2', 3: 'h3', 4: 'h4', 5: 'h5', 6: 'h6' };
  const OTHER_BLOCK_SHORTCUTS: Record<string, string> = {
    Backquote: 'code', q: 'blockquote', BracketLeft: 'insertOrderedList', BracketRight: 'insertUnorderedList', x: 'taskList', k: 'codeBlock', Minus: 'hr',
  };
  function shortcutCommand(event: KeyboardEvent): string | null {
    const code = event.code || '';
    const key = code.startsWith('Key') ? code.slice(3).toLowerCase() : code.startsWith('Digit') ? code.slice(5) : code;
    const { metaKey: meta, ctrlKey: ctrl, altKey: alt, shiftKey: shift } = event;
    if (mac) {
      if (meta && !ctrl && alt && !shift) {
        return key === 'Minus' ? 'hr' : HEADING_SHORTCUTS[key] || null;
      }
      if (meta && !ctrl && !alt && !shift) {
        return PLAIN_SHORTCUTS[key] || null;
      }
      // Highlight has no Typora shortcut; Command+Shift+Backquote is another inline code key.
      if (meta && !ctrl && !alt && shift) {
        return key === 'h' ? 'highlight' : key === 'Backquote' ? 'code' : null;
      }
      if (ctrl && !meta && !alt && !shift) {
        return MAC_CONTROL_SHORTCUTS[key] || HEADING_SHORTCUTS[key] || null;
      }
      return null;
    }
    if (ctrl && !meta && alt && !shift) return HEADING_SHORTCUTS[key] || null;
    if (ctrl && !meta && shift && !alt && key === 'h') return 'highlight';
    if (ctrl && !meta && shift && !alt) return OTHER_BLOCK_SHORTCUTS[key] || null;
    if (ctrl && !meta && !shift && !alt) return PLAIN_SHORTCUTS[key] || HEADING_STEP_SHORTCUTS[key] || null;
    if (alt && shift && !ctrl && !meta && key === '5') return 'strikeThrough';
    return null;
  }

  function createSoftLineGap(): HTMLSpanElement {
    const gap = doc.createElement('span');
    gap.dataset.meldriftSoftGap = '';
    gap.setAttribute('contenteditable', 'false');
    gap.setAttribute('aria-hidden', 'true');
    return gap;
  }

  function createSoftLineCaret(): HTMLSpanElement {
    const caret = doc.createElement('span');
    caret.dataset.meldriftSoftCaret = '';
    caret.append(doc.createTextNode(''));
    return caret;
  }

  function ensureSoftLinePlaceholder(caret: Node, block: HTMLElement): void {
    let node = caret.nextSibling;
    // A nested list starts below the line, so it does not hold the line open.
    for (; node && !/^(UL|OL)$/.test(node.nodeName); node = node.nextSibling) {
      if (node.nodeType === 3 && node.nodeValue) return;
      if (node.nodeType === 1) {
        const child = node as HTMLElement;
        if (child.textContent || child.matches('br, input, img, hr') || child.querySelector('br, input, img, hr')) return;
      }
    }
    block.insertBefore(doc.createElement('br'), node);
  }

  /** The list nested in a list item; the item's text lines come before it. */
  function nestedList(item: HTMLElement): HTMLElement | null {
    return Array.from(item.children).find(child => /^(UL|OL)$/.test(child.tagName)) as HTMLElement || null;
  }

  /** Start a Shift+Enter line with the given content before `end` and put the caret at its start. */
  function insertSoftLine(block: HTMLElement, end: Node | null, content: Node[]): void {
    const lineBreak = doc.createElement('br');
    lineBreak.dataset.meldriftSoftLine = '';
    const caret = createSoftLineCaret();
    if (block.dataset.meldriftSoftBreak !== 'block') {
      block.dataset.meldriftSoftBreak = 'line';
    }
    const line = doc.createDocumentFragment();
    line.append(lineBreak, createSoftLineGap(), caret, ...content);
    block.insertBefore(line, end);
    ensureSoftLinePlaceholder(caret, block);
    placeCaret(caret.firstChild!, 0);
  }

  function enclosingQuoteOrCode(node: Node): HTMLElement | null {
    let current = node.nodeType === 1 ? node as HTMLElement : node.parentElement;
    let container: HTMLElement | null = null;
    while (current && current !== element) {
      if (/^(BLOCKQUOTE|PRE)$/.test(current.tagName)) container = current;
      current = current.parentElement;
    }
    return container;
  }

  function isLastVisualLine(range: Range, container: HTMLElement): boolean {
    // Layout rectangles distinguish wrapped visual lines as well as explicit
    // line breaks. Ignore large block rectangles by measuring text nodes.
    if (typeof range.getBoundingClientRect === 'function') {
      const caret = range.getBoundingClientRect();
      if (caret.height > 0) {
        const walker = doc.createTreeWalker(container, 5 /* SHOW_ELEMENT | SHOW_TEXT */);
        const limit = caret.top + caret.height * 0.5;
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (node.nodeType === 3 && node.nodeValue) {
            const textRange = doc.createRange();
            textRange.selectNodeContents(node);
            for (const rect of Array.from(textRange.getClientRects())) {
              if (rect.height > 0 && rect.top > limit) return false;
            }
          } else if (node.nodeType === 1 && (node as Element).tagName === 'BR') {
            const rect = (node as Element).getBoundingClientRect();
            if (rect.height > 0 && rect.top > limit) return false;
          }
        }
        return true;
      }
    }
    // DOM-only environments have no layout; count explicit following lines.
    const remainder = range.cloneRange();
    remainder.setEnd(container, container.childNodes.length);
    const after = remainder.cloneContents();
    if ((after.textContent || '').includes('\n')) return false;
    const breaks = after.querySelectorAll('br');
    if (breaks.length > 1 || (breaks.length && !!after.textContent)) return false;
    return after.querySelectorAll('p, div, li, pre').length <= 1;
  }

  function exitQuoteOrCodeOnArrowDown(): boolean {
    const range = selectionRange();
    if (!range) return false;
    const container = enclosingQuoteOrCode(range.startContainer);
    return !!container && isLastVisualLine(range, container) && exitQuoteOrCodeBlock();
  }

  /** Leave the whole quote or code block intact and continue below it. */
  function exitQuoteOrCodeBlock(): boolean {
    const range = selectionRange(true);
    if (!range) return false;
    const container = enclosingQuoteOrCode(range.startContainer);
    if (!container || !container.contains(range.endContainer)) return false;
    remember();
    const paragraph = doc.createElement('p');
    paragraph.dataset.meldriftSoftBreak = 'block';
    // Give WebKit a concrete position in the new paragraph; an empty
    // paragraph boundary can otherwise retain the quote/code typing style.
    const caret = doc.createElement('span');
    caret.dataset.meldriftEscapeCaret = '';
    caret.append(doc.createTextNode('\u200b'));
    paragraph.append(caret, doc.createElement('br'));
    container.after(paragraph);
    if (!container.textContent && !container.querySelector('img, input, hr')) container.remove();
    placeCaret(caret.firstChild!, 1);
    notify();
    return true;
  }

  /** Enter adds a line inside an existing quote or code block. */
  // A trailing newline alone is not a stable caret position in WebKit.
  function holdCaretAfterNewline() {
    const caret = doc.createElement('span');
    caret.dataset.meldriftEscapeCaret = '';
    caret.append(doc.createTextNode('​'));
    const caretRange = selectionRange();
    if (caretRange) {
      caretRange.insertNode(caret);
      placeCaret(caret.firstChild!, 1);
    }
  }

  /** Pasted lines stay in one code block; the browser's insertText splits the block at each line in WebKit. */
  function insertCodeText(pre: HTMLElement, text: string) {
    remember();
    const code = pre.querySelector('code') || pre;
    if (!code.textContent) {
      // Drop the placeholder that keeps an empty code block one line high.
      code.replaceChildren();
      placeCaret(code, 0);
    }
    const lines = text.replace(/\r\n?/g, '\n');
    insertText(lines);
    if (lines.endsWith('\n')) {
      holdCaretAfterNewline();
    }
    notify();
  }

  function insertQuoteOrCodeLine(): boolean {
    const range = selectionRange(true);
    if (!range) return false;
    const start = range.startContainer.nodeType === 1 ? range.startContainer as HTMLElement : range.startContainer.parentElement;
    const pre = start?.closest<HTMLElement>('pre');
    if (pre && element.contains(pre) && pre.contains(range.endContainer)) {
      remember();
      insertText('\n');
      holdCaretAfterNewline();
      notify();
      return true;
    }
    const quote = start?.closest<HTMLElement>('blockquote');
    if (!quote || !element.contains(quote) || !quote.contains(range.endContainer)) return false;
    const nearestBlock = editableBlock(range);
    if (nearestBlock && (!quote.contains(nearestBlock) || !/^(P|DIV)$/.test(nearestBlock.tagName))) return false;
    const block = nearestBlock || quote;
    remember();
    range.deleteContents();
    range.collapse(true);
    const lineBreak = doc.createElement('br');
    range.insertNode(lineBreak);
    const caret = doc.createTextNode('');
    lineBreak.after(caret);
    const remainder = doc.createRange();
    remainder.setStartAfter(caret);
    remainder.setEnd(block, block.childNodes.length);
    const trailing = remainder.cloneContents();
    if (!trailing.textContent && !trailing.querySelector('br, img, input, hr')) block.append(doc.createElement('br'));
    placeCaret(caret, 0);
    notify();
    return true;
  }

  /** Insert a line break with an unformatted caret, preserving content on both sides. */
  function insertUnformattedBreak(): boolean {
    const range = selectionRange(true);
    if (!range) return false;
    remember();
    range.deleteContents();
    range.collapse(true);

    let top: Node = range.startContainer;
    while (top !== element && top.parentNode !== element) {
      if (!top.parentNode) return false;
      top = top.parentNode;
    }

    if (top === element) {
      const paragraph = doc.createElement('p');
      paragraph.dataset.meldriftSoftBreak = 'block';
      paragraph.append(doc.createElement('br'));
      range.insertNode(paragraph);
      placeCaret(paragraph, 0);
      notify();
      return true;
    }

    if (top.nodeType === 3) {
      // Some browsers leave inline text directly in the editable root. Put
      // the current inline run in a paragraph so its caret and line spacing
      // use the same rules as every other Shift+Enter line.
      const isBoundary = (node: Node) => node.nodeType === 1 &&
        /^(BR|P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|PRE|HR|NAV|ASIDE|SECTION|TABLE)$/.test((node as Element).tagName);
      const offset = range.startOffset;
      let first = top;
      while (first.previousSibling && !isBoundary(first.previousSibling)) first = first.previousSibling;
      const paragraph = doc.createElement('p');
      paragraph.dataset.meldriftSoftBreak = 'line';
      element.insertBefore(paragraph, first);
      let current: Node | null = first;
      while (current && !isBoundary(current)) {
        const next: Node | null = current.nextSibling;
        paragraph.append(current);
        current = next;
      }
      const lineBreak = doc.createElement('br');
      lineBreak.dataset.meldriftSoftLine = '';
      const caret = createSoftLineCaret();
      const lineRange = doc.createRange();
      lineRange.setStart(top, offset);
      lineRange.collapse(true);
      lineRange.insertNode(lineBreak);
      lineBreak.after(createSoftLineGap(), caret);
      ensureSoftLinePlaceholder(caret, paragraph);
      placeCaret(caret.firstChild!, 0);
      notify();
      return true;
    }
    const topElement = top as HTMLElement;
    const block = editableBlock(range);
    // Like Typora, a list item goes on at its text column without starting another item.
    const lineBlock = /^(P|DIV)$/.test(topElement.tagName) && !topElement.hasAttribute('style') ? topElement
      : block && (block.tagName === 'LI' || (/^(P|DIV)$/.test(block.tagName) && block.parentElement?.tagName === 'LI')) ? block : null;
    if (lineBlock) {
      // Keep a soft break in the block. Splitting the content at the block
      // boundary places the caret outside any inline formatting.
      const end = lineBlock.tagName === 'LI' ? nestedList(lineBlock) : null;
      const tailRange = range.cloneRange();
      if (end) {
        tailRange.setEndBefore(end);
      } else {
        tailRange.setEnd(lineBlock, lineBlock.childNodes.length);
      }
      insertSoftLine(lineBlock, end, [tailRange.extractContents()]);
      notify();
      return true;
    }
    // Other blocks, such as a heading, cannot contain an unformatted
    // paragraph. Split the outermost block around a new paragraph instead.
    const tailRange = range.cloneRange();
    tailRange.setEnd(topElement, topElement.childNodes.length);
    const following = topElement.cloneNode(false) as HTMLElement;
    following.append(tailRange.extractContents());
    const paragraph = doc.createElement('p');
    paragraph.dataset.meldriftSoftBreak = 'block';
    paragraph.append(doc.createElement('br'));
    topElement.after(paragraph);
    if (following.textContent || following.querySelector('br, input, img, hr')) paragraph.after(following);
    placeCaret(paragraph, 0);
    notify();
    return true;
  }

  function delimiterAtRange(range: Range): HTMLElement | null {
    const node = range.startContainer.nodeType === 1 ? range.startContainer as HTMLElement : range.startContainer.parentElement;
    const delimiter = node?.closest<HTMLElement>('[data-meldrift-delimiter]');
    return delimiter && delimiter.contains(range.endContainer) ? delimiter : null;
  }

  function offsetInside(node: HTMLElement, endpoint: Node, offset: number): number {
    const range = doc.createRange();
    range.selectNodeContents(node);
    range.setEnd(endpoint, offset);
    return range.toString().length;
  }

  function outermostInlineOwner(owner: HTMLElement): HTMLElement {
    let outermost = owner;
    let parent = owner.parentElement;
    while (parent && parent !== element && !/^(P|DIV|LI|H[1-6])$/.test(parent.tagName)) {
      if (inlineSyntax(parent)) outermost = parent;
      parent = parent.parentElement;
    }
    return outermost;
  }

  function removeVisibleDelimiters() {
    element.querySelectorAll('[data-meldrift-delimiter]').forEach(node => node.remove());
  }

  /**
   * Remove the shown syntax before a deletion, keeping a selection that ends
   * in it: removing the node the selection ends in would make the browser
   * delete nothing, as WebKit does with everything selected.
   */
  function removeDelimitersKeepingSelection() {
    if (!element.querySelector('[data-meldrift-delimiter]')) return;
    const range = selectionRange(true);
    const saved = range && !range.collapsed ? saveSelection() : null;
    removeVisibleDelimiters();
    if (saved) restoreSelection(saved);
  }

  /** The node next to a caret in one direction, without leaving its block. */
  function nodeBeside(container: Node, offset: number, backward: boolean): Node | null {
    const step = (node: Node) => backward ? node.previousSibling : node.nextSibling;
    let next: Node | null;
    let level: Node | null;
    if (container.nodeType === 3) {
      if (backward ? offset > 0 : offset < (container.nodeValue || '').length) return null;
      next = step(container);
      level = container.parentNode;
    } else {
      next = container.childNodes[backward ? offset - 1 : offset] || null;
      level = container;
    }
    for (;;) {
      while (next?.nodeType === 3 && !next.nodeValue) next = step(next);
      if (next) return next;
      if (!level || level === element || /^(P|DIV|LI|H[1-6]|PRE|BLOCKQUOTE|ASIDE|UL|OL|NAV)$/.test((level as Element).tagName)) return null;
      next = step(level);
      level = level.parentNode;
    }
  }

  /** The first or last text position inside a format, before any nested delimiter. */
  function contentEdge(owner: HTMLElement, atStart: boolean): [Node, number] {
    let node: Node = owner;
    for (;;) {
      let child = atStart ? node.firstChild : node.lastChild;
      while (child?.nodeType === 3 && !child.nodeValue) child = atStart ? child.nextSibling : child.previousSibling;
      if (child?.nodeType === 3) return [child, atStart ? 0 : (child.nodeValue || '').length];
      if (!child || child.nodeType !== 1 || (child as HTMLElement).hasAttribute('data-meldrift-delimiter') ||
          /^(BR|IMG|INPUT|HR)$/.test(child.nodeName)) break;
      node = child;
    }
    return [node, atStart ? 0 : node.childNodes.length];
  }

  /**
   * A caret at a delimiter edge has the same visual position as the text next
   * to it. Keep it in that text so native typing and IME composition land
   * inside the format (inner edge) or outside it (outer edge).
   */
  function normalizeDelimiterCaret(): boolean {
    const range = selectionRange();
    const delimiter = range && delimiterAtRange(range);
    const owner = delimiter && delimiterOwner(delimiter);
    if (!range || !delimiter || !owner) return false;
    const offset = offsetInside(delimiter, range.startContainer, range.startOffset);
    const length = (delimiter.textContent || '').length;
    const open = delimiter.dataset.meldriftDelimiter === 'open';
    let target: [Node, number] | null = null;
    if (open ? offset === length : offset === 0) target = contentEdge(owner, open);
    else if (open ? offset === 0 : offset === length) {
      const neighbour = open ? delimiter.previousSibling : delimiter.nextSibling;
      if (neighbour?.nodeType === 3 && neighbour.nodeValue) target = [neighbour, open ? neighbour.nodeValue.length : 0];
    }
    if (!target || target[0].nodeType !== 3) return false;
    placeCaret(target[0], target[1]);
    return true;
  }

  function visibleText(range: Range): string {
    const fragment = range.cloneContents();
    fragment.querySelectorAll('[data-meldrift-delimiter]').forEach(node => node.remove());
    return (fragment.textContent || '').replace(/\u200b/g, '');
  }

  /**
   * Browsers separate paragraphs with a div by default (e.g. after a heading),
   * and copy the inline elements around the caret into the block that Enter
   * creates, including editing markup. Make the caret's block a paragraph, and
   * after Enter start a block without content of its own as a plain empty line
   * so block shortcuts work in it.
   */
  function normalizeBlockAtCaret(afterEnter: boolean) {
    const range = selectionRange();
    let block = range && editableBlock(range);
    if (range && block?.tagName === 'DIV' && block.parentNode === element) {
      // Browsers separate paragraphs with a div by default, e.g. after a heading.
      const paragraph = doc.createElement('p');
      for (const attr of Array.from(block.attributes)) paragraph.setAttribute(attr.name, attr.value);
      const caret: [Node, number] = range.startContainer === block ? [paragraph, range.startOffset] : [range.startContainer, range.startOffset];
      paragraph.append(...Array.from(block.childNodes));
      block.replaceWith(paragraph);
      placeCaret(caret[0], caret[1]);
      block = paragraph;
    }
    if (!afterEnter || !block || !/^(P|DIV|H[1-6]|LI)$/.test(block.tagName) || block.querySelector('img, input, hr, ul, ol') ||
        (block.textContent || '').replace(/\u200b/g, '')) return;
    if (!block.querySelector('br[data-meldrift-soft-line]')) delete block.dataset.meldriftSoftBreak;
    if (block.childNodes.length === 1 && block.firstChild!.nodeName === 'BR') return;
    block.replaceChildren(doc.createElement('br'));
    placeCaret(block, 0);
  }

  /** A space kept visible at a line end becomes ordinary once text follows it, as in native typing. */
  function settleSpaceBeforeCaret(typed: number) {
    const range = selectionRange();
    if (!range || range.startContainer.nodeType !== 3) return;
    const text = range.startContainer as Text;
    const index = range.startOffset - typed - 1;
    const block = editableBlock(range);
    if (!block || index < 0 || text.data[index] !== '\u00a0') return;
    const before = doc.createRange();
    before.selectNodeContents(block);
    before.setEnd(text, index);
    if (/\S$/.test(visibleText(before))) text.replaceData(index, 1, ' ');
  }

  /** Collapsible spaces disappear at a line edge or in a run; keep them visible like native typing. */
  function keepSpaces(text: string, block: HTMLElement | null, node: Node, offset: number): string {
    if (!block) return text;
    const before = doc.createRange();
    before.selectNodeContents(block);
    before.setEnd(node, offset);
    const after = doc.createRange();
    after.selectNodeContents(block);
    after.setStart(node, offset);
    let result = text.replace(/ {2}/g, ' \u00a0');
    if (!/[^\s]$/.test(visibleText(before))) result = result.replace(/^ /, '\u00a0');
    if (!/^[^\s]/.test(visibleText(after))) result = result.replace(/ $/, '\u00a0');
    return result;
  }

  function moveOutsideDelimiter(requireEnd = true, side: 'before' | 'after' = 'after'): boolean {
    const range = selectionRange();
    const delimiter = range && delimiterAtRange(range);
    const owner = delimiter && delimiterOwner(delimiter);
    if (!range || !delimiter || !owner) return false;
    const offset = offsetInside(delimiter, range.startContainer, range.startOffset);
    if (requireEnd && (side === 'after'
      ? delimiter.dataset.meldriftDelimiter !== 'close' || offset !== (delimiter.textContent || '').length
      : delimiter.dataset.meldriftDelimiter !== 'open' || offset !== 0)) return false;
    const outermost = outermostInlineOwner(owner);
    removeVisibleDelimiters();
    const caret = doc.createElement('span');
    // Remember that the caret left through the syntax, so an arrow key back
    // toward the format can reveal it again.
    caret.dataset.meldriftEscapeCaret = 'syntax';
    caret.append(doc.createTextNode('\u200b'));
    if (side === 'after') outermost.after(caret);
    else outermost.before(caret);
    placeCaret(caret.firstChild!, 1);
    return true;
  }

  /** Edit a real delimiter, or continue in plain text after its closing end. */
  function handleDelimiterInput(inputType: string, data: string | null): boolean {
    const range = selectionRange(true);
    if (!range || !/^(insertText|insertFromPaste|deleteContentBackward|deleteContentForward)$/.test(inputType)) return false;
    let delimiter = delimiterAtRange(range);
    let start = delimiter ? offsetInside(delimiter, range.startContainer, range.startOffset) : 0;
    let end = delimiter ? offsetInside(delimiter, range.endContainer, range.endOffset) : 0;
    if (range.collapsed && inputType.startsWith('delete')) {
      // Deleting across a delimiter edge edits the neighbouring syntax rather
      // than letting the browser remove characters of the display markup.
      const backward = inputType === 'deleteContentBackward';
      if (!delimiter || start === (backward ? 0 : (delimiter.textContent || '').length)) {
        const beside = delimiter
          ? nodeBeside(delimiter.parentNode!, Array.prototype.indexOf.call(delimiter.parentNode!.childNodes, delimiter) + (backward ? 0 : 1), backward)
          : nodeBeside(range.startContainer, range.startOffset, backward);
        if (beside?.nodeType !== 1 || !(beside as HTMLElement).hasAttribute('data-meldrift-delimiter')) return false;
        delimiter = beside as HTMLElement;
        start = end = backward ? (delimiter.textContent || '').length : 0;
      }
    }
    const owner = delimiter && delimiterOwner(delimiter);
    if (!delimiter || !owner) return false;
    const value = delimiter.textContent || '';
    const opening = delimiter.dataset.meldriftDelimiter === 'open';

    // Typing at an edge of a delimiter belongs to the text on that side of it:
    // inside the format at the inner edge, outside it at the outer edge.
    const inner = opening ? start === value.length : start === 0;
    const outer = opening ? start === 0 : start === value.length;
    if (range.collapsed && inputType.startsWith('insert') && data && (inner || outer)) {
      remember();
      const block = editableBlock(range);
      if (inner) {
        const [node, offset] = contentEdge(owner, opening);
        const inserted = keepSpaces(data, block, node, offset);
        if (node.nodeType === 3) {
          (node as Text).insertData(offset, inserted);
          placeCaret(node, offset + inserted.length);
        } else {
          const text = doc.createTextNode(inserted);
          node.insertBefore(text, node.childNodes[offset] || null);
          placeCaret(text, inserted.length);
        }
      } else {
        const parent = delimiter.parentNode!;
        const index = Array.prototype.indexOf.call(parent.childNodes, delimiter) + (opening ? 0 : 1);
        const text = doc.createTextNode(keepSpaces(data, block, parent, index));
        if (opening) delimiter.before(text);
        else delimiter.after(text);
        placeCaret(text, text.length);
      }
      transform();
      updateInlineSyntax();
      notify();
      return true;
    }
    if (range.collapsed && ((inputType === 'deleteContentBackward' && start === 0) ||
        (inputType === 'deleteContentForward' && start === value.length))) return false;

    const open = owner.previousSibling as HTMLElement | null;
    const close = owner.nextSibling as HTMLElement | null;
    if (!open || !close || open.nodeType !== 1 || close.nodeType !== 1 ||
        open.dataset.meldriftDelimiter !== 'open' || close.dataset.meldriftDelimiter !== 'close') return false;
    remember();
    const openText = doc.createTextNode(open.textContent || '');
    const closeText = doc.createTextNode(close.textContent || '');
    const edited = delimiter === open ? openText : closeText;
    open.replaceWith(openText);
    close.replaceWith(closeText);
    owner.replaceWith(...Array.from(owner.childNodes));

    let left = start, right = end;
    if (left === right && inputType === 'deleteContentBackward') left--;
    if (left === right && inputType === 'deleteContentForward') right++;
    const inserted = inputType.startsWith('insert') ? data || '' : '';
    edited.replaceData(left, right - left, inserted);
    let caretOffset = left + inserted.length;
    let caretText = edited;
    while (caretText.previousSibling?.nodeType === 3) {
      const previous = caretText.previousSibling as Text;
      caretOffset += previous.length;
      previous.appendData(caretText.data);
      caretText.remove();
      caretText = previous;
    }
    while (caretText.nextSibling?.nodeType === 3) {
      const next = caretText.nextSibling as Text;
      caretText.appendData(next.data);
      next.remove();
    }
    placeCaret(caretText, caretOffset);
    transform();
    notify();
    return true;
  }

  function onBeforeInput(event: Event) {
    const input = event as InputEvent;
    if (!input.isComposing && !/Composition/.test(input.inputType)) endUnreportedComposition();
    if (!composing && !input.isComposing) rememberStyleWrappers();
    if (!composing && !input.isComposing && event.cancelable && handleDelimiterInput(input.inputType, input.data)) {
      event.preventDefault();
    } else if (input.inputType === 'historyUndo' || input.inputType === 'historyRedo') {
      event.preventDefault();
      history(input.inputType === 'historyRedo');
    } else if (input.inputType === 'insertParagraph' && inline && !composing && !input.isComposing && event.cancelable) {
      // An inline editor has one paragraph, so an Enter that reaches it breaks the line.
      event.preventDefault();
      insertUnformattedBreak();
    } else if (input.inputType === 'insertParagraph' && !composing && !input.isComposing && event.cancelable) {
      const range = selectionRange();
      if (range && canFinishCallout(range)) {
        event.preventDefault();
        remember();
        applyDocumentRule(range, true);
        notify();
      } else if (insertQuoteOrCodeLine()) event.preventDefault();
      else remember();
    } else if (input.inputType === 'insertLineBreak' && !composing && !input.isComposing && event.cancelable && (insertQuoteOrCodeLine() || insertUnformattedBreak())) {
      event.preventDefault();
    } else if (input.inputType === 'deleteContentBackward' && !composing && !input.isComposing && event.cancelable && (removeSoftLineAtCaret() || exitEmptyFormatting() || joinListItemBackward())) {
      event.preventDefault();
    } else if (!composing && !input.isComposing) {
      const selection = selectionRange(true);
      const all = doc.createRange();
      all.selectNodeContents(element);
      // Browsers differ in the line breaks they report between blocks, so compare the text alone.
      const words = (range: Range) => range.toString().replace(/[\s\u200b]/g, '');
      fullSelectionDeleted = !!selection && !selection.collapsed && input.inputType.startsWith('delete') && !!words(all) && words(selection) === words(all);
      remember();
      // A native deletion can join blocks, and browsers rebuild the moved
      // content without the delimiter elements, leaving their text behind.
      // Remove them first; the selection change shows them again afterwards.
      if (input.inputType.startsWith('delete') || (selection && !selection.collapsed)) removeDelimitersKeepingSelection();
    }
    // No browser edit follows a cancelled input.
    if (event.defaultPrevented) knownStyleWrappers = null;
  }
  /**
   * Deleting the last character can make browsers remove the last paragraph,
   * leaving text to be typed outside any block. An emptied editor keeps one
   * empty paragraph, like a new document.
   */
  // A block whose text was all deleted. Chrome types the next text in the
  // format of what was deleted; text typed here starts unformatted.
  let emptiedBlock: HTMLElement | null = null;
  const isEmptyBlock = (block: HTMLElement) => !(block.textContent || '').replace(/\u200b/g, '') && !block.querySelector('img, input, hr');
  function noteEmptiedBlock() {
    const range = selectionRange();
    const block = range && editableBlock(range);
    emptiedBlock = block && isEmptyBlock(block) ? block : null;
  }
  /** Unwrap formats the browser put around the first text typed in an emptied block. */
  function clearEmptiedBlockFormats() {
    const block = emptiedBlock;
    emptiedBlock = null;
    const range = selectionRange();
    if (!block || !range || editableBlock(range) !== block) return;
    block.querySelectorAll(INLINE_FORMATS).forEach(format => unwrapElement(format));
  }
  function restoreEmptyParagraph(): boolean {
    const blocks = Array.from(element.children).some(child => /^(P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|PRE|HR|NAV|ASIDE|SECTION|TABLE)$/.test(child.tagName));
    if (blocks || (element.textContent || '').replace(/[\u200b\s]/g, '') || element.querySelector('img, input')) return false;
    const paragraph = doc.createElement('p');
    paragraph.append(doc.createElement('br'));
    element.replaceChildren(paragraph);
    placeCaret(paragraph, 0);
    return true;
  }
  /** Whether the caret is at the very start of the first paragraph, with nothing before it to delete. */
  function atDocumentStart(): boolean {
    const range = selectionRange();
    const block = range && editableBlock(range);
    if (!range || !block || !/^(P|DIV)$/.test(block.tagName) || block.parentNode !== element) return false;
    for (let previous = block.previousSibling; previous; previous = previous.previousSibling) {
      if (previous.nodeType !== 3 || (previous.nodeValue || '').trim()) return false;
    }
    const before = doc.createRange();
    before.selectNodeContents(block);
    before.setEnd(range.startContainer, range.startOffset);
    // Shown syntax counts: Backspace may be deleting a delimiter.
    return !before.toString().replace(/\u200b/g, '') && !before.cloneContents().querySelector('br, img, input, hr');
  }
  function onInput(event: Event) {
    if (!composing && !(event as InputEvent).isComposing) {
      const { inputType } = event as InputEvent;
      if (inputType.startsWith('insert')) clearEmptiedBlockFormats();
      emptiedBlock = null;
      if (restoreEmptyParagraph()) fullSelectionDeleted = false;
      if (inputType.startsWith('delete')) noteEmptiedBlock();
    }
    if (fullSelectionDeleted && !(element.textContent || '').trim() && !element.querySelector('img, hr, input')) {
      fullSelectionDeleted = false;
      const paragraph = doc.createElement('p');
      paragraph.append(doc.createElement('br'));
      element.replaceChildren(paragraph);
      placeCaret(paragraph, 0);
    }
    fullSelectionDeleted = false;
    if (!composing && !(event as InputEvent).isComposing) {
      const { inputType, data } = event as InputEvent;
      if (!inputType.startsWith('format')) removeBrowserStyleWrappers();
      if (inputType === 'insertText' && data && /^\S/.test(data)) settleSpaceBeforeCaret(data.length);
      normalizeBlockAtCaret(inputType === 'insertParagraph');
      clearEscapeCaretMarkers(element, false);
      transform();
    }
    notify();
  }
  function onCompositionStart() {
    remember();
    rememberStyleWrappers();
    // The browser inserts composed text itself, so the caret must already be
    // in the text that the composition belongs to.
    if (!normalizeDelimiterCaret() && !moveOutsideDelimiter() && !moveOutsideDelimiter(true, 'before')) handleDelimiterInput('insertText', '');
    guardEmptyBlock();
    composing = true;
  }
  /**
   * WebKit replaces the composed text on each update by deleting it, and when
   * a deletion covers the whole text of a block it removes the block: a
   * heading, quote or list item becomes a plain paragraph, its look kept with
   * <b>. Composing in an empty block starts after a zero-width guard so the
   * block never becomes empty; compositionend removes the guard.
   */
  function guardEmptyBlock() {
    const range = selectionRange();
    const block = range && editableBlock(range);
    if (!range || !block || (block.textContent || '').replace(/[\u200b\s]/g, '') || block.querySelector('img, hr') ||
        range.startContainer.parentElement?.closest('[data-meldrift-escape-caret]')) return;
    const guard = doc.createElement('span');
    guard.dataset.meldriftEscapeCaret = '';
    guard.append(doc.createTextNode('\u200b'));
    range.insertNode(guard);
    // The guard holds the line open; the placeholder would stay after the text.
    block.querySelectorAll('br').forEach(lineBreak => lineBreak.remove());
    placeCaret(guard.firstChild!, 1);
  }
  function onCompositionEnd() {
    composing = false;
    compositionEndedAt = Date.now();
    clearEmptiedBlockFormats();
    removeBrowserStyleWrappers();
    clearEscapeCaretMarkers(element, false);
    const range = selectionRange();
    const block = range && editableBlock(range);
    // A cancelled composition leaves an empty block that needs its placeholder.
    if (block && !block.textContent && !block.querySelector('br, img, input, hr')) {
      block.replaceChildren(doc.createElement('br'));
      placeCaret(block, 0);
    }
    normalizeBlockAtCaret(false);
    transform();
    updateInlineSyntax();
    notify();
  }
  // Pressing Enter while the last Hangul syllable is still composed can commit
  // it without a compositionend event, or report that event late. Ordinary
  // input then means the composition is over; otherwise every shortcut would
  // stay disabled.
  function endUnreportedComposition() {
    if (composing) onCompositionEnd();
  }

  // Browsers leave different placeholder nodes behind when the last character
  // in an editable element is deleted. Treat only those as empty; never discard
  // meaningful text or embedded content while removing a format.
  function emptyFormatting(node: Node, allowCheckbox = false): boolean {
    if (node.nodeType === 3) return !(node.nodeValue || '').replace(/[\u200b\ufeff]/g, '');
    if (node.nodeType !== 1) return false;
    const tag = (node as Element).tagName;
    if (tag === 'BR') return true;
    if (tag === 'INPUT') return allowCheckbox && (node as HTMLInputElement).type === 'checkbox';
    if (!/^(P|DIV|LI|H[1-6]|PRE|STRONG|B|EM|I|S|STRIKE|DEL|MARK|CODE|A|SPAN|U|SUB|SUP)$/.test(tag)) return false;
    return Array.from(node.childNodes).every(child => emptyFormatting(child, allowCheckbox));
  }

  function emptyInlineAtCaret(range: Range): HTMLElement | null {
    const inline = /^(STRONG|B|EM|I|S|STRIKE|DEL|MARK|CODE|A|SPAN|U|SUB|SUP)$/;
    const isFormat = (node: Node) => node.nodeType === 1 && inline.test((node as Element).tagName) &&
      ((node as Element).tagName !== 'SPAN' || /(?:font-weight|font-style|text-decoration|background|color)\s*:/i.test((node as Element).getAttribute('style') || ''));
    let current: Node | null = range.startContainer;
    while (current && current !== element) {
      if (isFormat(current) &&
          !(current as Element).closest('pre') && emptyFormatting(current)) return current as HTMLElement;
      current = current.parentNode;
    }

    const node = range.startContainer;
    let previous: Node | null = null;
    if (node.nodeType === 3 && range.startOffset === 0) previous = node.previousSibling;
    else if (node.nodeType === 1 && range.startOffset > 0) previous = node.childNodes[range.startOffset - 1];
    return previous && isFormat(previous) &&
      !(previous as Element).closest('pre') && emptyFormatting(previous) ? previous as HTMLElement : null;
  }

  function removeSoftLineAtCaret(): boolean {
    const range = selectionRange();
    if (!range) return false;
    let node: Node | null = range.startContainer;
    let offset = range.startOffset;
    // Find the node immediately before the caret without crossing text or a
    // block boundary. Empty text nodes are common around native selections.
    while (node && node !== element) {
      if (node.nodeType === 3 && offset > 0) return false;
      const previous: Node | null = node.nodeType === 3 ? node.previousSibling : node.childNodes[offset - 1] || null;
      if (previous) {
        if (previous.nodeType === 3 && !previous.nodeValue) {
          node = previous;
          offset = 0;
          continue;
        }
        if (previous.nodeType === 1 && (previous as HTMLElement).hasAttribute('data-meldrift-soft-caret') && !previous.textContent) {
          node = previous;
          offset = 0;
          continue;
        }
        if (previous.nodeType !== 1 || !(previous as HTMLElement).hasAttribute('data-meldrift-soft-gap')) return false;
        const gap = previous as HTMLElement;
        const lineBreak = gap.previousSibling;
        if (!(lineBreak && lineBreak.nodeName === 'BR' && (lineBreak as HTMLElement).hasAttribute('data-meldrift-soft-line'))) return false;
        const parent = gap.parentNode;
        if (!parent) return false;
        remember();
        const position = Array.prototype.indexOf.call(parent.childNodes, lineBreak);
        gap.remove();
        lineBreak.parentNode?.removeChild(lineBreak);
        if (parent.nodeType === 1 && (parent as HTMLElement).dataset.meldriftSoftBreak === 'line' && !(parent as HTMLElement).querySelector('br[data-meldrift-soft-line]')) {
          delete (parent as HTMLElement).dataset.meldriftSoftBreak;
        }
        placeCaret(parent, position);
        notify();
        return true;
      }
      if (node.nodeType === 1 && /^(P|DIV|LI|H[1-6]|PRE)$/.test((node as HTMLElement).tagName)) return false;
      const parent: Node | null = node.parentNode;
      if (!parent) return false;
      offset = Array.prototype.indexOf.call(parent.childNodes, node);
      node = parent;
    }
    return false;
  }

  /** Move a list item or a quote's paragraph out of its container as a paragraph; an item's nested lists follow it. */
  function exitContainer(item: HTMLElement, container: HTMLElement): void {
    const rest = container.cloneNode(false) as HTMLElement;
    // Preserve numbering when an ordered list is split around an empty item.
    if (container.tagName === 'OL') {
      const items = Array.from(container.children).filter(child => child.tagName === 'LI');
      const next = item.nextElementSibling as HTMLLIElement | null;
      const reversed = container.hasAttribute('reversed');
      const step = reversed ? -1 : 1;
      let number = container.hasAttribute('start') ? (container as HTMLOListElement).start : reversed ? items.length : 1;
      for (const current of items) {
        if (current.hasAttribute('value')) number = (current as HTMLLIElement).value;
        if (current === item) break;
        number += step;
      }
      const nextNumber = next?.hasAttribute('value') ? next.value : number + step;
      (rest as HTMLOListElement).start = nextNumber;
    }
    while (item.nextSibling) rest.append(item.nextSibling);
    const nested = Array.from(item.children).filter(child => /^(UL|OL)$/.test(child.tagName));
    nested.forEach(child => child.remove());
    const paragraph = doc.createElement('p');
    if (emptyFormatting(item, true)) {
      paragraph.append(doc.createElement('br'));
    } else {
      paragraph.append(...Array.from(item.childNodes));
    }
    container.after(paragraph, ...nested);
    if (rest.children.length) (nested[nested.length - 1] || paragraph).after(rest);
    item.remove();
    if (!container.children.length) container.remove();
    placeCaret(paragraph, 0);
  }

  /** Move a list item's text to a new line at the end of another item's text; return the lists nested in the item. */
  function moveItemLine(item: HTMLElement, target: HTMLElement): Element[] {
    const nested = Array.from(item.children).filter(child => /^(UL|OL)$/.test(child.tagName));
    nested.forEach(child => child.remove());
    insertSoftLine(target, nestedList(target), emptyFormatting(item) ? [] : Array.from(item.childNodes));
    item.remove();
    return nested;
  }

  /**
   * Backspace at the start of a list item works as in Typora. An empty item
   * before it is removed. Otherwise the item's text goes to a new line at the
   * end of the item before it, or of its parent item, without a marker; the
   * first item of a top-level list becomes a paragraph.
   */
  function joinListItemBackward(): boolean {
    const range = selectionRange();
    const item = range && editableBlock(range);
    const list = item?.parentElement;
    if (!item || item.tagName !== 'LI' || !list || !/^(UL|OL)$/.test(list.tagName) ||
        item.querySelector(':scope > input[type="checkbox"]') || !deletionJoinsBlocks(true)) {
      return false;
    }
    remember();
    const previous = item.previousElementSibling as HTMLElement | null;
    const parent = list.parentElement;
    if (previous && emptyFormatting(previous)) {
      previous.remove();
    } else if (previous) {
      previous.append(...moveItemLine(item, previous));
    } else if (parent?.tagName === 'LI') {
      list.before(...moveItemLine(item, parent));
      if (!list.children.length) {
        list.remove();
      }
    } else {
      exitContainer(item, list);
    }
    notify();
    return true;
  }

  function exitEmptyFormatting(): boolean {
    const range = selectionRange();
    if (!range) return false;
    const inline = emptyInlineAtCaret(range);
    if (inline && inline.parentNode) {
      remember();
      const before = inline.previousSibling as HTMLElement | null;
      const after = inline.nextSibling as HTMLElement | null;
      if (before?.dataset?.meldriftDelimiter === 'open') before.remove();
      if (after?.dataset?.meldriftDelimiter === 'close') after.remove();
      const parent = inline.parentNode;
      const offset = Array.prototype.indexOf.call(parent.childNodes, inline);
      inline.remove();
      placeCaret(parent, offset);
      noteEmptiedBlock();
      notify(); return true;
    }
    let block = editableBlock(range);
    // WebKit can leave the caret on the editable root after deleting a whole
    // heading, rather than placing it inside the remaining empty element.
    if (!block && range.startContainer === element) {
      const candidates = [element.childNodes[range.startOffset - 1], element.childNodes[range.startOffset]];
      const emptyHeading = candidates.find(node => node?.nodeType === 1 && /^(H[1-6]|PRE)$/.test((node as Element).tagName) && emptyFormatting(node));
      if (emptyHeading) block = emptyHeading as HTMLElement;
    }
    if (!block) return false;
    if (/^(H[1-6]|PRE)$/.test(block.tagName) && emptyFormatting(block)) {
      remember();
      const paragraph = doc.createElement('p'); paragraph.append(doc.createElement('br'));
      block.replaceWith(paragraph); placeCaret(paragraph, 0); notify(); return true;
    }
    // Other list items are handled by joinListItemBackward.
    if (block.tagName === 'LI' && block.querySelector(':scope > input[type="checkbox"]') && emptyFormatting(block, true) &&
        /^(UL|OL)$/.test(block.parentElement?.tagName || '')) {
      remember(); exitContainer(block, block.parentElement!); notify(); return true;
    }
    if (/^(P|DIV)$/.test(block.tagName) && emptyFormatting(block) && block.parentElement?.tagName === 'BLOCKQUOTE') {
      remember(); exitContainer(block, block.parentElement); notify(); return true;
    }
    return false;
  }

  function inlineSyntax(node: HTMLElement): [string, string] | null {
    if (node.closest(UNREVEALED_SYNTAX) || node.hasAttribute('data-meldrift-syntax-suppressed')) return null;
    return formatSyntax(node);
  }


  function enclosingInlineFormatting(range: Range): HTMLElement | null {
    const block = editableBlock(range);
    if (!block || block.tagName === 'PRE') return null;
    let node = range.startContainer.nodeType === 1 ? range.startContainer as HTMLElement : range.startContainer.parentElement;
    let outermost: HTMLElement | null = null;
    while (node && node !== block && node !== element) {
      if (inlineSyntax(node)) outermost = node;
      node = node.parentElement;
    }
    return outermost;
  }

  function delimiterOwner(delimiter: HTMLElement): HTMLElement | null {
    const adjacent = delimiter.dataset.meldriftDelimiter === 'open' ? delimiter.nextSibling : delimiter.previousSibling;
    return adjacent?.nodeType === 1 && inlineSyntax(adjacent as HTMLElement) ? adjacent as HTMLElement : null;
  }

  function showInlineDelimiters(node: HTMLElement, syntax: [string, string]): [HTMLElement, HTMLElement] {
    let open = node.previousSibling as HTMLElement | null;
    let close = node.nextSibling as HTMLElement | null;
    if (!open || open.nodeType !== 1 || open.dataset.meldriftDelimiter !== 'open') {
      open = doc.createElement('span');
      open.dataset.meldriftDelimiter = 'open';
      open.textContent = syntax[0];
      node.before(open);
    }
    if (!close || close.nodeType !== 1 || close.dataset.meldriftDelimiter !== 'close') {
      close = doc.createElement('span');
      close.dataset.meldriftDelimiter = 'close';
      close.textContent = syntax[1];
      node.after(close);
    }
    return [open, close];
  }

  /** Real editable delimiters are present only around the active format. */
  function updateInlineSyntax() {
    if (composing || destroyed) return;
    normalizeDelimiterCaret();
    const range = selectionRange(true);
    const active = new Map<HTMLElement, [string, string]>();
    if (range) {
      const collect = (selected: Node) => {
        let node = selected.nodeType === 1 ? selected as HTMLElement : selected.parentElement;
        const delimiter = node?.closest<HTMLElement>('[data-meldrift-delimiter]');
        if (delimiter) node = delimiterOwner(delimiter);
        if (!node || node.closest(`${UNREVEALED_SYNTAX}, sup[id^="fnref-"]`)) return;
        while (node && node !== element) {
          if (/^(P|DIV|LI|H[1-6]|PRE)$/.test(node.tagName)) break;
          const syntax = inlineSyntax(node);
          if (syntax) active.set(node, syntax);
          node = node.parentElement;
        }
      };
      collect(range.startContainer);
      collect(range.endContainer);
      if (range.collapsed) {
        const start = range.startContainer;
        const parent = start.nodeType === 1 ? start as HTMLElement : start.parentElement;
        if (parent && !parent.closest('[data-meldrift-delimiter]')) {
          let before: Node | null = null;
          let after: Node | null = null;
          if (start.nodeType === 3) {
            if (range.startOffset === 0) before = start.previousSibling;
            if (range.startOffset === (start.nodeValue || '').length) after = start.nextSibling;
          } else {
            before = start.childNodes[range.startOffset - 1] || null;
            after = start.childNodes[range.startOffset] || null;
          }
          while (before?.nodeType === 3 && !before.nodeValue) before = before.previousSibling;
          while (after?.nodeType === 3 && !after.nodeValue) after = after.nextSibling;
          if (before?.nodeType === 1) collect(before);
          if (after?.nodeType === 1) collect(after);
        }
      }
    }
    element.querySelectorAll<HTMLElement>('[data-meldrift-delimiter]').forEach(delimiter => {
      const owner = delimiterOwner(delimiter);
      if (!owner || !active.has(owner)) delimiter.remove();
    });
    active.forEach((syntax, node) => showInlineDelimiters(node, syntax));
    const entry = arrowEntry;
    arrowEntry = null;
    if (entry && range?.collapsed) stopAtOuterEdge(range, active, entry);
  }

  /** Whether a collapsed caret is at the block edge that a deletion would cross. */
  function deletionJoinsBlocks(backward: boolean): boolean {
    const range = selectionRange();
    const block = range && editableBlock(range);
    if (!range || !block) return false;
    const side = doc.createRange();
    side.selectNodeContents(block);
    if (backward) side.setEnd(range.startContainer, range.startOffset);
    else side.setStart(range.startContainer, range.startOffset);
    return !visibleText(side) && !side.cloneContents().querySelector('br, img, input, hr');
  }

  /** Formats whose delimiters are currently displayed. */
  function revealedFormats(): Set<HTMLElement> {
    const owners = new Set<HTMLElement>();
    element.querySelectorAll<HTMLElement>('[data-meldrift-delimiter]').forEach(delimiter => {
      const owner = delimiterOwner(delimiter);
      if (owner) owners.add(owner);
    });
    return owners;
  }

  /**
   * While a format is hidden, its inner edge and the text beside it look the
   * same, and browsers often place an arrow-key caret at the inner edge. When
   * that reveals the format, put the caret on the outer edge of the syntax
   * instead, so moving in does not skip over the delimiters.
   */
  function stopAtOuterEdge(range: Range, active: Map<HTMLElement, [string, string]>, entry: { backward: boolean; revealed: Set<HTMLElement> }) {
    let target: HTMLElement | null = null;
    for (const node of active.keys()) {
      if (entry.revealed.has(node) || !node.contains(range.startContainer)) continue;
      const rest = doc.createRange();
      if (entry.backward) {
        rest.setStart(range.startContainer, range.startOffset);
        rest.setEnd(node, node.childNodes.length);
      } else {
        rest.setStart(node, 0);
        rest.setEnd(range.startContainer, range.startOffset);
      }
      if (!visibleText(rest) && (!target || node.contains(target))) target = node;
    }
    if (!target) return;
    const delimiter = (entry.backward ? target.nextSibling : target.previousSibling) as HTMLElement | null;
    if (!delimiter?.firstChild || delimiter.nodeType !== 1 || !delimiter.hasAttribute('data-meldrift-delimiter')) return;
    placeCaret(delimiter.firstChild, entry.backward ? (delimiter.textContent || '').length : 0);
    normalizeDelimiterCaret();
  }

  // The caret last seen in a code block, restored after choosing its language.
  let codeCaret: [Node, number] | null = null;
  const languagePicker = createCodeLanguagePicker(doc, options.codeLanguages || codeLanguages, {
    select(pre, language) {
      if (!element.contains(pre)) return;
      remember();
      setCodeLanguage(pre, language);
      notify();
    },
    leave(pre) {
      if (!element.contains(pre)) return;
      element.focus();
      const code = pre.querySelector(':scope > code') || pre;
      if (codeCaret && pre.contains(codeCaret[0])) placeCaret(codeCaret[0], codeCaret[1]);
      else placeCaret(code, code.childNodes.length);
    },
  });

  function setCodeLanguage(pre: HTMLElement, language: string) {
    let code = pre.querySelector<HTMLElement>(':scope > code');
    if (!code) {
      // A block made with formatBlock has no code element to carry the class.
      code = doc.createElement('code');
      code.append(...Array.from(pre.childNodes));
      pre.append(code);
      if (codeCaret?.[0] === pre) codeCaret = [code, codeCaret[1]];
    }
    const classes = Array.from(code.classList).filter(name => !name.startsWith('language-'));
    if (language) classes.push(`language-${language}`);
    if (classes.length) code.className = classes.join(' ');
    else code.removeAttribute('class');
  }

  /** Show the language input below the code block that holds the caret. */
  function updateCodeLanguage() {
    if (destroyed || languagePicker.focused()) return;
    const range = selectionRange(true);
    const node = range && (range.startContainer.nodeType === 1 ? range.startContainer as Element : range.startContainer.parentElement);
    const pre = node?.closest<HTMLElement>('pre') || null;
    if (range && pre) codeCaret = [range.startContainer, range.startOffset];
    languagePicker.show(pre && element.contains(pre) ? pre : null);
  }

  /** End all inline formatting at the caret without changing the block. */
  function exitInlineFormatting(): boolean {
    const range = selectionRange();
    if (!range) return false;
    const block = editableBlock(range);
    const outermost = enclosingInlineFormatting(range);
    if (!block) return false;
    if (!outermost || !outermost.parentNode) return false;

    remember();
    removeVisibleDelimiters();
    const afterRange = range.cloneRange();
    afterRange.setEnd(outermost, outermost.childNodes.length);
    const trailing = outermost.cloneNode(false) as HTMLElement;
    trailing.append(afterRange.extractContents());
    const hasContent = (part: HTMLElement) => !!part.textContent || !!part.querySelector('br, img, input, hr');
    const beforeHasContent = hasContent(outermost);
    const caret = doc.createElement('span');
    caret.dataset.meldriftEscapeCaret = '';
    caret.append(doc.createTextNode('\u200b'));
    if (hasContent(trailing)) {
      // An id identifies one element; keep it on the surviving first half.
      if (beforeHasContent) trailing.removeAttribute('id');
      outermost.after(caret, trailing);
    } else outermost.after(caret);
    if (!beforeHasContent) outermost.remove();
    if (!block.textContent && !block.querySelector('br, img, input, hr')) block.append(doc.createElement('br'));
    placeCaret(caret.firstChild!, 1);
    notify();
    return true;
  }

  function exitInlineFormattingAtEnd(): boolean {
    const range = selectionRange();
    if (!range) return false;
    const outermost = enclosingInlineFormatting(range);
    if (!outermost) return false;
    if ((outermost.nextSibling as HTMLElement | null)?.dataset?.meldriftDelimiter === 'close') return false;
    const remaining = range.cloneRange();
    remaining.setEnd(outermost, outermost.childNodes.length);
    const tail = remaining.cloneContents();
    if (tail.textContent || tail.querySelector('br, img, input, hr')) return false;
    return exitInlineFormatting();
  }

  function onKeyDown(event: KeyboardEvent) {
    // In an inline editor, a key the table holding it already handled is not an editing command.
    if (inline && event.defaultPrevented) {
      return;
    }
    arrowEntry = null;
    // Keys that an IME consumes are not editing commands. Safari sends the
    // Enter that confirms a Japanese conversion after compositionend, with
    // keyCode 229 or right after that event; a real line break still arrives
    // as a separate key press or as beforeinput.
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && Date.now() - compositionEndedAt < 50) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      history(event.shiftKey);
      return;
    }
    const command = shortcutCommand(event);
    if (command) {
      // A recognized shortcut never falls back to the browser's own formatting.
      event.preventDefault();
      exec(command);
      return;
    }
    // Like Typora, Tab nests a list item and Shift+Tab moves it out.
    if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey && exec(event.shiftKey ? 'outdent' : 'indent')) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (exitQuoteOrCodeBlock() || moveOutsideDelimiter(false) || exitInlineFormatting())) {
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && exitQuoteOrCodeOnArrowDown()) {
      event.preventDefault();
      return;
    }
    if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey &&
        moveOutsideDelimiter(true, event.key === 'ArrowLeft' ? 'before' : 'after')) {
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowRight' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && exitInlineFormattingAtEnd()) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) moveOutsideDelimiter();
    if (/^(Backspace|Delete|ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End|PageUp|PageDown)$/.test(event.key)) {
      const range = selectionRange();
      const marker = range?.startContainer.parentElement?.closest<HTMLElement>('[data-meldrift-escape-caret]');
      if (marker?.parentNode && marker.textContent === '\u200b' && range?.startContainer === marker.firstChild && range.startOffset === 1) {
        const horizontal = (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
        let neighbour = event.key === 'ArrowLeft' ? marker.previousSibling : marker.nextSibling;
        while (neighbour?.nodeType === 3 && !neighbour.nodeValue) neighbour = event.key === 'ArrowLeft' ? neighbour.previousSibling : neighbour.nextSibling;
        const syntax = horizontal && marker.dataset.meldriftEscapeCaret === 'syntax' && neighbour?.nodeType === 1
          ? inlineSyntax(neighbour as HTMLElement) : null;
        if (syntax) {
          // Moving back toward a format that the caret has just left reveals
          // its syntax with the caret on the delimiter's outer edge.
          marker.remove();
          const [open, close] = showInlineDelimiters(neighbour as HTMLElement, syntax);
          if (event.key === 'ArrowLeft') placeCaret(close.firstChild!, (close.textContent || '').length);
          else placeCaret(open.firstChild!, 0);
          event.preventDefault();
          return;
        }
        // At a line edge there is no text to move into; staying in the marker
        // keeps the adjacent format hidden.
        if (!horizontal || neighbour || marker.dataset.meldriftEscapeCaret !== 'syntax') {
          const parent = marker.parentNode;
          const offset = Array.prototype.indexOf.call(parent.childNodes, marker);
          marker.remove();
          placeCaret(parent, offset);
        }
      }
    }
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      arrowEntry = { backward: event.key === 'ArrowLeft', revealed: revealedFormats() };
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && (deletionJoinsBlocks(event.key === 'Backspace') || (!selectionRange() && selectionRange(true)))) {
      // WebKit fixes the deletion before beforeinput, so clean up here.
      removeDelimitersKeepingSelection();
    }
    if (event.key === 'Enter' && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && (insertQuoteOrCodeLine() || insertUnformattedBreak())) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Backspace' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (removeSoftLineAtCaret() || exitEmptyFormatting() || joinListItemBackward())) {
      event.preventDefault(); return;
    }
    // Nothing is before the start of the first paragraph; browsers would delete the paragraph itself.
    if (event.key === 'Backspace' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && atDocumentStart()) {
      event.preventDefault(); return;
    }
    const range = selectionRange();
    if (!range) return;
    if (event.key === 'Enter' && !event.shiftKey && canFinishCallout(range)) {
      event.preventDefault();
      remember();
      applyDocumentRule(range, true);
      notify();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && insertQuoteOrCodeLine()) {
      event.preventDefault();
      return;
    }
    const block = editableBlock(range);
    if (!block) return;
    if (event.key === 'Enter' && !event.shiftKey && /^(P|DIV)$/.test(block.tagName)) {
      const line = caretLine(range, block);
      if (line.plain && line.textBeforeCaret === line.text && FENCE_LINE.test(line.text)) {
        event.preventDefault(); remember();
        const pre = doc.createElement('pre'), code = doc.createElement('code');
        const language = line.text.slice(3).trim();
        if (language) code.className = `language-${language}`;
        code.append(doc.createElement('br')); pre.append(code); isolateLine(block, line).replaceWith(pre);
        placeCaret(code, 0); notify(); return;
      }
      if (line.plain && line.textBeforeCaret === line.text && RULE_LINE.test(line.text)) {
        event.preventDefault(); remember();
        const hr = doc.createElement('hr'), paragraph = doc.createElement('p');
        paragraph.append(doc.createElement('br')); isolateLine(block, line).replaceWith(hr, paragraph);
        placeCaret(paragraph, 0); notify(); return;
      }
    }
  }
  // Pasted HTML is formatted content only when it has a format the editor
  // shows; colored code from other editors (spans and divs) stays text.
  const PASTED_FORMATS = 'p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, pre, hr, strong, b, em, i, del, s, strike, mark, code, a, u, sup, sub, kbd';
  function pastedHTML(data: DataTransfer | null): string | null {
    const text = data?.getData('text/plain') || '';
    // An HTML source, such as a saved getHTML() result, is formatted content too.
    const source = /^\s*<[a-z][^>]*>[\s\S]*>\s*$/i.test(text) ? text : '';
    for (const [html, formats] of [[source, `${PASTED_FORMATS}, span[style]`], [data?.getData('text/html') || '', PASTED_FORMATS]]) {
      if (!html) continue;
      const template = doc.createElement('template');
      template.innerHTML = html;
      if (template.content.querySelector(formats)) return html;
    }
    return null;
  }

  /** Insert cleaned HTML at the selection; pasted blocks split the current block. */
  function insertHTML(html: string): boolean {
    removeVisibleDelimiters();
    const range = selectionRange(true);
    const fragment = importHTML(html, doc);
    if (!range || (!fragment.textContent && !fragment.querySelector('hr, input'))) return false;
    remember();
    range.deleteContents();
    const nodes = Array.from(fragment.childNodes);
    let last: Node;
    if (nodes.length === 1 && nodes[0].nodeName === 'P' && !(nodes[0] as Element).className) {
      const content = Array.from(nodes[0].childNodes);
      const inline = doc.createDocumentFragment();
      inline.append(...content);
      range.insertNode(inline);
      last = content[content.length - 1];
    } else {
      let top: Node = range.startContainer;
      while (top !== element && top.parentNode !== element) top = top.parentNode!;
      if (top === element) {
        element.insertBefore(fragment, element.childNodes[range.startOffset] || null);
      } else {
        const tailRange = range.cloneRange();
        tailRange.setEnd(top, top.childNodes.length);
        const tail = top.cloneNode(false) as HTMLElement;
        tail.append(tailRange.extractContents());
        (top as Element).after(fragment);
        if (tail.textContent || tail.querySelector('img, input, hr')) nodes[nodes.length - 1].after(tail);
        if (!top.textContent && !(top as Element).querySelector('img, input, hr')) (top as Element).remove();
      }
      last = nodes[nodes.length - 1];
    }
    while (last.nodeType === 1 && last.lastChild && last.nodeName !== 'BR') last = last.lastChild;
    if (last.nodeType === 3) placeCaret(last, (last.nodeValue || '').length);
    else placeCaret(last.parentNode!, Array.prototype.indexOf.call(last.parentNode!.childNodes, last) + 1);
    enableTasks();
    notify();
    return true;
  }

  /** Paste plain lines into an inline editor, breaking the line between them. */
  function pasteLines(text: string) {
    text.replace(/\r\n?/g, '\n').split('\n').forEach((line, index) => {
      if (index > 0) {
        insertUnformattedBreak();
      }
      if (line) {
        remember();
        insertText(line);
      }
    });
    notify();
  }
  function onPaste(event: ClipboardEvent) {
    if (inline && event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') || '';
    const range = selectionRange(true);
    const pre = range && (range.startContainer.nodeType === 1 ? range.startContainer as Element : range.startContainer.parentElement)?.closest<HTMLElement>('pre');
    // An inline editor takes the text alone; pasted blocks would not fit in it.
    const html = pre || inline ? null : pastedHTML(event.clipboardData);
    if (html && insertHTML(html)) return;
    if (!text) return;
    if (inline && /[\r\n]/.test(text)) {
      pasteLines(text);
      return;
    }
    if (pre) {
      insertCodeText(pre, text);
      return;
    }
    if (handleDelimiterInput('insertFromPaste', text)) return;
    remember();
    rememberStyleWrappers();
    let inserted = false;
    try { inserted = typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, text); } catch { /* fallback below */ }
    if (!inserted && insertText(text)) notify();
  }
  function onDrop(event: DragEvent) { event.preventDefault(); }
  function onSelectionChange() { dropUnusedFormats(); updateInlineSyntax(); updateCodeLanguage(); }
  function onViewportChange() { languagePicker.position(); }
  function onMouseDown() { arrowEntry = null; }
  function onChange(event: Event) {
    const target = event.target as HTMLInputElement;
    if (target.tagName === 'INPUT' && target.type === 'checkbox') {
      remember();
      target.toggleAttribute('checked', target.checked);
      notify();
    }
  }
  element.addEventListener('beforeinput', onBeforeInput);
  element.addEventListener('input', onInput);
  element.addEventListener('compositionstart', onCompositionStart);
  element.addEventListener('compositionend', onCompositionEnd);
  element.addEventListener('keydown', onKeyDown);
  element.addEventListener('paste', onPaste);
  element.addEventListener('drop', onDrop);
  element.addEventListener('mousedown', onMouseDown);
  element.addEventListener('change', onChange);
  doc.addEventListener('selectionchange', onSelectionChange);
  doc.addEventListener('scroll', onViewportChange, true);
  doc.defaultView?.addEventListener('resize', onViewportChange);
  if (options.html !== undefined) setHTML(options.html);
  else setMarkdown(options.content || '');

  return {
    getHTML: outputHTML,
    setMarkdown,
    getMarkdown,
    setHTML,
    exec,
    insertLineBreak: insertUnformattedBreak,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearEscapeCaretMarkers(element, true);
      stripInlineEditingMarkup(element);
      doc.removeEventListener('selectionchange', onSelectionChange);
      doc.removeEventListener('scroll', onViewportChange, true);
      doc.defaultView?.removeEventListener('resize', onViewportChange);
      languagePicker.destroy();
      element.removeEventListener('beforeinput', onBeforeInput);
      element.removeEventListener('input', onInput);
      element.removeEventListener('compositionstart', onCompositionStart);
      element.removeEventListener('compositionend', onCompositionEnd);
      element.removeEventListener('keydown', onKeyDown);
      element.removeEventListener('paste', onPaste);
      element.removeEventListener('drop', onDrop);
      element.removeEventListener('mousedown', onMouseDown);
      element.removeEventListener('change', onChange);
      ['contenteditable', 'role', 'aria-multiline'].forEach((name, index) => previousAttributes[index] === null ? element.removeAttribute(name) : element.setAttribute(name, previousAttributes[index]!));
    },
  };
}
