import { escapeHTML } from './source.js';

/**
 * Rows of values from tab separated text, as Excel and Google Sheets copy it.
 * A value that starts with a quote and ends with one before a tab or line end
 * is quoted: it may hold tabs and line breaks, and doubled quotes are quotes.
 * The line break that ends the copied text is not an extra row.
 */
export function parseTSV(text: string): string[][] {
  if (!text) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let index = 0;
  const atFieldEnd = (at: number) => at >= text.length || text[at] === '\t' || text[at] === '\n' || text[at] === '\r';
  while (index <= text.length) {
    let value: string | null = null;
    if (text[index] === '"') {
      // Find the closing quote; doubled quotes are part of the value.
      let end = index + 1, quoted = '';
      while (end < text.length) {
        if (text[end] === '"') {
          if (text[end + 1] === '"') { quoted += '"'; end += 2; continue; }
          break;
        }
        quoted += text[end++];
      }
      if (end < text.length && atFieldEnd(end + 1)) {
        value = quoted;
        index = end + 1;
      }
    }
    if (value === null) {
      let end = index;
      while (!atFieldEnd(end)) end++;
      value = text.slice(index, end);
      index = end;
    }
    row.push(value);
    if (index >= text.length) { rows.push(row); break; }
    if (text[index] === '\t') { index++; continue; }
    // A line break: \r\n, \n or \r.
    index += text[index] === '\r' && text[index + 1] === '\n' ? 2 : 1;
    rows.push(row);
    row = [];
    if (index >= text.length) break;
  }
  return rows;
}

// Spreadsheets run a pasted value that starts with = + - or @ as a formula, so it is marked as text.
const asText = (value: string) => /^[=+\-@]/.test(value) ? `'${value}` : value;

const quoteTSV = (value: string) => /[\t\n\r]|^"/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** Tab separated text that spreadsheets paste back into the same cells. */
export function toTSV(values: string[][]): string {
  return values.map(row => row.map(value => quoteTSV(asText(value))).join('\t')).join('\n');
}

/** An HTML table for the clipboard; Excel keeps line breaks inside the cell. */
export function toHTMLTable(values: string[][]): string {
  const cell = (value: string) => `<td>${escapeHTML(value).replace(/\r\n|\r|\n/g, '<br style="mso-data-placement:same-cell">')}</td>`;
  return `<table><tbody>${values.map(row => `<tr>${row.map(cell).join('')}</tr>`).join('')}</tbody></table>`;
}

const BLOCK = /^(?:P|DIV|LI|H[1-6]|PRE|BLOCKQUOTE)$/;

function cellText(node: Node): string {
  let text = '';
  node.childNodes.forEach(child => {
    if (child.nodeType === 3) text += (child.nodeValue || '').replace(/\s+/g, ' ');
    else if (child.nodeType === 1) {
      const element = child as Element;
      if (element.tagName === 'BR') text += '\n';
      else if (/^(?:STYLE|SCRIPT|TEMPLATE)$/.test(element.tagName)) return;
      else if (BLOCK.test(element.tagName)) text += `${text && !text.endsWith('\n') ? '\n' : ''}${cellText(element)}\n`;
      else text += cellText(element);
    }
  });
  return text;
}

/**
 * Rows of values from the first table in copied HTML, or null when it has no
 * table. Merged cells fill their first cell and leave the rest empty.
 */
export function parseHTMLTable(html: string, parser: DOMParser = new DOMParser()): string[][] | null {
  const table = parser.parseFromString(html, 'text/html').querySelector('table');
  if (!table) return null;
  const rows: string[][] = [];
  Array.from(table.rows).forEach((tableRow, rowIndex) => {
    const row = rows[rowIndex] ||= [];
    let column = 0;
    for (const cell of Array.from(tableRow.cells)) {
      while (row[column] !== undefined) column++;
      const value = cellText(cell).replace(/ /g, ' ').replace(/^[ \n]+|[ \n]+$/g, '').replace(/ *\n */g, '\n');
      // A row span past the last row ends there, as browsers draw it, so a large span cannot fill memory.
      const colSpan = Math.max(1, cell.colSpan || 1), rowSpan = Math.min(Math.max(1, cell.rowSpan || 1), table.rows.length - rowIndex);
      for (let down = 0; down < rowSpan; down++) {
        const target = rows[rowIndex + down] ||= [];
        for (let across = 0; across < colSpan; across++) target[column + across] = down || across ? '' : value;
      }
      column += colSpan;
    }
  });
  const width = Math.max(0, ...rows.map(row => row.length));
  return rows.map(row => Array.from({ length: width }, (_, index) => row[index] ?? ''));
}
