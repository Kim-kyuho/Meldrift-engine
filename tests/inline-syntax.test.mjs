import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(html) {
  const window = new JSDOM('<div id="editor"></div><p id="outside">바깥</p>').window;
  const element = window.document.querySelector('#editor');
  const changes = [];
  const editor = createEditor(element, { onChange: html => changes.push(html) });
  element.innerHTML = html;
  return { window, element, editor, changes };
}

function select(window, node, start, end = start) {
  const range = window.document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

function right(window, element, options = {}) {
  const event = new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, ...options });
  element.dispatchEvent(event);
  window.document.dispatchEvent(new window.Event('selectionchange'));
  return event;
}

function insert(window, text) {
  const range = window.getSelection().getRangeAt(0);
  const node = window.document.createTextNode(text);
  range.insertNode(node);
  select(window, node, text.length);
  node.parentElement.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  return node;
}

for (const [html, selector, before, after] of [
  ['<strong>굵게</strong>', 'strong', '**', '**'],
  ['<em>기울임</em>', 'em', '*', '*'],
  ['<del>취소선</del>', 'del', '~~', '~~'],
  ['<mark>강조</mark>', 'mark', '==', '=='],
  ['<code>코드</code>', 'code', '`', '`'],
  ['<sub>2</sub>', 'sub', '~', '~'],
  ['<sup>2</sup>', 'sup', '^', '^'],
  ['<u>밑줄</u>', 'u', '<u>', '</u>'],
  ['<a href="https://example.com" title="설명">링크</a>', 'a', '[', '](https://example.com "설명")'],
  ['<span style="color: red">빨강</span>', 'span', '<span style="color: red">', '</span>'],
]) {
  test(`the caret reveals ${selector} syntax without changing exported content`, () => {
    const { window, element, editor, changes } = setup(`<p>${html} 다음</p>`);
    const formatted = element.querySelector(selector);
    const original = editor.getHTML();
    const count = changes.length;
    select(window, formatted.firstChild, 1);
    assert.equal(formatted.previousSibling?.textContent, before);
    assert.equal(formatted.nextSibling?.textContent, after);
    assert.equal(editor.getHTML(), original);
    assert.equal(changes.length, count);
    select(window, element.querySelector('p').lastChild, 1);
    assert.equal(element.querySelector('[data-meldrift-delimiter]'), null);
  });
}

test('nested formats reveal each enclosing delimiter', () => {
  const { window, element, editor } = setup('<p><strong><em>글</em></strong></p>');
  select(window, element.querySelector('em').firstChild, 1);
  assert.equal(element.querySelector('strong').previousSibling.textContent, '**');
  assert.equal(element.querySelector('em').previousSibling.textContent, '*');
  assert.equal(editor.getHTML(), '<p><strong><em>글</em></strong></p>');
});

test('selection, moving outside the editor, and destruction hide the syntax', () => {
  const { window, element, editor } = setup('<p><strong>abcd</strong></p>');
  const strong = element.querySelector('strong');
  select(window, strong.firstChild, 1);
  assert.ok(element.querySelector('[data-meldrift-delimiter]'));
  select(window, strong.firstChild, 1, 3);
  assert.ok(element.querySelector('[data-meldrift-delimiter]'));
  select(window, strong.firstChild, 1);
  select(window, window.document.querySelector('#outside').firstChild, 1);
  assert.equal(element.querySelector('[data-meldrift-delimiter]'), null);
  select(window, strong.firstChild, 1);
  editor.destroy();
  assert.equal(element.querySelector('[data-meldrift-delimiter]'), null);
  select(window, strong.firstChild, 2);
  assert.equal(element.querySelector('[data-meldrift-delimiter]'), null);
});

test('headings and fenced code do not display inline delimiters', () => {
  const { window, element } = setup('<h1>제목</h1><pre><code>abcd</code></pre>');
  select(window, element.querySelector('h1').firstChild, 1);
  assert.equal(element.querySelector('[data-meldrift-delimiter]'), null);
  select(window, element.querySelector('code').firstChild, 1);
  assert.equal(element.querySelector('[data-meldrift-delimiter]'), null);
});

test('Right Arrow can move through the editable closing delimiter and leave the format', () => {
  const { window, element, editor } = setup('<p>앞<strong>굵게</strong></p>');
  select(window, element.querySelector('strong').firstChild, 2);
  assert.equal(right(window, element).defaultPrevented, false);
  const close = element.querySelector('[data-meldrift-delimiter="close"]').firstChild;
  select(window, close, close.length);
  assert.ok(right(window, element).defaultPrevented);
  assert.equal(element.querySelector('[data-meldrift-delimiter]'), null);
  const node = insert(window, 'X');
  assert.equal(node.parentElement.closest('strong'), null);
  assert.equal(element.textContent, '앞굵게X');
  assert.doesNotMatch(editor.getHTML(), /data-meldrift-syntax|\u200b/);
});

test('the outer edge of a closing delimiter is the start of the following text', () => {
  const { window, element, editor } = setup('<p>앞<strong>굵게</strong>뒤</p>');
  select(window, element.querySelector('strong').firstChild, 2);
  const close = element.querySelector('[data-meldrift-delimiter="close"]').firstChild;
  select(window, close, close.length);
  const selection = window.getSelection();
  assert.equal(selection.anchorNode.textContent, '뒤');
  assert.equal(selection.anchorOffset, 0);
  assert.deepEqual([...element.querySelectorAll('[data-meldrift-delimiter]')].map(node => node.textContent), ['**', '**']);
  assert.equal(right(window, element).defaultPrevented, false);
  const node = insert(window, 'X');
  assert.equal(node.parentElement.closest('strong'), null);
  assert.equal(element.textContent, '앞굵게X뒤');
  assert.doesNotMatch(editor.getHTML(), /data-meldrift-syntax|\u200b/);
});

test('Right Arrow exits nested formats only at their outer boundary', () => {
  const { window, element } = setup('<p><strong><em>ab</em>cd</strong></p>');
  select(window, element.querySelector('em').firstChild, 2);
  assert.equal(right(window, element).defaultPrevented, false);
  const strongText = [...element.querySelector('strong').childNodes].find(node => node.nodeType === 3 && node.nodeValue === 'cd');
  select(window, strongText, 2);
  assert.equal(right(window, element).defaultPrevented, false);
  const close = element.querySelector('strong').nextSibling.firstChild;
  select(window, close, close.length);
  assert.ok(right(window, element).defaultPrevented);
  const node = insert(window, 'X');
  assert.equal(node.parentElement.closest('strong, em'), null);
  assert.equal(element.textContent, 'abcdX');
});

test('Right Arrow preserves normal navigation, selections and IME composition', () => {
  const { window, element } = setup('<p><strong>abcd</strong></p><pre><code>xyz</code></pre>');
  const text = element.querySelector('strong').firstChild;
  select(window, text, 2);
  assert.equal(right(window, element).defaultPrevented, false);
  select(window, text, 4);
  assert.equal(right(window, element, { shiftKey: true }).defaultPrevented, false);
  assert.equal(right(window, element, { isComposing: true }).defaultPrevented, false);
  select(window, text, 2, 4);
  assert.equal(right(window, element).defaultPrevented, false);
  select(window, element.querySelector('code').firstChild, 3);
  assert.equal(right(window, element).defaultPrevented, false);
});

test('undo history keeps the actual formatting while hiding editing markup from output', () => {
  const { window, element, editor } = setup('<p><strong>abcd</strong></p>');
  const text = element.querySelector('strong').firstChild;
  select(window, text, 4);
  const close = element.querySelector('[data-meldrift-delimiter="close"]').firstChild;
  select(window, close, close.length);
  const remove = new window.InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true });
  element.dispatchEvent(remove);
  assert.ok(remove.defaultPrevented);
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(editor.getHTML(), '<p><strong>abcd</strong></p>');
  select(window, element.querySelector('strong').firstChild, 2);
  assert.equal(element.querySelector('strong').previousSibling.textContent, '**');
});
