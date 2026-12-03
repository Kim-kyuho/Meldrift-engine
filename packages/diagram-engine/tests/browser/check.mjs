// Checks drawing, node dragging, the palette and the editor in real browsers.
//
//   PLAYWRIGHT_CORE=/path/to/playwright-core node tests/browser/check.mjs
//
// It runs against the playground; build first (npm run build).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const port = 4186;
const server = spawn(process.execPath, [fileURLToPath(new URL('../../scripts/playground-server.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise(resolve => setTimeout(resolve, 400));

const results = [];
async function check(name, run) {
  try {
    await run();
    results.push(`  ✔ ${name}`);
  } catch (error) {
    results.push(`  ✖ ${name}\n    ${String(error.message).split('\n').slice(0, 6).join('\n    ')}`);
    process.exitCode = 1;
  }
}

const graphs = {
  flowchart: 'flowchart LR\n    A["Start"] --> B["Next"]\n    B --> C["End"]',
  state: 'stateDiagram-v2\n    [*] --> Still\n    Still --> Moving\n    Moving --> [*]',
  class: 'classDiagram\n    class Animal\n    class Duck\n    Animal <|-- Duck',
  er: 'erDiagram\n    CUSTOMER ||--o{ ORDER : places',
  requirement: 'requirementDiagram\n    requirement req1 {\n      id: 1\n      text: "Login"\n      risk: low\n      verifymethod: test\n    }\n    element el1 {\n      type: "App"\n    }\n    el1 - satisfies -> req1',
};

for (const [name, type] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await type.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.diagram && document.querySelector('.meldrift-diagram-svg svg'));
  results.push(name);
  const setSource = source => page.evaluate(async source => { window.diagram.setSource(source); await window.diagram.renderer.setSource(source); }, source);
  const state = () => page.evaluate(() => ({ source: window.diagram.getSource(), error: window.diagram.renderer.getError(), svg: !!window.diagram.renderer.getSvg() }));
  const nextFrame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  const screenBox = locator => locator.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  });
  const contains = async (group, member) => {
    const [a, b] = await Promise.all([screenBox(group), screenBox(member)]);
    assert.ok(a.x <= b.x + 1 && a.y <= b.y + 1 && a.x + a.width >= b.x + b.width - 1 && a.y + a.height >= b.y + b.height - 1,
      `${JSON.stringify(a)} does not contain ${JSON.stringify(b)}`);
  };

  await check('all 34 templates are drawn', async () => {
    const failed = await page.evaluate(async () => {
      const { mermaidDiagramDefinitions } = window.engine;
      const bad = [];
      for (const definition of mermaidDiagramDefinitions) {
        await window.diagram.renderer.setSource(definition.template);
        if (window.diagram.renderer.getError() || !window.diagram.renderer.getSvg()) bad.push(`${definition.id}: ${window.diagram.renderer.getError()}`);
      }
      return bad;
    });
    assert.deepEqual(failed, []);
  });

  const graphCases = Object.entries(graphs).flatMap(([graph, source]) => [
    [graph, source],
    [`${graph} (hand drawn)`, `%%{init: {"look": "handDrawn", "handDrawnSeed": 42}}%%\n${source}`],
  ]);
  for (const [graph, source] of graphCases) {
    await check(`${graph}: a dragged node keeps its connectors and its saved position`, async () => {
      await setSource(source);
      const node = page.locator('.meldrift-diagram-svg g.node:not([id$="-background"]), .meldrift-diagram-svg g.rough-node').nth(1);
      const edge = page.locator('.meldrift-diagram-svg path[data-edge="true"]').first();
      const before = await node.boundingBox();
      const pathBefore = await edge.getAttribute('d');
      const svgBefore = await page.evaluate(() => document.querySelector('.meldrift-diagram-svg svg').id);
      await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
      await page.mouse.down();
      await page.mouse.move(before.x + before.width / 2 + 50, before.y + before.height / 2 + 40, { steps: 6 });
      await page.mouse.up();
      const after = await node.boundingBox();
      assert.ok(Math.abs(after.x - before.x - 50) <= 2 && Math.abs(after.y - before.y - 40) <= 2, `moved ${after.x - before.x}, ${after.y - before.y}`);
      const layersMatch = await node.evaluate(element => {
        const background = element.ownerDocument.getElementById(`${element.id}-background`);
        return !background || background.getAttribute('transform') === element.getAttribute('transform');
      });
      assert.ok(layersMatch, 'the background did not follow the node');
      assert.notEqual(await edge.getAttribute('d'), pathBefore, 'connector did not follow');
      const saved = (await state()).source;
      assert.match(saved, /\n%% meldrift-layout: \{"[^"]+":\[-?\d+,-?\d+\]\}$/);
      // Moving a node does not draw the diagram again.
      assert.equal(await page.evaluate(() => document.querySelector('.meldrift-diagram-svg svg').id), svgBefore);
      // Drawn again from the saved source, the node is where it was left.
      await setSource(source);
      await setSource(saved);
      const restored = await node.boundingBox();
      assert.ok(Math.abs(restored.x - after.x) <= 2 && Math.abs(restored.y - after.y) <= 2, `restored at ${restored.x - after.x}, ${restored.y - after.y}`);
    });
  }

  for (const handDrawn of [false, true]) {
    const look = handDrawn ? '손그림' : '기본';
    const directive = handDrawn ? '%%{init: {"look": "handDrawn", "handDrawnSeed": 42}}%%\n' : '';
    await check(`플로우차트 ${look}: 노드를 밖으로 끌면 중첩 서브그래프가 따라 확장된다`, async () => {
      const source = `${directive}flowchart LR\nsubgraph Outer["Outer group"]\n  subgraph Inner["Inner group"]\n    A["Alpha"] --> B["Beta"]\n  end\n  C["Gamma"] --> A\nend\nB --> Exit["Exit"]`;
      await setSource(source);
      const node = page.locator('.meldrift-diagram-svg g[id*="-flowchart-A-"]');
      const sibling = page.locator('.meldrift-diagram-svg g[id*="-flowchart-B-"]');
      const outer = page.locator('.meldrift-diagram-svg g.cluster[id$="-Outer"] > :not(.cluster-label)').first();
      const inner = page.locator('.meldrift-diagram-svg g.cluster[id$="-Inner"] > :not(.cluster-label)').first();
      const box = await screenBox(node);
      const before = await screenBox(outer);
      const innerBefore = await screenBox(inner);
      const siblingTransform = await sibling.getAttribute('transform');
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      try {
        await page.mouse.move(x, before.y + before.height + 45, { steps: 6 });
        await nextFrame();
        await contains(inner, node);
        await contains(outer, inner);
        assert.ok((await screenBox(outer)).height > before.height + 10);
      } finally {
        await page.mouse.up();
      }
      assert.equal(await sibling.getAttribute('transform'), siblingTransform);
      const saved = (await state()).source;
      assert.match(saved, /%% meldrift-layout: \{"A":/);
      await setSource(source);
      assert.ok(Math.abs((await screenBox(inner)).height - innerBefore.height) < 2);
      await setSource('flowchart LR\nX --> Y');
      await setSource(saved);
      await contains(inner, node);
      await contains(outer, inner);
    });

    for (const direction of ['LR', 'TB']) await check(`플로우차트 ${look} ${direction}: 중첩 서브그래프가 초기 크기보다 작아진다`, async () => {
      const source = `${directive}flowchart ${direction}\nsubgraph Outer["Outer title"]\n  subgraph Inner["Inner title"]\n    A["First"] --> B["Second"]\n  end\nend\nB --> Exit["Exit"]`;
      await setSource(source);
      const target = page.locator('.meldrift-diagram-svg g[id*="-flowchart-A-"]');
      const sibling = page.locator('.meldrift-diagram-svg g[id*="-flowchart-B-"]');
      const cluster = id => page.locator(`.meldrift-diagram-svg g.cluster[id$="-${id}"]`);
      const background = group => group.locator(':scope > :not(.cluster-label)').first();
      const inner = background(cluster('Inner')), outer = background(cluster('Outer'));
      const siblingTransform = await sibling.getAttribute('transform');
      const [a, b, innerBefore, outerBefore] = await Promise.all([target, sibling, inner, outer].map(screenBox));
      const [x, y] = [a.x + a.width / 2, a.y + a.height / 2];
      const size = direction === 'LR' ? 'width' : 'height';
      const dx = direction === 'LR' ? (b.x + b.width / 2 - x) / 2 : 0;
      const dy = direction === 'TB' ? (b.y + b.height / 2 - y) / 2 : 0;
      assert.ok(dx + dy > 5, `fixture has insufficient room: ${dx}, ${dy}`);
      await page.mouse.move(x, y);
      await page.mouse.down();
      try {
        await page.mouse.move(x + dx, y + dy, { steps: 5 });
        await nextFrame();
        assert.ok((await screenBox(inner))[size] < innerBefore[size] - 5);
        assert.ok((await screenBox(outer))[size] < outerBefore[size] - 5);
        await contains(inner, target);
        await contains(inner, sibling);
        await contains(inner, cluster('Inner').locator('.cluster-label'));
        await contains(outer, inner);
      } finally {
        await page.mouse.up();
      }
      assert.equal(await sibling.getAttribute('transform'), siblingTransform);
      const compactSize = (await screenBox(inner))[size];
      const saved = (await state()).source;
      await setSource(source);
      assert.ok(Math.abs((await screenBox(inner))[size] - innerBefore[size]) < 2);
      await setSource('flowchart LR\nX --> Y');
      await setSource(saved);
      assert.ok(Math.abs((await screenBox(inner))[size] - compactSize) < 2);
      await contains(outer, inner);
    });

    await check(`스윔레인 ${look}: 직접 조작을 막고 기존 위치와 팔레트를 유지한다`, async () => {
      const source = `${directive}swimlane-beta LR\n  subgraph Team\n    A["Start"] --> B["End"]\n  end\n%% meldrift-layout: {"B":[8,12]}`;
      await setSource(source);
      const node = page.locator('.meldrift-diagram-svg g[id*="-flowchart-B-"]');
      const transform = await node.getAttribute('transform');
      const box = await node.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      assert.match(transform, /^translate\(8, 12\) /);
      assert.equal(await page.locator('.meldrift-diagram-renderer[data-draggable]').count(), 0);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 50, y + 40, { steps: 6 });
      await page.mouse.up();
      await page.mouse.dblclick(x, y);
      assert.equal(await node.getAttribute('transform'), transform);
      const actual = (await state()).source;
      assert.equal(actual, source, JSON.stringify(actual));
      assert.equal(await page.locator('.meldrift-diagram-input').count(), 0);
      assert.equal(await page.locator('.meldrift-diagram-selection:visible, .meldrift-diagram-handle:visible').count(), 0);
      assert.ok(await page.locator('.meldrift-diagram-shape').first().isVisible());
    });
  }

  await check('서브그래프 드래그는 이동을 프레임당 한 번 반영하고 마지막 위치를 저장한다', async () => {
    await setSource('flowchart LR\nsubgraph Target\n  A --> B\nend\nsubgraph Unchanged\n  C --> D\nend\nB --> Exit\nD --> Exit');
    const moved = await page.evaluate(async () => {
      const svg = document.querySelector('.meldrift-diagram-svg svg');
      const node = svg.querySelector('g[id*="-flowchart-A-"]');
      const sibling = svg.querySelector('g[id*="-flowchart-C-"]');
      const edge = svg.querySelector('path[data-id^="L_C_D_"]');
      const { x, y, width, height } = node.getBoundingClientRect();
      const startX = x + width / 2, startY = y + height / 2;
      const dispatch = (target, type, dy = 0) => target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId: 123, pointerType: 'mouse', button: 0, clientX: startX, clientY: startY + dy,
      }));
      const observe = target => {
        let count = 0;
        const observer = new MutationObserver(records => { count += records.length; });
        observer.observe(target, { attributes: true, attributeFilter: ['transform', 'd'] });
        return { read: () => count += observer.takeRecords().length, disconnect: () => observer.disconnect() };
      };
      const moveObserver = observe(node), siblingObserver = observe(sibling), edgeObserver = observe(edge);
      const original = node.getBBox.bind(node);
      let measurements = 0;
      node.getBBox = () => { measurements++; return original(); };
      try {
        dispatch(node, 'pointerdown');
        for (let dy = 5; dy <= 100; dy += 5) dispatch(document, 'pointermove', dy);
        const queued = moveObserver.read();
        const { writes, siblingWrites, edgeWrites } = await new Promise(resolve => requestAnimationFrame(() => resolve({
          writes: moveObserver.read(), siblingWrites: siblingObserver.read(), edgeWrites: edgeObserver.read(),
        })));
        dispatch(document, 'pointermove', 120);
        dispatch(document, 'pointerup', 120);
        const delta = node.getBoundingClientRect().y - y;
        return { queued, writes, siblingWrites, edgeWrites, measurements, delta, saved: window.diagram.getSource() };
      } finally {
        delete node.getBBox;
        moveObserver.disconnect();
        siblingObserver.disconnect();
        edgeObserver.disconnect();
      }
    });
    assert.equal(moved.queued, 0);
    assert.equal(moved.writes, 1);
    assert.equal(moved.siblingWrites, 0);
    assert.equal(moved.edgeWrites, 0);
    assert.equal(moved.measurements, 1);
    assert.ok(Math.abs(moved.delta - 120) <= 2, JSON.stringify(moved));
    assert.match(moved.saved, /%% meldrift-layout: \{"A":/);
  });

  await check('switching the hand drawn look keeps manually placed nodes in both directions', async () => {
    await setSource('flowchart LR\n    A["Start"] --> B["End"]\n%% meldrift-layout: {"B":[64,85]}');
    const offsets = await page.evaluate(() => window.engine.readLayout(window.diagram.getSource()).offsets);
    for (const handDrawn of [true, false]) {
      const previousSvg = await page.locator('.meldrift-diagram-svg > svg').getAttribute('id');
      await page.locator('.meldrift-diagram-hand-drawn').click();
      await page.waitForFunction(({ previousSvg, handDrawn }) => {
        const svg = document.querySelector('.meldrift-diagram-svg > svg');
        return svg && svg.id !== previousSvg && svg.querySelectorAll(handDrawn ? 'g.rough-node' : 'g.node').length === 2;
      }, { previousSvg, handDrawn });
      const placed = await page.evaluate(() => {
        const node = document.querySelector('.meldrift-diagram-svg g[id*="-flowchart-B-"]');
        return { offsets: window.engine.readLayout(window.diagram.getSource()).offsets, transform: node.getAttribute('transform') };
      });
      assert.deepEqual(placed.offsets, offsets);
      assert.match(placed.transform, /^translate\(64, 85\) /);
    }
  });

  await check('a read-only renderer shows saved positions but does not drag', async () => {
    const moved = await page.evaluate(async () => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:300px';
      document.body.append(host);
      const plain = 'flowchart LR\n    A["Start"] --> B["End"]';
      const box = async source => {
        const renderer = window.engine.createDiagramRenderer(host, { source, draggable: false, palette: false });
        await renderer.setSource(source);
        const rect = host.querySelectorAll('g.node')[1].getBoundingClientRect();
        const draggable = renderer.element.hasAttribute('data-draggable');
        renderer.destroy();
        return { x: rect.x, draggable };
      };
      const before = await box(plain);
      const after = await box(`${plain}\n%% meldrift-layout: {"B":[0,0],"A":[40,0]}`);
      const shifted = await box(`${plain}\n%% meldrift-layout: {"B":[40,0]}`);
      host.remove();
      return { same: after.x - before.x, shifted: shifted.x - before.x, draggable: before.draggable };
    });
    assert.equal(moved.draggable, false);
    assert.ok(Math.abs(moved.same) < 1 && moved.shifted > 10, JSON.stringify(moved));
  });

  await check('a hand drawn read-only layout is restored without resizing the host or view box', async () => {
    const placed = await page.evaluate(async () => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:300px';
      document.body.append(host);
      const source = '%%{init: {"look": "handDrawn", "handDrawnSeed": 42}}%%\nflowchart LR\n    A["Start"] --> B["End"]';
      const renderer = window.engine.createDiagramRenderer(host, { source, palette: false, draggable: false, editable: false });
      try {
        await renderer.setSource(source);
        const view = host.querySelector('svg').getAttribute('viewBox');
        await renderer.setSource(`${source}\n%% meldrift-layout: {"B":[64,85]}`);
        return {
          transform: host.querySelector('g.rough-node[id*="-flowchart-B-"]').getAttribute('transform'),
          before: view, after: host.querySelector('svg').getAttribute('viewBox'),
          width: host.clientWidth, height: host.clientHeight,
          draggable: renderer.element.hasAttribute('data-draggable'),
        };
      } finally {
        renderer.destroy();
        host.remove();
      }
    });
    assert.match(placed.transform, /^translate\(64, 85\) /);
    assert.equal(placed.after, placed.before);
    assert.equal(placed.width, 600);
    assert.equal(placed.height, 300);
    assert.equal(placed.draggable, false);
  });

  await check('in a parent scaled with CSS, the selection, circles and delete button sit on the node', async () => {
    const scale = 0.6;
    await page.evaluate(async scale => {
      const host = document.createElement('div');
      host.id = 'scaled-host';
      host.style.cssText = `position:fixed;left:40px;top:40px;width:600px;height:300px;z-index:10;background:#fff;transform:scale(${scale});transform-origin:0 0`;
      document.body.append(host);
      const source = 'flowchart LR\n    A["Start"] --> B["End"]';
      window.scaled = window.engine.createDiagramRenderer(host, { source, palette: false });
      await window.scaled.setSource(source);
    }, scale);
    try {
      // WebKit's boundingBox() of an SVG group with HTML labels is larger than the drawn shape.
      const node = await page.evaluate(() => {
        const box = document.querySelector('#scaled-host g.node').getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      });
      await page.mouse.click(node.x + node.width / 2, node.y + node.height / 2);
      const selection = await page.locator('#scaled-host .meldrift-diagram-selection:not(.meldrift-diagram-target)').boundingBox();
      const pad = 4 * scale;
      const boxes = JSON.stringify({ node, selection });
      assert.ok(Math.abs(selection.x + pad - node.x) < 2 && Math.abs(selection.y + pad - node.y) < 2, `selection is not on the node ${boxes}`);
      assert.ok(Math.abs(selection.width - pad * 2 - node.width) < 2 && Math.abs(selection.height - pad * 2 - node.height) < 2, `selection is not the node's size ${boxes}`);
      const right = await page.locator('#scaled-host .meldrift-diagram-handle:not(.meldrift-diagram-target-handle)[data-side="right"]').boundingBox();
      assert.ok(Math.abs(right.x + right.width / 2 - (node.x + node.width)) < 3, 'right circle is not on the right edge');
      const remove = await page.locator('#scaled-host .meldrift-diagram-delete').boundingBox();
      assert.ok(Math.abs(remove.x + remove.width / 2 - (node.x + node.width + 6 * scale)) < 3, 'delete button is not at the corner');
    } finally {
      await page.evaluate(() => { window.scaled.destroy(); document.getElementById('scaled-host').remove(); });
    }
  });

  for (const scale of [1, 0.6]) {
    await check(`a node moved out of the container widens the drawing; a host that makes room keeps it the same size, and the drawing is the same when drawn again (scale ${scale})`, async () => {
      await page.evaluate(async scale => {
        const host = document.createElement('div');
        host.id = 'growing-host';
        host.style.cssText = `position:fixed;left:200px;top:200px;width:400px;height:200px;z-index:10;background:#fff;transform:scale(${scale});transform-origin:0 0`;
        document.body.append(host);
        window.grows = [];
        const source = 'flowchart LR\n    A["Start"] --> B["End"]';
        window.growing = window.engine.createDiagramRenderer(host, {
          source,
          palette: false,
          onExpand: grow => {
            window.grows.push(grow);
            const style = host.style;
            style.left = `${parseFloat(style.left) - grow.left * scale}px`;
            style.top = `${parseFloat(style.top) - grow.top * scale}px`;
            style.width = `${parseFloat(style.width) + grow.left + grow.right}px`;
            style.height = `${parseFloat(style.height) + grow.top + grow.bottom}px`;
          },
        });
        await window.growing.setSource(source);
      }, scale);
      try {
        const box = index => page.evaluate(index => {
          const rect = document.querySelectorAll('#growing-host g.node')[index].getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }, index);
        const a = await box(0);
        const b = await box(1);
        const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        const to = { x: from.x + 260, y: from.y - 160 };
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 10 });
        await page.mouse.up();
        const result = await page.evaluate(() => ({ grows: window.grows, source: window.growing.getSource(), width: parseFloat(document.getElementById('growing-host').style.width) }));
        assert.ok(result.grows.length > 0 && result.width > 400, `the host was not asked for room ${JSON.stringify(result)}`);
        assert.ok(result.grows.every(grow => grow.left === 0 && grow.bottom === 0) && result.grows.some(grow => grow.top > 0), `room asked on the wrong side ${JSON.stringify(result.grows)}`);
        const stayed = await box(0);
        assert.ok(Math.abs(stayed.x - a.x) < 1.5 && Math.abs(stayed.y - a.y) < 1.5 && Math.abs(stayed.width - a.width) < 1.5, `the unmoved node moved or changed size ${JSON.stringify({ a, stayed })}`);
        const moved = await box(1);
        assert.ok(Math.abs(moved.x + moved.width / 2 - to.x) < 2 && Math.abs(moved.y + moved.height / 2 - to.y) < 2, 'the moved node is not under the pointer');
        assert.match(result.source, /%% meldrift-layout: \{"B":\[-?\d+,-?\d+\],"@view":\[-?[\d.]+,-?[\d.]+,[\d.]+,[\d.]+\]\}$/);
        // Drawn again from the saved source in the grown container, every node is where it was.
        await page.evaluate(async source => {
          window.growing.destroy();
          window.growing = window.engine.createDiagramRenderer(document.getElementById('growing-host'), { source, palette: false, onExpand: grow => window.grows.push(grow) });
          window.grows = [];
          await window.growing.setSource(source);
        }, result.source);
        const again = [await box(0), await box(1)];
        assert.ok(Math.abs(again[0].x - stayed.x) < 1.5 && Math.abs(again[0].y - stayed.y) < 1.5 && Math.abs(again[1].x - moved.x) < 1.5 && Math.abs(again[1].y - moved.y) < 1.5, `drawn again elsewhere ${JSON.stringify({ stayed, moved, again })}`);
        assert.deepEqual(await page.evaluate(() => window.grows), [], 'drawing it again asked for room');
      } finally {
        await page.evaluate(() => { window.growing.destroy(); document.getElementById('growing-host').remove(); });
      }
    });
  }

  await check('without onExpand the view box stays as Mermaid drew it, and a node moved out follows the pointer', async () => {
    await page.evaluate(async () => {
      const host = document.createElement('div');
      host.id = 'fixed-host';
      host.style.cssText = 'position:fixed;left:200px;top:200px;width:400px;height:200px;z-index:10;background:#fff';
      document.body.append(host);
      const source = 'flowchart LR\n    A["Start"] --> B["End"]';
      window.fixed = window.engine.createDiagramRenderer(host, { source, palette: false });
      await window.fixed.setSource(source);
    });
    try {
      const b = await page.evaluate(() => {
        const rect = document.querySelectorAll('#fixed-host g.node')[1].getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      const viewBox = () => page.evaluate(() => document.querySelector('#fixed-host svg').getAttribute('viewBox'));
      const before = await viewBox();
      await page.mouse.move(b.x, b.y);
      await page.mouse.down();
      await page.mouse.move(b.x + 150, b.y + 60, { steps: 10 });
      await nextFrame();
      const moved = await page.evaluate(() => {
        const rect = document.querySelectorAll('#fixed-host g.node')[1].getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      await page.mouse.up();
      assert.ok(Math.abs(moved.x - b.x - 150) < 2 && Math.abs(moved.y - b.y - 60) < 2, `node at ${moved.x - b.x}, ${moved.y - b.y}`);
      assert.equal(await viewBox(), before);
      assert.doesNotMatch(await page.evaluate(() => window.fixed.getSource()), /@view/);
    } finally {
      await page.evaluate(() => { window.fixed.destroy(); document.getElementById('fixed-host').remove(); });
    }
  });

  await check('a sequence diagram is drawn without node dragging', async () => {
    await setSource('sequenceDiagram\n    participant A as User\n    participant B as System\n    A->>B: Request');
    assert.equal(await page.evaluate(() => document.querySelector('.meldrift-diagram-renderer').hasAttribute('data-draggable')), false);
  });

  const flow = 'flowchart LR\n    A["Start"] --> B["Next"]\n    C["Other"]';
  const nodeBox = id => page.evaluate(id => {
    const box = document.querySelector(`.meldrift-diagram-svg g.node[id*="-flowchart-${id}-"]`).getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  }, id);
  // Every straight part of an arrow is horizontal or vertical.
  const rightAngled = index => page.evaluate(index => {
    const d = document.querySelectorAll('.meldrift-diagram-svg path[data-edge="true"]')[index].getAttribute('d');
    let x = 0, y = 0;
    for (const [, command, numbers] of d.matchAll(/([MLQ])([^MLQ]*)/g)) {
      const values = numbers.split(/[ ,]+/).filter(Boolean).map(Number);
      const [nx, ny] = values.slice(-2);
      if (command === 'L' && Math.abs(nx - x) > 0.5 && Math.abs(ny - y) > 0.5) return false;
      x = nx; y = ny;
    }
    return true;
  }, index);
  const edgeMiddle = index => page.evaluate(index => {
    const path = document.querySelectorAll('.meldrift-diagram-svg path[data-edge="true"]')[index];
    const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
    return { x: point.x, y: point.y };
  }, index);
  const paletteLabels = () => page.locator('.meldrift-diagram-shape').allTextContents();

  await check('without a selection the palette has shapes but no arrows', async () => {
    await setSource(flow);
    const labels = await paletteLabels();
    assert.ok(labels.includes('Diamond') && !labels.some(label => /arrow|link/i.test(label)), labels.join(','));
  });

  await check('clicking a node selects it and shows its four circles; hovering shows another node\'s', async () => {
    const a = await nodeBox('A');
    await page.mouse.click(a.x + a.width / 2, a.y + a.height / 2);
    assert.equal(await page.locator('.meldrift-diagram-selection:not(.meldrift-diagram-target)').isVisible(), true);
    assert.equal(await page.locator('.meldrift-diagram-handle:visible').count(), 4);
    const right = await page.locator('.meldrift-diagram-handle:not(.meldrift-diagram-target-handle)[data-side="right"]').boundingBox();
    assert.ok(Math.abs(right.x + right.width / 2 - (a.x + a.width)) < 6, 'right circle is not on the right edge');
    const c = await nodeBox('C');
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    const top = await page.locator('.meldrift-diagram-handle:not(.meldrift-diagram-target-handle)[data-side="top"]').boundingBox();
    assert.ok(Math.abs(top.y + top.height / 2 - c.y) < 6, 'circles did not follow the hovered node');
  });

  const connect = async (from, to, finish = true) => {
    const a = await nodeBox(from);
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    const handle = await page.locator('.meldrift-diagram-handle:not(.meldrift-diagram-target-handle)[data-side="bottom"]').boundingBox();
    const b = await nodeBox(to);
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    // Onto the target's top circle.
    await page.mouse.move(b.x + b.width / 2, b.y, { steps: 8 });
    if (finish) await page.mouse.up();
  };

  await check('dragging from a circle onto another node\'s circle connects them with an arrow', async () => {
    const edges = await page.locator('.meldrift-diagram-svg path[data-edge="true"]').count();
    await connect('B', 'C', false);
    assert.equal(await page.locator('.meldrift-diagram-target-handle:visible').count(), 4);
    const c = await nodeBox('C');
    const top = await page.locator('.meldrift-diagram-target-handle[data-side="top"]').boundingBox();
    assert.ok(Math.abs(top.y + top.height / 2 - c.y) < 6, 'target circles are not on the target');
    await page.mouse.up();
    assert.match((await state()).source, /\n {4}B --> C$/);
    await page.waitForFunction(count => document.querySelectorAll('.meldrift-diagram-svg path[data-edge="true"]').length === count + 1, edges);
  });

  await check('the same arrow cannot be drawn twice, but the way back can', async () => {
    const before = (await state()).source;
    await connect('A', 'B', false);
    assert.equal(await page.locator('.meldrift-diagram-target.is-blocked').isVisible(), true);
    assert.equal(await page.locator('.meldrift-diagram-target-handle:visible').count(), 0);
    await page.mouse.up();
    await connect('B', 'C');
    assert.equal((await state()).source, before);
    // B --> A goes back along A --> B.
    await connect('B', 'A', false);
    assert.equal(await page.locator('.meldrift-diagram-target.is-blocked').count(), 0);
    assert.equal(await page.locator('.meldrift-diagram-target-handle:visible').count(), 4);
    await page.mouse.up();
    assert.match((await state()).source, /\n {4}B --> A$/);
    await page.waitForFunction(() => document.querySelectorAll('.meldrift-diagram-svg path[data-edge="true"]').length === 3);
  });

  await check('a moved node\'s arrows turn at right angles', async () => {
    const b = await nodeBox('B');
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2 + 90, { steps: 6 });
    await page.mouse.up();
    for (const index of [0, 1]) assert.equal(await rightAngled(index), true, `arrow ${index} has a slanted part`);
  });

  await check('double-clicking a node renames it on the drawing; Escape cancels', async () => {
    await setSource(flow);
    const a = await nodeBox('A');
    await page.mouse.dblclick(a.x + a.width / 2, a.y + a.height / 2);
    const field = page.locator('.meldrift-diagram-input');
    assert.equal(await field.inputValue(), 'Start');
    await field.fill('Begin');
    await page.keyboard.press('Enter');
    assert.match((await state()).source, /A\["Begin"\] --> B/);
    await page.waitForFunction(() => document.querySelector('.meldrift-diagram-svg g.node').textContent.includes('Begin'));
    // Enter on the still selected node edits again; Escape keeps the name.
    await page.keyboard.press('Enter');
    await page.locator('.meldrift-diagram-input').fill('Nope');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.meldrift-diagram-input').count(), 0);
    assert.match((await state()).source, /A\["Begin"\]/);
  });

  await check('a selected arrow shows only arrow types in the palette, and choosing one changes it', async () => {
    const middle = await edgeMiddle(0);
    await page.mouse.click(middle.x, middle.y);
    const labels = await paletteLabels();
    assert.deepEqual(labels, ['Arrow', 'Open link', 'Dotted arrow', 'Dotted link', 'Thick arrow', 'Thick link', 'Circle end', 'Cross end']);
    assert.equal(await page.locator('.meldrift-diagram-shape[aria-pressed="true"]').textContent(), 'Arrow');
    await page.locator('.meldrift-diagram-shape', { hasText: /^Dotted arrow$/ }).click();
    assert.match((await state()).source, /A\["Begin"\] -\.-> B/);
    await page.waitForFunction(() => document.querySelector('.meldrift-diagram-shape[aria-pressed="true"]')?.textContent === 'Dotted arrow');
  });

  await check('double-clicking an arrow adds an annotation; clicking the background clears the selection', async () => {
    const middle = await edgeMiddle(0);
    await page.mouse.dblclick(middle.x, middle.y);
    await page.locator('.meldrift-diagram-input').fill('next');
    await page.keyboard.press('Enter');
    assert.match((await state()).source, /A\["Begin"\] -\.->\|next\| B/);
    await page.waitForFunction(() => [...document.querySelectorAll('.meldrift-diagram-svg g.edgeLabel')].some(label => label.textContent.includes('next')));
    const canvas = await page.locator('.meldrift-diagram-canvas').boundingBox();
    await page.mouse.click(canvas.x + 8, canvas.y + canvas.height - 8);
    assert.ok((await paletteLabels()).includes('Diamond'));
    assert.equal(await page.locator('.meldrift-diagram-selection:not(.meldrift-diagram-target)').isVisible(), false);
  });

  await check('Delete removes a selected arrow and keeps its nodes; a deleted node takes its arrows', async () => {
    await setSource('flowchart LR\n    A["Start"] --> B["Next"]\n    B --> C["End"]');
    const middle = await edgeMiddle(0);
    await page.mouse.click(middle.x, middle.y);
    await page.keyboard.press('Delete');
    assert.equal((await state()).source, 'flowchart LR\n    A["Start"]\n    B["Next"]\n    B --> C["End"]');
    await page.waitForFunction(() => document.querySelectorAll('.meldrift-diagram-svg path[data-edge="true"]').length === 1);
    const b = await nodeBox('B');
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.keyboard.press('Backspace');
    assert.equal((await state()).source, 'flowchart LR\n    A["Start"]\n    C["End"]');
    await page.waitForFunction(() => document.querySelectorAll('.meldrift-diagram-svg g.node').length === 2 && !document.querySelector('.meldrift-diagram-svg path[data-edge="true"]'));
  });

  await check('the × button deletes the selection without a keyboard', async () => {
    await setSource('flowchart LR\n    A["Start"] --> B["Next"]\n    B --> C["End"]');
    const middle = await edgeMiddle(1);
    await page.mouse.click(middle.x, middle.y);
    await page.locator('.meldrift-diagram-delete').click();
    assert.equal((await state()).source, 'flowchart LR\n    A["Start"] --> B["Next"]\n    C["End"]');
    await page.waitForFunction(() => document.querySelectorAll('.meldrift-diagram-svg path[data-edge="true"]').length === 1);
    const c = await nodeBox('C');
    await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
    const button = await page.locator('.meldrift-diagram-delete').boundingBox();
    assert.ok(button.x > c.x + c.width - 6 && button.y + button.height < c.y + 6, 'the button is not at the node corner');
    await page.locator('.meldrift-diagram-delete').click();
    assert.equal((await state()).source, 'flowchart LR\n    A["Start"] --> B["Next"]');
    assert.equal(await page.locator('.meldrift-diagram-delete').isVisible(), false);
  });

  await check('a palette shape goes after the caret line with its text selected, and is drawn', async () => {
    await setSource('flowchart LR\n    A["Start"] --> B["End"]\n    B --> C');
    await page.locator('.cm-line').nth(1).click();
    const nodes = await page.locator('.meldrift-diagram-svg g.node').count();
    await page.locator('.meldrift-diagram-shape', { hasText: /^Diamond$/ }).click();
    assert.equal((await state()).source, 'flowchart LR\n    A["Start"] --> B["End"]\n    N1{"Text"}\n    B --> C');
    assert.equal(await page.evaluate(() => { const { from, to } = window.diagram.editor.view.state.selection.main; return window.diagram.getSource().slice(from, to); }), 'Text');
    await page.keyboard.type('결정');
    await page.waitForFunction(count => document.querySelectorAll('.meldrift-diagram-svg g.node').length === count + 1, nodes);
    assert.match((await state()).source, /N1\{"결정"\}/);
  });

  await check('a palette shape goes on the empty line the caret is on, or right after the first line', async () => {
    await setSource('flowchart LR\n    A --> B\n\n    B --> C');
    await page.locator('.cm-line').nth(2).click();
    await page.locator('.meldrift-diagram-shape', { hasText: /^Rectangle$/ }).click();
    assert.equal((await state()).source, 'flowchart LR\n    A --> B\n    N1["Text"]\n    B --> C');
    await page.locator('.cm-line').nth(0).click();
    await page.keyboard.press('End');
    await page.locator('.meldrift-diagram-shape', { hasText: /^Circle$/ }).click();
    assert.equal((await state()).source, 'flowchart LR\n    N2(("Text"))\n    A --> B\n    N1["Text"]\n    B --> C');
  });

  await check('an arrow button joins two existing objects, and is disabled until there are two', async () => {
    await setSource('sequenceDiagram\n    participant A as User');
    const message = page.locator('.meldrift-diagram-shape', { hasText: /^Message$/ });
    await page.waitForFunction(() => document.querySelector('.meldrift-diagram-svg svg[aria-roledescription="sequence"]'));
    assert.equal(await message.isDisabled(), true);
    await setSource('sequenceDiagram\n    participant A as User\n    participant B as System');
    await page.waitForFunction(() => [...document.querySelectorAll('.meldrift-diagram-shape')].some(button => button.textContent === 'Message' && !button.disabled));
    await page.locator('.cm-line').nth(2).click();
    await page.keyboard.press('End');
    await message.click();
    assert.equal((await state()).source, 'sequenceDiagram\n    participant A as User\n    participant B as System\n    A->>B: Text');
  });

  await check('State start and end follow the caret: one pair at the top and one in each composite state', async () => {
    await setSource('stateDiagram-v2\n    [*] --> Idle\n    Idle --> [*]\n    state Busy {\n        Work\n    }');
    await page.waitForFunction(() => document.querySelector('.meldrift-diagram-svg svg[aria-roledescription="stateDiagram"]'));
    const button = label => page.locator('.meldrift-diagram-shape', { hasText: new RegExp(`^${label}$`) });
    assert.equal(await button('Transition').count(), 0);
    await page.locator('.cm-line').nth(2).click();
    await page.keyboard.press('End');
    assert.equal(await button('Start').isDisabled(), true);
    assert.equal(await button('End').isDisabled(), true);
    // Inside the composite state.
    await page.locator('.cm-line').nth(4).click();
    await page.keyboard.press('End');
    await page.waitForFunction(() => [...document.querySelectorAll('.meldrift-diagram-shape')].some(b => b.textContent === 'Start' && !b.disabled));
    assert.equal(await button('End').isDisabled(), true);
    await button('Start').click();
    await page.keyboard.press('End');
    await page.waitForFunction(() => [...document.querySelectorAll('.meldrift-diagram-shape')].some(b => b.textContent === 'End' && !b.disabled));
    await button('End').click();
    assert.equal((await state()).source, 'stateDiagram-v2\n    [*] --> Idle\n    Idle --> [*]\n    state Busy {\n        Work\n        [*]\n        Work --> [*]\n    }');
    await page.waitForFunction(() => !window.diagram.renderer.getError() && document.querySelectorAll('.meldrift-diagram-svg g.node').length >= 6);
    assert.equal(await button('Start').isDisabled(), true);
    assert.equal(await button('End').isDisabled(), true);
  });

  await check('autocompletion offers flowchart shapes next to the caret', async () => {
    await setSource('flowchart LR\n    A["Start"]');
    await page.locator('.cm-line').nth(1).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Next');
    const tooltip = page.locator('.cm-tooltip-autocomplete');
    await tooltip.waitFor();
    const caret = await page.locator('.cm-line').nth(2).boundingBox();
    const box = await tooltip.boundingBox();
    assert.ok(Math.abs(box.y - (caret.y + caret.height)) < 40 && box.x >= caret.x - 20 && box.x < caret.x + caret.width, `tooltip at ${box.x},${box.y}, line at ${caret.x},${caret.y}`);
    assert.ok(await tooltip.getByText('Next["Text"]').count());
    // Enter takes the first offered shape, as in the Meldrift card.
    const first = await tooltip.locator('li[aria-selected] .cm-completionLabel').textContent();
    await page.keyboard.press('Enter');
    assert.ok((await state()).source.endsWith(`\n    ${first}`), `${first} not inserted`);
    assert.match(first, /^Next\W/);
  });

  for (const [diagramType, label] of [['flowchart', '플로우차트'], ['swimlane-beta', '스윔레인']]) await check(`${label}: 화살표 뒤에 ESC 없이 새 노드 도형을 제안한다`, async () => {
    await setSource(`${diagramType} LR\n    Cache["Known"]\n    `);
    await page.locator('.cm-line').nth(2).click();
    await page.keyboard.press('End');
    await page.keyboard.type('Source');
    const tooltip = page.locator('.cm-tooltip-autocomplete');
    const option = label => tooltip.getByText(label, { exact: true });
    await option('Source["Text"]').click({ timeout: 2000 });
    await option('-->').click({ timeout: 2000 });
    await option('New node').waitFor({ timeout: 2000 });
    await option('Cache').waitFor({ timeout: 2000 });

    await page.keyboard.type('C');
    await option('C["Text"]').waitFor({ timeout: 2000 });
    await page.keyboard.type('ustom');
    await option('Custom["Text"]').waitFor({ timeout: 2000 });
    await page.keyboard.type('Target');
    await option('CustomTarget["Text"]').click({ timeout: 2000 });
    assert.match((await state()).source, /Source\["Text"\] --> CustomTarget\["Text"\]$/);
    await option('-->').waitFor({ timeout: 2000 });
  });

  await check('서브그래프: 공백으로 선 후보를 열어도 중복되지 않고 다음 노드를 제안한다', async () => {
    await setSource('flowchart LR\n  subgraph Group\n    Known["Finish"]\n    Source\n  end');
    await page.locator('.cm-line').nth(3).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Space');
    const tooltip = page.locator('.cm-tooltip-autocomplete');
    const option = label => tooltip.locator('.cm-completionLabel').getByText(label, { exact: true });
    await option('-->').click({ timeout: 2000 });
    assert.match((await state()).source, /\n    Source -->\n  end$/);
    await option('Known').click({ timeout: 2000 });
    assert.match((await state()).source, /\n    Source -->Known\n  end$/);
    await page.waitForSelector('.meldrift-diagram-svg path[data-id^="L_Source_Known_"]', { state: 'attached', timeout: 2000 });
  });

  await check('스윔레인: 빈 줄에서 레인과 도형을 선택해 삽입할 수 있다', async () => {
    await setSource('swimlane-beta LR\n  ');
    await page.locator('.cm-line').nth(1).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Control+Space');
    const tooltip = page.locator('.cm-tooltip-autocomplete');
    const option = label => tooltip.locator('.cm-completionLabel').getByText(label, { exact: true });
    for (const label of ['Rectangle', 'Rounded rectangle', 'Circle', 'Diamond', 'Lane']) {
      await option(label).waitFor({ timeout: 2000 });
    }
    await option('Lane').click({ timeout: 2000 });
    assert.equal((await state()).source, 'swimlane-beta LR\n  subgraph Lane1["Text"]\n    \n  end');
    await page.keyboard.type('Task');
    for (const label of ['Task["Text"]', 'Task(("Text"))', 'Task{"Text"}']) {
      await option(label).waitFor({ timeout: 2000 });
    }
    await option('Task{"Text"}').click({ timeout: 2000 });
    assert.match((await state()).source, /\n    Task\{"Text"\}\n  end$/);
  });

  await check('choosing a diagram type loads its template and palette; the hand drawn look toggles', async () => {
    await page.locator('select.meldrift-diagram-type').selectOption('sequence');
    await page.waitForFunction(() => window.diagram.getSource().startsWith('sequenceDiagram') && document.querySelector('.meldrift-diagram-svg svg[aria-roledescription="sequence"]'));
    assert.ok(await page.locator('.meldrift-diagram-shape', { hasText: /^Actor$/ }).count());
    await page.locator('.meldrift-diagram-hand-drawn').click();
    assert.equal(await page.locator('.meldrift-diagram-hand-drawn').getAttribute('aria-pressed'), 'true');
    assert.match((await state()).source, /^%%\{init: \{"look": "handDrawn"\}\}%%\nsequenceDiagram/);
    await page.waitForFunction(() => !window.diagram.renderer.getError() && window.diagram.renderer.getSvg());
  });

  await check('the divider resizes the panes, and the panes can stack', async () => {
    const divider = page.locator('.meldrift-diagram-divider');
    const box = await divider.boundingBox();
    const editorBefore = await page.locator('.meldrift-diagram-editor').boundingBox();
    await page.mouse.move(box.x + 3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 150, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    const editorAfter = await page.locator('.meldrift-diagram-editor').boundingBox();
    assert.ok(Math.abs(editorAfter.width - (editorBefore.width - 153)) < 6, `${editorBefore.width} -> ${editorAfter.width}`);
    await page.click('#direction');
    const editor = await page.locator('.meldrift-diagram-editor').boundingBox();
    const drawing = await page.locator('.meldrift-diagram-renderer').boundingBox();
    assert.ok(editor.y + editor.height <= drawing.y + 1, 'editor is not above the drawing');
    await page.click('#direction');
  });

  await check('no page errors', async () => assert.deepEqual(errors, []));
  await browser.close();
}

server.kill();
console.log(results.join('\n'));
