// The list of parameters that our engine finds. The expected results are what
// OpenSCAD's Customizer lists, unless stated otherwise.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listParameters } from '../src/engine/engine.ts';

const list = (source) => listParameters({ main: '/project/m.scad', files: { '/project/m.scad': source } });
/** What is known about `x`, apart from its name, value and group. */
const limitsOf = (value, comment) => {
  const [{ name, initial, group, ...limits }] = list(`x = ${value}; // ${comment}`);
  return limits;
};
const names = (source) => list(source).map(({ name }) => name).join(' ');
const option = (value, name = String(value)) => ({ name, value });

test('only plain values are parameters', () => {
  const valueOf = (value) => list(`x = ${value};`)[0]?.initial;
  for (const value of [1, -2.5, 'a "b"', true, [1, -2], [1, 2, 3, 4]]) assert.deepEqual(valueOf(JSON.stringify(value)), value);
  assert.equal(valueOf('(1)'), 1);
  for (const value of ['1+1', 'a', 'undef', '[]', '[1, 2, 3, 4, 5]', '["a"]', '[[1]]', '[1:2]', '!true', '-true']) assert.equal(valueOf(value), undefined, value);
  assert.equal(list('x = ;'), undefined);
});

test('parameters come before the first brace, in the order of the file', () => {
  assert.equal(names('a = 1;\ncube(a);\nb = 2;\nmodule m() {\n  c = 3;\n}\nd = 4;'), 'a b');
  assert.equal(names('a = 1; // {\nb = 2; /* { */\nc = 3;'), 'a b c');
  // OpenSCAD stops at this brace too.
  assert.equal(names('a = "{";\nb = 2;'), 'a b');
  assert.deepEqual(list('a = 1;\nb = 2;\na = 3; // [5]').map(({ name, initial, max }) => [name, initial, max]), [['a', 3, 5], ['b', 2, undefined]]);
  assert.equal(names('a = 1;\na = b;'), '');
});

test('comments give limits', () => {
  assert.deepEqual(limitsOf(3, '[10]'), { min: 0, max: 10, step: 1 });
  assert.deepEqual(limitsOf(3, '[1:5]'), { min: 1, max: 5, step: 1 });
  assert.deepEqual(limitsOf(1, '[ 0.5 : 0.1 : 2 ]'), { min: 0.5, max: 2, step: 0.1 });
  assert.deepEqual(limitsOf('[1, 20]', '[5:10]'), { min: 1, max: 20, step: 1 });
  assert.deepEqual(limitsOf('"a"', '8'), { maxLength: 8 });
  for (const comment of ['5', '1:5', '[1:5', '[1:5] mm', '[1:2:3:4]', '[1 2]', '[1,]', '[]', '["a]', '[1e400]']) assert.deepEqual(limitsOf(3, comment), {}, comment);
  assert.deepEqual(limitsOf('true', '[1:5]'), {});
  // OpenSCAD leaves the value of the code out here.
  assert.deepEqual(limitsOf(-4, '[5]'), { min: -4, max: 5, step: 1 });
});

test('comments give options', () => {
  assert.deepEqual(limitsOf(2, '[1, 2]'), { options: [option(1), option(2)] });
  assert.deepEqual(limitsOf(10, '[10:Small, 20:Very large]'), { options: [option(10, 'Small'), option(20, 'Very large')] });
  assert.deepEqual(limitsOf('"M"', '[S:Small, M:"a, b"]'), { options: [option('S', 'Small'), option('M', 'a, b')] });
  assert.deepEqual(limitsOf('"x"', '[3 x 4]'), { options: [option('x'), option('3 x 4')] });
  assert.deepEqual(limitsOf('[1, 2]', '[1, 2]'), {});
  // To OpenSCAD these are numbers, so that the value in the code is there twice.
  assert.deepEqual(limitsOf('"2"', '[1, 2]'), { options: [option('1'), option('2')] });
});

test('comments give captions and groups', () => {
  const describe = (source) => list(source).map(({ name, group, caption }) => [name, group, caption].filter(Boolean).join(' | '));
  assert.deepEqual(
    describe('// one\na = 1;\n/* [ Size ] */\n// two\nb = 1;\n\n// three\n\nc = 1;\n/* [Hidden] */\nd = 1;\n/* [A] [B] */\ne = 1;'),
    ['a | Parameters | one', 'b | Size | two', 'c | Size', 'e | A-B'],
  );
  assert.deepEqual(describe('/* [G] */\n/*\n [H]\n*/\na = 1;\n/* note */\nb = 1;'), ['a | G', 'b | Parameters']);
  assert.deepEqual(describe('a = "// no";\nb = "/* [G] */";\nc = 1;'), ['a | Parameters', 'b | Parameters', 'c | Parameters']);
  // OpenSCAD takes the slashes out.
  assert.deepEqual(describe('// see http://a.b\na = 1;'), ['a | Parameters | see http://a.b']);
});

test('a comment after several statements belongs to none of them', () => {
  assert.deepEqual(list('a = 1; b = 2; // [1:5]').map(({ max }) => max), [undefined, undefined]);
  assert.equal(list('a = "x;y"; // 5')[0].maxLength, 5);
});

test('line breaks of Windows make no difference', () => {
  // OpenSCAD ignores the limits.
  const source = '/* [G] */\n// one\na = 1; // [1:5]\n';
  assert.deepEqual(list(source.replaceAll('\n', '\r\n')), list(source));
});
