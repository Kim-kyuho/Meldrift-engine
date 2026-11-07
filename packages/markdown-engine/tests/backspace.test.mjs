import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(html) {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element);
  element.innerHTML = html;
  return { window, element, editor };
}

function select(window, node, offset) {
  const range = window.document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function backspace(window, element, options = {}) {
  const event = new window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true, ...options });
  element.dispatchEvent(event);
  return event;
}

function insertText(window, text) {
  const selection = window.getSelection();
  const range = selection.getRangeAt(0);
  const node = window.document.createTextNode(text);
  range.insertNode(node);
  return node;
}

for (const tag of ['strong', 'em', 'del', 'mark', 'code', 'a']) {
  test(`backspace removes empty ${tag} formatting while preserving adjacent text`, () => {
    const { window, element } = setup(`<p>앞<${tag}><br></${tag}>뒤</p>`);
    const formatted = element.querySelector(tag);
    select(window, formatted, 0);
    const event = backspace(window, element);
    assert.ok(event.defaultPrevented);
    assert.equal(element.querySelector(tag), null);
    assert.equal(element.textContent, '앞뒤');
    const inserted = insertText(window, '새');
    assert.equal(element.textContent, '앞새뒤');
    assert.equal(inserted.parentElement.closest('strong, em, del, mark, code, a'), null);
  });
}

test('backspace exits an empty inline format when caret is immediately after it', () => {
  const { window, element } = setup('<p>앞<strong></strong>뒤</p>');
  const paragraph = element.querySelector('p');
  select(window, paragraph, 2);
  const event = backspace(window, element);
  assert.ok(event.defaultPrevented);
  assert.equal(element.querySelector('strong'), null);
  insertText(window, '새');
  assert.equal(element.textContent, '앞새뒤');
});

test('backspace removes an empty format before an empty WebKit caret text node', () => {
  const { window, element } = setup('<p>앞<em><br></em>뒤</p>');
  const formatted = element.querySelector('em');
  const caretNode = window.document.createTextNode('');
  formatted.after(caretNode);
  select(window, caretNode, 0);
  const event = backspace(window, element);
  assert.ok(event.defaultPrevented);
  assert.equal(element.querySelector('em'), null);
  insertText(window, '새');
  assert.equal(element.textContent, '앞새뒤');
});

for (const [html, selector] of [
  ['<h1><br></h1>', 'h1'],
  ['<blockquote><p><br></p></blockquote>', 'blockquote'],
  ['<ul><li><br></li></ul>', 'ul'],
  ['<ol><li><br></li></ol>', 'ol'],
]) {
  test(`backspace exits an empty ${selector} block`, () => {
    const { window, element } = setup(html);
    const selected = element.querySelector('li, blockquote p, h1');
    select(window, selected, 0);
    const event = backspace(window, element);
    assert.ok(event.defaultPrevented);
    assert.equal(element.querySelector(selector), null);
    const inserted = insertText(window, '일반');
    assert.ok(inserted.parentElement.closest('p, div'));
    assert.equal(element.textContent, '일반');
  });
}

for (const offset of [0, 1]) {
  test(`backspace exits an empty heading at editor boundary offset ${offset}`, () => {
    const { window, element } = setup('<h1><br></h1><p>뒤</p>');
    select(window, element, offset);
    const event = backspace(window, element);
    assert.ok(event.defaultPrevented);
    assert.equal(element.querySelector('h1'), null);
    insertText(window, '일반');
    assert.equal(element.textContent, '일반뒤');
  });
}

test('backspace leaves a nonempty selection to the browser', () => {
  const { window, element } = setup('<p>앞<strong>내용</strong>뒤</p>');
  const text = element.querySelector('strong').firstChild;
  const range = window.document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 1);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  const before = element.innerHTML;
  const event = backspace(window, element);
  assert.equal(event.defaultPrevented, false);
  assert.equal(element.innerHTML, before);
});

test('backspace does not strip a format that still has text', () => {
  const { window, element } = setup('<p>앞<strong>내용</strong>뒤</p>');
  const text = element.querySelector('strong').firstChild;
  select(window, text, text.length);
  const event = backspace(window, element);
  assert.equal(event.defaultPrevented, false);
  assert.equal(element.querySelector('strong').textContent, '내용');
});

test('a non-breaking space remains content to delete rather than an empty format', () => {
  const { window, element } = setup('<p><strong>\u00a0</strong></p>');
  const text = element.querySelector('strong').firstChild;
  select(window, text, 1);
  const event = backspace(window, element);
  assert.equal(event.defaultPrevented, false);
  assert.equal(element.querySelector('strong').textContent, '\u00a0');
});

test('undo restores formatting removed by Backspace', () => {
  const { window, element } = setup('<p>앞<strong><br></strong>뒤</p>');
  select(window, element.querySelector('strong'), 0);
  backspace(window, element);
  assert.equal(element.querySelector('strong'), null);
  const undo = new window.KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true });
  element.dispatchEvent(undo);
  assert.ok(element.querySelector('strong'));
  assert.equal(element.textContent, '앞뒤');
});

test('exiting an empty list item preserves the surrounding items', () => {
  const { window, element } = setup('<ul><li>첫째</li><li><br></li><li>셋째</li></ul>');
  const items = element.querySelectorAll('li');
  select(window, items[1], 0);
  const event = backspace(window, element);
  assert.ok(event.defaultPrevented);
  const inserted = insertText(window, '일반');
  assert.equal(element.textContent, '첫째일반셋째');
  assert.equal(inserted.parentElement.closest('li'), null);
  assert.equal(element.querySelectorAll('li').length, 2);
});

for (const [attributes, expectedStart] of [['start="7"', '9'], ['reversed start="5"', '3']]) {
  test(`splitting an ordered list preserves numbering (${attributes})`, () => {
    const { window, element } = setup(`<ol ${attributes}><li>첫째</li><li><br></li><li>셋째</li></ol>`);
    select(window, element.querySelectorAll('li')[1], 0);
    const event = backspace(window, element);
    assert.ok(event.defaultPrevented);
    const lists = element.querySelectorAll('ol');
    assert.equal(lists.length, 2);
    assert.equal(lists[1].getAttribute('start'), expectedStart);
    assert.equal(lists[1].hasAttribute('reversed'), attributes.startsWith('reversed'));
    assert.equal(lists[1].textContent, '셋째');
  });
}

test('exiting an empty quote paragraph preserves adjacent quoted content', () => {
  const { window, element } = setup('<blockquote><p>첫째</p><p><br></p><p>셋째</p></blockquote>');
  const paragraphs = element.querySelectorAll('p');
  select(window, paragraphs[1], 0);
  const event = backspace(window, element);
  assert.ok(event.defaultPrevented);
  const inserted = insertText(window, '일반');
  assert.equal(element.textContent, '첫째일반셋째');
  assert.equal(inserted.parentElement.closest('blockquote'), null);
  assert.equal(element.querySelectorAll('blockquote p').length, 2);
});

test('backspace never exits a format during composition', () => {
  const { window, element } = setup('<p><strong><br></strong></p>');
  select(window, element.querySelector('strong'), 0);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  const event = backspace(window, element, { isComposing: true });
  assert.equal(event.defaultPrevented, false);
  assert.ok(element.querySelector('strong'));
});

test('beforeinput-only backward deletion exits empty formatting', () => {
  const { window, element } = setup('<p>앞<strong><br></strong>뒤</p>');
  select(window, element.querySelector('strong'), 0);
  const event = new window.InputEvent('beforeinput', {
    inputType: 'deleteContentBackward', bubbles: true, cancelable: true,
  });
  element.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  assert.equal(element.querySelector('strong'), null);
  insertText(window, '새');
  assert.equal(element.textContent, '앞새뒤');
});
