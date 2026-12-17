import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createEditor, compileMarkdown } from '../dist/index.js';

function setup(options = {}) {
  const window = new JSDOM('<div id="editor"></div>').window;
  const element = window.document.querySelector('#editor');
  const editor = createEditor(element, options);
  return { window, element, editor };
}

function select(window, node, offset) {
  const range = window.document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  window.document.dispatchEvent(new window.Event('selectionchange'));
}

function type(window, element, text) {
  for (const char of text) {
    const before = new window.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: char });
    element.dispatchEvent(before);
    if (!before.defaultPrevented) {
      const range = window.getSelection().getRangeAt(0);
      if (range.startContainer.nodeType === 3) {
        range.startContainer.insertData(range.startOffset, char);
        select(window, range.startContainer, range.startOffset + 1);
      } else {
        const node = window.document.createTextNode(char);
        range.insertNode(node);
        select(window, node, 1);
      }
      element.dispatchEvent(new window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: char }));
    }
    window.document.dispatchEvent(new window.Event('selectionchange'));
  }
}

function delimiters(element) {
  return [...element.querySelectorAll('[data-meldrift-delimiter]')].map(node => node.textContent);
}

const markdown = `# 제목

본문 **굵게** *기울임* ~~취소~~ ==형광== \`코드\` H~2~O X^2^ [링크](https://example.com "설명") <u>밑줄</u> <span style="color: red">빨강</span> <kbd>Ctrl</kbd>

첫 줄\\
둘째 줄

- 항목
- 둘째
  - 중첩
- [x] 완료
- [ ] 할 일

3. 셋
4. 넷

> 인용\\
> 둘째 줄

> [!TIP]
> 팁

\`\`\`js
const a = 1;
\`\`\`

---

[toc]

각주[^1]

[^1]: 설명
`;

test('Markdown loaded into the editor comes back unchanged', () => {
  const { editor } = setup({ content: markdown });
  assert.equal(editor.getMarkdown(), markdown);
});

test('the Markdown renders to the same HTML as the original', () => {
  const { editor } = setup({ content: markdown });
  assert.equal(compileMarkdown(editor.getMarkdown()), compileMarkdown(markdown));
});

test('the syntax a format was written with is shown and kept', () => {
  const source = '__굵게__ _기울임_ ***둘다*** ``코`드`` <https://b.com> <u>밑줄</u>\n';
  const { window, element, editor } = setup({ content: source });
  assert.equal(editor.getMarkdown(), source);
  select(window, element.querySelector('strong').firstChild, 1);
  assert.deepEqual(delimiters(element), ['__', '__']);
  select(window, element.querySelector('a').firstChild, 1);
  assert.deepEqual(delimiters(element), ['<', '>']);
  assert.equal(editor.getHTML().includes('data-meldrift'), false);
});



test('text that looks like Markdown stays text', () => {
  const { editor } = setup({ html: '<p>*별* a==b :smile: [x] 1. 항목 &lt;u&gt;</p><p># 제목 아님</p><p>1. 목록 아님</p><p>- 목록 아님</p><p>&gt; 인용 아님</p>' });
  const html = compileMarkdown(editor.getMarkdown());
  assert.doesNotMatch(html, /<(em|strong|mark|h1|ol|ul|blockquote|u)\b/);
  assert.equal(new JSDOM(html).window.document.body.textContent.replace(/\n/g, ''), '*별* a==b :smile: [x] 1. 항목 <u># 제목 아님1. 목록 아님- 목록 아님> 인용 아님');
});

test('a link title ending in a backslash keeps the link', () => {
  const { editor } = setup({ html: '<p><a href="https://a.com" title="end\\">x</a></p>' });
  const markdown = editor.getMarkdown();
  assert.equal(markdown, '[x](https://a.com "end\\\\")\n');
  assert.match(compileMarkdown(markdown), /<a href="https:\/\/a.com" title="end\\">x<\/a>/);
});

test('saved HTML can be written as Markdown', () => {
  const { editor } = setup({ html: '<h2>회의</h2><p>오늘 <strong>중요</strong> <mark>마감</mark></p><ul><li><p>항목</p></li></ul><blockquote><p>인용</p></blockquote><p></p>' });
  assert.equal(editor.getMarkdown(), '## 회의\n\n오늘 **중요** ==마감==\n\n- 항목\n\n> 인용\n\n<br>\n');
});

test('empty lines made with Shift+Enter at a paragraph end are kept', () => {
  const { editor } = setup({ html: '<p>가<br><br></p><p>나<br></p>' });
  assert.equal(editor.getMarkdown(), '가<br><br>\n\n나\n');
  assert.equal(compileMarkdown(editor.getMarkdown()), '<p>가<br><br></p>\n<p>나</p>');
});

test('HTML for formats that Markdown has syntax for stays text', () => {
  assert.equal(compileMarkdown('<strong>굵게</strong> <a href="https://a.com">링크</a>'),
    '<p>&lt;strong&gt;굵게&lt;/strong&gt; &lt;a href=&quot;https://a.com&quot;&gt;링크&lt;/a&gt;</p>');
  const { window, element, editor } = setup();
  select(window, element.querySelector('p'), 0);
  type(window, element, '<strong>굵게</strong> <u>밑줄</u>');
  assert.equal(element.querySelector('strong'), null);
  assert.equal(element.querySelector('u')?.textContent, '밑줄');
  assert.equal(editor.getMarkdown(), '\\<strong>굵게\\</strong> <u>밑줄</u>\n');
});
