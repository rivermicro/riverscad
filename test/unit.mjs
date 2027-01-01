// Unit tests for the engine's pure helpers. Run with: node --test test/unit.mjs
// (Node strips the TypeScript types natively.)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { parseLogLine } from '../src/engine/log.ts';
import { findProblems } from '../src/engine/problems.ts';
import { modelXml, write3mf } from '../src/export/threemf.ts';
import { changedValues } from '../src/engine/parameters.ts';
import { formatsFor, FORMATS_3D } from '../src/engine/formats.ts';
import { COLOR_SCHEMES, DEFAULT_SCHEME } from '../src/webview/colorSchemes.ts';
import { changeSet, fromSet, readSets, toSet } from '../src/parameterSets.ts';
import { locate } from '../src/engine/paths.ts';
import { collectSources, findReferences } from '../src/sources.ts';

/** Two triangles for each side. */
const UNIT_CUBE = {
  positions: Float32Array.from({ length: 24 }, (_, i) => (Math.floor(i / 3) >> (i % 3)) & 1),
  indices: Uint32Array.from([4, 5, 7, 4, 7, 6, 2, 3, 1, 2, 1, 0, 0, 1, 5, 0, 5, 4, 1, 3, 7, 1, 7, 5, 3, 2, 6, 3, 6, 7, 2, 0, 4, 2, 4, 6]),
  colors: new Uint8Array(48),
};

test('parseLogLine classifies severities', () => {
  assert.equal(parseLogLine('ERROR: Parser error')?.severity, 'error');
  assert.equal(parseLogLine('WARNING: Ignoring unknown module')?.severity, 'warning');
  assert.equal(parseLogLine('ECHO: "hi"')?.severity, 'echo');
  assert.equal(parseLogLine('TRACE: called by assert')?.severity, 'error');
  assert.equal(parseLogLine('   '), undefined);
});

test('parseLogLine shows paths relative to the project', () => {
  const show = (text) => parseLogLine(text)?.text;
  assert.equal(show('WARNING: x in file /project/lib/a.scad, line 2'), 'WARNING: x in file lib/a.scad, line 2');
  assert.equal(show('ERROR: x in file /project/my p/../lib/a.scad, line 2'), 'ERROR: x in file lib/a.scad, line 2');
  assert.equal(show('WARNING: x in file /libraries/1/BOSL2/std.scad, line 2'), 'WARNING: x in file BOSL2/std.scad, line 2');
  assert.equal(
    show("WARNING: Can't open import file '/project/p/../d/a.stl' in file /project/m.scad, line 1"),
    "WARNING: Can't open import file 'd/a.stl' in file m.scad, line 1",
  );
  assert.equal(show('ECHO: "file /project/x"'), 'ECHO: "file /project/x"');
});

/** Problems as `file:line:start-end severity message <- related`, all counted from 0. */
function problems(files, ...output) {
  const log = output.map(parseLogLine);
  const at = (p) => `${p.file}:${p.line}:${p.start}-${p.end}`;
  return findProblems(log, { main: '/project/m.scad', files, libraries: [], dataFiles: [] }).map((p) =>
    [`${at(p)} ${p.severity} ${p.message}`, ...p.related.map((r) => `${at(r)} ${r.message}`)].join(' <- '),
  );
}

test('findProblems places messages in the source', () => {
  const files = { '/project/m.scad': 'cube(1);\n  foo(a); // x  \nimport("n.stl");\n\n' };
  const end = 'in file /project/m.scad, line';
  assert.deepEqual(
    problems(
      files,
      `WARNING: Ignoring unknown module 'foo' ${end} 2`,
      `WARNING: Ignoring unknown module 'foo' ${end} 2`,
      'ECHO: "hi"',
      `WARNING: undefined operation (undefined + string) ${end} 2`,
      `WARNING: Can't open import file '/project/n.stl' ${end} 3`,
      "WARNING: The file '/project/q.png' couldn't be opened.",
      `ERROR: Parser error: syntax error ${end} 9`,
    ),
    [
      "/project/m.scad:1:2-5 warning Ignoring unknown module 'foo'",
      '/project/m.scad:1:2-14 warning undefined operation (undefined + string)',
      "/project/m.scad:2:8-13 warning Can't open import file 'n.stl'",
      "/project/m.scad:0:0-0 warning The file 'q.png' couldn't be opened.",
      '/project/m.scad:2:0-16 error Parser error: syntax error',
    ],
  );
});

test('findProblems shows an error inside a library at the call to it', () => {
  const files = {
    '/project/m.scad': 'use <a.scad>\nz();',
    '/libraries/0/a.scad': 'module z() {\n  assert(false, "\\none\\n\\ntwo");\n}',
  };
  assert.deepEqual(
    problems(
      files,
      `ERROR: Assertion 'false' failed: "\none\n\ntwo" in file /libraries/0/a.scad, line 2`,
      "TRACE: called by 'assert' in file /libraries/0/a.scad, line 2",
      "TRACE: call of 'z()' in file /libraries/0/a.scad, line 1",
      "TRACE: called by 'z' in file /project/m.scad, line 2",
    ),
    [
      [
        `/project/m.scad:1:0-4 error Assertion 'false' failed: "one\n\ntwo"`,
        `/libraries/0/a.scad:1:2-32 Assertion 'false' failed: "one\n\ntwo"`,
        "/libraries/0/a.scad:0:0-12 call of 'z()'",
      ].join(' <- '),
    ],
  );
});

test('findReferences skips comments, strings and fonts', () => {
  const source = [
    'include <a b.scad>',
    'use<lib/c.scad>;',
    '// include <no1.scad>',
    '/* use <no2.scad> */',
    'echo("include <no3.scad>");',
    'use <font.ttf>',
    'x = a < b; y = c > d;',
  ].join('\n');
  assert.deepEqual(findReferences(source), ['a b.scad', 'lib/c.scad']);
});

/** Collects from an in-memory disk, also reporting which paths were asked for. */
async function collect(text, disk, libraryCount = 0) {
  const asked = [];
  const read = async (name) => (asked.push(name), disk[name]);
  const { project, dependencies } = await collectSources('/project/p/main.scad', text, libraryCount, read);
  return { found: Object.keys(project.files).sort(), asked: asked.sort(), dependencies, project };
}

test('collectSources follows nested references and stays inside the root', async () => {
  const { found, asked, dependencies } = await collect(
    'include <../lib/a.scad>\nuse <gone.scad>\nuse <../../secret.scad>\nuse </etc/x.scad>',
    {
      '/project/lib/a.scad': 'include <b.scad>\ninclude <../p/main.scad>',
      '/project/lib/b.scad': 'use <a.scad>', // a cycle
    },
  );
  assert.deepEqual(found, ['/project/lib/a.scad', '/project/lib/b.scad', '/project/p/main.scad']);
  assert.deepEqual(asked, ['/project/lib/a.scad', '/project/lib/b.scad', '/project/p/gone.scad']);
  assert.deepEqual([...dependencies].sort(), [...asked, '/project/p/main.scad'].sort());
});

test('collectSources searches library folders in order, after the local folder', async () => {
  const disk = {
    '/project/p/local.scad': '',
    '/libraries/0/local.scad': '',
    '/libraries/0/L/x.scad': 'include <y.scad>\ninclude <M/z.scad>\nuse <../../escape.scad>',
    '/libraries/0/L/y.scad': '',
    '/libraries/1/L/x.scad': '',
    '/libraries/1/M/z.scad': '',
  };
  const { found, asked, project } = await collect('use <local.scad>\nuse <L/x.scad>', disk, 2);
  assert.deepEqual(project.libraries, ['/libraries/0/', '/libraries/1/']);
  assert.deepEqual(found, [
    '/libraries/0/L/x.scad',
    '/libraries/0/L/y.scad',
    '/libraries/1/M/z.scad',
    '/project/p/local.scad',
    '/project/p/main.scad',
  ]);
  assert.ok(asked.every((p) => !p.includes('escape')), 'never leaves a library folder');
});

test('locate refuses paths outside the project and library folders', () => {
  assert.deepEqual(locate('/project/p/../d/a.stl'), { path: '/project/d/a.stl', folder: 0, relative: 'd/a.stl' });
  assert.deepEqual(locate('/libraries/1/L/x.stl'), { path: '/libraries/1/L/x.stl', folder: 2, relative: 'L/x.stl' });
  for (const outside of ['/etc/passwd', '/project/../etc/passwd', '/project/p/../../up.stl', '/libraries/0/../x.stl', '/project/']) {
    assert.equal(locate(outside), undefined, outside);
  }
});

test('write3mf makes a valid archive with the mesh and its colours', async () => {
  const red = [255, 0, 0, 255];
  const mesh = { ...UNIT_CUBE, colors: Uint8Array.from([...red, ...red, ...new Uint8Array(40)]) };
  const zip = Buffer.from(await write3mf(mesh));
  // Read it back by hand: each local header, then its deflated content.
  const files = {};
  for (let p = 0; zip.readUInt32LE(p) === 0x04034b50; ) {
    const [crc, packed, size] = [14, 18, 22].map((at) => zip.readUInt32LE(p + at));
    const start = p + 30 + zip.readUInt16LE(p + 26);
    const content = zlib.inflateRawSync(zip.subarray(start, start + packed));
    assert.equal(content.length, size);
    assert.equal(zlib.crc32(content), crc);
    files[zip.toString('utf8', p + 30, start)] = content.toString();
    p = start + packed;
  }
  assert.deepEqual(Object.keys(files), ['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']);
  const model = files['3D/3dmodel.model'];
  assert.equal(model.match(/<vertex /g).length, 8);
  assert.equal(model.match(/<triangle /g).length, 12);
  assert.equal(model.match(/<triangle [^>]*pid="1" p1="0"/g).length, 2);
  assert.deepEqual(model.match(/displaycolor="[^"]*"/g), ['displaycolor="#FF0000FF"', 'displaycolor="#F9D72CFF"']);
  const plain = Buffer.from(await write3mf(UNIT_CUBE));
  assert.ok(plain.length > 0 && !modelXml(UNIT_CUBE).includes('basematerials'));
});

test('changedValues keeps only values that still fit and differ from the source', () => {
  const parameters = [
    { name: 'a', initial: 1 },
    { name: 'b', initial: 2 },
    { name: 'c', initial: 'x' },
    { name: 'v', initial: [1, 2] },
    { name: 'w', initial: [1, 2] },
    { name: 'toString', initial: 1 },
  ];
  const values = { a: 5, b: 2, c: 3, v: [1, 3], w: [1, 2, 3], gone: 1 };
  assert.deepEqual(changedValues(parameters, values), { a: 5, v: [1, 3] });
});

const PARAMETERS = [
  { name: 'w', initial: 20, min: 10, max: 100 },
  { name: 'v', initial: [1, 2] },
  { name: 'on', initial: true },
  { name: 's', initial: 'ab', options: [{ name: 'AB', value: 'ab' }, { name: 'cd', value: 'cd' }] },
  { name: 't', initial: 'x' },
  { name: 'n', initial: 3, options: [{ name: 'One', value: 1 }, { name: 'Three', value: 3 }] },
];

test('parameter sets hold every value as text, and read back the same', () => {
  const values = { w: 1e-7, v: [4, -5.5], on: false, s: 'cd', t: 'a"b\\ [1]', n: 1 };
  const set = toSet(PARAMETERS, values);
  assert.deepEqual(set, { w: '1e-7', v: '[4, -5.5]', on: 'false', s: 'cd', t: 'a"b\\ [1]', n: '1' });
  assert.deepEqual(fromSet(PARAMETERS, set), values);
  assert.equal(toSet(PARAMETERS, {}).w, '20');
});

test('fromSet leaves out what does not fit the model', () => {
  const bad = { w: 'abc', v: '[1,2,3]', on: '1', s: 'no', n: '2', gone: '1' };
  assert.deepEqual(fromSet(PARAMETERS, bad), {});
  assert.deepEqual(fromSet(PARAMETERS, { w: '', v: '1 2', on: 'True', t: '' }), { t: '' });
  assert.deepEqual(fromSet(PARAMETERS, { w: 33.5, v: [4, 5], on: false }), { w: 33.5, v: [4, 5], on: false });
});

test('changeSet keeps the rest of the file', () => {
  const file = JSON.stringify({ other: [1], parameterSets: { a: { w: '1' }, b: { w: '2' } }, fileFormatVersion: '1' });
  assert.deepEqual(JSON.parse(changeSet(file, 'a', { w: '3' })), {
    other: [1],
    parameterSets: { a: { w: '3' }, b: { w: '2' } },
    fileFormatVersion: '1',
  });
  assert.deepEqual(readSets(changeSet(file, 'a', undefined)), { b: { w: '2' } });
  assert.deepEqual(readSets(changeSet(undefined, '__proto__', { w: '3' })), JSON.parse('{"__proto__":{"w":"3"}}'));
});

test('changeSet refuses files that are about something else', () => {
  for (const file of ['{"name":"x"}', '[1]', '{"parameterSets":[]}', '{broken']) {
    assert.throws(() => changeSet(file, 'a', {}), undefined, file);
  }
  assert.deepEqual(readSets('{"name":"x"}'), {});
});

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('the export format setting offers exactly the 3D formats, and puts one first', () => {
  const setting = manifest.contributes.configuration.properties['scad.export.format'];
  const all = FORMATS_3D.map(({ format }) => format);
  assert.deepEqual(setting.enum, all);
  assert.equal(setting.enumDescriptions.length, all.length);
  const order = (flat, preferred) => formatsFor(flat, preferred).map(({ format }) => format);
  assert.deepEqual(order(false, setting.default), all);
  assert.deepEqual(order(false, 'step'), ['step', ...all.filter((format) => format !== 'step')]);
  // It is about 3D models, and can be mistyped.
  assert.deepEqual([order(true, 'step'), order(false, 'nonsense')], [['svg', 'dxf'], all]);
});

test('the colour scheme setting offers exactly the schemes there are', () => {
  const setting = manifest.contributes.configuration.properties['scad.preview.colorScheme'];
  assert.deepEqual(setting.enum, Object.keys(COLOR_SCHEMES));
  assert.equal(setting.default, DEFAULT_SCHEME);
});
