// Tests of what reads the output of OpenSCAD's engine. They do not need the engine itself.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeText, useFonts } from './reference/csg.ts';
import { appendLogLine, placeImports } from './reference/log.ts';
import { extractMarkedParts, usesModifiers } from './reference/modifiers.ts';
import { clearDefaultColors, parseOff } from './reference/off.ts';

/** Signed volume via the divergence theorem; for a closed mesh it is the enclosed volume. */
function volume(mesh) {
  const p = mesh.positions;
  let v = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3;
    const b = mesh.indices[i + 1] * 3;
    const c = mesh.indices[i + 2] * 3;
    v +=
      p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
      p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

const UNIT_CUBE = [
  'OFF 8 6 0',
  '0 0 0', '1 0 0', '0 1 0', '1 1 0', '0 0 1', '1 0 1', '0 1 1', '1 1 1',
  '4 4 5 7 6', '4 2 3 1 0', '4 0 1 5 4', '4 1 3 7 5', '4 3 2 6 7', '4 2 0 4 6',
  '',
].join('\n');

test('parseOff triangulates quads and keeps volume', () => {
  const mesh = parseOff(UNIT_CUBE);
  assert.equal(mesh.positions.length, 24);
  assert.equal(mesh.indices.length, 36); // 6 quads -> 12 triangles
  assert.ok(Math.abs(Math.abs(volume(mesh)) - 1) < 1e-6, `volume ${volume(mesh)}`);
});

test('parseOff reads per-face colour and defaults alpha to opaque', () => {
  const coloured = UNIT_CUBE.replace('4 4 5 7 6', '4 4 5 7 6 255 0 0');
  const mesh = parseOff(coloured);
  // The coloured face is a quad -> two red triangles (colour offsets 0 and 4).
  assert.deepEqual([...mesh.colors.slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...mesh.colors.slice(4, 8)], [255, 0, 0, 255]);
  // The next (uncoloured) face gets alpha 0, meaning "no colour given".
  assert.deepEqual([...mesh.colors.slice(8, 12)], [0, 0, 0, 0]);
});

test('parseOff triangulates a concave polygon without spilling outside it', () => {
  // An L-shaped top face (area 5) closed into a prism; the cap must tile to area 5.
  const lShape = [
    'OFF 7 7 0',
    '0 0 0', '3 0 0', '3 1 0', '1 1 0', '1 3 0', '0 3 0', '0 0 1',
    '6 5 4 3 2 1 0', '3 6 0 1', '3 6 1 2', '3 6 2 3', '3 6 3 4', '3 6 4 5', '3 6 5 0',
    '',
  ].join('\n');
  const mesh = parseOff(lShape);
  let area = 0;
  for (let i = 0; i < 12; i += 3) {
    const p = mesh.positions;
    const a = mesh.indices[i] * 3;
    const b = mesh.indices[i + 1] * 3;
    const c = mesh.indices[i + 2] * 3;
    area += Math.abs((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a])) / 2;
  }
  assert.ok(Math.abs(area - 5) < 1e-6, `cap area ${area}`);
});

test('usesModifiers tells modifiers from modulo, strings and comments', () => {
  for (const yes of [
    '#cube(1);',
    'x = 5; %cube(2);',
    'translate([1,0,0]) #cube(1);',
    'union(){ %cube(1);}',
    'module ghost() %children();',
    'let(a=(3)%2) !#cube(a);',
    'if (a) { b(); } else %c();',
  ]) {
    assert.ok(usesModifiers(yes), yes);
  }
  for (const no of [
    'x = 5 % 2;',
    'f = (i+1)%len(path);',
    'function f(i) = (i)%3 ? [for (j=[0:2]) (j)%2] : 0;',
    'cube((i+1)%n);',
    'text("; #1");',
    '// ;#cube(1);\ncube(1);',
    '/* #cube(1); */',
  ]) {
    assert.ok(!usesModifiers(no), no);
  }
});

test('extractMarkedParts keeps transforms and drops booleans', () => {
  const csg = [
    'difference() {',
    '\tcube(size = 10);',
    '\tmultmatrix(M) {',
    '#\t\tmultmatrix(N) {',
    '\t\t\tcylinder(h = 20);',
    '\t\t}',
    '\t}',
    '}',
    '%cube(size = 4);',
    'sphere(r = 1);',
    '',
  ].join('\n');
  const { highlight, background } = extractMarkedParts(csg);
  assert.equal(highlight.replace(/\s+/g, ' '), 'multmatrix(M) { multmatrix(N) { cylinder(h = 20); } } ');
  assert.equal(background, 'cube(size = 4);\n');
});

test('escapeText repairs strings in CSG output and nothing else', () => {
  const csg = (text) => `#\ttext(text = "${text}", size = 10, font = "");\n\tcube(size = [1, 1, 1]);\n`;
  assert.equal(escapeText(csg('plain')), csg('plain'));
  assert.equal(escapeText(csg('5" \\ a\nb {')), csg('5\\" \\\\ a\\nb {'));
  assert.equal(escapeText(csg('a"') + csg('b"')), csg('a\\"') + csg('b\\"'));
});

test('useFonts lists only font files', () => {
  assert.equal(useFonts(['/project/m.scad', '/project/f/My Font.TTF', '/project/a.stl']), 'use </project/f/My Font.TTF>\n');
});

test('clearDefaultColors tells default colours from those in the source', () => {
  const colors = Uint8Array.from([249, 215, 44, 255, 157, 203, 81, 255, 255, 0, 0, 127, 0, 0, 0, 0]);
  const mesh = clearDefaultColors({ positions: new Float32Array(), indices: new Uint32Array(), colors });
  assert.deepEqual([...mesh.colors], [0, 0, 0, 0, 1, 0, 0, 0, 255, 0, 0, 127, 0, 0, 0, 0]);
});

test('the log joins the lines of an assert, and leaves out noise', () => {
  const log = [];
  for (const line of [
    'Could not initialize localization',
    'WARNING: "$preview" was assigned on line 1 but was overwritten in file /project/m.scad, line 1',
    `ERROR: Assertion 'false' failed: "`,
    'one',
    '',
    'two" in file /project/m.scad, line 2',
    'WARNING: "$preview" was assigned on line 12 but was overwritten in file /project/m.scad, line 14',
    "Can't parse file '/project/m.scad'!",
  ]) appendLogLine(log, line);
  assert.deepEqual(log.map(({ text }) => text), [
    `ERROR: Assertion 'false' failed: "\none\n\ntwo" in file m.scad, line 2`,
    'WARNING: "$preview" was assigned on line 12 but was overwritten in file m.scad, line 14',
  ]);
});

test('messages about import() get the file that it is in', () => {
  const files = { '/project/m.scad': 'use <a.scad>\na();', '/project/a.scad': 'module a()\n  import("n.stl");' };
  const log = [];
  appendLogLine(log, "WARNING: Can't open import file '/project/n.stl', import() at line 2");
  const [line] = placeImports(log, { main: '/project/m.scad', files });
  assert.equal(line.text, "WARNING: Can't open import file 'n.stl' in file a.scad, line 2");
  assert.deepEqual(line.location, { file: '/project/a.scad', line: 2 });
});
