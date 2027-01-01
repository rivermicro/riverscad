// Reading DXF files, and measuring in them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runLanguage } from '../src/engine/engine.ts';
import { readDxf } from '../src/import/dxf.ts';

/** Pairs of a code and its value, as a file has them. */
const pairs = (...items) => items.map((item, i) => (i % 2 ? `${item}\n` : `${String(item).padStart(3)}\n`)).join('');
const line = (x1, y1, x2, y2, layer = '0') => pairs(0, 'LINE', 8, layer, 10, x1, 20, y1, 11, x2, 21, y2);
const square = (x = 0, y = 0, size = 4, layer = '0') =>
  line(x, y, x + size, y, layer) + line(x + size, y + size, x + size, y, layer) + line(x, y + size, x + size, y + size, layer) + line(x, y, x, y + size, layer);
const section = (name, body) => pairs(0, 'SECTION', 2, name) + body + pairs(0, 'ENDSEC');
const file = (entities, blocks = '') => section('BLOCKS', blocks) + section('ENTITIES', entities) + pairs(0, 'EOF');
const block = (name, body) => pairs(0, 'BLOCK', 8, '0', 2, name, 10, 0, 20, 0) + body + pairs(0, 'ENDBLK');
const insert = (name, x, y, ...more) => pairs(0, 'INSERT', 8, '0', 2, name, 10, x, 20, y, ...more);

const defaults = { path: '/a.dxf', center: false, scale: 1, origin: [0, 0], smoothness: { fn: 0, fa: 12, fs: 2 } };

function read(text, options = {}) {
  const warnings = [];
  const [drawing] = readDxf(text, { ...defaults, ...options }, (message) => warnings.push(message));
  return { outlines: drawing?.outlines ?? [], warnings };
}

/** The corners of the box around everything, and how many outlines there are. */
function measure(text, options) {
  const { outlines, warnings } = read(text, options);
  assert.deepEqual(warnings, []);
  const points = outlines.flat();
  const limits = (of) => [0, 1].map((k) => Math.round(of(...points.map((point) => point[k])) * 100) / 100);
  return [...limits(Math.min), ...limits(Math.max), outlines.length];
}

test('lines become outlines in any order, and open ones are closed', () => {
  assert.deepEqual(measure(file(square() + square(10, 0))), [0, 0, 14, 4, 2]);
  assert.deepEqual(read(file(line(0, 0, 4, 0) + line(4, 4, 4, 0))).outlines.map(({ length }) => length), [3]);
  assert.deepEqual(read(file(line(0, 0, 4, 0))).outlines, []);
});

test('ends that almost touch are joined', () => {
  assert.equal(read(file(line(0, 0, 4, 0) + line(4.0009, 0, 4, 4) + line(4, 4, 0, 0))).outlines[0].length, 3);
  assert.equal(read(file(line(0, 0, 4, 0) + line(4.1, 0, 4, 4) + line(4, 4, 0, 0))).outlines[0].length, 4);
});

test('round entities have as many sides as circle()', () => {
  const circle = pairs(0, 'CIRCLE', 8, '0', 10, 1, 20, 2, 40, 10);
  assert.equal(read(file(circle)).outlines[0].length, 30);
  assert.equal(read(file(circle), { smoothness: { fn: 8, fa: 12, fs: 2 } }).outlines[0].length, 8);
  const arc = pairs(0, 'ARC', 8, '0', 10, 0, 20, 0, 40, 10, 50, 270, 51, 90);
  assert.deepEqual(measure(file(arc)), [0, -10, 9.95, 10, 1]);
  const ellipse = pairs(0, 'ELLIPSE', 8, '0', 10, 0, 20, 0, 11, 0, 21, 10, 40, 0.5);
  assert.deepEqual(measure(file(ellipse), { smoothness: { fn: 40, fa: 12, fs: 2 } }), [-5, -10, 5, 10, 1]);
});

test('scale, origin, center and layer', () => {
  assert.deepEqual(measure(file(square()), { origin: [1, 2], scale: 2 }), [-2, -4, 6, 4, 1]);
  assert.deepEqual(measure(file(square(5, 5)), { center: true }), [-2, -2, 2, 2, 1]);
  const both = file(square(0, 0, 4, 'a') + square(10, 0, 4, 'b'));
  assert.deepEqual(measure(both, { layer: 'b' }), [10, 0, 14, 4, 1]);
  assert.deepEqual(measure(both, { layer: '' }), [0, 0, 14, 4, 2]);
  assert.deepEqual(read(both, { layer: 'c' }), { outlines: [], warnings: [] });
  // The middle of an ellipse moves, but not its axes.
  const ellipse = pairs(0, 'ELLIPSE', 8, '0', 10, 1, 20, 2, 11, 10, 21, 0, 40, 0.5);
  assert.deepEqual(measure(file(ellipse), { origin: [1, 2], scale: 2, smoothness: { fn: 4, fa: 12, fs: 2 } }), [-20, -10, 20, 10, 1]);
});

test('blocks are scaled, turned and moved, also in other blocks', () => {
  const box = block('box', square(1, 2));
  assert.deepEqual(measure(file(insert('box', 10, 20, 41, 2, 42, 3), box)), [12, 26, 20, 38, 1]);
  assert.deepEqual(measure(file(insert('box', 10, 20, 50, 90), box)), [4, 21, 8, 25, 1]);
  const nested = file(insert('outer', 100, 0), box + block('outer', insert('box', 10, 0)));
  assert.deepEqual(measure(nested, { scale: 2 }), [222, 4, 230, 12, 1]);
  assert.deepEqual(measure(file(square(), box)), [0, 0, 4, 4, 1]);
  assert.deepEqual(read(file(insert('self', 0, 0), block('self', insert('self', 1, 0)))).outlines, []);
});

test('blocks that multiply themselves do not use up the memory', () => {
  let blocks = block('b0', square());
  for (let i = 1; i < 12; i++) blocks += block(`b${i}`, insert(`b${i - 1}`, 0, 0).repeat(10));
  assert.throws(() => read(file(insert('b11', 0, 0), blocks)), /too many lines/);
});

test('what cannot be read is named', () => {
  assert.deepEqual(read(file(square() + pairs(0, 'TEXT', 8, '0', 0, 'TEXT', 8, '0'))).warnings, [`Unsupported DXF Entity 'TEXT' (2) in "/a.dxf".`]);
  const { outlines, warnings } = read(file(square() + line('4,5', 0, 1, 1)));
  assert.equal(outlines.length, 1);
  assert.match(warnings.join(), /^Illegal value '4,5' in '\/a.dxf', line \d+$/);
  assert.match(read('hello\nworld\n').warnings.join(), /^Illegal ID 'hello' in '\/a.dxf', line 1$/);
  assert.deepEqual(read(''), { outlines: [], warnings: [] });
  assert.deepEqual(measure(file(square()).replaceAll('\n', '\r\n')), [0, 0, 4, 4, 1]);
});

// ---- Measuring

const dimension = (type, name, ...more) => pairs(0, 'DIMENSION', 8, 'd', 1, name, 70, type, 10, 1, 20, 2, 13, 7, 23, 11, 14, 13, 24, 17, 15, 19, 25, 23, ...more);

function echo(expression, entities) {
  const files = { '/project/m.scad': `echo(${expression});`, '/project/a.dxf': new TextEncoder().encode(file(entities)) };
  const { log, dataFiles } = runLanguage({ main: '/project/m.scad', files, libraries: [], dataFiles: [] }, true);
  return { text: log.map(({ text }) => text.replace(/ in file .*/, '')).join('\n'), dataFiles };
}

test('dxf_dim() gives the size of a dimension', () => {
  const types = [0, 1, 2, 3, 4, 6, 70].map((type) => dimension(type, `t${type}`)).join('');
  const check = (args, expected) => assert.equal(echo(`dxf_dim(file="a.dxf", ${args})`, types).text, expected, args);
  check('name="t0"', 'ECHO: 6');
  check('name="t1"', 'ECHO: 8.48528');
  check('name="t2"', 'ECHO: 184.399');
  check('name="t3"', 'ECHO: 27.6586');
  check('name="t6", origin=[1,2], scale=3', 'ECHO: 27');
  check('name="t70", origin=[1,2], scale=3', 'ECHO: 18');
  check('layer="d"', 'ECHO: 6');
  check('name="x"', "WARNING: Can't find dimension 'x' in 'a.dxf', layer ''!\nECHO: undef");
  check('origin=5', 'WARNING: dxf_dim(..., origin=5) could not be converted\nECHO: 6');
  assert.match(echo('dxf_dim(file="a.dxf")', dimension(5, '')).text, /has unsupported type!\nECHO: undef/);
});

test('dxf_cross() gives the point where two lines cross', () => {
  const lines = line(0, 0, 10, 10, 'x') + line(0, 10, 10, 0, 'x') + line(0, 0, 10, 0, 'y');
  const check = (args, expected) => assert.equal(echo(`dxf_cross(${args})`, lines).text, expected, args);
  check('file="a.dxf", layer="x"', 'ECHO: [5, 5]');
  check('"a.dxf", "x", [1, 2], 3', 'ECHO: [12, 9]');
  check('"a.dxf", "y"', "WARNING: Can't find cross in 'a.dxf', layer 'y'!\nECHO: undef");
});

test('a file that is not there yet is asked for', () => {
  const { text, dataFiles } = echo('dxf_dim(file="b.dxf")', '');
  assert.equal(text, "WARNING: Can't open DXF file 'b.dxf'!\nECHO: undef");
  assert.deepEqual(dataFiles, ['/project/b.dxf']);
});
