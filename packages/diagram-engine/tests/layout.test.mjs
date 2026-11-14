import test from 'node:test';
import assert from 'node:assert/strict';
import { readLayout, writeLayout } from '../dist/layout.js';
import { decodePoints, roundedPath, shiftPoints } from '../dist/geometry.js';

const source = 'flowchart LR\n    A --> B';

test('moved node positions are saved as a comment line at the end', () => {
  const saved = writeLayout(source, { A: [12.4, -7.6], B: [0, 0] });
  assert.equal(saved, 'flowchart LR\n    A --> B\n%% meldrift-layout: {"A":[12,-8]}');
  assert.deepEqual(readLayout(saved), { body: source, offsets: { A: [12, -8] } });
  // Writing again replaces the comment, and no offsets remove it.
  assert.equal(writeLayout(saved, { B: [5, 5] }), 'flowchart LR\n    A --> B\n%% meldrift-layout: {"B":[5,5]}');
  assert.equal(writeLayout(saved, {}), source);
});

test('a layout comment anywhere is read, and a broken one is ignored', () => {
  assert.deepEqual(readLayout('flowchart LR\n%%  meldrift-layout: {"A":[1,2]}\n    A --> B').offsets, { A: [1, 2] });
  assert.deepEqual(readLayout('flowchart LR\n%% meldrift-layout: {broken\n    A --> B'), { body: source, offsets: {} });
  assert.deepEqual(readLayout('flowchart LR\n%% meldrift-layout: {"A":"x","B":[1]}').offsets, {});
  assert.deepEqual(readLayout(source), { body: source, offsets: {} });
});

test('a widened view box is saved with the offsets, rounded outward, and read back', () => {
  const saved = writeLayout(source, { A: [12, -8] }, [-8.44, -20.25, 300.13, 99.51]);
  assert.equal(saved, 'flowchart LR\n    A --> B\n%% meldrift-layout: {"A":[12,-8],"@view":[-8.5,-20.3,300.2,99.6]}');
  assert.deepEqual(readLayout(saved), { body: source, offsets: { A: [12, -8] }, view: [-8.5, -20.3, 300.2, 99.6] });
  // A view box is kept without offsets, and a broken one is ignored.
  assert.equal(writeLayout(source, {}, [0, 0, 10, 10]), 'flowchart LR\n    A --> B\n%% meldrift-layout: {"@view":[0,0,10,10]}');
  assert.deepEqual(readLayout('flowchart LR\n%% meldrift-layout: {"@view":[0,0,0,10],"A":[1,2]}'), { body: 'flowchart LR', offsets: { A: [1, 2] } });
  assert.deepEqual(readLayout('flowchart LR\n%% meldrift-layout: {"@view":[1,2]}').offsets, {});
});

test('edge points are decoded from Mermaid data-points', () => {
  const encoded = Buffer.from(JSON.stringify([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toString('base64');
  assert.deepEqual(decodePoints(encoded), [{ x: 0, y: 0 }, { x: 10, y: 0 }]);
  assert.deepEqual(decodePoints('not base64 json'), []);
  assert.deepEqual(decodePoints(null), []);
});

test('moving an end shifts points by how far along the edge they are, so straight edges stay straight', () => {
  const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 10, y: 0 }];
  assert.deepEqual(shiftPoints(points, [0, 0], [0, 10]), [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 10, y: 10 }]);
  assert.deepEqual(shiftPoints(points, [5, 5], [5, 5]), [{ x: 5, y: 5 }, { x: 6, y: 5 }, { x: 15, y: 5 }]);
});

test('edges are drawn as straight segments with rounded corners', () => {
  assert.equal(roundedPath([{ x: 0, y: 0 }, { x: 20, y: 0 }]), 'M0,0L20,0');
  assert.equal(roundedPath([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }]), 'M0,0L15,0Q20,0,20,5L20,20');
  assert.equal(roundedPath([]), '');
});

import { elbowRoute, routeMiddle } from '../dist/geometry.js';

test('a moved arrow takes a right-angled route between facing sides', () => {
  const a = { left: 0, top: 0, right: 40, bottom: 20 };
  assert.deepEqual(elbowRoute(a, { left: 100, top: 60, right: 140, bottom: 80 }), [{ x: 40, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 70 }, { x: 100, y: 70 }]);
  assert.deepEqual(elbowRoute(a, { left: 10, top: 100, right: 50, bottom: 120 }), [{ x: 20, y: 20 }, { x: 20, y: 60 }, { x: 30, y: 60 }, { x: 30, y: 100 }]);
  assert.deepEqual(elbowRoute(a, { left: 100, top: 0, right: 140, bottom: 20 }), [{ x: 40, y: 10 }, { x: 100, y: 10 }]);
  // Overlapping boxes are gone around.
  assert.deepEqual(elbowRoute(a, { left: 20, top: 10, right: 60, bottom: 30 }), [{ x: 40, y: 10 }, { x: 84, y: 10 }, { x: 84, y: 20 }, { x: 60, y: 20 }]);
  assert.deepEqual(routeMiddle([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]), { x: 10, y: 0 });
});
