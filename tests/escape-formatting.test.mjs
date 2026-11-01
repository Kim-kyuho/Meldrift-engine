import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(html) {
  const window = new JSDOM('<div id="editor"></div>').window;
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
}

function escape(window, element, options = {}) {
  const event = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...options });
  element.dispatchEvent(event);
  return event;
}

function insert(window, text) {
  const range = window.getSelection().getRangeAt(0);
  const inserted = window.document.createTextNode(text);
  range.insertNode(inserted);
  select(window, inserted, text.length);
  inserted.parentElement.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  return inserted;
}

for (const tag of ['strong', 'em', 'del', 'mark', 'code', 'a', 'u', 'sup', 'sub', 'small', 'kbd']) {
  test(`Escape ends ${tag} at the cursor and preserves formatting on both sides`, () => {
    const attributes = tag === 'a' ? ' href="https://example.com"' : '';
    const { window, element } = setup(`<p>앞<${tag}${attributes}>abcd</${tag}>뒤</p>`);
    select(window, element.querySelector(tag).firstChild, 2);
    assert.ok(escape(window, element).defaultPrevented);
    const inserted = insert(window, 'X');
    assert.equal(element.textContent, '앞abXcd뒤');
    assert.equal(inserted.parentElement.closest(tag), null);
    assert.deepEqual([...element.querySelectorAll(tag)].map(part => part.textContent), ['ab', 'cd']);
    if (tag === 'a') assert.deepEqual([...element.querySelectorAll('a')].map(part => part.getAttribute('href')), ['https://example.com', 'https://example.com']);
  });
}

test('Escape ends all nested inline formats at once', () => {
  const { window, element } = setup('<p><strong><em>abcd</em></strong></p>');
  select(window, element.querySelector('em').firstChild, 2);
  assert.ok(escape(window, element).defaultPrevented);
  const inserted = insert(window, 'X');
  assert.equal(inserted.parentElement.closest('strong, em'), null);
  assert.equal(element.innerHTML, '<p><strong><em>ab</em></strong>X<strong><em>cd</em></strong></p>');
});

test('Escape ends a styled span and retains its color and size on both sides', () => {
  const { window, element } = setup('<p><span style="color: red; font-size: 20px">abcd</span></p>');
  select(window, element.querySelector('span').firstChild, 2);
  assert.ok(escape(window, element).defaultPrevented);
  const inserted = insert(window, 'X');
  assert.equal(inserted.parentElement.closest('span[style]'), null);
  assert.deepEqual([...element.querySelectorAll('span[style]')].map(part => [part.textContent, part.getAttribute('style')]), [
    ['ab', 'color: red; font-size: 20px'], ['cd', 'color: red; font-size: 20px'],
  ]);
});

for (const offset of [0, 4]) {
  test(`Escape at formatted text boundary ${offset} keeps content and exits formatting`, () => {
    const { window, element } = setup('<p>앞<strong>abcd</strong>뒤</p>');
    select(window, element.querySelector('strong').firstChild, offset);
    assert.ok(escape(window, element).defaultPrevented);
    const inserted = insert(window, 'X');
    assert.equal(inserted.parentElement.closest('strong'), null);
    assert.equal(element.textContent, offset === 0 ? '앞Xabcd뒤' : '앞abcdX뒤');
    assert.equal(element.querySelectorAll('strong').length, 1);
  });
}

for (let level = 1; level <= 6; level++) {
  test(`Escape leaves H${level} in place while exiting inline formatting`, () => {
    const { window, element } = setup(`<h${level}><strong>abcd</strong></h${level}>`);
    select(window, element.querySelector('strong').firstChild, 2);
    assert.ok(escape(window, element).defaultPrevented);
    const inserted = insert(window, 'X');
    assert.equal(inserted.parentElement.closest(`h${level}`), element.firstElementChild);
    assert.equal(element.firstElementChild.textContent, 'abXcd');
  });
}

test('Escape does not change a heading without inline formatting', () => {
  const { window, element } = setup('<h1>제목</h1>');
  select(window, element.querySelector('h1').firstChild, 1);
  assert.equal(escape(window, element).defaultPrevented, false);
  assert.equal(element.innerHTML, '<h1>제목</h1>');
});

test('temporary caret marker is absent from exported HTML and change notifications', () => {
  const { window, element, editor, changes } = setup('<p><strong>abcd</strong></p>');
  select(window, element.querySelector('strong').firstChild, 2);
  assert.ok(escape(window, element).defaultPrevented);
  assert.equal(editor.getHTML(), '<p><strong>ab</strong><strong>cd</strong></p>');
  assert.equal(changes.at(-1), editor.getHTML());
  insert(window, 'X');
  assert.doesNotMatch(editor.getHTML(), /\u200b|data-meldrift-escape-caret/);
  assert.equal(element.textContent, 'abXcd');
});

test('the caret marker remains during composition and is removed on composition end', () => {
  const { window, element, editor } = setup('<p><em>abcd</em></p>');
  select(window, element.querySelector('em').firstChild, 2);
  escape(window, element);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  const range = window.getSelection().getRangeAt(0);
  const text = window.document.createTextNode('한');
  range.insertNode(text);
  select(window, text, 1);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', isComposing: true, data: '한' }));
  assert.ok(element.querySelector('[data-meldrift-escape-caret]'));
  assert.doesNotMatch(editor.getHTML(), /\u200b|data-meldrift-escape-caret/);
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '한' }));
  assert.equal(editor.getHTML(), '<p><em>ab</em>한<em>cd</em></p>');
  assert.equal(text.parentElement.closest('em'), null);
  assert.equal(element.querySelector('[data-meldrift-escape-caret]'), null);
});

test('the temporary caret does not appear in generated heading anchors or the table of contents', () => {
  const { window, element, editor } = setup('<nav class="table-of-contents"></nav><h1><strong>제목</strong></h1>');
  select(window, element.querySelector('strong').firstChild, 1);
  escape(window, element);
  assert.equal(element.querySelector('h1').id, '제목');
  assert.equal(element.querySelector('nav').textContent, '제목');
  assert.doesNotMatch(editor.getHTML(), /\u200b|data-meldrift-escape-caret/);
});

for (const key of ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight']) {
  test(`${key} does not get stuck on the invisible caret marker`, () => {
    const { window, element } = setup('<p><strong>abcd</strong></p>');
    select(window, element.querySelector('strong').firstChild, 2);
    escape(window, element);
    const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false);
    assert.equal(element.querySelector('[data-meldrift-escape-caret]'), null);
    assert.equal(element.textContent, 'abcd');
    assert.equal(window.getSelection().anchorNode, element.querySelector('p'));
  });
}

test('Escape does not interrupt text composition or alter selected text', () => {
  const { window, element, editor } = setup('<p><strong>abcd</strong></p>');
  const text = element.querySelector('strong').firstChild;
  select(window, text, 2);
  assert.equal(escape(window, element, { isComposing: true }).defaultPrevented, false);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  assert.equal(escape(window, element).defaultPrevented, false);
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true }));
  select(window, text, 1, 3);
  assert.equal(escape(window, element).defaultPrevented, false);
  assert.equal(editor.getHTML(), '<p><strong>abcd</strong></p>');
});

test('undo restores the original inline structure after Escape in the middle', () => {
  const { window, element } = setup('<p><strong>abcd</strong></p>');
  select(window, element.querySelector('strong').firstChild, 2);
  assert.ok(escape(window, element).defaultPrevented);
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(element.innerHTML, '<p><strong>abcd</strong></p>');
});
