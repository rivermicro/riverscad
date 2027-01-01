// Tests of the comparison itself, which need no engine.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareCsg, compareLogs, compareResults, compareShapes } from './compare.mjs';
import { measureMesh, measureSvg } from './measure.mjs';

/** A box as two triangles per side, moved by `x`. */
function box(x = 0, size = 1, sides = 6) {
  const corners = Array.from({ length: 8 }, (_, i) => [x + (i & 1) * size, ((i >> 1) & 1) * size, (i >> 2) * size]);
  const faces = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const indices = faces.slice(0, sides).flatMap(([a, b, c, d]) => [a, b, c, a, c, d]);
  return { positions: Float32Array.from(corners.flat()), indices: Uint32Array.from(indices) };
}

const join = (a, b) => ({
  positions: Float32Array.from([...a.positions, ...b.positions]),
  indices: Uint32Array.from([...a.indices, ...Array.from(b.indices, (i) => i + a.positions.length / 3)]),
});

test('measureMesh finds size, volume, area, parts and holes', () => {
  const { min, max, volume, area, parts, closed } = measureMesh(join(box(0, 2), box(5, 1)));
  assert.deepEqual({ min, max, parts, closed }, { min: [0, 0, 0], max: [6, 2, 2], parts: 2, closed: true });
  assert.ok(Math.abs(volume - 9) < 1e-6 && Math.abs(area - 30) < 1e-6);
  assert.equal(measureMesh(box(0, 1, 5)).closed, false);
  assert.equal(measureMesh({ positions: new Float32Array(), indices: new Uint32Array() }), undefined);
});

test('measureSvg subtracts holes, which run the other way round', () => {
  const svg = '<path d="\nM 4,0 L 4,-4 L 0,-4 L 0,0 z\nM 1,-1 L 1,-2 L 2,-2 L 2,-1 z\n" fill="x"/>';
  assert.deepEqual(measureSvg(svg), { kind: '2D', min: [0, -4], max: [4, 0], area: 15, length: 20, parts: 2 });
  assert.equal(measureSvg('<svg></svg>'), undefined);
});

test('compareShapes ignores rounding errors, and nothing else', () => {
  const shape = measureMesh(box(0, 100));
  assert.equal(compareShapes(shape, measureMesh(box(0.001, 100))), undefined);
  assert.match(compareShapes(shape, measureMesh(box(0.1, 100))), /^min 0, 0, 0, but 0\.1/);
  assert.match(compareShapes(shape, { ...shape, volume: -shape.volume }), /^volume/);
  assert.match(compareShapes(shape, { ...shape, volume: NaN }), /^volume/);
  assert.match(compareShapes(shape, { ...shape, parts: 2 }), /^parts/);
  const sheet = { ...shape, volume: 20 }; // tiny for its surface
  assert.match(compareShapes(sheet, { ...sheet, volume: 30 }), /^volume/);
  assert.equal(compareShapes(sheet, { ...sheet, volume: 21 }), undefined);
  assert.match(compareShapes(shape, undefined), /no shape/);
  assert.equal(compareShapes(undefined, undefined), undefined);
});

test('compareCsg ignores layout, rounding errors and file times', () => {
  const csg = 'group() {\n\tcube(size = [1, 2.5, 1e-7], center = false);\n}\n';
  assert.equal(compareCsg(csg, 'group(){cube(size=[1,2.50001,1e-07],center=false);}'), undefined);
  assert.equal(compareCsg('a(t = "x", timestamp = 12);', 'a(t = "x", timestamp = 34);'), undefined);
  for (const other of [csg.replace('2.5', '2.51'), csg.replace('false', 'true'), csg.replace('1,', '-1,'), csg.replace('}', ''), `%${csg}`]) {
    assert.ok(compareCsg(csg, other), other);
  }
  assert.ok(compareCsg(csg, undefined));
});

test('compareLogs wants the same messages in the same order', () => {
  assert.equal(compareLogs(['a', 'b'], ['a', 'b']), undefined);
  assert.match(compareLogs(['a', 'b'], ['b', 'a']), /^message 1: a, but b/);
  assert.match(compareLogs(['a'], ['a', 'b']), /^message 2: nothing, but b/);
});

test('compareResults tells an engine that fails from one that answers', () => {
  const good = { log: [], csg: 'cube();', shape: undefined };
  assert.deepEqual(compareResults(good, structuredClone(good)), {});
  assert.deepEqual(Object.keys(compareResults(good, { failure: 'timeout' })), ['failure']);
  assert.deepEqual(compareResults({ failure: 'timeout' }, { failure: 'timeout' }), {});
});
