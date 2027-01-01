// Reading and writing files with solids. The expected sizes follow from the shapes, or are what OpenSCAD's engine gives.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { measureMesh } from './compare/measure.mjs';
import { runLanguage } from '../src/engine/engine.ts';
import { writeFlat } from '../src/export/flat.ts';
import { writeSolid } from '../src/export/solid.ts';
import { zip } from '../src/export/zip.ts';
import { Geometry } from '../src/geometry/geometry.ts';
import { readXml } from '../src/import/xml.ts';
import { unzip } from '../src/import/zip.ts';

const MAIN = '/project/m.scad';
const geometry = new Geometry(new WebAssembly.Module(fs.readFileSync(new URL('../node_modules/manifold-3d/manifold.wasm', import.meta.url))));

const toBytes = (content) => (typeof content === 'string' ? new TextEncoder().encode(content) : new Uint8Array(content));

/** Builds a model, with files next to it. */
async function build(source, contents = {}) {
  const data = Object.fromEntries(Object.entries(contents).map(([name, content]) => [`/project/${name}`, toBytes(content)]));
  const { nodes, log, report } = runLanguage({ main: MAIN, files: { [MAIN]: source, ...data }, libraries: [], dataFiles: [] }, false);
  const model = await geometry.build(nodes, { files: data, fonts: {} }, report);
  return { ...model, log: log.map(({ text }) => text), shape: model.mesh && measureMesh(model.mesh) };
}
const near = (actual, expected, tolerance = 1e-4) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`);
const colorsOf = ({ mesh: { colors } }) => {
  const all = Array.from({ length: colors.length / 4 }, (_, i) => colors.slice(i * 4, i * 4 + 4).join());
  return [...new Set(all)].sort();
};

// A tetrahedron with a volume of 1/6.
const POINTS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]; // prettier-ignore
const TRIANGLES = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [0, 3, 2]]; // prettier-ignore

const textStl = (triangles = TRIANGLES, points = POINTS) =>
  ['solid t', ...triangles.flatMap((t) => ['facet normal 0 0 0', ' outer loop', ...t.map((i) => `  vertex ${points[i].join(' ')}`), ' endloop', 'endfacet']), 'endsolid t', ''].join('\n');

function binaryStl(triangles = TRIANGLES, header = '') {
  const bytes = Buffer.alloc(84 + triangles.length * 50);
  bytes.write(header);
  bytes.writeUInt32LE(triangles.length, 80);
  triangles.forEach((t, i) => t.flatMap((corner) => POINTS[corner]).forEach((value, k) => bytes.writeFloatLE(value, 96 + i * 50 + k * 4)));
  return bytes;
}
const OFF = `OFF\n4 4 0\n${POINTS.map((p) => p.join(' ')).join('\n')}\n${TRIANGLES.map((t) => `3 ${t.join(' ')}`).join('\n')}\n`;
const OBJ = `${POINTS.map((p) => `v ${p.join(' ')}`).join('\n')}\n${TRIANGLES.map((t) => `f ${t.map((i) => i + 1).join(' ')}`).join('\n')}\n`;
const AMF = `<?xml version="1.0"?>\n<amf><object id="0"><mesh><vertices>${POINTS.map(
  ([x, y, z]) => `<vertex><coordinates><x>${x}</x><y>${y}</y><z>${z}</z></coordinates></vertex>`,
).join('')}</vertices><volume>${TRIANGLES.map(([a, b, c]) => `<triangle><v1>${a}</v1><v2>${b}</v2><v3>${c}</v3></triangle>`).join('')}</volume></mesh></object></amf>`;

const meshXml = (more = () => '') =>
  `<mesh><vertices>${POINTS.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${TRIANGLES.map(
    ([a, b, c], i) => `<triangle v1="${a}" v2="${b}" v3="${c}"${more(i)}/>`,
  ).join('')}</triangles></mesh>`;
const threemf = (resources, build) => zip([['3D/3dmodel.model', `<model><resources>${resources}</resources><build>${build}</build></model>`]]);

test('solids are read from all formats', async () => {
  const files = { 'a.stl': textStl(), 'b.STL': binaryStl(), 'c.off': OFF, 'd.obj': OBJ, 'e.amf': AMF, 'f.3mf': await threemf(`<object id="1">${meshXml()}</object>`, '<item objectid="1"/>') };
  for (const name of Object.keys(files)) {
    const { shape, log } = await build(`import("${name}");`, files);
    near(shape.volume, 1 / 6);
    assert.deepEqual([shape.min, shape.max, shape.parts, shape.closed], [[0, 0, 0], [1, 1, 1], 1, true], name);
    assert.deepEqual(log, name.endsWith('amf') ? ['DEPRECATED: AMF import is deprecated. Please use 3MF instead. in file m.scad, line 1'] : []);
  }
});

test('imported solids can be centred, combined and changed', async () => {
  const files = { 'a.stl': textStl() };
  assert.deepEqual((await build('import("a.stl", center = true);', files)).shape.min, [-0.5, -0.5, -0.5]);
  near((await build('difference() { cube(2); import("a.stl"); }', files)).shape.volume, 8 - 1 / 6);
  // The same name, but not the same file.
  const larger = { 'a.stl': textStl(TRIANGLES, POINTS.map((p) => p.map((x) => x * 2))) };
  near((await build('difference() { cube(2); import("a.stl"); }', larger)).shape.volume, 8 - 8 / 6);
});

test('STL files that start like the other kind, or are odd', async () => {
  near((await build('import("a.stl");', { 'a.stl': binaryStl(TRIANGLES, 'solid') })).shape.volume, 1 / 6);
  near((await build('import("a.stl");', { 'a.stl': `\ufeff\r\n${textStl().replaceAll('\n', '\r\n').toUpperCase()}` })).shape.volume, 1 / 6);
  const twice = await build('import("a.stl");', { 'a.stl': textStl() + textStl() });
  near(twice.shape.volume, 1 / 6);
  assert.match(twice.log[0], /^WARNING: Only the first solid/);
});

test('mistakes in files are reported with their line', async () => {
  const check = async (name, content, pattern) => {
    const { log } = await build(`\nimport("${name}");`, { [name]: content });
    assert.match(log[0], pattern);
    assert.match(log[0], /in file m\.scad, line 2$/);
  };
  await check('a.stl', textStl().replace('vertex 0 0 1', 'vertex 0 0 x'), /^ERROR: STL line 13, can't parse vertex line 'vertex 0 0 x' importing file 'a\.stl'/);
  await check('a.stl', binaryStl().subarray(0, 200), /^ERROR: STL format not recognized/);
  await check('a.off', OFF.replace('3 1 2 3', '3 1 2 9'), /^ERROR: OFF File line 9, ignored bad face vertex index: 9 line '3 1 2 9'/);
  await check('a.obj', OBJ.replace('f 2 3 4', 'f 2 3 9'), /^WARNING: Index out of range in line 7 /);
  await check('a.3mf', 'hello', /^WARNING: Failed to parse file '.*a\.3mf': not a zip archive/);
  await check('a.xyz', '', /^ERROR: Unsupported file format/);
  const missing = await build('import("no.stl"); surface("no.dat"); cube(1);');
  assert.deepEqual(missing.log, ["WARNING: Can't open import file 'no.stl' in file m.scad, line 1", "WARNING: The file 'no.dat' couldn't be opened. in file m.scad, line 1"]);
  near(missing.shape.volume, 1);
});

test('imported shapes that are not closed are shown, but not combined', async () => {
  const files = { 'a.stl': textStl(TRIANGLES.slice(1)), 'b.stl': textStl([...TRIANGLES, TRIANGLES[0]]) };
  const alone = await build('import("a.stl");', files);
  assert.deepEqual([alone.mesh.indices.length, alone.log], [9, []]);
  const combined = await build('difference() {\n  cube(2);\n  import("a.stl");\n}', files);
  near(combined.shape.volume, 8);
  assert.match(combined.log[0], /^ERROR: This imported shape is not closed.* line 3$/);
  near((await build('difference() { cube(2); import("b.stl"); }', files)).shape.volume, 8 - 1 / 6);
});

test('OFF and OBJ faces can have many corners, and OBJ has several ways to name them', async () => {
  const outline = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]]; // prettier-ignore
  const points = [0, 1].flatMap((z) => outline.map((p) => [...p, z]));
  const faces = [[5, 4, 3, 2, 1, 0], [6, 7, 8, 9, 10, 11], ...outline.map((_, i) => [i, (i + 1) % 6, ((i + 1) % 6) + 6, i + 6])];
  const files = {
    'a.off': `OFF 12 8 0 # an L\n${points.map((p) => p.join(' ')).join('\n')}\n\n${faces.map((f) => `6 ${f.join(' ')}`.replace(/^6/, f.length)).join('\n')}`,
    'a.obj': `# an L\n${points.map((p) => `v  ${p.join(' ')} 1.0`).join('\n')}\nvn 0 0 1\n${faces.map((f, i) => `f ${f.map((c) => (i ? `${c + 1}//1` : c - 12)).join(' \\\n ')}`).join('\n')}`,
  };
  for (const name of Object.keys(files)) {
    const { shape, log } = await build(`import("${name}");`, files);
    near(shape.volume, 3);
    near(shape.area, 14);
    assert.deepEqual([shape.closed, log], [true, []]);
  }
});

test('colours of faces are kept, unless there is another colour around them', async () => {
  const [first, ...others] = TRIANGLES.map((t) => `3 ${t.join(' ')}`);
  const files = { 'a.off': OFF.replace(first, `${first} 255 0 0`).replace(others[0], `${others[0]} 0.0 0.0 1.0 0.5`) };
  assert.deepEqual(colorsOf(await build('import("a.off");', files)), ['0,0,0,0', '0,0,255,127', '255,0,0,255']);
  assert.deepEqual(colorsOf(await build('color("lime") import("a.off");', files)), ['0,255,0,255']);
  const cut = await build('intersection() { translate([-1, -1, -1]) cube(1.9); import("a.off"); }', files);
  assert.ok(colorsOf(cut).includes('255,0,0,255'));
});

test('3MF objects are put where the file says, with its colours', async () => {
  const materials = '<basematerials id="1"><base displaycolor="#FF0000"/><base displaycolor="#00ff0080"/></basematerials>';
  const objects = `<object id="2" pid="1" pindex="0">${meshXml((i) => (i ? '' : ' pid="1" p1="1"'))}</object>
    <object id="3"><components><component objectid="2"/><component objectid="2" transform="0 1 0 -1 0 0 0 0 1 5 0 0"/></components></object>`;
  const file = await threemf(materials + objects, '<item objectid="3" transform="1 0 0 0 1 0 0 0 1 10 20 30"/>');
  const model = await build('import("a.3mf");', { 'a.3mf': file });
  assert.deepEqual([model.shape.min, model.shape.max, model.shape.parts], [[10, 20, 30], [15, 21, 31], 2]);
  near(model.shape.volume, 1 / 3);
  assert.deepEqual(colorsOf(model), ['0,255,0,255', '255,0,0,255']);
});

test('zip archives with numbers of 64 bits can be read', async () => {
  const plain = Buffer.from(await zip([['a.txt', 'hello']]));
  // Move the place of the list to where big archives have it.
  const end = plain.length - 22;
  const bigEnd = Buffer.alloc(56);
  bigEnd.writeUInt32LE(0x06064b50);
  bigEnd.writeBigUInt64LE(1n, 32);
  bigEnd.writeBigUInt64LE(BigInt(plain.readUInt32LE(end + 16)), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50);
  locator.writeBigUInt64LE(BigInt(end), 8);
  plain.writeUInt32LE(0xffffffff, end + 16);
  const files = await unzip(Buffer.concat([plain.subarray(0, end), bigEnd, locator, plain.subarray(end)]), /./);
  assert.equal(new TextDecoder().decode(files.get('a.txt')), 'hello');
});

test('XML is read with entities, comments and quotes', () => {
  const seen = [];
  const handler = { open: (name, attributes) => seen.push([name, attributes]), close: (name) => seen.push(name), text: (text) => text.trim() && seen.push(text) };
  readXml(`<?xml version="1.0"?><!DOCTYPE a [<!ENTITY b "c">]><!-- <x> --><n:a b="1&lt;" c:d='>'>t&#65;<![CDATA[<y>]]><b/></n:a>`, handler);
  assert.deepEqual(seen, [['a', { b: '1<', 'c:d': '>' }], 'tA', '<y>', ['b', {}], 'b', 'a']);
  for (const broken of ['<a>', '<a></b>', '<a', 'x']) assert.throws(() => readXml(broken, handler), /line 1/);
});

const crc = (bytes) => {
  let value = -1;
  for (const byte of bytes) {
    value ^= byte;
    for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return ~value >>> 0;
};
/** Lines come with the number of their filter in front. */
function png(width, height, depth, kind, lines, { palette, interlace = 0 } = {}) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), Buffer.from(data)]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc(body));
    return Buffer.concat([size, body, check]);
  };
  const header = Buffer.from([0, 0, 0, width, 0, 0, 0, height, depth, kind, 0, 0, interlace]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), ...(palette ? [chunk('PLTE', palette)] : []),
    chunk('IDAT', zlib.deflateSync(Buffer.from(lines.flat()))), chunk('IEND', []),
  ]); // prettier-ignore
}

test('surface() reads numbers', async () => {
  const files = { 'a.dat': '# heights\n1 2 3\n\n4 5 6\n', 'b.dat': '-1 2 3\n4 5\n', 'c.dat': '1 x\n1 2\n' };
  const { shape, log } = await build('surface("a.dat");', files);
  near(shape.volume, 7);
  near(shape.area, 29.63325);
  assert.deepEqual([shape.min, shape.max, shape.closed, log], [[0, 0, 0], [2, 1, 6], true, []]);
  assert.deepEqual((await build('surface("a.dat", center = true);', files)).shape.min, [-1, -0.5, 0]);
  assert.deepEqual((await build('surface("b.dat");', files)).shape.min, [0, 0, -2]);
  assert.match((await build('surface("c.dat");', files)).log[0], /^WARNING: Illegal value in 'c\.dat': 'x' in line 1/);
  near((await build('difference() { surface("a.dat"); translate([.5, -1, -5]) cube([.5, 5, 20]); }', files)).shape.volume, 5.375);
});

test('surface() reads images of all kinds', async () => {
  const gray = [[0, 0, 128, 255], [0, 10, 20, 30], [0, 255, 0, 7]]; // prettier-ignore
  const files = {
    'gray.png': png(3, 3, 8, 0, gray),
    // The same with a filter of each kind.
    'filters.png': png(3, 3, 8, 0, [[1, 0, 128, 127], [2, 10, 148, 31], [4, 245, 1, 7]].map((line) => line.map((v) => v & 255))), // prettier-ignore
    'red.png': png(2, 2, 8, 2, [[0, 255, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0]]), // prettier-ignore
    'palette.png': png(2, 2, 1, 3, [[0, 0x80], [0, 0]], { palette: [0, 0, 0, 255, 0, 0] }), // prettier-ignore
    'broken.png': png(3, 3, 8, 0, gray).subarray(0, 50),
  };
  const { shape } = await build('surface("gray.png");', files);
  assert.deepEqual([shape.min, shape.max.map(Math.round)], [[0, 0, -1], [2, 2, 100]]);
  near(shape.volume, 95.470613);
  near((await build('surface("gray.png", invert = true);', files)).shape.min[2], -100.608);
  near((await build('surface("red.png");', files)).shape.max[2], 21.26);
  near((await build('surface("palette.png");', files)).shape.max[2], 21.26);
  assert.match((await build('surface("broken.png");', files)).log[0], /^WARNING: Can't read PNG image/);
});

test('interlaced images are the same as others', async () => {
  const size = 9;
  const value = (x, y) => (x * 31 + y * 57) & 255;
  const row = (y, xs) => [0, ...xs.map((x) => value(x, y))];
  const range = (from, step) => Array.from({ length: Math.ceil((size - from) / step) }, (_, i) => from + i * step);
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]; // prettier-ignore
  const files = {
    'plain.png': png(size, size, 8, 0, range(0, 1).map((y) => row(y, range(0, 1)))),
    'laced.png': png(size, size, 8, 0, passes.flatMap(([x, y, dx, dy]) => range(y, dy).map((line) => row(line, range(x, dx)))), { interlace: 1 }),
  };
  const [plain, laced] = [await build('surface("plain.png");', files), await build('surface("laced.png");', files)];
  assert.deepEqual(laced.mesh.positions, plain.mesh.positions);
});

test('what is written can be read again', async () => {
  const source = 'difference() { color("red") cube([1, 2, 10 / 3]); translate([0.5, 0.5, -1]) cylinder(r = 0.1234567, h = 9, $fn = 30); } translate([3, 0]) sphere(1);';
  const model = await build(source);
  const whole = await build(source.replace(/ translate\(\[3, 0\]\).*/, ''));
  for (const format of ['stl', 'off', 'obj', 'amf', '3mf']) {
    const written = await writeSolid(format, { ...model.mesh, positions: model.points });
    const again = await build(`import("a.${format}");`, { [`a.${format}`]: written });
    near(again.shape.volume, model.shape.volume, 1e-6);
    near(again.shape.area, model.shape.area, 1e-6);
    assert.deepEqual([again.shape.parts, again.shape.closed], [2, true], format);
    if (format === 'off' || format === '3mf') assert.deepEqual(colorsOf(again).at(-1), '255,0,0,255');
    const half = await build(`intersection() { translate([0, -5, 0]) cube([2, 10, 10]); import("a.${format}"); }`, { [`a.${format}`]: written });
    near(half.shape.volume, half.shape.closed ? whole.shape.volume : NaN, 1e-6);
  }
});

test('flat shapes are written as SVG and DXF', () => {
  const outlines = [[[0, 0], [10, 0], [10, 1 / 3]], [[-2, -2], [-1, -2], [-1, -1]]]; // prettier-ignore
  const svg = new TextDecoder().decode(writeFlat('svg', outlines));
  assert.match(svg, /width="14mm" height="5mm" viewBox="-3 -2 14 5"/);
  assert.match(svg, /M 0,0 L 10,0 L 10,-0\.333333333 z/);
  const dxf = new TextDecoder().decode(writeFlat('dxf', outlines));
  assert.equal(dxf.match(/LWPOLYLINE/g).length, 2);
  assert.match(dxf, / 10\n10\n 20\n0\.333333333\n/);
  assert.match(dxf, /\n  0\nEOF\n$/);
});
