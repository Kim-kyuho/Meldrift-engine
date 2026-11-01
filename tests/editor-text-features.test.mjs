import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor } from '../dist/index.js';

function setup() {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  createEditor(element);
  const range = window.document.createRange();
  range.setStart(element.firstChild, 0);
  range.collapse(true);
  window.getSelection().addRange(range);
  return { window, element };
}

function type(window, element, text) {
  for (const character of text) {
    const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: character });
    element.dispatchEvent(before);
    if (before.defaultPrevented) continue;
    const selection = window.getSelection();
    const range = selection.getRangeAt(0);
    if (range.startContainer.nodeType === 3) {
      const node = range.startContainer;
      const offset = range.startOffset;
      node.insertData(offset, character);
      range.setStart(node, offset + character.length);
    } else {
      const node = window.document.createTextNode(character);
      range.insertNode(node);
      range.setStart(node, character.length);
    }
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: character }));
  }
}

test('typing triple emphasis character by character applies both formats only after the last delimiter', () => {
  const { window, element } = setup();
  type(window, element, '***굵게기울임**');
  assert.equal(element.querySelector('strong, em'), null);
  type(window, element, '*');
  assert.equal(element.querySelector('strong em')?.textContent, '굵게기울임');
  type(window, element, ' 다음');
  assert.equal(element.textContent, '굵게기울임 다음');
  assert.equal(element.querySelector('strong')?.textContent, '굵게기울임');
});

test('subscript and superscript are converted while typing', () => {
  const { window, element } = setup();
  type(window, element, 'H~2~O X^2^');
  assert.equal(element.querySelector('sub')?.textContent, '2');
  assert.equal(element.querySelector('sup')?.textContent, '2');
  assert.equal(element.textContent, 'H2O X^2^');
});

test('a strike delimiter is not consumed by a premature subscript rule', () => {
  const { window, element } = setup();
  type(window, element, '~~취소~');
  assert.equal(element.querySelector('sub, del'), null);
  type(window, element, '~');
  assert.equal(element.querySelector('del')?.textContent, '취소');
});

test('typing a link with title or an autolink creates safe links', () => {
  const { window, element } = setup();
  type(window, element, '[예시](https://example.com "설명") <https://example.org>');
  const links = element.querySelectorAll('a');
  assert.equal(links.length, 2);
  assert.equal(links[0].getAttribute('title'), '설명');
  assert.equal(links[0].getAttribute('href'), 'https://example.com');
  assert.equal(links[1].getAttribute('href'), 'https://example.org');
});

test('supported HTML text formatting and emoji render while typing', () => {
  const { window, element } = setup();
  type(window, element, '<u>밑줄</u> :smile: <small>작게</small>');
  assert.equal(element.querySelector('u')?.textContent, '밑줄');
  assert.equal(element.querySelector('small')?.textContent, '작게');
  assert.ok(element.textContent.includes('😄'));
});

test('supported color, ruby and break tags are rendered while typing', () => {
  const { window, element } = setup();
  type(window, element, '<span style="color:red">빨강</span><br><ruby>漢字<rt>かんじ</rt></ruby>');
  assert.equal(element.querySelector('span')?.style.color, 'red');
  assert.ok(element.querySelector('br'));
  assert.equal(element.querySelector('ruby > rt')?.textContent, 'かんじ');
});

test('style values cannot introduce scriptable markup', () => {
  const { window, element } = setup();
  type(window, element, '<span style="color:red;background:url(javascript:alert)">X</span>');
  const span = element.querySelector('span');
  if (span) assert.doesNotMatch(span.getAttribute('style') || '', /url|javascript/i);
  assert.equal(element.querySelector('script'), null);
});

test('a typed br at the end of a paragraph leaves a visible empty line', () => {
  const { window, element } = setup();
  const paragraph = element.querySelector('p');
  paragraph.textContent = '앞';
  const range = window.document.createRange();
  range.setStart(paragraph.firstChild, 1);
  range.collapse(true);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  type(window, element, '<br>');
  assert.equal(paragraph.querySelectorAll('br').length, 2);
  type(window, element, '뒤');
  assert.equal(paragraph.textContent, '앞뒤');
});

test('typing unsafe HTML keeps it as inert text', () => {
  const { window, element } = setup();
  type(window, element, '<img src=x onerror=alert(1)>');
  assert.equal(element.querySelector('img'), null);
  assert.equal(element.textContent, '<img src=x onerror=alert(1)>');
});

test('nested block quotes can be created as the user types', () => {
  const { window, element } = setup();
  type(window, element, '> > 내용');
  assert.equal(element.querySelector('blockquote blockquote')?.textContent, '내용');
});

test('callout markers transform on Enter and keep an editable body', () => {
  const { window, element } = setup();
  type(window, element, '> [!WARNING]');
  assert.equal(element.querySelector('aside'), null);
  const enter = new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  element.dispatchEvent(enter);
  assert.ok(enter.defaultPrevented);
  type(window, element, '주의하세요');
  assert.equal(element.querySelector('aside.callout-warning .callout-title')?.textContent, 'Warning');
  assert.match(element.querySelector('aside.callout-warning')?.textContent || '', /주의하세요/);
});

test('toc is generated during typing and tracks renamed headings', () => {
  const { window, element } = setup();
  element.innerHTML = '<h1>첫 제목</h1><p><br></p>';
  const range = window.document.createRange();
  range.setStart(element.querySelector('p'), 0);
  range.collapse(true);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);
  type(window, element, '[toc]');
  const link = element.querySelector('nav.table-of-contents a');
  assert.equal(link?.textContent, '첫 제목');
  assert.equal(link?.getAttribute('href'), '#첫-제목');
  assert.equal(element.querySelector('nav')?.getAttribute('contenteditable'), 'false');
  const heading = element.querySelector('h1');
  heading.textContent = '바뀐 제목';
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  assert.equal(element.querySelector('nav a')?.textContent, '바뀐 제목');
  assert.equal(element.querySelector('nav a')?.getAttribute('href'), '#바뀐-제목');
  assert.equal(heading.id, '바뀐-제목');
});

test('toc headings avoid footnote IDs and omit footnote references in titles', () => {
  const { window, element } = setup();
  element.innerHTML = '<h1>fn-1<sup id="fnref-1"><a href="#fn-1">1</a></sup></h1>' +
    '<nav class="table-of-contents"></nav><section><p id="fn-1">각주</p></section>';
  element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  const heading = element.querySelector('h1');
  assert.equal(heading.id, 'fn-1-1');
  assert.equal(element.querySelector('nav a')?.textContent, 'fn-1');
  assert.equal(element.querySelector('nav a')?.getAttribute('href'), '#fn-1-1');
  assert.equal(element.querySelector('sup a')?.getAttribute('href'), '#fn-1');
  assert.equal(element.querySelector('#fn-1')?.textContent, '각주');
});

test('typing supported emoji aliases uses the same mapping as the compiler', () => {
  const { window, element } = setup();
  type(window, element, ':rocket: :heart: :no_such_emoji:');
  assert.equal(element.textContent, '🚀 ❤️ :no_such_emoji:');
});

test('inline shortcuts remain literal inside a code span', () => {
  const { window, element } = setup();
  element.innerHTML = '<p><code>시작</code></p>';
  const code = element.querySelector('code');
  const range = window.document.createRange();
  range.setStart(code.firstChild, code.textContent.length);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  type(window, element, ' :smile: ^2^');
  assert.equal(code.textContent, '시작 :smile: ^2^');
  assert.equal(code.querySelector('sup'), null);
});
