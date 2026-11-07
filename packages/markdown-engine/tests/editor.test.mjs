import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup(content = '') {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  const changes = [];
  const editor = createEditor(element, { content, onChange: html => changes.push(html) });
  return { window, element, editor, changes };
}

function caret(window, node, offset) {
  const range = window.document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function type(window, element, text) {
  for (const character of text) {
    const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: character });
    element.dispatchEvent(before);
    if (before.defaultPrevented) continue;
    const selection = window.getSelection();
    const range = selection.getRangeAt(0);
    range.deleteContents();
    if (range.startContainer.nodeType === 3) {
      const node = range.startContainer;
      const offset = range.startOffset;
      node.insertData(offset, character);
      caret(window, node, offset + character.length);
    } else {
      const node = window.document.createTextNode(character);
      range.insertNode(node);
      caret(window, node, character.length);
    }
    element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: character }));
  }
}

test('loads Markdown and exposes current HTML', () => {
  const { editor, element } = setup('# 제목\n\n내용');
  assert.match(editor.getHTML(), /<h1(?:\s+id="[^"]+")?>제목<\/h1>/);
  assert.equal(element.getAttribute('contenteditable'), 'true');
  editor.setMarkdown('**굵게**');
  assert.match(editor.getHTML(), /<strong>굵게<\/strong>/);
});

test('undo and redo restore text, formatting and caret after a shortcut', () => {
  const { window, element } = setup();
  caret(window, element.firstChild, 0);
  type(window, element, '**굵게**');
  assert.ok(element.querySelector('strong'));
  const undo = new window.KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true });
  element.dispatchEvent(undo);
  assert.ok(undo.defaultPrevented);
  assert.equal(element.textContent, '**굵게*');
  const redo = new window.KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true, cancelable: true });
  element.dispatchEvent(redo);
  assert.ok(redo.defaultPrevented);
  assert.equal(element.querySelector('strong')?.textContent, '굵게');
  type(window, element, '!');
  assert.equal(element.textContent, '굵게!');
});

test('typing a heading prefix turns the current paragraph into a heading', () => {
  const { window, element, editor } = setup();
  caret(window, element.firstChild, 0);
  type(window, element, '# ');
  assert.ok(element.querySelector('h1'));
  assert.ok(element.querySelector('h1').contains(window.getSelection().anchorNode));
  editor.destroy();
});

for (let level = 1; level <= 6; level++) {
  test(`a first-line H${level} shortcut preserves existing text and inline formatting`, () => {
    const { window, element } = setup();
    element.innerHTML = '<p>첫 줄 <strong>강조</strong></p><p>다음 줄</p>';
    caret(window, element.querySelector('p').firstChild, 0);
    type(window, element, `${'#'.repeat(level)} `);
    const heading = element.querySelector(`h${level}`);
    assert.ok(heading);
    assert.equal(heading.textContent, '첫 줄 강조');
    assert.equal(heading.querySelector('strong')?.textContent, '강조');
    assert.equal(element.querySelector('p')?.textContent, '다음 줄');
    assert.ok(heading.contains(window.getSelection().anchorNode));
    type(window, element, '새 ');
    assert.equal(heading.textContent, '새 첫 줄 강조');
  });

  test(`a first-line H${level} shortcut works on a root-level text node`, () => {
    const { window, element } = setup();
    const text = window.document.createTextNode('기존 제목');
    element.replaceChildren(text, window.document.createElement('br'), window.document.createTextNode('다음 줄'));
    caret(window, text, 0);
    type(window, element, `${'#'.repeat(level)} `);
    const heading = element.querySelector(`h${level}`);
    assert.ok(heading);
    assert.equal(heading.textContent, '기존 제목');
    assert.equal(element.lastChild.textContent, '다음 줄');
    assert.ok(heading.contains(window.getSelection().anchorNode));
  });
}

test('a heading marker after existing text or a soft break stays literal', () => {
  const { window, element } = setup();
  element.innerHTML = '<p>앞<br>뒤</p>';
  const text = element.querySelector('p').lastChild;
  caret(window, text, 0);
  type(window, element, '# ');
  assert.equal(element.querySelector('h1'), null);
  assert.equal(element.textContent, '앞# 뒤');
});

test('first-line conversion works when the browser wraps the typed prefix in a span', () => {
  const { window, element } = setup();
  element.innerHTML = '<p><span>기존 내용</span></p>';
  caret(window, element.querySelector('span').firstChild, 0);
  type(window, element, '## ');
  const heading = element.querySelector('h2');
  assert.ok(heading);
  assert.equal(heading.textContent, '기존 내용');
  type(window, element, '앞 ');
  assert.equal(heading.textContent, '앞 기존 내용');
});

test('a heading marker typed inside inline code stays literal', () => {
  const { window, element } = setup();
  element.innerHTML = '<p><code></code></p>';
  caret(window, element.querySelector('code'), 0);
  type(window, element, '# ');
  assert.equal(element.querySelector('h1'), null);
  assert.equal(element.querySelector('code').textContent, '# ');
});

test('typing inline delimiters applies formatting and leaves the caret outside', () => {
  const { window, element } = setup();
  caret(window, element.firstChild, 0);
  type(window, element, '**굵게**');
  const strong = element.querySelector('strong');
  assert.equal(strong?.textContent, '굵게');
  assert.equal(strong.contains(window.getSelection().anchorNode), false);
  type(window, element, ' 다음');
  assert.equal(element.textContent, '굵게 다음');
});

test('typing a list prefix creates a list with the cursor inside its item', () => {
  const { window, element } = setup();
  caret(window, element.firstChild, 0);
  type(window, element, '- ');
  const item = element.querySelector('ul > li');
  assert.ok(item);
  assert.ok(item.contains(window.getSelection().anchorNode));
  type(window, element, '항목');
  assert.equal(item.textContent, '항목');
});

test('paste inserts plain text over a selection', () => {
  const { window, element } = setup('기존 내용');
  const node = element.querySelector('p').firstChild;
  const range = window.document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  const event = new window.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => '<img src=x onerror=alert(1)>' } });
  element.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  assert.equal(element.querySelector('img'), null);
  assert.equal(element.textContent, '<img src=x onerror=alert(1)>');
});

test('does not transform text while composing Korean input', () => {
  const { window, element } = setup();
  const paragraph = element.querySelector('p');
  paragraph.textContent = '# ';
  caret(window, paragraph.firstChild, 2);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, isComposing: true }));
  assert.equal(element.querySelector('h1'), null);
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true }));
  assert.ok(element.querySelector('h1'));
});

test('destroy restores attributes and stops change notifications', () => {
  const { window, element, editor, changes } = setup();
  const count = changes.length;
  editor.destroy();
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true }));
  assert.equal(changes.length, count);
  assert.equal(element.hasAttribute('contenteditable'), false);
});

test('WebKit-style non-breaking space triggers block shortcuts', () => {
  for (const [prefix, selector] of [
    ['#\u00a0', 'h1'], ['##\u00a0', 'h2'], ['>\u00a0', 'blockquote'],
    ['-\u00a0', 'ul > li'], ['1.\u00a0', 'ol > li'],
  ]) {
    const { window, element } = setup();
    caret(window, element.firstChild, 0);
    type(window, element, prefix);
    assert.ok(element.querySelector(selector), `${JSON.stringify(prefix)} should create ${selector}`);
  }
});

test('formatting at the cursor retains preceding and following text', () => {
  const { window, element } = setup('앞 뒤');
  const text = element.querySelector('p').firstChild;
  caret(window, text, 2);
  type(window, element, '**굵게**');
  assert.equal(element.textContent, '앞 **굵게**뒤');
  assert.equal(element.querySelector('strong')?.textContent, '굵게');
  type(window, element, '!');
  assert.equal(element.textContent, '앞 굵게!뒤');
});

test('typing a Markdown link makes an editable link and keeps typing outside it', () => {
  const { window, element } = setup();
  caret(window, element.firstChild, 0);
  type(window, element, '[멜드리프트](https://example.com)');
  const link = element.querySelector('a');
  assert.ok(link);
  assert.equal(link.textContent, '멜드리프트');
  assert.equal(link.getAttribute('href'), 'https://example.com');
  assert.equal(link.contains(window.getSelection().anchorNode), false);
  type(window, element, ' 다음');
  assert.equal(element.textContent, '멜드리프트 다음');
});

test('typing a dangerous Markdown URL never creates an active link', () => {
  const { window, element } = setup();
  caret(window, element.firstChild, 0);
  type(window, element, '[링크](javascript:alert)');
  assert.equal(element.querySelector('a'), null);
  assert.equal(element.textContent, '[링크](javascript:alert)');
});

test('fenced code starts a code block on Enter and retains the caret', () => {
  const { window, element } = setup();
  caret(window, element.firstChild, 0);
  type(window, element, '```');
  const event = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  const pre = element.querySelector('pre');
  assert.ok(pre);
  assert.ok(event.defaultPrevented);
  assert.ok(pre.contains(window.getSelection().anchorNode));
  type(window, element, '<script>');
  assert.equal(pre.textContent, '<script>');
  assert.equal(pre.querySelector('script'), null);
});

test('typing a task list marker creates an enabled checkbox', () => {
  const { window, element } = setup();
  caret(window, element.firstChild, 0);
  type(window, element, '- [ ] ');
  const checkbox = element.querySelector('li input[type="checkbox"]');
  assert.ok(checkbox);
  assert.equal(checkbox.disabled, false);
  assert.equal(checkbox.checked, false);
  checkbox.click();
  assert.equal(checkbox.checked, true);
  assert.equal(checkbox.hasAttribute('checked'), true);
});

test('Korean composition preserves the composed text', () => {
  const { window, element } = setup();
  const paragraph = element.querySelector('p');
  caret(window, paragraph, 0);
  element.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true }));
  paragraph.textContent = '한';
  caret(window, paragraph.firstChild, 1);
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText', data: '한' }));
  assert.equal(element.textContent, '한');
  element.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true, data: '한' }));
  assert.equal(element.textContent, '한');
  assert.equal(window.getSelection().anchorOffset, 1);
});

test('the editor does not modify content for a selection outside itself', () => {
  const { window, element, editor } = setup('안전한 내용');
  const outside = window.document.createElement('p');
  outside.textContent = '# ';
  element.after(outside);
  caret(window, outside.firstChild, 2);
  const before = editor.getHTML();
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: ' ' }));
  assert.equal(editor.getHTML(), before);
  assert.equal(outside.textContent, '# ');
});

test('deleting the entire document leaves an editable paragraph with working shortcuts', () => {
  const { window, element } = setup('# 기존 제목\n\n기존 내용');
  const range = window.document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  element.dispatchEvent(new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'deleteContentBackward' }));
  range.deleteContents();
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  assert.ok(element.querySelector('p'));
  type(window, element, '#\u00a0새 제목');
  assert.equal(element.querySelector('h1')?.textContent, '새 제목');
});
