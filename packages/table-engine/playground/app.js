import { createTable } from '../dist/index.js';

const sample = () => ({
  columns: [
    { id: 'name', name: '이름', width: 120 },
    { id: 'role', name: '역할', width: 120 },
    { id: 'note', name: '메모', width: 200 },
  ],
  rows: [
    { id: 'row-1', cells: { name: '**김규호**', role: '==관리자==', note: '첫 줄\n*둘째* 줄 `code`' } },
    { id: 'row-2', cells: { name: 'Lee', role: '~~User~~', note: '[Meldrift](https://example.com)' } },
    { id: 'row-3', cells: { name: '佐藤', role: 'ゲスト', note: 'Tab\tand "quotes"' } },
  ],
});

const output = document.querySelector('#output');
const show = source => { output.textContent = JSON.stringify(source, null, 2); };

const table = createTable(document.querySelector('#card'), { source: sample(), markdown: true, onChange: show });
show(table.getSource());

const toggle = document.querySelector('#toggle');
toggle.addEventListener('click', () => {
  table.setEditable(!table.isEditable());
  toggle.textContent = table.isEditable() ? '읽기 전용으로' : '편집 가능하게';
});
document.querySelector('#reset').addEventListener('click', () => {
  table.setSource(sample());
  show(table.getSource());
});

const fixed = createTable(document.querySelector('#fixed'), { source: sample(), layout: 'fixed' });

// For browser checks.
Object.assign(window, { table, fixed });
