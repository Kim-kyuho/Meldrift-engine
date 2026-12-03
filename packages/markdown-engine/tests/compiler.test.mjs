import test from 'node:test';
import assert from 'node:assert/strict';
import { compileInlineMarkdown, compileMarkdown } from '../dist/index.js';

test('empty input and line-ending normalization', () => {
  assert.equal(compileMarkdown(''), '');
  assert.equal(compileMarkdown('   \n\n'), '');
  assert.equal(compileMarkdown('# 제목\r\n\r\n본문'), compileMarkdown('# 제목\n\n본문'));
});

test('headings, paragraphs, and inline formatting', () => {
  const html = compileMarkdown('# 제목\n\n일반 **굵게**, *기울임*, ~~삭제~~와 `코드`.');
  assert.match(html, /<h1(?:\s+id="[^"]+")?>제목<\/h1>/);
  assert.match(html, /<p>.*<strong>굵게<\/strong>.*<em>기울임<\/em>.*<del>삭제<\/del>.*<code>코드<\/code>.*<\/p>/s);
});

test('unordered and ordered lists, block quotes, and thematic breaks', () => {
  const html = compileMarkdown('- 하나\n- 둘\n\n1. 첫째\n2. 둘째\n\n> 인용문\n\n---');
  assert.match(html, /<ul>[\s\S]*<li>하나<\/li>[\s\S]*<li>둘<\/li>[\s\S]*<\/ul>/);
  assert.match(html, /<ol>[\s\S]*<li>첫째<\/li>[\s\S]*<li>둘째<\/li>[\s\S]*<\/ol>/);
  assert.match(html, /<blockquote>[\s\S]*인용문[\s\S]*<\/blockquote>/);
  assert.match(html, /<hr\s*\/?\s*>/);
});

test('fenced code and inline code remain literal and HTML-escaped', () => {
  const html = compileMarkdown('```js\nconst x = "<script>";\n```\n\n`<b>**x**</b>`');
  assert.match(html, /<pre><code(?:\s+class="language-js")?>[\s\S]*&lt;script&gt;[\s\S]*<\/code><\/pre>/);
  assert.match(html, /<code>&lt;b&gt;\*\*x\*\*&lt;\/b&gt;<\/code>/);
  assert.doesNotMatch(html, /<script>/i);
});

test('links preserve safe destinations and escaped attributes', () => {
  const html = compileMarkdown('[멜드리프트](https://example.com/path?q=1&x=2)');
  assert.match(html, /<a\s+[^>]*href="https:\/\/example\.com\/path\?q=1&amp;x=2"[^>]*>멜드리프트<\/a>/);
});

test('raw HTML and dangerous URLs cannot create active script or image attributes', () => {
  const html = compileMarkdown('<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[나쁜 링크](javascript:alert) ![나쁜 이미지](javascript:alert)');
  assert.doesNotMatch(html, /<\/?script\b|<img\s+src=x|\s(?:href|src)="\s*javascript:/i);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
});

test('table syntax stays text in the text-only engine', () => {
  const html = compileMarkdown('| 이름 | 값 |\n| --- | --- |\n| 사과 | 3 |');
  assert.doesNotMatch(html, /<table\b/);
  assert.match(html, /이름/);
  assert.match(html, /사과/);
});

test('image syntax stays text in the text-only engine', () => {
  const html = compileMarkdown('![설명](https://example.com/a.png)');
  assert.doesNotMatch(html, /<(?:img|a)\b/);
  assert.match(html, /!\[설명\]\(https:\/\/example\.com\/a\.png\)/);
});

test('backslash escapes prevent markdown punctuation from becoming markup', () => {
  const html = compileMarkdown('\\*별표\\*와 \\[대괄호\\]');
  assert.match(html, /\*별표\*와 \[대괄호\]/);
  assert.doesNotMatch(html, /<em>|<a\b/);
});

test('hard breaks and task lists', () => {
  const html = compileMarkdown('첫 줄  \n둘째 줄\\\n셋째 줄\n\n- [x] 완료\n- [ ] 할 일');
  assert.match(html, /첫 줄<br>\n둘째 줄<br>\n셋째 줄/);
  assert.match(html, /<input type="checkbox" disabled checked>/);
  assert.match(html, /<input type="checkbox" disabled>/);
});

test('unsafe URL variants do not become active links', () => {
  for (const url of ['javascript:alert', 'data:text/html,hello', 'vbscript:alert']) {
    const html = compileMarkdown(`[링크](${url}) ![이미지](${url})`);
    assert.doesNotMatch(html, /<(?:a|img)\b/i);
  }
});

test('invalid input is rejected', () => {
  assert.throws(() => compileMarkdown(null), TypeError);
});

test('inline compilation formats text and leaves block syntax as text', () => {
  const html = compileInlineMarkdown('# **굵게** `<b>코드</b>` [링크](https://example.com) - 목록');
  assert.equal(html, '# <strong>굵게</strong> <code>&lt;b&gt;코드&lt;/b&gt;</code> <a href="https://example.com">링크</a> - 목록');
  assert.equal(compileInlineMarkdown('a<br>**b**'), 'a<br><strong>b</strong>');
  assert.equal(compileInlineMarkdown('<script>alert(1)</script> [x](javascript:alert(1))'), '&lt;script&gt;alert(1)&lt;/script&gt; [x](javascript:alert(1))');
  assert.throws(() => compileInlineMarkdown(null), TypeError);
});
