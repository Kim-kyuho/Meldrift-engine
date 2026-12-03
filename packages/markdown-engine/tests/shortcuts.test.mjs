import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(content = '', platform = 'Win32') {
  const window = new JSDOM('<div id="editor"></div>').window;
  Object.defineProperty(window.navigator, 'platform', { value: platform });
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element, { content });
  return { window, element, editor };
}

/** Select text in the first text node that contains it; `end` defaults to the end of `text`. */
function select(window, element, text, start = 0, end = text.length) {
  const walker = window.document.createTreeWalker(element, 4);
  while (walker.nextNode()) {
    const index = walker.currentNode.data.indexOf(text);
    if (index === -1) continue;
    window.getSelection().setBaseAndExtent(walker.currentNode, index + start, walker.currentNode, index + end);
    window.document.dispatchEvent(new window.Event('selectionchange'));
    return;
  }
  throw new Error(`no text ${text}`);
}

function press(window, element, code, init = {}) {
  const key = code.startsWith('Key') ? code.slice(3).toLowerCase() : code.startsWith('Digit') ? code.slice(5) : code;
  const event = new window.KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...init });
  element.dispatchEvent(event);
  window.document.dispatchEvent(new window.Event('selectionchange'));
  return event;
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

const ctrl = { ctrlKey: true };

test('Ctrl+B makes the selection bold and takes it off again', () => {
  const { window, element, editor } = setup('글자 굵게 쓰기');
  select(window, element, '굵게');
  assert.equal(press(window, element, 'KeyB', ctrl).defaultPrevented, true);
  assert.equal(editor.getMarkdown(), '글자 **굵게** 쓰기\n');
  assert.equal(window.getSelection().toString().replace(/\*/g, ''), '굵게');
  press(window, element, 'KeyB', ctrl);
  assert.equal(editor.getMarkdown(), '글자 굵게 쓰기\n');
});

test('with a caret in a word the format goes on the word', () => {
  const { window, element, editor } = setup('one two three');
  select(window, element, 'two', 1, 1);
  press(window, element, 'KeyI', ctrl);
  assert.equal(editor.getMarkdown(), 'one *two* three\n');
  // The caret inside the format takes it off the whole format.
  select(window, element, 'two', 1, 1);
  press(window, element, 'KeyI', ctrl);
  assert.equal(editor.getMarkdown(), 'one two three\n');
});

test('selected text inside a format leaves the rest formatted', () => {
  const { window, element, editor } = setup('**abcdef**');
  select(window, element, 'abcdef', 2, 4);
  press(window, element, 'KeyB', ctrl);
  assert.equal(editor.getMarkdown(), '**ab**cd**ef**\n');
});

test('with nothing to format, an empty format waits for typing with its syntax shown', () => {
  const { window, element, editor } = setup('앞 ');
  const text = element.querySelector('p').firstChild;
  window.getSelection().collapse(text, text.length);
  press(window, element, 'KeyB', ctrl);
  assert.deepEqual([...element.querySelectorAll('[data-meldrift-delimiter]')].map(node => node.textContent), ['**', '**']);
  type(window, element, '굵게');
  assert.equal(editor.getMarkdown(), '앞 **굵게**\n');
});

test('an empty format left unused is removed', () => {
  const { window, element, editor } = setup('앞 . 뒤');
  select(window, element, '앞 . 뒤', 2, 2);
  press(window, element, 'KeyB', ctrl);
  assert.ok(element.querySelector('strong'));
  select(window, element, '뒤', 1, 1);
  assert.equal(element.querySelector('strong'), null);
  assert.equal(editor.getMarkdown(), '앞 . 뒤\n');
});

for (const [name, code, init, markdown] of [
  ['Ctrl+U underlines', 'KeyU', ctrl, 'a <u>b</u> c\n'],
  ['Alt+Shift+5 strikes through', 'Digit5', { altKey: true, shiftKey: true }, 'a ~~b~~ c\n'],
  ['Ctrl+Shift+` makes inline code', 'Backquote', { ctrlKey: true, shiftKey: true }, 'a `b` c\n'],
  ['Ctrl+Shift+H highlights', 'KeyH', { ctrlKey: true, shiftKey: true }, 'a ==b== c\n'],
]) {
  test(name, () => {
    const { window, element, editor } = setup('a b c');
    select(window, element, 'b');
    press(window, element, code, init);
    assert.equal(editor.getMarkdown(), markdown);
  });
}

test('Ctrl+\\ clears the formats of the selection', () => {
  const { window, element, editor } = setup('**굵게** *기울임* ==형광==');
  select(window, element, '굵게');
  window.getSelection().extend(element.querySelector('mark').firstChild, 1);
  press(window, element, 'Backslash', ctrl);
  assert.equal(editor.getMarkdown(), '굵게 기울임 형광\n');
});

test('Ctrl+K writes link syntax so typing the address makes the link, and removes a link', () => {
  const { window, element, editor } = setup('여기 보기');
  select(window, element, '여기');
  press(window, element, 'KeyK', ctrl);
  assert.equal(element.querySelector('p').textContent, '[여기]( 보기');
  type(window, element, 'https://example.com)');
  assert.equal(element.querySelector('a').getAttribute('href'), 'https://example.com');
  assert.equal(editor.getMarkdown(), '[여기](https://example.com) 보기\n');
  select(window, element, '여기', 1, 1);
  press(window, element, 'KeyK', ctrl);
  assert.equal(editor.getMarkdown(), '여기 보기\n');
});

test('Ctrl+1 to 6 make headings, the same key or Ctrl+0 a paragraph', () => {
  const { window, element, editor } = setup('제목');
  select(window, element, '제목', 1, 1);
  press(window, element, 'Digit2', ctrl);
  assert.equal(editor.getMarkdown(), '## 제목\n');
  press(window, element, 'Digit4', ctrl);
  assert.equal(editor.getMarkdown(), '#### 제목\n');
  press(window, element, 'Digit4', ctrl);
  assert.equal(editor.getMarkdown(), '제목\n');
  press(window, element, 'Digit1', ctrl);
  press(window, element, 'Digit0', ctrl);
  assert.equal(editor.getMarkdown(), '제목\n');
  // The caret stays where it was.
  type(window, element, '!');
  assert.equal(editor.getMarkdown(), '제!목\n');
});

test('Ctrl+= and Ctrl+- step the heading level', () => {
  const { window, element, editor } = setup('제목');
  select(window, element, '제목', 0, 0);
  press(window, element, 'Equal', ctrl);
  assert.equal(editor.getMarkdown(), '###### 제목\n');
  press(window, element, 'Equal', ctrl);
  assert.equal(editor.getMarkdown(), '##### 제목\n');
  press(window, element, 'Minus', ctrl);
  press(window, element, 'Minus', ctrl);
  assert.equal(editor.getMarkdown(), '제목\n');
});

test('on a Mac Control+W and Control+E step the heading level, not Command+= and Command+-', () => {
  const { window, element, editor } = setup('제목', 'MacIntel');
  select(window, element, '제목', 0, 0);
  assert.equal(press(window, element, 'Equal', { metaKey: true }).defaultPrevented, false);
  assert.equal(press(window, element, 'Minus', { metaKey: true }).defaultPrevented, false);
  assert.equal(editor.getMarkdown(), '제목\n');
  press(window, element, 'KeyW', { ctrlKey: true });
  press(window, element, 'KeyW', { ctrlKey: true });
  assert.equal(editor.getMarkdown(), '##### 제목\n');
  press(window, element, 'KeyE', { ctrlKey: true });
  assert.equal(editor.getMarkdown(), '###### 제목\n');
  press(window, element, 'KeyE', { ctrlKey: true });
  assert.equal(editor.getMarkdown(), '제목\n');
});

test('Ctrl+Shift+Q quotes a paragraph and unquotes it', () => {
  const { window, element, editor } = setup('인용');
  select(window, element, '인용', 1, 1);
  press(window, element, 'KeyQ', { ctrlKey: true, shiftKey: true });
  assert.equal(editor.getMarkdown(), '> 인용\n');
  press(window, element, 'KeyQ', { ctrlKey: true, shiftKey: true });
  assert.equal(editor.getMarkdown(), '인용\n');
});

test('list shortcuts make, change and end lists', () => {
  const { window, element, editor } = setup('하나\n\n둘');
  const list = init => press(window, element, init.code, { ctrlKey: true, shiftKey: true });
  select(window, element, '하나', 1, 1);
  list({ code: 'BracketRight' });
  select(window, element, '둘', 1, 1);
  list({ code: 'BracketRight' });
  assert.equal(editor.getMarkdown(), '- 하나\n- 둘\n');
  list({ code: 'BracketLeft' });
  assert.equal(editor.getMarkdown(), '1. 하나\n2. 둘\n');
  list({ code: 'KeyX' });
  assert.equal(editor.getMarkdown(), '1. 하나\n2. [ ] 둘\n');
  type(window, element, '!');
  assert.equal(editor.getMarkdown(), '1. 하나\n2. [ ] 둘!\n');
  list({ code: 'KeyX' });
  assert.equal(editor.getMarkdown(), '1. 하나\n\n둘!\n');
});

test('Tab and Shift+Tab nest and un-nest list items', () => {
  const { window, element, editor } = setup('- 하나\n- 둘\n- 셋');
  select(window, element, '둘', 1, 1);
  assert.equal(press(window, element, 'Tab', { key: 'Tab' }).defaultPrevented, true);
  assert.equal(editor.getMarkdown(), '- 하나\n  - 둘\n- 셋\n');
  press(window, element, 'Tab', { key: 'Tab', shiftKey: true });
  assert.equal(editor.getMarkdown(), '- 하나\n- 둘\n- 셋\n');
  // Tab outside a list keeps its default.
  const { window: other, element: paragraph } = setup('문단');
  select(other, paragraph, '문단', 1, 1);
  assert.equal(press(other, paragraph, 'Tab', { key: 'Tab' }).defaultPrevented, false);
});

test('Ctrl+Shift+K makes a code block and back; Ctrl+Shift+- adds a rule', () => {
  const { window, element, editor } = setup('const a = 1;');
  select(window, element, 'const', 0, 0);
  press(window, element, 'KeyK', { ctrlKey: true, shiftKey: true });
  assert.equal(editor.getMarkdown(), '```\nconst a = 1;\n```\n');
  press(window, element, 'KeyK', { ctrlKey: true, shiftKey: true });
  assert.equal(editor.getMarkdown(), 'const a = 1;\n');
  select(window, element, 'const', 0, 0);
  press(window, element, 'Minus', { ctrlKey: true, shiftKey: true });
  assert.equal(editor.getMarkdown(), 'const a = 1;\n\n---\n\n<br>\n');
});

test('a shortcut is undone in one step', () => {
  const { window, element, editor } = setup('글자');
  select(window, element, '글자');
  press(window, element, 'KeyB', ctrl);
  press(window, element, 'KeyZ', { key: 'z', ctrlKey: true });
  assert.equal(editor.getMarkdown(), '글자\n');
});

test('inline shortcuts do nothing in a code block', () => {
  const { window, element, editor } = setup('```\ncode\n```');
  select(window, element, 'code');
  assert.equal(press(window, element, 'KeyB', ctrl).defaultPrevented, true);
  assert.equal(editor.getMarkdown(), '```\ncode\n```\n');
});

test('on a Mac the shortcuts use Command, Command+Option and Control', () => {
  const { window, element, editor } = setup('a b c', 'MacIntel');
  select(window, element, 'b');
  assert.equal(press(window, element, 'KeyB', ctrl).defaultPrevented, false);
  press(window, element, 'KeyB', { metaKey: true });
  assert.equal(editor.getMarkdown(), 'a **b** c\n');
  press(window, element, 'KeyB', { metaKey: true });
  select(window, element, 'b');
  press(window, element, 'Backquote', { ctrlKey: true });
  assert.equal(editor.getMarkdown(), 'a `b` c\n');
  press(window, element, 'Backquote', { metaKey: true, shiftKey: true });
  select(window, element, 'b');
  // Control+T strikes through; Control+Shift+` is not a shortcut on a Mac.
  assert.equal(press(window, element, 'Backquote', { ctrlKey: true, shiftKey: true }).defaultPrevented, false);
  press(window, element, 'KeyT', { ctrlKey: true });
  assert.equal(editor.getMarkdown(), 'a ~~b~~ c\n');
  press(window, element, 'KeyT', { ctrlKey: true });
  select(window, element, 'b');
  press(window, element, 'KeyH', { metaKey: true, shiftKey: true });
  assert.equal(editor.getMarkdown(), 'a ==b== c\n');
  assert.equal(press(window, element, 'KeyQ', { metaKey: true, altKey: true }).defaultPrevented, false);
  press(window, element, 'KeyQ', { ctrlKey: true });
  assert.equal(editor.getMarkdown(), '> a ==b== c\n');
  press(window, element, 'Digit3', { metaKey: true });
  assert.equal(editor.getMarkdown(), '> ### a ==b== c\n');
});

test('on a Mac Control and a letter make blocks, and Command+Option+- adds a rule', () => {
  const { window, element, editor } = setup('하나', 'MacIntel');
  const block = code => press(window, element, code, { ctrlKey: true });
  select(window, element, '하나', 1, 1);
  block('KeyU');
  assert.equal(editor.getMarkdown(), '- 하나\n');
  block('KeyO');
  assert.equal(editor.getMarkdown(), '1. 하나\n');
  block('KeyX');
  assert.equal(editor.getMarkdown(), '1. [ ] 하나\n');
  block('KeyX');
  assert.equal(editor.getMarkdown(), '하나\n');
  select(window, element, '하나', 0, 0);
  block('KeyC');
  assert.equal(editor.getMarkdown(), '```\n하나\n```\n');
  block('KeyC');
  assert.equal(editor.getMarkdown(), '하나\n');
  for (const code of ['KeyQ', 'KeyC', 'KeyO', 'KeyU', 'KeyX']) {
    assert.equal(press(window, element, code, { metaKey: true, altKey: true }).defaultPrevented, false, code);
  }
  assert.equal(editor.getMarkdown(), '하나\n');
  select(window, element, '하나', 0, 0);
  press(window, element, 'Minus', { metaKey: true, altKey: true });
  assert.equal(editor.getMarkdown(), '하나\n\n---\n\n<br>\n');
});

test('the keys work with a Korean input source, by key position', () => {
  const { window, element, editor } = setup('a b c');
  select(window, element, 'b');
  element.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ㅠ', code: 'KeyB', ctrlKey: true, bubbles: true, cancelable: true }));
  assert.equal(editor.getMarkdown(), 'a **b** c\n');
});

test('headings also have Command+Option and Ctrl+Alt digits, which browsers leave to the page', () => {
  const mac = setup('제목', 'MacIntel');
  select(mac.window, mac.element, '제목', 1, 1);
  press(mac.window, mac.element, 'Digit2', { metaKey: true, altKey: true });
  assert.equal(mac.editor.getMarkdown(), '## 제목\n');
  press(mac.window, mac.element, 'Digit0', { metaKey: true, altKey: true });
  assert.equal(mac.editor.getMarkdown(), '제목\n');
  // On a Mac, Control and a digit too.
  press(mac.window, mac.element, 'Digit3', { ctrlKey: true });
  assert.equal(mac.editor.getMarkdown(), '### 제목\n');
  press(mac.window, mac.element, 'Digit0', { ctrlKey: true });
  assert.equal(mac.editor.getMarkdown(), '제목\n');
  const other = setup('제목');
  select(other.window, other.element, '제목', 1, 1);
  press(other.window, other.element, 'Digit5', { ctrlKey: true, altKey: true });
  assert.equal(other.editor.getMarkdown(), '##### 제목\n');
});
