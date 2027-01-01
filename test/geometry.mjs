// The expected sizes are what OpenSCAD's engine gives, or follow from the shapes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { measureMesh, measureOutlines } from './compare/measure.mjs';
import { Geometry } from '../src/geometry/geometry.ts';
import { divideSurface } from '../src/geometry/minkowski.ts';
import { runLanguage } from '../src/engine/engine.ts';

const MAIN = '/project/m.scad';
const wasm = new WebAssembly.Module(fs.readFileSync(new URL('../node_modules/manifold-3d/manifold.wasm', import.meta.url)));
const geometry = new Geometry(wasm);

const runSource = (source) => runLanguage({ main: MAIN, files: { [MAIN]: source }, libraries: [], dataFiles: [] }, true);
const NO_EXTRAS = { files: {}, fonts: {} };

async function build(source, by = geometry) {
  const { nodes, log, report } = runSource(source);
  const model = await by.build(nodes, NO_EXTRAS, report);
  return { ...model, nodes, log: log.map(({ text }) => text) };
}
const near = (actual, expected, tolerance = 1e-4) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`);

async function check(source, { size, volume, area, parts = 1 }) {
  const { mesh, isFlat, outlines, log } = await build(source);
  assert.deepEqual(log, [], source);
  const measured = isFlat ? measureOutlines(outlines) : measureMesh(mesh);
  if (size) size.forEach((value, i) => near(measured.max[i] - measured.min[i], value));
  if (volume !== undefined) near(measured.volume, volume);
  if (area !== undefined) near(measured.area, area);
  assert.equal(measured.parts, parts, `parts of ${source}`);
  if (!isFlat) assert.ok(measured.closed, `${source} is not closed`);
}
const colorsOf = ({ mesh }) => {
  const colors = new Set();
  for (let i = 0; i < mesh.colors.length; i += 4) colors.add(mesh.colors.slice(i, i + 4).join());
  return [...colors].sort();
};

const circleArea = (r, n) => (n / 2) * r * r * Math.sin((2 * Math.PI) / n);

test('basic shapes', async () => {
  await check('cube([1, 2, 3]);', { size: [1, 2, 3], volume: 6 });
  await check('cylinder(h = 5, r = 5);', { size: [10, 10, 5], volume: circleArea(5, 16) * 5 });
  await check('cylinder(h = 3, r1 = 2, r2 = 0, $fn = 4);', { volume: 8 });
  await check('sphere(10, $fn = 4);', { size: [Math.SQRT2 * 10, Math.SQRT2 * 10, Math.SQRT2 * 10] });
  await check('square([2, 3]);', { size: [2, 3], area: 6 });
  await check('circle(1, $fn = 6);', { area: circleArea(1, 6) });
  await check('polygon([[0,0],[4,0],[4,4],[0,4],[1,1],[2,1],[2,2],[1,2]], [[0,1,2,3],[4,5,6,7]]);', { area: 15, parts: 2 });
  assert.equal((await build('cube(0);')).mesh, undefined);
});

test('the number of fragments may be anything', async () => {
  for (const fn of ['1/0', '0/0', '1']) await check(`circle(1, $fn = ${fn});`, { area: circleArea(1, 3) });
  await check('circle(1, $fa = 1/0, $fs = 1/0);', { area: circleArea(1, 5) });
  await check('linear_extrude(1, twist = 30, $fn = 1/0) square(1);', {});
});

test('transformations and booleans', async () => {
  await check('mirror([1, 0, 0]) translate([1, 0, 0]) cube(2);', { volume: 8 });
  await check('difference() { cube(3); translate([1, 1, -1]) cube([1, 1, 9]); }', { volume: 24 });
  await check('intersection() { cube(3); translate([1, 1, 1]) cube(3); }', { volume: 8 });
  await check('cube(1); translate([5, 0, 0]) cube(1);', { volume: 2, parts: 2 });
  await check('difference() { square(3); translate([1, 1]) square(1); }', { area: 8, parts: 2 });
  await check('resize([10, 0, 0], auto = true) cube([1, 2, 3]);', { size: [10, 20, 30] });
});

test('extrusions', async () => {
  await check('linear_extrude(5) difference() { square(4); translate([1, 1]) square(1); }', { volume: 75 });
  // A top without area.
  await check('linear_extrude(10, scale = [1, 0], slices = 2, $fn = 3) polygon([[20, 0], [0, 10], [0, -10]]);', { volume: 1000 });
  // The sides of holes bend the other way.
  await check('linear_extrude(20, twist = 30, slices = 2, segments = 0) difference() { translate([-1, -1]) square(10); square(8); }', { volume: 773.9374 });
  await check('rotate_extrude($fn = 4) translate([1, 0]) square(1);', { volume: circleArea(2, 4) - circleArea(1, 4) });
  await check('rotate_extrude(angle = 90, $fn = 4) square(1);', { volume: 0.5 });
  assert.match((await build('rotate_extrude() translate([-1, 0]) square(2);')).log[0], /^ERROR: .* in file m\.scad, line 1$/);
});

test('offset, hull, fill and projection', async () => {
  await check('offset(delta = 1) square(2);', { area: 16 });
  await check('offset(r = 1, $fn = 4) square(2);', { area: 4 + 8 + circleArea(1, 4) });
  await check('offset(delta = -1) square(4);', { area: 4 });
  await check('hull() { cube(1); translate([0, 0, 4]) cube(1); }', { volume: 5 });
  await check('hull() { square(1); translate([4, 0]) square(1); }', { area: 5 });
  await check('fill() difference() { square(3); translate([1, 1]) square(1); }', { area: 9 });
  await check('projection() translate([0, 0, 5]) cube(2);', { area: 4 });
  await check('projection(cut = true) cylinder(h = 4, r1 = 2, r2 = 0, center = true, $fn = 4);', { area: 2 });
});

test('minkowski sums are exact', async () => {
  await check('minkowski() { cube([10, 10, 5]); cylinder(r = 5, h = 5); }', { volume: 10 * (100 + 200 + circleArea(5, 16)) });
  await check('minkowski() { difference() { cube(3); translate([1, 1, 1]) cube(9); } cube(1); }', { volume: 64 - 8 });
  // Both have a hollow side, and the parts of one are apart.
  const angle = (x) => `translate([${x}, 0, 0]) difference() { cube([3, 3, 1]); translate([1, 1, -1]) cube(9); }`;
  await check(`minkowski() { ${angle(0)} ${angle(0)} }`, { volume: 2 * (16 + 4 + 4) });
  await check(`minkowski() { union() { ${angle(0)} ${angle(50)} } cube(1); }`, { volume: 2 * 2 * (16 - 4), parts: 2 });
  await check('minkowski() { square(2); square(1); }', { area: 9 });
});

test('triangles of a flat side are joined', async () => {
  const { positions, indices } = (await build('difference() { cube(4); cube(1); }')).mesh;
  const faces = divideSurface({ points: Float64Array.from(positions), triangles: indices });
  const sizes = faces.map((face) => face.length);
  assert.ok(faces.length <= 15 && Math.min(...sizes) >= 3, `${faces.length} faces`);
});

test('only solids and flat shapes of one kind go together', async () => {
  assert.deepEqual((await build('union() {\n  cube(1);\n  circle(1);\n}')).log, [
    'WARNING: Mixing 2D and 3D objects is not supported in file m.scad, line 3',
    'WARNING: Ignoring 2D child object for 3D operation in file m.scad, line 3',
  ]);
  assert.deepEqual((await build('union() {\n  cube(1);\n  circle(0);\n}')).log, ['WARNING: Ignoring 2D child object for 3D operation in file m.scad, line 3']);
});

test('polyhedra that are not closed are shown, but not combined', async () => {
  const faces = '[0,2,1],[0,1,3],[1,2,3]';
  const open = (last) => `polyhedron([[0,0,0],[1,0,0],[0,1,0],[0,0,1]], [${faces}${last}]);`;
  assert.equal((await build(open(''))).mesh.indices.length, 9);
  assert.deepEqual((await build(open(''))).log, []);
  const combined = await build(`translate([5, 0, 0]) cube(1);\n${open('')}`);
  near(measureMesh(combined.mesh).volume, 1);
  assert.match(combined.log[0], /^ERROR: This polyhedron is not closed.* line 2$/);
  // The last face is the wrong way round, which can be mended.
  const mended = await build(`translate([5, 0, 0]) cube(1);\n${open(',[0,2,3]')}`);
  near(measureMesh(mended.mesh).volume, 1 + 1 / 6);
  assert.match(mended.log[0], /^WARNING: This polyhedron has faces that do not fit together/);
});

test('colours', async () => {
  assert.deepEqual(colorsOf(await build('color("red") color("blue") cube(1);')), ['255,0,0,255']);
  assert.deepEqual(colorsOf(await build('difference() { cube(3); translate([1, 1, 1]) cube(3); }')), ['0,0,0,0', '1,0,0,0']);
  assert.deepEqual(colorsOf(await build('difference() { color("red") cube(3); translate([1, 1, 1]) color("blue") cube(3); }')), ['0,0,255,255', '255,0,0,255']);
  assert.deepEqual(colorsOf(await build('hull() color("red") cube(3);')), ['0,0,0,0']);
});

test('flat models keep their colours', async () => {
  const model = await build('color("red") square(2); translate([1, 0]) color("blue") difference() { square(2); square(1); } square(1);');
  assert.deepEqual(colorsOf(model), ['0,0,0,0', '0,0,255,255', '255,0,0,255']);
  near(measureOutlines(model.outlines).area, 6);
  // No part is covered twice.
  near(measureMesh(model.mesh).volume, 6 * 0.01);
});

test('parts marked # and % are found where they are', async () => {
  const { nodes } = await build('translate([5, 0, 0]) { #cube(1); %sphere(1); } cube(1);');
  const { highlight, background } = geometry.buildMarked(nodes);
  assert.deepEqual(measureMesh(highlight).min, [5, 0, 0]);
  near(measureMesh(background).max[0], 6, 0.1);
});

test('building again gives the same result, and the same messages', async () => {
  const own = new Geometry(wasm);
  const source = (size) => `cube(1); square(1); difference() { cube(${size}); scale([0/0, 1, 1]) cube(1); sphere(2); }`;
  const first = await build(source(4), own);
  const again = await build(source(4), own);
  assert.equal(first.log.length, 3);
  assert.deepEqual(again.log, first.log);
  assert.deepEqual(measureMesh(again.mesh), measureMesh(first.mesh));
  await build(source(5), own);
  assert.deepEqual(measureMesh((await build(source(4), own)).mesh), measureMesh(first.mesh));
});

test('a crash of the library is not the end', async () => {
  const cut = `difference() {
    linear_extrude(3.68, scale = 0.5, $fn = 8) circle(6, $fn = 5);
    translate([-5, 3, -1]) intersection() {
      sphere(4.12, $fn = 8);
      difference() { cylinder(7, 2.94, 2.41, $fn = 5); sphere(5, $fn = 6); }
    }
    sphere(5.91, $fn = 4);
  }`;
  const own = new Geometry(wasm);
  near(measureMesh((await build(cut, own)).mesh).volume, 64.93636);
  near(measureMesh((await build('cube(1);', own)).mesh).volume, 1);
});

test('parts that turn out empty do not get in the way', async () => {
  const nothing = 'difference() { cube(1, center = true); sphere(3); }';
  // The library would leave out the last cut.
  await check(`difference() { union() { cube(4); mirror([0, 1, 1]) ${nothing} } cube(2); }`, { volume: 56 });
  await check(`difference() { ${nothing} cube(2); } cube(3);`, { volume: 27 });
  await check('union() { cube(2); scale([1, 1, 0]) cube(9); }', { volume: 8 });
  assert.equal((await build(`intersection() { cube(4); ${nothing} }`)).mesh, undefined);
});
