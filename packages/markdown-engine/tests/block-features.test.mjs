import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { compileMarkdown } from '../dist/index.js';

test('headings have stable unique anchors and a table of contents', () => {
  const html = compileMarkdown('[toc]\n\n# 시작\n\n## 소개 **강조**\n\n# 시작');
  assert.match(html, /<nav class="table-of-contents"/);
  assert.match(html, /href="#시작"/);
  assert.match(html, /href="#소개-강조"/);
  assert.match(html, /<h1 id="시작">시작<\/h1>/);
  assert.match(html, /<h1 id="시작-1">시작<\/h1>/);
});

test('heading IDs avoid collisions with manually numbered heading names', () => {
  const html = compileMarkdown('# test-1\n\n# test\n\n# test');
  const ids = Array.from(html.matchAll(/<h1 id="([^"]+)"/g), match => match[1]);
  assert.equal(ids.length, 3);
  assert.equal(new Set(ids).size, 3);
});

test('table of contents inside inline and fenced code stays literal', () => {
  const html = compileMarkdown('`[toc]`\n\n```\n[toc]\n```');
  assert.doesNotMatch(html, /class="table-of-contents"/);
  assert.match(html, /<code>\[toc\]<\/code>/);
  assert.match(html, /<pre><code>\[toc\]/);
});

test('reference links resolve case-insensitively and reject unsafe schemes', () => {
  const html = compileMarkdown('[사이트][ID] [위험][bad]\n\n[id]: https://example.com "설명"\n[bad]: javascript:alert');
  assert.match(html, /<a href="https:\/\/example\.com" title="설명">사이트<\/a>/);
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.doesNotMatch(html, /\[id\]:/i);
});

test('footnotes follow first-reference order and repeated references have unique backlinks', () => {
  const html = compileMarkdown('둘[^b] 첫[^a] 또[^b]\n\n[^a]: 첫 설명\n[^b]: 둘 설명');
  assert.match(html, /id="fnref-1"/);
  assert.match(html, /id="fnref-2"/);
  assert.match(html, /id="fnref-1-2"/);
  assert.match(html, /<li id="fn-1">[\s\S]*둘 설명/);
  assert.match(html, /href="#fnref-1-2"/);
});

test('footnote continuations and nested footnote references retain content', () => {
  const html = compileMarkdown('참조[^a]\n\n[^a]: 첫 줄\n    둘째 줄[^b]\n\n[^b]: 마지막');
  assert.match(html, /<li id="fn-1">[\s\S]*첫 줄\n둘째 줄/);
  assert.match(html, /<li id="fn-2">[\s\S]*마지막/);
});

test('heading, footnote and repeated reference anchors do not collide', () => {
  const html = compileMarkdown('[toc]\n\n# fn-1\n\n# fn-1-1\n\n# fnref-1\n\n# fnref-1-2\n\n[heading](#fn-1) 참조[^a] 반복[^a]\n\n[^a]: 각주');
  const doc = new JSDOM(html).window.document;
  const ids = Array.from(doc.querySelectorAll('[id]'), node => node.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(doc.querySelector('h1')?.id, 'fn-1');
  assert.equal(doc.querySelector('a[href="#fn-1"]')?.textContent, 'fn-1');
  assert.equal(Array.from(doc.querySelectorAll('a')).find(link => link.textContent === 'heading')?.getAttribute('href'), '#fn-1');
  const note = doc.querySelector('.footnotes li');
  assert.ok(note);
  const refs = Array.from(doc.querySelectorAll('sup[id]'));
  assert.equal(refs.length, 2);
  for (const ref of refs) {
    assert.equal(ref.querySelector('a')?.getAttribute('href'), `#${note.id}`);
    assert.ok(note.querySelector(`a[href="#${ref.id}"]`));
  }
});

test('definitions inside fenced or indented code remain literal and do not resolve', () => {
  const html = compileMarkdown('```\n[id]: https://example.com\n[^a]: 설명\n[toc]\n```\n\n[링크][id] [^a]\n\n    [other]: https://example.com');
  assert.match(html, /\[id\]: https:\/\/example\.com/);
  assert.match(html, /\[링크\]\[id\]/);
  assert.doesNotMatch(html, /<nav class="table-of-contents"/);
  assert.doesNotMatch(html, /class="footnotes"/);
});

test('five callout types produce text-safe structured blocks', () => {
  for (const type of ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']) {
    const html = compileMarkdown(`> [!${type}]\n> 내용 <script>alert(1)</script>`);
    assert.match(html, new RegExp(`<aside class="callout callout-${type.toLowerCase()}">`));
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script\b/i);
  }
});

test('quotes and lists nested too deeply stay text instead of overflowing the stack', () => {
  const quotes = compileMarkdown(`${'>'.repeat(10000)} x`);
  assert.equal(quotes.match(/<blockquote>/g).length, 33);
  const lists = compileMarkdown(Array.from({ length: 3000 }, (_, index) => `${' '.repeat(index * 2)}- x`).join('\n'));
  assert.equal(lists.match(/<ul>/g).length, 33);
});

test('many opening brackets render without searching for each closing one', () => {
  const started = performance.now();
  compileMarkdown('!['.repeat(40000));
  assert.ok(performance.now() - started < 1000);
});

test('nested quotations and empty task items are preserved', () => {
  const html = compileMarkdown('> 바깥\n>> 안\n\n- [ ]\n- [x] 완료');
  assert.match(html, /<blockquote>[\s\S]*<blockquote>[\s\S]*안[\s\S]*<\/blockquote>/);
  assert.match(html, /<li><input type="checkbox" disabled><\/li>/);
  assert.match(html, /<input type="checkbox" disabled checked>/);
});

test('markdown tables remain text for the separate table engine', () => {
  const html = compileMarkdown('| 이름 | 값 |\n| --- | --- |\n| 사과 | 3 |');
  assert.doesNotMatch(html, /<table>/);
  assert.match(html, /이름/);
  assert.match(html, /사과/);
});
