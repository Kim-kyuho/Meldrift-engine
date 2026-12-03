import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(content = '', options = {}) {
  const window = new JSDOM('<div id="editor"></div>').window;
  Object.defineProperty(window.navigator, 'platform', { value: 'Win32' });
  const element = window.document.querySelector('#editor');
  const changes = [];
  const editor = createEditor(element, { content, inline: true, onChange: html => changes.push(html), ...options });
  return { window, element, editor, changes };
}

// Like a browser, before the placeholder break of an empty line.
function caretAtEnd(window, element) {
  const paragraph = element.querySelector('p');
  const range = window.document.createRange();
  range.selectNodeContents(paragraph);
  range.collapse(false);
  if (paragraph.lastChild?.nodeName === 'BR') {
    range.setStartBefore(paragraph.lastChild);
    range.collapse(true);
  }
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

function type(window, element, text) {
  for (const character of text) {
    const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: character });
    element.dispatchEvent(before);
    if (before.defaultPrevented) continue;
    const range = window.getSelection().getRangeAt(0);
    range.deleteContents();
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
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

function press(window, element, code, init = {}) {
  const key = code.startsWith('Key') ? code.slice(3).toLowerCase() : code;
  const event = new window.KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...init });
  element.dispatchEvent(event);
  window.document.dispatchEvent(new window.Event('selectionchange'));
  return event;
}

function paste(window, element, data) {
  const event = new window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: type => data[type] || '' } });
  element.dispatchEvent(event);
  return event;
}

test('an inline editor loads and saves one line of inline Markdown, with newlines for line breaks', () => {
  const { element, editor } = setup('a **b** `c`\nd ==e==');
  assert.equal(element.querySelectorAll('p').length, 1);
  assert.equal(element.querySelector('strong').textContent, 'b');
  assert.equal(element.querySelector('code').textContent, 'c');
  assert.equal(element.querySelector('mark').textContent, 'e');
  assert.equal(editor.getMarkdown(), 'a **b** `c`\nd ==e==');
  editor.setMarkdown('');
  assert.equal(editor.getMarkdown(), '');
  editor.setMarkdown('끝 줄\n');
  assert.equal(editor.getMarkdown(), '끝 줄\n');
});

test('block syntax stays text in an inline editor', () => {
  const { window, element, editor } = setup('# 제목 - 목록 > 인용');
  assert.equal(element.querySelector('h1, ul, blockquote'), null);
  assert.equal(editor.getMarkdown(), '# 제목 - 목록 > 인용');
  editor.setMarkdown('');
  caretAtEnd(window, element);
  type(window, element, '## ');
  type(window, element, '- ');
  assert.equal(element.querySelector('h2, ul'), null);
  assert.equal(editor.getMarkdown(), '## - ');
});

test('inline formats change as they are typed, as in a memo', () => {
  const { window, element, editor, changes } = setup('');
  caretAtEnd(window, element);
  type(window, element, '**굵게** *기울임* ~~취소~~ ==형광== `코드`');
  assert.equal(element.querySelector('strong').textContent, '굵게');
  assert.equal(element.querySelector('em').textContent, '기울임');
  assert.equal(element.querySelector('del').textContent, '취소');
  assert.equal(element.querySelector('mark').textContent, '형광');
  assert.equal(element.querySelector('code').textContent, '코드');
  assert.equal(editor.getMarkdown(), '**굵게** *기울임* ~~취소~~ ==형광== `코드`');
  assert.ok(changes.length > 0);
});

test('Enter breaks the line in an inline editor instead of starting a block', () => {
  const { window, element, editor } = setup('하나');
  caretAtEnd(window, element);
  const enter = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertParagraph' });
  element.dispatchEvent(enter);
  assert.equal(enter.defaultPrevented, true);
  type(window, element, '둘');
  assert.equal(element.querySelectorAll('p').length, 1);
  assert.equal(editor.getMarkdown(), '하나\n둘');
  editor.insertLineBreak();
  type(window, element, '셋');
  assert.equal(editor.getMarkdown(), '하나\n둘\n셋');
});

test('inline shortcuts work and block shortcuts do nothing in an inline editor', () => {
  const { window, element, editor } = setup('글자');
  const range = window.document.createRange();
  range.selectNodeContents(element.querySelector('p'));
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  press(window, element, 'KeyB', { ctrlKey: true });
  assert.equal(editor.getMarkdown(), '**글자**');
  assert.equal(press(window, element, 'KeyQ', { ctrlKey: true, shiftKey: true }).defaultPrevented, true);
  assert.equal(editor.exec('h1'), false);
  assert.equal(editor.exec('insertUnorderedList'), false);
  assert.equal(element.querySelector('h1, ul, blockquote'), null);
  assert.equal(editor.getMarkdown(), '**글자**');
});

test('a key handled before the editor is not an editing command', () => {
  const { window, element, editor } = setup('글자');
  const range = window.document.createRange();
  range.selectNodeContents(element.querySelector('p'));
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  element.parentNode.addEventListener('keydown', event => event.preventDefault(), { capture: true, once: true });
  press(window, element, 'KeyB', { ctrlKey: true });
  assert.equal(editor.getMarkdown(), '글자');
});

test('pasting into an inline editor keeps the text and its lines, not blocks', () => {
  const { window, element, editor } = setup('');
  caretAtEnd(window, element);
  paste(window, element, { 'text/plain': '하나\n둘', 'text/html': '<h1>하나</h1><p>둘</p>' });
  assert.equal(element.querySelector('h1'), null);
  assert.equal(editor.getMarkdown(), '하나\n둘');
  // A paste handled before the editor is left alone.
  element.parentNode.addEventListener('paste', event => event.preventDefault(), { capture: true, once: true });
  paste(window, element, { 'text/plain': '셋' });
  assert.equal(editor.getMarkdown(), '하나\n둘');
});
