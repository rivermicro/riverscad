// The expected sizes are what OpenSCAD's engine gives, or follow from the shapes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundsOfOutlines, signedArea } from '../src/geometry/outlines.ts';
import { readSvg } from '../src/import/svg.ts';
import { readXml } from '../src/import/xml.ts';

const DEFAULTS = { dpi: 72, center: false, scale: 1, origin: [0, 0], smoothness: { fn: 0, fa: 12, fs: 2 } };

function read(body, { page = '', text, ...options } = {}) {
  const log = [];
  const drawings = readSvg(text ?? `<svg xmlns="http://www.w3.org/2000/svg" ${page}>${body}</svg>`, { ...DEFAULTS, ...options }, (message) => log.push(message));
  return { drawings, outlines: drawings.flatMap(({ outlines }) => outlines), log };
}
const near = (actual, expected, tolerance = 1e-4) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`);

/** Checks the box [left, bottom, right, top] and the area. The latter only works for outlines that do not overlap. */
function check(body, { box, area, parts = 1, points, log = [], ...options }) {
  const result = read(body, options);
  assert.deepEqual(result.log, log);
  assert.equal(result.outlines.length, parts, `parts of ${body}`);
  if (box) {
    const { min, max } = boundsOfOutlines(result.outlines);
    [...min, ...max].forEach((value, i) => near(value, box[i]));
  }
  if (area !== undefined) near(result.outlines.reduce((sum, outline) => sum + Math.abs(signedArea(outline)) / 2, 0), area);
  if (points !== undefined) assert.equal(result.outlines.flat().length, points, `points of ${body}`);
  return result;
}
const RECT = '<rect x="1" y="2" width="10" height="5"/>';
const PAGE = 'width="100mm" height="50mm"';

test('basic shapes are filled, with y going up', () => {
  check(RECT, { box: [1, -7, 11, -2], area: 50, points: 4 });
  check(RECT, { page: 'height="20mm"', box: [1, 13, 11, 18], area: 50 });
  check('<polygon points="0,0 10,0 10,10"/>', { box: [0, -10, 10, 0], area: 50 });
  check('<circle cx="5" cy="5" r="5"/>', { box: [0, -10, 10, 0], points: 40 });
  check('<ellipse cx="0" cy="0" rx="5" ry="2"/>', { box: [-5, -2, 5, 2], points: 40 });
  check('<circle r="5"/>', { smoothness: { fn: 100, fa: 12, fs: 2 }, points: 100 });
  check('<rect width="10" height="5" rx="2"/>', { box: [0, -5, 10, 0], points: 40 });
  check('<rect width="10" height="0"/><polygon/>', { parts: 0 });
});

test('the size of the page', () => {
  const box = 'viewBox="0 0 100 50"';
  check(RECT, { page: `${PAGE} ${box}`, box: [1, 43, 11, 48] });
  check(RECT, { page: `width="200mm" height="100mm" ${box}`, box: [2, 86, 22, 96] });
  check(RECT, { page: `width="20cm" height="10cm" ${box}`, box: [2, 86, 22, 96] });
  const perUnit = 25.4 / 96;
  check(RECT, { page: box, dpi: 96, box: [1, 43, 11, 48].map((value) => value * perUnit) });
  check(RECT, { page: `width="100" height="50" ${box}`, dpi: 96, box: [1, 43, 11, 48].map((value) => value * perUnit) });
  check(RECT, { page: `width="100px" height="50px" ${box}`, dpi: 10, box: [1, 43, 11, 48].map((value) => value * perUnit) });
});

test('fitting the view box into the page', () => {
  const page = 'width="200mm" height="50mm" viewBox="0 0 100 50"';
  check(RECT, { page, box: [51, 43, 61, 48] });
  check(RECT, { page: `${page} preserveAspectRatio="xMinYMin meet"`, box: [1, 43, 11, 48] });
  check(RECT, { page: `${page} preserveAspectRatio="none"`, box: [2, 43, 22, 48] });
  check(RECT, { page: `${page} preserveAspectRatio="xMidYMin slice"`, box: [2, 36, 22, 46] });
});

test('scale and origin do nothing, center does', () => {
  check(RECT, { scale: 3, origin: [5, 5], box: [1, -7, 11, -2] });
  check(RECT, { center: true, page: PAGE, box: [-5, -2.5, 5, 2.5] });
});

test('path commands', () => {
  check('<path d="M0 0H10V10H0Z"/>', { box: [0, -10, 10, 0], area: 100 });
  check('<path d="m1 1h10v10h-10z m20 0h5v5h-5z"/>', { parts: 2, area: 125 });
  check('<path d="M0,0L10,0 10,10z"/>', { area: 50 });
  check('<path d="m0 0 10 0 0 10z"/>', { area: 50 });
  check('<path d="M0 0C0 10 10 10 10 0z"/>', { box: [0, -7.5, 10, 0], points: 21 });
  check('<path d="M0 0Q5 10 10 0T20 0z"/>', { box: [0, -5, 20, 5] });
  check('<path d="M0 0A5 5 0 0 1 10 0z"/>', { box: [0, 0, 10, 5] });
  check('<path d="M0 0A5 5 0 0110 0z"/>', { box: [0, 0, 10, 5] });
  // What comes after an error does not count.
  check('<path d="M0 0H10V10z nonsense"/>', { area: 50 });
});

test('open lines are drawn with their width', () => {
  check('<line x1="0" y1="0" x2="10" y2="0" stroke-width="2"/>', { box: [0, -1, 10, 1], area: 20 });
  check('<line x2="10" stroke-width="2" stroke-linecap="square"/>', { box: [-1, -1, 11, 1], area: 24 });
  check('<line x2="10" style="stroke-width:2"/>', { box: [0, -1, 10, 1] });
  check('<line x2="10" stroke="none"/>', { box: [0, -0.5, 10, 0.5], area: 10 });
  near(boundsOfOutlines(read('<line x2="10" stroke-width="2" stroke-linecap="round"/>').outlines).max[0], 11, 2e-3);
  const { drawings } = read('<path d="M0 0H10V10" stroke-width="2"/>');
  assert.deepEqual(drawings.map(({ rule }) => rule), ['nonzero']); // prettier-ignore
  const { min, max } = boundsOfOutlines(drawings[0].outlines);
  [...min, ...max].forEach((value, i) => near(value, [0, -10, 11, 1][i]));
  assert.ok(drawings[0].outlines.every((outline) => signedArea(outline) > 0));
  // Ends that meet make a line closed.
  assert.equal(read('<path d="M0 0H10V10L0.05 0"/>').drawings[0].rule, 'evenodd');
});

test('strokes stay the right way round when mirrored', () => {
  const { outlines } = read('<line x2="10" transform="scale(-1,1)"/>');
  assert.ok(outlines.length && outlines.every((outline) => signedArea(outline) > 0));
});

test('transforms', () => {
  check(RECT, { box: [1, -7, 11, -2] });
  const move = (transform, box) => check(`<g transform="${transform}">${RECT}</g>`, { box });
  move('translate(5)', [6, -7, 16, -2]);
  move('translate(5,6)', [6, -13, 16, -8]);
  move('scale(2)', [2, -14, 22, -4]);
  move('rotate(90)', [-7, -11, -2, -1]);
  move('rotate(90 1 2)', [-4, -12, 1, -2]);
  move('matrix(1 0 0 1 3 4)', [4, -11, 14, -6]);
  move('translate(10) scale(2)', [12, -14, 32, -4]);
  check('<g transform="translate(5)"><rect width="1" height="1" transform="scale(2)"/></g>', { box: [5, -2, 7, 0] });
});

test('groups, hidden elements and definitions', () => {
  check(`<g display="none">${RECT}</g>`, { parts: 0 });
  check('<rect width="1" height="1" style="fill:red; display : none"/>', { parts: 0 });
  check('<rect width="1" height="1" visibility="hidden" fill="none"/>', { area: 1 });
  check(`<defs>${RECT}</defs>`, { parts: 0 });
  const defs = '<defs><rect id="r" width="2" height="1"/><symbol id="s" viewBox="0 0 2 1"><rect width="2" height="1"/></symbol></defs>';
  check(`${defs}<use href="#r" x="3" y="4"/>`, { box: [3, -5, 5, -4] });
  check(`${defs}<use xlink:href="#r" transform="scale(2)"/>`, { box: [0, -2, 4, 0] });
  check(`${defs}<use href="#s" width="20" height="10"/>`, { box: [0, -10, 20, 0] });
  check(`<use href="#r"/>${defs}<use href="#nothing"/>`, { area: 2 });
  // This comes to an end.
  check('<g id="g"><rect width="1" height="1"/><use href="#g"/></g>', { parts: 2 });
});

test('selecting by id and by layer', () => {
  const layer = (name, body) => `<g id="${name}1" inkscape:groupmode="layer" inkscape:label="${name}">${body}</g>`;
  const square = (id, size) => `<rect id="${id}" width="${size}" height="${size}"/>`;
  const body = layer('one', square('a', 1) + square('b', 2)) + layer('two', square('c', 3));
  check(body, { area: 14, parts: 3 });
  check(body, { id: 'b', area: 4 });
  check(body, { id: 'one1', area: 5, parts: 2 });
  check(body, { layer: 'two', area: 9 });
  check(body, { layer: 'one', id: 'a', area: 1 });
  check(body, { id: 'd', parts: 0, log: ['import() filter id = "d" did not match anything'] });
  check(body, { layer: 'Two', parts: 0, log: ['import() filter layer = "Two" did not match anything'] });
  check(body, { layer: 'two', id: 'a', parts: 0, log: ['import() filter id = "a", layer = "two" did not match anything'] });
  check(`<g display="none">${square('a', 1)}</g>`, { id: 'a', area: 1 });
});

test('broken files', () => {
  for (const text of ['<svg><rect></svg>', '<svg><rect width=5/></svg>', '<svg', '<svg></svg']) assert.throws(() => read('', { text }), Error, text);
  // These are well-formed, whatever is in them.
  check('<path d="M"/><path d="0 0"/><path/><line/><polyline points="1"/><g transform="nonsense(1"/>', { parts: 1 });
  check(RECT, { page: 'width="0" height="0" viewBox="0 0 0 0"', parts: 0 });
});

test('deeply nested groups', () => {
  check('<g transform="translate(1)">'.repeat(2000) + RECT + '</g>'.repeat(2000), { box: [2001, -7, 2011, -2] });
});

test('big paths take linear time', () => {
  const body = `<path d="M0 0${Array.from({ length: 200_000 }, (_, i) => `L${i} ${(i * 7) % 100}`).join('')}"/>`;
  const start = performance.now();
  assert.equal(read(body).outlines.length > 0, true);
  assert.ok(performance.now() - start < 10_000);
});

test('XML texts that a file defines', () => {
  const text = '<!DOCTYPE svg [<!ENTITY wide "10"> <!ENTITY a.b \'5\'>]><svg><rect width="&wide;" height="&a.b;"/></svg>';
  check('', { text, box: [0, -5, 10, 0] });
  const opened = [];
  readXml('<a b="&lt;&#65;&#x42;&unknown;"/>', { open: (_, attributes) => opened.push(attributes.b), close: () => {} });
  assert.deepEqual(opened, ['<AB&unknown;']);
});

test('copies that multiply themselves do not use up the memory', () => {
  let defs = '<g id="g0"><rect width="1" height="1"/></g>';
  for (let i = 1; i < 12; i++) defs += `<g id="g${i}">${`<use href="#g${i - 1}"/>`.repeat(10)}</g>`;
  assert.throws(() => read(`<defs>${defs}</defs><use href="#g11"/>`), /too many elements/);
});
