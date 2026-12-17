import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { parseHTMLTable, parseTSV, toHTMLTable, toTSV } from '../dist/core.js';

const { DOMParser } = new JSDOM().window;

test('tab separated text from a spreadsheet becomes rows of cells', () => {
  assert.deepEqual(parseTSV('one'), [['one']]);
  assert.deepEqual(parseTSV('a\tb\r\nc\td\r\n'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(parseTSV('a\t\tc\n\t\t'), [['a', '', 'c'], ['', '', '']]);
  assert.deepEqual(parseTSV('a\n\n'), [['a'], ['']]);
  assert.deepEqual(parseTSV(''), []);
});

test('quoted values keep tabs, line breaks and quotes', () => {
  assert.deepEqual(parseTSV('"first\nsecond"\t"tab\there"\n"say ""hi"""\tplain'), [['first\nsecond', 'tab\there'], ['say "hi"', 'plain']]);
  // A quote that does not close a value is text.
  assert.deepEqual(parseTSV('"open\tquote" text\n5" screen'), [['"open', 'quote" text'], ['5" screen']]);
});

test('copied cells become text that parses back to the same cells', () => {
  const values = [['a', '', 'tab\there'], ['line\nbreak', '"quoted"', 'say "hi"'], ['', '', '']];
  const text = toTSV(values);
  assert.equal(text.split('\n')[0], 'a\t\t"tab\there"');
  assert.deepEqual(parseTSV(text), values);
  assert.equal(toTSV([['x']]), 'x');
});

test('copied values that spreadsheets would run as formulas are marked as text', () => {
  assert.equal(toTSV([['=1+1', '+82', '-5', '@sum', 'a=b']]), "'=1+1\t'+82\t'-5\t'@sum\ta=b");
  assert.equal(toTSV([['=a\tb']]), "\"'=a\tb\"");
});

test('copied cells also go to the clipboard as an escaped HTML table', () => {
  assert.equal(toHTMLTable([['<b>', 'a\nb']]),
    '<table><tbody><tr><td>&#60;b&#62;</td><td>a<br style="mso-data-placement:same-cell">b</td></tr></tbody></table>');
  assert.deepEqual(parseHTMLTable(toHTMLTable([['<b>', 'a\nb'], ['', '&']]), new DOMParser()), [['<b>', 'a\nb'], ['', '&']]);
});

test('HTML tables from Google Sheets and Excel give their cell values', () => {
  const sheets = '<meta charset="utf-8"><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}--></style>' +
    '<table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1"><colgroup><col width="100"/></colgroup>' +
    '<tbody><tr style="height:21px;"><td style="overflow:hidden;">이름</td><td>메모</td></tr>' +
    '<tr><td>김</td><td>첫 줄<br/>둘째 줄</td></tr></tbody></table>';
  assert.deepEqual(parseHTMLTable(sheets, new DOMParser()), [['이름', '메모'], ['김', '첫 줄\n둘째 줄']]);
  const excel = '<html><body><table border=0 cellpadding=0 cellspacing=0>\n<tr height=19>\n  <td height=19 class=xl65>1,234</td>\n' +
    '  <td colspan=2 class=xl66>merged&nbsp;cell</td>\n</tr>\n<tr>\n  <td>a</td>\n  <td></td>\n  <td>c</td>\n</tr>\n</table></body></html>';
  assert.deepEqual(parseHTMLTable(excel, new DOMParser()), [['1,234', 'merged cell', ''], ['a', '', 'c']]);
  assert.equal(parseHTMLTable('<p>no table</p>', new DOMParser()), null);
});

test('a row span past the last row ends there', () => {
  assert.deepEqual(parseHTMLTable('<table><tr><td rowspan="65534">a</td><td>b</td></tr></table>', new DOMParser()), [['a', 'b']]);
});
