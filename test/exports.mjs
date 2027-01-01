// Tests the files for other programs that we cannot read back ourselves: STEP, GLB and PLY.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { writeSolid } from '../src/export/solid.ts';
import { writeStep } from '../src/export/step.ts';
import { build, isClosed, readStep } from './stepFile.mjs';

const write = async (format, source) => writeSolid(format, await build(source));

/** A mesh given by its points and triangles, without colours. */
const meshOf = (points, triangles) => ({
  positions: Float64Array.from(points.flat()),
  indices: Uint32Array.from(triangles.flat()),
  colors: new Uint8Array(triangles.length * 4),
});

const readStepOf = async (source) => readStep(new TextDecoder().decode(await write('step', source)));

test('STEP: flat sides are one face each, with as few edges as they need', async () => {
  const box = await readStepOf('cube([40, 30, 16]);');
  assert.deepEqual(['ADVANCED_FACE', 'EDGE_CURVE', 'VERTEX_POINT', 'MANIFOLD_SOLID_BREP'].map(box.count), [6, 12, 8, 1]);
  assert.ok(isClosed(box));
  assert.equal(box.count('STYLED_ITEM'), 0);
  const points = box.all('VERTEX_POINT').map(({ name }) => box.pointOf(name).join());
  assert.deepEqual(points.sort(), ['0,0,0', '0,0,16', '0,30,0', '0,30,16', '40,0,0', '40,0,16', '40,30,0', '40,30,16'].sort());
  // Planes face away from the box.
  for (const { refs } of box.all('PLANE')) {
    const [origin, normal] = box.entities.get(refs[0]).refs.map(box.numbers);
    const outwards = origin.map((value, k) => [20, 15, 8][k] - value).reduce((sum, value, k) => sum + value * normal[k], 0);
    assert.ok(outwards < 0);
  }
  // Joined boxes leave no edges behind.
  const joined = await readStepOf('cube(10); translate([10, 0, 0]) cube(10);');
  assert.deepEqual(['ADVANCED_FACE', 'EDGE_CURVE'].map(joined.count), [6, 12]);
});

test('STEP: holes, hollows and several solids', async () => {
  const drilled = await readStepOf('difference() { cube(10); translate([2, 2, -1]) cube([3, 3, 12]); }');
  assert.deepEqual(['ADVANCED_FACE', 'FACE_OUTER_BOUND', 'FACE_BOUND', 'EDGE_CURVE'].map(drilled.count), [10, 10, 2, 24]);
  assert.ok(isClosed(drilled));

  const hollow = await readStepOf('difference() { cube(20, center = true); cube(14, center = true); } cube(5, center = true);');
  assert.deepEqual(['BREP_WITH_VOIDS', 'ORIENTED_CLOSED_SHELL', 'MANIFOLD_SOLID_BREP', 'CLOSED_SHELL'].map(hollow.count), [1, 1, 1, 3]);
  assert.ok(isClosed(hollow));

  const touching = await readStepOf('cube(5); translate([5, 5, 0]) cube(5);');
  assert.ok(isClosed(touching));
});

test('STEP: colours', async () => {
  const two = await readStepOf('color("red") cube(5); translate([5, 0, 0]) color([0, 0, 1, 0.5]) cube(5); translate([0, 20, 0]) cube(3);');
  const colors = two.all('COLOUR_RGB').map(({ name }) => two.numbers(name).join(' ')).sort();
  assert.ok(colors.includes('1 0 0') && colors.includes('0 0 1'));
  assert.equal(two.count('STYLED_ITEM') >= 10, true);
  assert.ok(isClosed(two));
});

const TETRAHEDRON = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
const SIDES = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [0, 3, 2]];

test('STEP: shapes that are open, inside out or have edges without a length', () => {
  const open = readStep(writeStep(meshOf(TETRAHEDRON, SIDES.slice(0, 3))));
  assert.deepEqual(['OPEN_SHELL', 'SHELL_BASED_SURFACE_MODEL', 'MANIFOLD_SOLID_BREP', 'ADVANCED_FACE'].map(open.count), [1, 1, 0, 3]);
  assert.ok(!isClosed(open));

  const normals = (step) => step.all('PLANE').map(({ refs }) => step.numbers(step.entities.get(refs[0]).refs[1]).map((v) => v.toFixed(3)).join()).sort();
  const right = readStep(writeStep(meshOf(TETRAHEDRON, SIDES)));
  const turned = readStep(writeStep(meshOf(TETRAHEDRON, SIDES.map(([a, b, c]) => [a, c, b]))));
  assert.ok(isClosed(turned));
  assert.equal(turned.count('MANIFOLD_SOLID_BREP'), 1);
  assert.deepEqual(normals(turned), normals(right));

  // The tip is there twice, with two triangles without an area between.
  const split = [[0, 2, 1], [0, 1, 3], [1, 2, 4], [1, 4, 3], [0, 4, 2], [0, 3, 4]];
  const joined = readStep(writeStep(meshOf([...TETRAHEDRON, [0, 0, 1]], split)));
  assert.deepEqual(['ADVANCED_FACE', 'EDGE_CURVE', 'VERTEX_POINT'].map(joined.count), [4, 6, 4]);
  assert.ok(isClosed(joined));
});

test('STEP: every triangle as a face, if asked for', async () => {
  const mesh = await build('difference() { cube(10); translate([2, 2, -1]) cube([3, 3, 12]); }');
  const step = readStep(writeStep(mesh, 'triangles'));
  const triangles = mesh.indices.length / 3;
  assert.deepEqual(['ADVANCED_FACE', 'FACE_BOUND', 'EDGE_CURVE'].map(step.count), [triangles, 0, (triangles * 3) / 2]);
  assert.ok(isClosed(step));
  assert.deepEqual(await writeSolid('step', mesh, 'triangles').then((bytes) => readStep(new TextDecoder().decode(bytes)).count('ADVANCED_FACE')), triangles);
});

test('STEP: the same model at the same time gives the same file', async () => {
  const mesh = await build('sphere(3);');
  const date = new Date(0);
  assert.equal(writeStep(mesh, 'faceted', date), writeStep(mesh, 'faceted', date));
  assert.match(writeStep(mesh, 'faceted', date), /^ISO-10303-21;\nHEADER;[^]*'1970-01-01T00:00:00'[^]*\nEND-ISO-10303-21;\n$/);
});

const COLORED = 'color("red") cube([10, 20, 30]); translate([50, 0, 0]) color([0, 0, 1, 0.5]) cube(5); translate([0, 50, 0]) cube(5);';

test('GLB: size, direction and colours', async () => {
  const bytes = await write('glb', COLORED);
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, '');
  scene.updateMatrixWorld(true);
  // Metres, with Y going up and the front towards the viewer.
  const box = new THREE.Box3().setFromObject(scene, true);
  const round = (point) => point.toArray().map((value) => Number((value * 1000).toFixed(3)) + 0);
  assert.deepEqual([round(box.min), round(box.max)], [[0, 0, -55], [55, 30, 0]]);
  const materials = [];
  scene.traverse((object) => object.isMesh && materials.push(object.material));
  const colors = materials.map(({ color, opacity, transparent }) => [color.getHexString(), opacity.toFixed(1), transparent].join(' '));
  assert.deepEqual(colors.sort(), ['0000ff 0.5 true', 'f9d72c 1.0 false', 'ff0000 1.0 false']);
});

test('PLY: size and colours', async () => {
  const bytes = await write('ply', COLORED);
  const read = new PLYLoader().parse(bytes.buffer);
  read.computeBoundingBox();
  assert.deepEqual([read.boundingBox.min.toArray(), read.boundingBox.max.toArray()], [[0, 0, 0], [55, 55, 30]]);
  const text = Buffer.from(bytes).toString('latin1');
  const start = text.indexOf('end_header\n') + 11;
  const [points, faces] = ['vertex', 'face'].map((name) => Number(new RegExp(`element ${name} (\\d+)`).exec(text)[1]));
  assert.deepEqual([points, faces, bytes.length], [24, 36, start + 24 * 12 + 36 * 17]);
  const colors = new Set(Array.from({ length: faces }, (_, i) => bytes.subarray(start + points * 12 + i * 17 + 13, start + points * 12 + i * 17 + 17).join(' ')));
  assert.deepEqual([...colors].sort(), ['0 0 255 127', '249 215 44 255', '255 0 0 255']);
  // Without colours in the model there are none in the file.
  assert.ok(!Buffer.from(await write('ply', 'cube(1);')).includes('red'));
});
