import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderInline } from '../dist/inline.js';

test('renders text formatting, superscripts, subscripts and emoji', () => {
  const html = renderInline('**굵게** __굵게__ *기울임* _기울임_ ***둘 다*** ~~취소~~ ==형광== `코드` H~2~O X^2^ :smile:');
  const dom = new JSDOM(`<p>${html}</p>`).window.document;
  assert.equal(dom.querySelectorAll('strong').length, 3);
  assert.equal(dom.querySelectorAll('em').length, 3);
  assert.equal(dom.querySelector('del').textContent, '취소');
  assert.equal(dom.querySelector('mark').textContent, '형광');
  assert.equal(dom.querySelector('code').textContent, '코드');
  assert.equal(dom.querySelector('sub').textContent, '2');
  assert.equal(dom.querySelector('sup').textContent, '2');
  assert.match(dom.querySelector('p').textContent, /😄/);
});

test('renders allowlisted text HTML and safe span styles', () => {
  const html = renderInline('<u>밑줄</u> <small>작게</small> <sup>2</sup> <sub>2</sub> <kbd>Ctrl</kbd> <ruby>漢字<rt>かんじ</rt></ruby> <span style="color:#FF5733; background:yellow; font-size:20px">색상</span><br>줄');
  const dom = new JSDOM(`<p>${html}</p>`).window.document;
  for (const tag of ['u', 'small', 'sup', 'sub', 'kbd', 'ruby', 'rt', 'span', 'br']) assert.ok(dom.querySelector(tag), tag);
  assert.equal(dom.querySelector('rt').textContent, 'かんじ');
  assert.match(dom.querySelector('span').getAttribute('style'), /font-size: 20px/);
});

test('untrusted HTML, attributes and unsafe styles cannot become executable', () => {
  const input = '<script>alert(1)</script> <u onclick="alert(1)">bad</u> <span style="background:url(javascript:alert(1))">bad</span> <svg onload="alert(1)">x</svg>';
  const html = renderInline(input);
  const dom = new JSDOM(`<p>${html}</p>`).window.document;
  assert.equal(dom.querySelector('script, svg, [onclick], [onload], span'), null);
  assert.ok(dom.querySelector('p').textContent.includes('<script>'));
});

test('supports safe autolinks and reference links with optional titles', () => {
  const refs = new Map([['example', { url: 'https://example.com?a=1&b=2', title: '설명' }]]);
  const html = renderInline('<https://example.com> [예시][Example]', { references: refs });
  const links = new JSDOM(`<p>${html}</p>`).window.document.querySelectorAll('a');
  assert.equal(links.length, 2);
  assert.equal(links[0].getAttribute('href'), 'https://example.com');
  assert.equal(links[1].getAttribute('href'), 'https://example.com?a=1&b=2');
  assert.equal(links[1].title, '설명');
});

test('assigns footnote numbers by first use and unique IDs for repeated use', () => {
  const footnotes = new Map([['first', 0], ['second', 0]]);
  const footnoteCounts = new Map();
  const html = renderInline('[^second] [^first] [^second]', { footnotes, footnoteCounts });
  const dom = new JSDOM(`<p>${html}</p>`).window.document;
  assert.equal(footnotes.get('second'), 1);
  assert.equal(footnotes.get('first'), 2);
  assert.equal(footnoteCounts.get('second'), 2);
  assert.equal(dom.querySelector('#fnref-1 a').getAttribute('href'), '#fn-1');
  assert.ok(dom.querySelector('#fnref-1-2'));
});

test('escaped syntax, code and image Markdown stay literal', () => {
  const html = renderInline('\\*텍스트\\* \\~글자\\~ `H~2~O :smile: <u>x</u>` ![대체](https://example.com/a.png)');
  const dom = new JSDOM(`<p>${html}</p>`).window.document;
  assert.equal(dom.querySelector('em, sub, img, u'), null);
  assert.equal(dom.querySelector('code').textContent, 'H~2~O :smile: <u>x</u>');
  assert.match(dom.querySelector('p').textContent, /\*텍스트\*/);
  assert.match(dom.querySelector('p').textContent, /!\[대체\]\(https:\/\/example\.com\/a\.png\)/);
});
