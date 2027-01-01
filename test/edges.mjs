// Tests which edges of a model the preview shows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { runLanguage } from '../src/engine/engine.ts';
import { Geometry } from '../src/geometry/geometry.ts';
import { findEdges } from '../src/webview/edges.ts';

const geometry = new Geometry(new WebAssembly.Module(fs.readFileSync(new URL('../node_modules/manifold-3d/manifold.wasm', import.meta.url))));

async function build(source) {
  const main = '/project/model.scad';
  const { nodes, report } = runLanguage({ main, files: { [main]: source }, libraries: [], dataFiles: [] }, false);
  return (await geometry.build(nodes, { files: {}, fonts: {} }, report)).mesh;
}

const lengthsOf = ({ positions }) =>
  Array.from({ length: positions.length / 6 }, (_, i) => Math.hypot(...[0, 1, 2].map((k) => positions[i * 6 + k] - positions[i * 6 + 3 + k])));

const meshOf = (points, triangles, colors) => ({
  positions: Float32Array.from(points.flat()),
  indices: Uint32Array.from(triangles.flat()),
  colors: Uint8Array.from(colors ?? new Array(triangles.length * 4).fill(0)),
});

test('edges: none inside flat sides', async () => {
  const box = findEdges(await build('cube([40, 30, 16]);'));
  assert.deepEqual(lengthsOf(box).sort(), [16, 16, 16, 16, 30, 30, 30, 30, 40, 40, 40, 40]);
  assert.equal(box.triangles.length, 12);

  const drilled = lengthsOf(findEdges(await build('difference() { cube(10); translate([2, 2, -1]) cube([3, 3, 12]); }')));
  assert.equal(drilled.length, 24);

  for (const sides of [6, 48, 1000]) {
    assert.equal(findEdges(await build(`cylinder(r = 10, h = 5, $fn = ${sides});`)).triangles.length, sides * 3, `${sides} sides`);
  }
});

test('edges: the same far from the origin, and for small and turned models', async () => {
  for (const place of ['translate([1e5, 1e5, 0])', 'scale(0.001)', 'rotate([10, 20, 30])', 'scale(1000)']) {
    assert.equal(findEdges(await build(`${place} cylinder(r = 10, h = 5, $fn = 24);`)).triangles.length, 72, place);
  }
});

test('edges: between colours, but not where only something was cut away', async () => {
  const two = (first) => build(`${first} cube(10); translate([10, 0, 0]) cube(10);`);
  const plain = findEdges(await two('')).triangles.length;
  assert.ok(findEdges(await two('color("red")')).triangles.length > plain);
  const square = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]];
  const halves = [[0, 1, 2], [0, 2, 3]];
  assert.equal(findEdges(meshOf(square, halves, [0, 0, 0, 0, 1, 0, 0, 0])).triangles.length, 4);
  assert.equal(findEdges(meshOf(square, halves, [255, 0, 0, 255, 0, 0, 255, 255])).triangles.length, 5);
});

test('edges: points that are there twice, triangles without an area, and nothing at all', () => {
  // Each triangle has its own points.
  const split = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [-0, 0, 0], [1, 1, 0], [0, 1, 0]];
  assert.equal(findEdges(meshOf(split, [[0, 1, 2], [3, 4, 5]])).triangles.length, 4);
  // The edge between two sides, with a point in the middle that only one of them has.
  const roof = [[0, 0, 0], [2, 0, 0], [1, 1, 0], [1, 0, -1], [1, 0, 0]];
  const edges = lengthsOf(findEdges(meshOf(roof, [[0, 4, 2], [4, 1, 2], [0, 1, 4], [1, 0, 3]])));
  assert.equal(edges.filter((length) => length === 1).length + edges.filter((length) => length === 2).length, 2);
  assert.equal(findEdges(meshOf([], [])).triangles.length, 0);
});
