import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(html) {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element);
  element.innerHTML = html;
  return { window, element, editor };
}

function select(window, node, start, end = start) {
  const range = window.document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function shiftEnter(window, element, options = {}) {
  const event = new window.KeyboardEvent('keydown', {
    key: 'Enter', shiftKey: true, bubbles: true, cancelable: true, ...options,
  });
  element.dispatchEvent(event);
  return event;
}

function insertAtCaret(window, value) {
  const range = window.getSelection().getRangeAt(0);
  const node = window.document.createTextNode(value);
  range.insertNode(node);
  return node;
}

const styleSelector = 'strong, b, em, i, del, s, mark, code, a, h1, h2, h3, h4, h5, h6, blockquote, li, pre';

for (const tag of ['strong', 'em']) {
  for (const offset of [2, 4]) {
    test(`Shift+Enter exits ${tag} at offset ${offset} while preserving text`, () => {
      const { window, element } = setup(`<p>앞<${tag}>abcd</${tag}>뒤</p>`);
      select(window, element.querySelector(tag).firstChild, offset);
      assert.ok(shiftEnter(window, element).defaultPrevented);
      const inserted = insertAtCaret(window, 'X');
      assert.equal(inserted.parentElement.closest(styleSelector), null);
      assert.equal(element.textContent.replace(/\n/g, ''), `앞${'abcd'.slice(0, offset)}X${'abcd'.slice(offset)}뒤`);
      assert.equal([...element.querySelectorAll(tag)].map(item => item.textContent).join(''), 'abcd');
      assert.ok(element.querySelector('br') || element.querySelectorAll('p').length > 1);
    });
  }
}

test('Shift+Enter exits all nested inline formatting and preserves both halves', () => {
  const { window, element } = setup('<p>앞<strong><em>abcd</em></strong>뒤</p>');
  select(window, element.querySelector('em').firstChild, 2);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const inserted = insertAtCaret(window, 'X');
  assert.equal(inserted.parentElement.closest(styleSelector), null);
  assert.equal(element.textContent.replace(/\n/g, ''), '앞abXcd뒤');
  assert.equal([...element.querySelectorAll('em')].map(item => item.textContent).join(''), 'abcd');
});

test('Shift+Enter exits heading and preserves text after the caret', () => {
  const { window, element } = setup('<h1>abcd</h1><p>뒤</p>');
  select(window, element.querySelector('h1').firstChild, 2);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const inserted = insertAtCaret(window, 'X');
  assert.equal(inserted.parentElement.closest(styleSelector), null);
  assert.ok(element.textContent.replace(/\n/g, '').startsWith('abXcd'));
  assert.ok(element.textContent.includes('뒤'));
});

test('Shift+Enter in a list item starts a line of the same item', () => {
  const { window, element, editor } = setup('<ol start="3"><li>첫째</li><li>abcd</li><li>셋째</li></ol>');
  select(window, element.querySelectorAll('li')[1].firstChild, 2);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const inserted = insertAtCaret(window, 'X');
  assert.equal(inserted.parentElement.closest('li'), element.querySelectorAll('li')[1]);
  assert.equal(element.querySelectorAll('ol').length, 1);
  assert.equal(element.querySelectorAll('li').length, 3);
  assert.equal(editor.getHTML(), '<ol start="3"><li>첫째</li><li>ab<br>Xcd</li><li>셋째</li></ol>');
});

test('Shift+Enter in an empty list item does not add another item', () => {
  const { window, element, editor } = setup('<ul><li><br></li></ul>');
  select(window, element.querySelector('li'), 0);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  assert.equal(editor.getHTML(), '<ul><li><br><br></li></ul>');
  assert.equal(element.querySelectorAll('li').length, 1);
});

test('Shift+Enter keeps a nested list below the new line', () => {
  const { window, element, editor } = setup('<ul><li>ab<ul><li>안쪽</li></ul></li></ul>');
  select(window, element.querySelector('li').firstChild, 2);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  insertAtCaret(window, 'X');
  assert.equal(editor.getMarkdown(), '- ab\\\n  X\n  - 안쪽\n');
});

test('Shift+Enter replaces selected text without affecting adjacent content', () => {
  const { window, element } = setup('<p>앞<strong>abcd</strong>뒤</p>');
  select(window, element.querySelector('strong').firstChild, 1, 3);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const inserted = insertAtCaret(window, 'X');
  assert.equal(inserted.parentElement.closest(styleSelector), null);
  assert.equal(element.textContent.replace(/\n/g, ''), '앞aXd뒤');
});

test('Shift+Enter does not interrupt text composition', () => {
  const { window, element } = setup('<p><strong>가</strong></p>');
  select(window, element.querySelector('strong').firstChild, 1);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  const before = element.innerHTML;
  assert.equal(shiftEnter(window, element, { isComposing: true }).defaultPrevented, false);
  assert.equal(element.innerHTML, before);
});

test('a beforeinput-only line break also leaves formatting', () => {
  const { window, element } = setup('<p><strong>abcd</strong></p>');
  select(window, element.querySelector('strong').firstChild, 2);
  const event = new window.InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  const inserted = insertAtCaret(window, 'X');
  assert.equal(inserted.parentElement.closest(styleSelector), null);
  assert.equal(element.textContent.replace(/\n/g, ''), 'abXcd');
});

test('consecutive Shift+Enter presses produce two line breaks', () => {
  const { window, element } = setup('<p><strong>끝</strong></p>');
  select(window, element.querySelector('strong').firstChild, 1);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const inserted = insertAtCaret(window, 'X');
  const before = window.document.createRange();
  before.selectNodeContents(element);
  before.setEndBefore(inserted);
  assert.equal(before.cloneContents().querySelectorAll('br').length, 2);
  assert.equal(inserted.parentElement.closest(styleSelector), null);
});

test('Shift+Enter replaces a selection spanning paragraphs without losing the remaining text', () => {
  const { window, element } = setup('<p><strong>abc</strong></p><p><em>def</em></p>');
  const range = window.document.createRange();
  range.setStart(element.querySelector('strong').firstChild, 1);
  range.setEnd(element.querySelector('em').firstChild, 2);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const inserted = insertAtCaret(window, 'X');
  assert.equal(inserted.parentElement.closest(styleSelector), null);
  assert.equal(element.textContent.replace(/\n/g, ''), 'aXf');
  assert.equal(element.querySelector('strong')?.textContent, 'a');
  assert.equal(element.querySelector('em')?.textContent, 'f');
});

test('an external selection is not changed by Shift+Enter', () => {
  const { window, element } = setup('<p>문서</p>');
  const outside = window.document.createElement('p');
  outside.textContent = '다른 내용';
  element.after(outside);
  select(window, outside.firstChild, 1);
  const before = element.innerHTML;
  assert.equal(shiftEnter(window, element).defaultPrevented, false);
  assert.equal(element.innerHTML, before);
  assert.equal(outside.textContent, '다른 내용');
});

test('undo restores content and formatting after Shift+Enter', () => {
  const { window, element } = setup('<p>앞<strong>abcd</strong>뒤</p>');
  const before = element.innerHTML;
  select(window, element.querySelector('strong').firstChild, 2);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(element.innerHTML, before);
});

test('a soft break marks its paragraph so the host can style its line spacing', () => {
  const { window, element } = setup('<p>첫 줄</p>');
  select(window, element.querySelector('p').firstChild, 3);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  assert.equal(element.querySelector('p').getAttribute('data-meldrift-soft-break'), 'line');
  assert.equal(element.querySelectorAll('br[data-meldrift-soft-line]').length, 1);
});

test('a soft break is a plain line inside the paragraph without extra space', () => {
  const { window, element } = setup('<p>첫 줄<br>둘째 줄<br>마지막 줄</p>');
  element.className = 'editor-content';
  const style = window.document.createElement('style');
  style.textContent = readFileSync(new URL('../playground/style.css', import.meta.url), 'utf8');
  window.document.head.append(style);
  const paragraph = element.querySelector('p');
  const before = window.getComputedStyle(paragraph).lineHeight;
  select(window, paragraph.lastChild, paragraph.lastChild.length);
  shiftEnter(window, element);
  assert.equal(before, '1.6');
  assert.equal(window.getComputedStyle(paragraph).lineHeight, before);
  assert.equal(window.getComputedStyle(element.querySelector('[data-meldrift-soft-gap]')).display, 'none');
});

test('paragraphs made with Enter are separated by the paragraph margin', () => {
  const { window, element } = setup('<p>첫 줄</p><p>둘째 줄</p>');
  element.className = 'editor-content';
  const style = window.document.createElement('style');
  style.textContent = readFileSync(new URL('../playground/style.css', import.meta.url), 'utf8');
  window.document.head.append(style);
  const [first, second] = element.querySelectorAll('p');
  assert.equal(window.getComputedStyle(first).marginBottom, '12.8px');
  assert.equal(window.getComputedStyle(second).marginTop, '12.8px');
  assert.equal(window.getComputedStyle(first).lineHeight, '1.6');
});

test('soft break markers distinguish the real break from the trailing caret placeholder', () => {
  const { window, element } = setup('<p>끝</p>');
  select(window, element.querySelector('p').firstChild, 1);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const breaks = element.querySelectorAll('br');
  assert.equal(breaks.length, 2);
  assert.equal(breaks[0].hasAttribute('data-meldrift-soft-line'), true);
  assert.equal(breaks[1].hasAttribute('data-meldrift-soft-line'), false);
  const gap = element.querySelector('[data-meldrift-soft-gap]');
  assert.ok(gap);
  assert.equal(gap.getAttribute('contenteditable'), 'false');
  assert.equal(gap.getAttribute('aria-hidden'), 'true');
});

test('Backspace at a soft line start removes its break and gap together', () => {
  const { window, element } = setup('<p>앞<strong>뒤</strong></p>');
  select(window, element.querySelector('strong').firstChild, 0);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  select(window, element.querySelectorAll('strong')[1].firstChild, 0);
  const event = new window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  assert.equal(element.textContent, '앞뒤');
  assert.equal(element.querySelector('[data-meldrift-soft-gap]'), null);
  assert.equal(element.querySelector('br[data-meldrift-soft-line]'), null);
  assert.equal(element.querySelector('p').hasAttribute('data-meldrift-soft-break'), false);
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.ok(element.querySelector('[data-meldrift-soft-gap]'));
  assert.ok(element.querySelector('br[data-meldrift-soft-line]'));
});

test('Backspace immediately after Shift+Enter removes the soft break', () => {
  const { window, element } = setup('<p>첫 줄</p>');
  select(window, element.querySelector('p').firstChild, 3);
  shiftEnter(window, element);
  const event = new window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  assert.equal(element.textContent, '첫 줄');
  assert.equal(element.querySelector('[data-meldrift-soft-gap]'), null);
  assert.equal(element.querySelector('br[data-meldrift-soft-line]'), null);
});

test('root-level text gets the same soft-line styling without losing neighboring text', () => {
  const { window, element } = setup('앞<strong>중간</strong>뒤');
  const text = element.lastChild;
  select(window, text, 1);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const inserted = insertAtCaret(window, 'X');
  assert.equal(element.textContent, '앞중간뒤X');
  assert.equal(element.querySelector('strong').textContent, '중간');
  assert.equal(inserted.parentElement.closest('[data-meldrift-soft-break]').dataset.meldriftSoftBreak, 'line');
  assert.ok(element.querySelector('br[data-meldrift-soft-line]'));
});

test('a soft break after root text has a real empty line for the caret', () => {
  const { window, element } = setup('첫 줄');
  select(window, element.firstChild, element.firstChild.length);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const paragraph = element.querySelector('p');
  assert.ok(paragraph.querySelector('br[data-meldrift-soft-line]'));
  assert.equal(paragraph.querySelectorAll('br:not([data-meldrift-soft-line])').length, 1);
  const selection = window.getSelection();
  assert.equal(selection.anchorNode.parentElement?.previousSibling?.hasAttribute('data-meldrift-soft-gap'), true);
  const inserted = insertAtCaret(window, '다음');
  assert.equal(inserted.parentElement.closest('p'), paragraph);
  assert.equal(paragraph.textContent, '첫 줄다음');
});

test('an empty formatted tail does not hide the new line caret placeholder', () => {
  const { window, element } = setup('<p><strong>굵게</strong></p>');
  select(window, element.querySelector('strong').firstChild, 2);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  const paragraph = element.querySelector('p');
  assert.ok(paragraph.querySelector('br[data-meldrift-soft-line]'));
  assert.equal(paragraph.querySelectorAll('br:not([data-meldrift-soft-line])').length, 1);
  const inserted = insertAtCaret(window, '일반');
  assert.equal(inserted.parentElement.closest('strong'), null);
  assert.equal(paragraph.textContent, '굵게일반');
});

test('a break leaving a heading marks the new paragraph without changing the heading', () => {
  const { window, element } = setup('<h1>제목</h1><p>다음</p>');
  select(window, element.querySelector('h1').firstChild, 2);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  assert.equal(element.querySelector('h1').textContent, '제목');
  assert.equal(element.querySelector('h1 + p').getAttribute('data-meldrift-soft-break'), 'block');
  assert.equal(element.querySelector('h1 + p + p').textContent, '다음');
});

test('repeated soft breaks retain the spacing of a line created after a heading', () => {
  const { window, element } = setup('<h1>제목</h1><p>다음</p>');
  select(window, element.querySelector('h1').firstChild, 2);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  assert.ok(shiftEnter(window, element).defaultPrevented);
  assert.equal(element.querySelector('h1 + p').getAttribute('data-meldrift-soft-break'), 'block');
});

function type(window, element, text) {
  for (const character of text) {
    const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: character });
    element.dispatchEvent(before);
    if (before.defaultPrevented) {
      continue;
    }
    const range = window.getSelection().getRangeAt(0);
    range.deleteContents();
    if (range.startContainer.nodeType === 3) {
      const node = range.startContainer;
      const offset = range.startOffset;
      node.insertData(offset, character);
      select(window, node, offset + character.length);
    } else {
      const node = window.document.createTextNode(character);
      range.insertNode(node);
      select(window, node, character.length);
    }
    element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: character }));
  }
}

function enter(window, element) {
  const event = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  return event;
}

function typeOnNewLine(html, text) {
  const context = setup(html);
  const { window, element } = context;
  select(window, element.querySelector('p').firstChild, element.querySelector('p').firstChild.length);
  shiftEnter(window, element);
  type(window, element, text);
  return context;
}

test('a fence typed on a Shift+Enter line starts a code block below the earlier lines', () => {
  const { window, element, editor } = typeOnNewLine('<p>앞 줄</p>', '```js');
  assert.ok(enter(window, element).defaultPrevented);
  assert.equal(element.querySelector('p').textContent, '앞 줄');
  assert.equal(element.querySelector('p').hasAttribute('data-meldrift-soft-break'), false);
  assert.equal(element.querySelector('p + pre > code.language-js')?.textContent, '');
  assert.ok(element.querySelector('pre').contains(window.getSelection().anchorNode));
  assert.equal(editor.getHTML(), '<p>앞 줄</p><pre><code class="language-js"><br></code></pre>');
});

test('a rule typed on a Shift+Enter line becomes a horizontal rule', () => {
  const { window, element } = typeOnNewLine('<p>앞 줄</p>', '---');
  assert.ok(enter(window, element).defaultPrevented);
  assert.equal(element.innerHTML, '<p>앞 줄</p><hr><p><br></p>');
  assert.ok(element.querySelector('hr + p').contains(window.getSelection().anchorNode));
});

for (const [marker, selector] of [['# ', 'h1'], ['> ', 'blockquote > p'], ['- ', 'ul > li'], ['1. ', 'ol > li']]) {
  test(`"${marker.trim()}" typed at the start of a Shift+Enter line converts only that line`, () => {
    const { window, element } = typeOnNewLine('<p>앞 줄</p>', marker);
    const block = element.querySelector(selector);
    assert.ok(block);
    assert.equal(element.firstElementChild.outerHTML, '<p>앞 줄</p>');
    assert.ok(block.contains(window.getSelection().anchorNode));
    type(window, element, '내용');
    assert.equal(block.textContent, '내용');
  });
}

test('lines after a converted middle line stay in a paragraph below the new block', () => {
  const { window, element } = setup('<p>첫 줄<br>```<br>끝 줄</p>');
  const fence = element.querySelector('p').childNodes[2];
  select(window, fence, fence.length);
  assert.ok(enter(window, element).defaultPrevented);
  assert.equal(element.innerHTML, '<p>첫 줄</p><pre><code><br></code></pre><p>끝 줄</p>');
});

test('a fence after other text on the same line stays text', () => {
  const { window, element } = typeOnNewLine('<p>앞 줄</p>', '글```');
  assert.equal(enter(window, element).defaultPrevented, false);
  assert.equal(element.querySelector('pre'), null);
});

test('undo restores the Shift+Enter line that became a code block', () => {
  const { window, element } = typeOnNewLine('<p>앞 줄</p>', '```');
  enter(window, element);
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }));
  assert.equal(element.querySelector('pre'), null);
  assert.equal(element.querySelector('p').textContent, '앞 줄```');
});
