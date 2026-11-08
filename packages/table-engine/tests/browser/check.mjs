// Checks pointer, clipboard and IME behavior in real browsers.
//
//   PLAYWRIGHT_CORE=/path/to/playwright-core node tests/browser/check.mjs
//
// It runs against the playground; build first (npm run build).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const port = 4198;
const server = spawn(process.execPath, [fileURLToPath(new URL('../../scripts/playground-server.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise(resolve => setTimeout(resolve, 400));

const results = [];
async function check(name, run) {
  try {
    await run();
    results.push(`  ✔ ${name}`);
  } catch (error) {
    results.push(`  ✖ ${name}\n    ${String(error.message).split('\n').join('\n    ')}`);
    process.exitCode = 1;
  }
}

const source = page => page.evaluate(() => window.table.getSource());
const box = async locator => (await locator.boundingBox());
const cell = (page, row, column, id = '#card') => page.locator(`${id} tbody tr`).nth(row).locator('td').nth(column);

async function drag(page, from, to, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

async function open(browser) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.table);
  return { context, page };
}

for (const [name, type] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await type.launch();
  const command = 'ControlOrMeta';
  results.push(name);
  let { context, page } = await open(browser);
  const reset = async () => { await page.evaluate(() => { window.table.setSource(window.table.getSource()); }); await context.close(); ({ context, page } = await open(browser)); };

  await check('typing replaces the selected cell; Enter finishes and moves down', async () => {
    await cell(page, 1, 0).click();
    await page.keyboard.type('Kim');
    await page.keyboard.press('Enter');
    assert.equal((await source(page)).rows[1].cells.name, 'Kim');
    assert.equal(await cell(page, 2, 0).evaluate(td => td.classList.contains('is-active')), true);
    await page.keyboard.press('Enter');
    await page.keyboard.type('!');
    await page.keyboard.press('Escape');
    assert.equal((await source(page)).rows[2].cells.name, '佐藤');
  });

  await check('dragging over cells selects a range', async () => {
    const a = await box(cell(page, 0, 0)), b = await box(cell(page, 1, 1));
    await drag(page, { x: a.x + 20, y: a.y + 10 }, { x: b.x + 20, y: b.y + 10 });
    assert.deepEqual(await page.evaluate(() => window.table.model.getSelectedRange()), { top: 0, left: 0, bottom: 1, right: 1 });
    assert.equal(await page.locator('#card .is-selected').count(), 4);
  });

  await check('clicking a row checkbox checks the row', async () => {
    const checkbox = page.locator('#card tbody tr').nth(1).locator('input[type="checkbox"]');
    await checkbox.click();
    assert.equal(await checkbox.isChecked(), true);
    assert.equal(await page.locator('#card button[aria-label="Delete selected rows"]').isVisible(), true);
    await checkbox.click();
    assert.equal(await checkbox.isChecked(), false);
  });

  await check('a row moves by dragging its header, and the checkbox is not checked', async () => {
    await reset();
    const checkbox = page.locator('#card tbody tr').first().locator('input[type="checkbox"]');
    const from = await box(checkbox), last = await box(page.locator('#card tbody tr').nth(2));
    await drag(page, { x: from.x + from.width / 2, y: from.y + from.height / 2 }, { x: from.x, y: last.y + last.height - 4 });
    const after = await source(page);
    assert.deepEqual(after.rows.map(row => row.id), ['row-2', 'row-3', 'row-1']);
    assert.equal(after.rows[2].cells.note, '첫 줄\n둘째 줄');
    assert.equal(await page.locator('#card tbody tr').nth(2).locator('input[type="checkbox"]').isChecked(), false);
    assert.equal(await page.locator('#card .meldrift-table-drop').isHidden(), true);
  });

  await check('a row moves by dragging the vertical dots left of its checkbox', async () => {
    const grip = await box(page.locator('#card tbody tr').nth(1).locator('.meldrift-table-grip'));
    const checkbox = await box(page.locator('#card tbody tr').nth(1).locator('input[type="checkbox"]'));
    assert.ok(grip.width > 0 && grip.x + grip.width <= checkbox.x, 'the dots are left of the checkbox');
    const first = await box(page.locator('#card tbody tr').first());
    await drag(page, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, { x: grip.x, y: first.y + 4 });
    assert.deepEqual((await source(page)).rows.map(row => row.id), ['row-3', 'row-2', 'row-1']);
  });

  await check('a column moves by dragging the vertical dots left of its name', async () => {
    const grip = await box(page.locator('#card thead th.meldrift-table-column').first().locator('.meldrift-table-grip'));
    const name = await box(page.locator('#card thead span.meldrift-table-column-name').first());
    assert.ok(grip.width > 0 && grip.x + grip.width <= name.x, 'the dots are left of the name');
    const lastTh = await box(page.locator('#card thead th.meldrift-table-column').nth(2));
    await drag(page, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, { x: lastTh.x + lastTh.width - 5, y: grip.y });
    const after = await source(page);
    assert.deepEqual(after.columns.map(column => column.id), ['role', 'note', 'name']);
    assert.deepEqual(after.rows.map(row => row.cells.name), ['佐藤', 'Lee', '김규호']);
    const headers = await page.locator('#card thead span.meldrift-table-column-name').allTextContents();
    assert.deepEqual(headers, ['역할', '메모', '이름']);
  });

  await check('a column border follows the pointer and the widths are saved', async () => {
    await reset();
    const ths = page.locator('#card thead th.meldrift-table-column');
    const first = await box(ths.nth(0)), second = await box(ths.nth(1));
    const edge = first.x + first.width - 2;
    await drag(page, { x: edge, y: first.y + 20 }, { x: edge + 30, y: first.y + 20 });
    const [a, b] = [await box(ths.nth(0)), await box(ths.nth(1))];
    assert.ok(Math.abs(a.width - (first.width + 30)) <= 2, `width ${first.width} -> ${a.width}`);
    assert.ok(Math.abs(b.width - (second.width - 30)) <= 2, `neighbor ${second.width} -> ${b.width}`);
    const widths = (await source(page)).columns.map(column => column.width);
    assert.equal(widths[2], 200);
    assert.equal(widths[0] + widths[1], 240);
    assert.ok(widths[0] > 120);
  });

  await check('a row height is changed by its bottom border and saved', async () => {
    const header = await box(page.locator('#card tbody tr').first().locator('th'));
    const start = header.height;
    await drag(page, { x: header.x + 16, y: header.y + header.height - 2 }, { x: header.x + 16, y: header.y + header.height + 28 });
    const height = (await source(page)).rows[0].height;
    assert.ok(Math.abs(height - (start + 30)) <= 2, `height ${start} -> ${height}`);
    assert.ok(Math.abs((await box(page.locator('#card tbody tr').first())).height - height) <= 2);
  });

  await check('on a scaled board, resizing follows the scaled pointer', async () => {
    const th = page.locator('#fixed thead th.meldrift-table-column').first();
    const start = await box(th);
    const edge = start.x + start.width - 1;
    await drag(page, { x: edge, y: start.y + 20 }, { x: edge + 30, y: start.y + 20 });
    const width = await page.evaluate(() => window.fixed.getSource().columns[0].width);
    assert.equal(width, 160);
  });

  await check('pasted spreadsheet text fills cells and adds rows and columns', async () => {
    await reset();
    await cell(page, 2, 2).click();
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', 'a\tb\r\n"multi\nline"\tc\r\n');
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    const after = await source(page);
    assert.equal(after.columns.length, 4);
    assert.equal(after.rows.length, 4);
    assert.deepEqual(after.rows.slice(2).map(row => after.columns.slice(2).map(column => row.cells[column.id])), [['a', 'b'], ['multi\nline', 'c']]);
  });

  await check('copying cells with the keyboard writes tab separated text and HTML', async () => {
    await cell(page, 2, 2).click();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await page.evaluate(() => {
      window.copied = null;
      document.addEventListener('copy', event => { window.copied = { text: event.clipboardData.getData('text/plain'), html: event.clipboardData.getData('text/html') }; }, { once: true });
    });
    await page.keyboard.press(`${command}+c`);
    const copied = await page.evaluate(() => window.copied);
    assert.ok(copied, 'no copy event');
    assert.equal(copied.text, 'a\tb\n"multi\nline"\tc');
    assert.match(copied.html, /<table>.*multi<br[^>]*>line.*<\/table>/);
  });

  await check('dragging from a cell up into the header row selects the column names, and they copy too', async () => {
    await reset();
    const from = await box(cell(page, 1, 1));
    const to = await box(page.locator('#card thead th.meldrift-table-column').first());
    await drag(page, { x: from.x + 20, y: from.y + 10 }, { x: to.x + to.width / 2, y: to.y + 3 });
    assert.deepEqual(await page.evaluate(() => window.table.model.getSelectedRange()), { top: -1, left: 0, bottom: 1, right: 1 });
    assert.equal(await page.locator('#card thead th.is-selected').count(), 2);
    await page.evaluate(() => {
      window.copied = null;
      document.addEventListener('copy', event => { window.copied = event.clipboardData.getData('text/plain'); }, { once: true });
    });
    await page.keyboard.press(`${command}+c`);
    assert.equal(await page.evaluate(() => window.copied), '이름\t역할\n김규호\t관리자\nLee\tUser');
  });

  await check('dragging from a column name down into the cells selects them together', async () => {
    const name = await box(page.locator('#card thead span.meldrift-table-column-name').first());
    const to = await box(cell(page, 1, 1));
    await drag(page, { x: name.x + 5, y: name.y + name.height / 2 }, { x: to.x + 20, y: to.y + 10 });
    assert.deepEqual(await page.evaluate(() => window.table.model.getSelectedRange()), { top: -1, left: 0, bottom: 1, right: 1 });
  });

  await check('pasting a table with its header row at a column name renames the columns', async () => {
    const th = await box(page.locator('#card thead th.meldrift-table-column').first());
    await page.locator('#card thead span.meldrift-table-column-name').first().click();
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', 'Name\tRole\nA\tB\n');
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    const after = await source(page);
    assert.deepEqual(after.columns.map(column => column.name), ['Name', 'Role', '메모']);
    assert.deepEqual([after.rows[0].cells.name, after.rows[0].cells.role], ['A', 'B']);
    await reset();
  });

  if (name === 'chromium') {
    await check('the system clipboard round-trips cells (Excel and Sheets format)', async () => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://127.0.0.1:${port}` });
      await cell(page, 0, 0).click();
      await page.keyboard.press('Shift+ArrowRight');
      await page.keyboard.press('ControlOrMeta+c');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '김규호\t관리자');
      await page.evaluate(() => navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob(['x\ty'], { type: 'text/plain' }),
        'text/html': new Blob(['<google-sheets-html-origin><table><tr><td>시트</td><td>줄<br>바꿈</td></tr></table>'], { type: 'text/html' }),
      })]));
      await cell(page, 1, 0).click();
      await page.keyboard.press('ControlOrMeta+v');
      const after = await source(page);
      assert.deepEqual([after.rows[1].cells.name, after.rows[1].cells.role], ['시트', '줄\n바꿈']);
    });

    await check('Korean IME composition edits the cell; its Enter does not finish early', async () => {
      await cell(page, 0, 1).click();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
      await cdp.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
      await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
      assert.equal(await cell(page, 0, 1).evaluate(td => td.classList.contains('is-editing')), true);
      await cdp.send('Input.insertText', { text: '한' });
      await cdp.send('Input.imeSetComposition', { text: '글', selectionStart: 1, selectionEnd: 1 });
      await cdp.send('Input.insertText', { text: '글' });
      assert.equal((await source(page)).rows[0].cells.role, '한글');
      assert.equal(await cell(page, 0, 1).evaluate(td => td.classList.contains('is-editing')), true);
      await page.keyboard.press('Enter');
      assert.equal(await cell(page, 1, 1).evaluate(td => td.classList.contains('is-active')), true);
    });
  }

  await check('read-only tables cannot be edited', async () => {
    await page.click('#toggle');
    await cell(page, 0, 0).click();
    await page.keyboard.type('x');
    assert.equal((await source(page)).rows[0].cells.name, '김규호');
    assert.equal(await page.locator('#card .meldrift-table-column-delete').count(), 0);
  });

  await context.close();
  await browser.close();
}

server.kill();
console.log(results.join('\n'));
