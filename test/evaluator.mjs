// The expected results are what OpenSCAD's engine does, unless stated otherwise. The
// comparison scripts check far more, but they need downloads and time.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasMarks, runLanguage } from '../src/engine/engine.ts';
import { writeCsg } from './write-csg.ts';

const MAIN = '/project/m.scad';
const LIBRARY = '/libraries/0';
const run = (source, { files = {}, preview = true, parameters } = {}) =>
  runLanguage({ main: MAIN, files: { [MAIN]: source, ...files }, libraries: [LIBRARY], dataFiles: [], parameters }, preview);
/** The messages, without what they all start with. */
const logOf = (source, options) => run(source, options).log.map((line) => line.text.replace(/^ECHO: /, ''));
const csgOf = (source, options) => writeCsg(run(source, options).nodes).split('\n');

/** Each expression as `echo` shows its value. */
const check = (cases) => {
  const sources = Object.keys(cases);
  assert.deepEqual(
    logOf(sources.map((source) => `echo(${source});`).join('\n')),
    Object.values(cases),
  );
};

test('numbers are shown with six digits', () => {
  check({
    '1/3': '0.333333',
    '1e6': '1e+6',
    '123456.7': '123457',
    '0.00001': '0.00001',
    '0.000001': '1e-6',
    '-0': '0',
    '1/0': 'inf',
    '0/0': 'nan',
  });
});

test('trigonometry is in degrees, and exact where that is expected', () => {
  check({
    'sin(30)==0.5': 'true',
    'cos(60)==0.5': 'true',
    'sin(180)==0': 'true',
    'tan(45)==1': 'true',
    'atan2(1,1)==45': 'true',
    'sin(1e300)': 'nan',
  });
});

test('operators take vectors and matrices, and give undef for what makes no sense', () => {
  check({
    '[1,2]+[3,4,5]': '[4, 6]',
    '[1,2]*[3,4]': '11',
    '[[1,2],[3,4]]*[1,1]': '[3, 7]',
    '"a"<"b"': 'true',
    '[1,2]==[1,2]': 'true',
    '7%-4': '3',
    '5&3': '1',
    '"abc"[1]': '"b"',
    '[1,2,3].z': '3',
    '[1][5]': 'undef',
  });
  assert.match(logOf('a = 1 + "b"; echo(a);')[0], /^WARNING: undefined operation \(number \+ string\) in file m\.scad, line 1$/);
});

test('list comprehensions', () => {
  check({
    '[for(i=[0:2:6]) if(i!=2) i]': '[0, 4, 6]',
    '[for(i=[1,2], j=[10,20]) i+j]': '[11, 21, 12, 22]',
    '[for(i=0, s=1; i<4; i=i+1, s=s*2) s]': '[1, 2, 4, 8]',
    '[each [1,2], let(a=3) a, for(c="ab") c]': '[1, 2, 3, "a", "b"]',
  });
});

test('functions are values, and remember where they were made', () => {
  assert.deepEqual(logOf('add = function(a) function(b) a+b; echo(add(2)(3)); echo(function(x=1) x*2);'), ['5', 'function(x = 1) (x * 2)']);
});

test('deep recursion in tail position does not end', () => {
  assert.deepEqual(logOf('function sum(n, s=0) = n == 0 ? s : sum(n-1, s+n); echo(sum(100000));'), ['5.00005e+9']);
});

test('endless recursion is an error with a trace', () => {
  const [first, second] = run('function f(n) = 1 + f(n); echo(f(1));').log;
  assert.equal(first.severity, 'error');
  assert.match(first.text, /^ERROR: Recursion detected calling function 'f'/);
  assert.match(second.text, /^TRACE: called by 'f'/);
});

test('a variable has its last value in all of its scope', () => {
  const log = logOf('echo(a); a = 1;\na = 2;\nmodule m() { echo(a); a = 3; echo(a); } m();');
  assert.deepEqual(log, ['WARNING: "a" was assigned on line 1 but was overwritten in file m.scad, line 2', '2', '3', '3']);
});

test('variables with $ follow the call, others the source', () => {
  const source = 'a = 1; $b = 1; module show() echo(a, $b); module m() { a = 2; $b = 2; show(); } m(); show($b=3); show();';
  assert.deepEqual(logOf(source), ['1, 2', '1, 3', '1, 1']);
});

test('children are evaluated where they were written', () => {
  assert.deepEqual(logOf('module m() { a = 2; echo($children); children(1); } a = 1; m() { echo("no"); echo(a); }'), ['2', '1']);
});

test('the values from the parameter panel take the place of those in the main file', () => {
  const source = 'a = 1; b = a * 2; s = "x"; v = [1, 2]; echo(a, b, s, v);';
  assert.deepEqual(logOf(source, { parameters: { a: 5, s: 'q"\\', v: [3, 4] } }), ['5, 10, "q"\\", [3, 4]']);
});

test('the preview and the final model can differ', () => {
  assert.deepEqual(logOf('echo($preview);'), ['true']);
  assert.deepEqual(logOf('echo($preview);', { preview: false }), ['false']);
});

test('files are found next to the one that names them, and then in the libraries', () => {
  const files = {
    '/project/a.scad': 'x = 1; module m() echo("a", x); echo("not run");',
    [`${LIBRARY}/lib/b.scad`]: 'include <c.scad>\ny = 2;',
    [`${LIBRARY}/lib/c.scad`]: 'z = 3;',
  };
  const log = logOf('use <a.scad>\ninclude <lib/b.scad>\ninclude <none.scad>\nm(); echo(x, y, z);', { files });
  assert.deepEqual(log, [
    "WARNING: Can't find include file 'none.scad'. in file m.scad, line 3",
    '"a", 1',
    'WARNING: Ignoring unknown variable "x" in file m.scad, line 4',
    'undef, 2, 3',
  ]);
});

test('a changed file is read again', () => {
  const source = 'include <a.scad>\necho(x);';
  const withA = (content) => logOf(source, { files: { '/project/a.scad': content } });
  assert.deepEqual(withA('x = 1;'), ['1']);
  assert.deepEqual(withA('x = 2;'), ['2']);
  assert.deepEqual(withA('x = 2;'), ['2']);
});

test('files to import are reported, whether they are there or not', () => {
  const { dataFiles } = run('import("a.stl"); surface("sub/../b.png"); import("../../outside.stl");');
  assert.deepEqual(dataFiles, ['/project/a.stl', '/project/b.png']);
});

test('a mistake in the syntax keeps the model from running', () => {
  const { nodes, log } = run('echo("no");\ncube(1');
  assert.equal(nodes, undefined);
  assert.deepEqual(log.map(({ severity, location }) => [severity, location.file, location.line]), [['error', MAIN, 2]]);
});

test('a failed assert keeps what there was until then, and says how it got there', () => {
  const { log } = run('module m(a) {\n  assert(a > 1, "too small");\n}\ncube(1);\nm(1);\necho("no");');
  assert.deepEqual(
    log.map(({ text, location }) => [text, location.line]),
    [
      ['ERROR: Assertion \'(a > 1)\' failed: "too small" in file m.scad, line 2', 2],
      ["TRACE: called by 'assert' in file m.scad, line 2", 2],
      ["TRACE: call of 'm(a = 1)' in file m.scad, line 1", 1],
      ["TRACE: called by 'm' in file m.scad, line 5", 5],
    ],
  );
});

test('the model is written as CSG', () => {
  assert.deepEqual(csgOf('translate([1,0,0]) { cube(2); #sphere(1, $fn=6); } *cube(9); if (false) cube(1);'), [
    'multmatrix([[1, 0, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]) {',
    'cube(size = [2, 2, 2], center = false);',
    '#sphere($fn = 6, $fa = 12, $fs = 2, r = 1);',
    '}',
  ]);
  assert.deepEqual(csgOf('cube(1); !square(2);'), ['square(size = [2, 2], center = false);']);
});

test('marked parts are found at any depth', () => {
  assert.equal(hasMarks(run('union() { cube(1); %cube(2); }').nodes), true);
  assert.equal(hasMarks(run('union() { cube(5 % 3); }').nodes), false);
});

test('random numbers with a seed are always the same', () => {
  check({ 'rands(0,1,3,42)==rands(0,1,3,42)': 'true', 'len(rands(0,1,3))': '3' });
});

test('files that are no fonts are named', () => {
  const files = { '/project/bad.ttf': new Uint8Array([1, 2, 3]) };
  assert.deepEqual(logOf('use <bad.ttf>\necho(1);', { files }), ["WARNING: Can't register font 'bad.ttf' in file m.scad, line 1", '1']);
});

test('text() finds out its script and direction', () => {
  const options = (args) => /direction = ("\w+").*?(?:script = ("\w+"))?, halign/.exec(csgOf(`text(${args});`).join(''))?.slice(1).join(' ');
  assert.equal(options('"abc"'), '"ltr" "Latn"');
  assert.equal(options('"אבג"'), '"rtl" "Hebr"');
  assert.equal(options('"abc אבג"'), '"ltr" ');
  assert.equal(options('"abc", script="arabic"'), '"rtl" "Arab"');
  assert.equal(options('"abc", direction="TTB"'), '"ttb" "Latn"');
});
