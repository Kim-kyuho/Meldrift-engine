import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(content = '') {
  const window = new JSDOM('<div id="editor"></div>').window;
  Object.defineProperty(window.navigator, 'platform', { value: 'Win32' });
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element, { content });
  return { window, element, editor };
}

const caretIn = (window, node, offset) => {
  window.getSelection().collapse(node, offset);
  window.document.dispatchEvent(new window.Event('selectionchange'));
};

function keydown(window, element, key, init = {}) {
  const code = /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key;
  const event = new window.KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...init });
  element.dispatchEvent(event);
  return event;
}

function type(window, element, text) {
  for (const character of text) {
    const range = window.getSelection().getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType === 3) {
      node.insertData(range.startOffset, character);
      window.getSelection().collapse(node, range.startOffset + 1);
    } else {
      const text = window.document.createTextNode(character);
      range.insertNode(text);
      window.getSelection().collapse(text, 1);
    }
    element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: character }));
  }
}

test('an editor emptied by deleting keeps one paragraph to type in', () => {
  const { window, element } = setup('글');
  // What browsers leave after the last character and its paragraph are deleted.
  element.innerHTML = '';
  caretIn(window, element, 0);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  assert.equal(element.innerHTML, '<p><br></p>');
  assert.equal(window.getSelection().anchorNode, element.querySelector('p'));
  type(window, element, '# ');
  assert.equal(element.querySelector('h1') !== null, true);
});

test('Backspace at the start of the first paragraph deletes nothing', () => {
  const { window, element } = setup('');
  caretIn(window, element.querySelector('p'), 0);
  assert.equal(keydown(window, element, 'Backspace').defaultPrevented, true);
  assert.equal(element.innerHTML, '<p><br></p>');
  // Later paragraphs, and text before the caret, are deleted as usual.
  const second = setup('위\n\n아래');
  const text = second.element.querySelectorAll('p')[1].firstChild;
  caretIn(second.window, text, 0);
  assert.equal(keydown(second.window, second.element, 'Backspace').defaultPrevented, false);
  caretIn(second.window, text, 1);
  assert.equal(keydown(second.window, second.element, 'Backspace').defaultPrevented, false);
});

test('text typed where formatted text was deleted starts unformatted', () => {
  const { window, element, editor } = setup('**굵게**');
  // What Chrome does: the format and its text are deleted, and it types the next text in that format again.
  const paragraph = element.querySelector('p');
  paragraph.replaceChildren(window.document.createElement('br'));
  caretIn(window, paragraph, 0);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  const again = window.document.createElement('strong');
  again.textContent = '새';
  element.querySelector('p').replaceChildren(again);
  caretIn(window, again.firstChild, 1);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: '새' }));
  assert.equal(editor.getMarkdown(), '새\n');
});

test('shortcuts in an empty paragraph work in that paragraph', () => {
  const { window, element, editor } = setup('앞 문단\n\n<br>');
  const empty = element.querySelectorAll('p')[1];
  caretIn(window, empty, 0);
  keydown(window, element, 'b', { ctrlKey: true });
  assert.ok(empty.querySelector('strong'), 'bold went outside the empty paragraph');
  type(window, element, '굵게');
  assert.equal(editor.getMarkdown(), '앞 문단\n\n**굵게**\n');
  const other = setup('앞 문단\n\n<br>');
  const line = other.element.querySelectorAll('p')[1];
  caretIn(other.window, line, 0);
  keydown(other.window, other.element, '2', { ctrlKey: true, altKey: true });
  type(other.window, other.element, '제목');
  assert.equal(other.editor.getMarkdown(), '앞 문단\n\n## 제목\n');
});
