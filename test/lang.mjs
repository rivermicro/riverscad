// The expected results are what OpenSCAD's engine does, unless stated otherwise.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { link, parseFile } from '../src/lang/program.ts';
import { printNumber } from '../src/lang/print.ts';
import { printTree, withoutLayout } from './compare/print-tree.mjs';

const value = (source) => {
  const { statements, problems } = parseFile('/m.scad', `a=${source};`);
  return problems.length ? 'rejected' : printTree(statements).slice(2, -1);
};
const check = (cases) => {
  for (const [source, expected] of Object.entries(cases)) assert.equal(value(source), withoutLayout(expected), source);
};
/** Each problem as the marked source and the message. */
const problemsOf = (source) =>
  parseFile('/m.scad', source).problems.map(({ message, file, start, end }) => `${file.position(start).line + 1}: ${source.slice(start, end)} -> ${message}`);

test('operators bind as in OpenSCAD', () => {
  check({
    '-b^2': '-(b ^ 2)',
    '2^-3^c': '(2 ^ -(3 ^ c))',
    '2^3^2': '(2 ^ (3 ^ 2))',
    'b-c-d': '((b - c) - d)',
    'b||c&&d==e<f|g&h<<i+j*k': '(b || (c && (d == (e < (f | (g & (h << (i + (j * k)))))))))',
    'b?c:d?e:f': '(b ? c : (d ? e : f))',
    '-b.x': '-b.x',
    '!b==c': '(!b == c)',
    'f(1)(2)[3].y': '(f(1))(2)[3].y',
    '- -1': '1',
    '+b': 'b',
  });
});

test('function, let, assert and echo take all that follows, and need parentheses inside operators', () => {
  check({
    'function(x) x+1': 'function(x) (x + 1)',
    'let(x=1) x ? 1 : 2': 'let(x = 1) (x ? 1 : 2)',
    'echo(1)+1': 'echo(1) 1',
    'assert(b)': 'assert(b)',
    '1+let(x=1) x': 'rejected',
    '1+(let(x=1) x)': '(1 + let(x = 1) x)',
    'echo(b).x': 'rejected',
  });
});

test('lists, ranges and list comprehensions', () => {
  check({
    '[]': '[]',
    '[1,2,]': '[1, 2]',
    '[,]': 'rejected',
    '[1:2:3]': '[1 : 2 : 3]',
    '[1:2,3]': 'rejected',
    '[for(i=b) if(i) i else each c]': '[for(i = b) (if(i) (i) else (each (c)))]',
    '[for(i=0;i<3;i=i+1) i]': '[for(i = 0;(i < 3);i = (i + 1)) i]',
    '[for(;b;) 1]': '[for(;b;) 1]',
    '[for(;;) 1]': 'rejected',
    '[let(x=1) x, 2]': '[let(x = 1) x, 2]',
    '[let(x=1) each x]': '[let(x = 1) (each (x))]',
    '[(let(x=1)(let(y=2) each b))]': '[let(x = 1) (let(y = 2) (each (b)))]',
    '[(let(x=1) x)+1]': '[(let(x = 1) x + 1)]',
    '[((for(i=b) i))]': 'rejected',
    'each b': 'rejected',
  });
});

test('numbers, names and strings', () => {
  check({
    '0x1F': '31',
    '.5e1': '5',
    '5.': '5',
    '1.5x': 'rejected',
    '1e400': 'rejected',
    '$b': '$b',
    'b$': 'rejected',
    '2d': '2d',
    '"\\x41\\u00e9\\U01F600\\q\\0"': '"Aé😀q0"',
    '"\\x00"': '" "',
    '"l1\nl2"': '"l1l2"',
  });
  const { warnings } = parseFile('/m.scad', 'a=2d;\nb="\\q";c=0xFFFFFFFFFFFFFFFFFF;d=9007199254740993;');
  assert.deepEqual(
    warnings.map(({ message, file, start }) => `${file.position(start).line + 1}: ${message}`),
    [
      '1: Variable names starting with digits ("2d") will be removed in future releases.',
      '2: Undefined escape sequence',
      '2: Hexadecimal constant "0xFFFFFFFFFFFFFFFFFF" too large',
      '2: Integer "9007199254740993" cannot be represented precisely',
    ],
  );
});

test('statements', () => {
  const tree = (source) => {
    const { statements, problems } = parseFile('/m.scad', source);
    return problems.length ? 'rejected' : printTree(statements);
  };
  const cases = {
    'if(a) if(b) c(); else d();': 'if(a) if(b) c(); else d();',
    'm() {a=1; {n();};}': 'm() { a = 1; n(); }',
    'm() {module n(){}}': 'rejected',
    'module m() {module n(){} function f()=1; {a=1;}}': 'module m() { function f() = 1; module n() { } a = 1; }',
    'module m() a=1;': 'module m() { a = 1; }',
    'module m()': 'module m() { }',
    'm() a=1;': 'rejected',
    '#a=1;': 'rejected',
    '*m(); n();': 'n();',
    'each(1); for(i=[1:2],) m();': 'each(1); for(i = [1 : 2]) m();',
    'for=1;': 'rejected',
    'm()': 'rejected',
    'use=1; include=use;': 'use = 1; include = use;',
    '/* /* */ a=1; // b=2;': 'a = 1;',
  };
  for (const [source, expected] of Object.entries(cases)) assert.equal(tree(source), withoutLayout(expected), source);
  assert.deepEqual(parseFile('/m.scad', '!#m(); %if(a) *n();').statements.map((s) => s.modifiers), ['!#', '%']);
});

test('nodes know where they come from', () => {
  const source = 'module m(a, b = (1 + 2) * 3) {\n  cube([a, b]);\n}';
  const [module] = parseFile('/m.scad', source).statements;
  const text = ({ start, end }) => source.slice(start, end);
  assert.equal(text(module), source);
  assert.equal(source.slice(module.nameStart, module.nameStart + 1), 'm');
  assert.equal(text(module.params[1]), 'b = (1 + 2) * 3');
  assert.equal(text(module.params[1].value), '(1 + 2) * 3');
  assert.equal(text(module.body[0]), 'cube([a, b]);');
  assert.equal(text(module.body[0].args[0].value.items[1]), 'b');
  assert.deepEqual(module.file.position(module.body[0].start), { line: 1, column: 2 });
});

test('included files take their place, also in the middle of a statement', () => {
  const linked = (main, files) => {
    const resolve = (name, from) => {
      const path = new URL(name, `file://${from}`).pathname;
      return path in files ? parseFile(path, files[path]) : undefined;
    };
    const { statements, problems } = link(parseFile('/m.scad', main), resolve);
    return problems.length ? problems.map(({ file, foundAt }) => `${file.path}:${file.position(foundAt).line + 1}`).join() : printTree(statements);
  };
  const cases = [
    ['include <x>\na=2;', { '/x': 'b=1;' }, 'b = 1; a = 2;'],
    ['include <x>\na=2;', {}, 'a = 2;'],
    ['include <d/x>', { '/d/x': 'include <y>', '/d/y': 'b=1;' }, 'b = 1;'],
    ['include <d/x>', { '/d/x': 'include <y>', '/y': 'b=1;' }, ''],
    ['include <x>;', { '/x': 'a=1' }, 'a = 1;'],
    // OpenSCAD reports the 2, but it is the other file that lacks something.
    ['include <x>2;', { '/x': 'a=1' }, '/x:1'],
    ['a=[include <x>];', { '/x': '1,2,\n3' }, 'a = [1, 2, 3];'],
    ['include <x>}', { '/x': 'module m(){' }, 'module m() { }'],
    ['include <x>\na=1;', { '/x': 'module m()' }, 'module m() { a = 1; }'],
    ['include <x>else b();', { '/x': 'if(a) c();' }, 'if(a) c(); else b();'],
    ['include <x>b();', { '/x': 'if(a) c(); else' }, 'if(a) c(); else b();'],
    ['module m() {include <x>}', { '/x': 'a=1;' }, 'module m() { a = 1; }'],
    ['include <x>\na=1;', { '/x': '\n\nfoo)' }, '/x:3'],
    ['include <x>\na=1;', { '/x': '/* x' }, '/x:1'],
    ['include <x>\na=2;', { '/x': 'include <y>\nb=1;', '/y': 'include <x>\nc=1;' }, 'c = 1; b = 1; a = 2;'],
    // Not as in OpenSCAD, where the comment goes on after the include.
    ['include <x>a=1;', { '/x': '// c' }, 'a = 1;'],
  ];
  for (const [main, files, expected] of cases) assert.equal(linked(main, files), withoutLayout(expected), main);
});

test('a mistake is shown where it can be fixed', () => {
  const cases = {
    'a=1\nb=2;': ['1: 1 -> Expected ; after this'],
    'cube(1)\na=2;': ['1: ) -> Expected ; after this'],
    'cube(1)': ['1: ) -> Expected ; after this'],
    'cube([1,2);': ['1: ) -> Expected , or ], but found )'],
    'cube([1,2,3);\nsphere(2);': ['1: ) -> Expected , or ], but found )'],
    'cube(size=[1,2]\nsphere(2);': ['1: ( -> This ( is never closed'],
    'a=4 /\nb=3;': ['1: / -> Expected a value after this'],
    'a=(1+;': ['1: ; -> Expected a value, but found ;'],
    'module m() {\n  cube(1);\n': ['1: { -> This { is never closed'],
    'cube(1);\n}\nsphere(1);': ['2: } -> This "}" closes nothing'],
    'a=1; /* b': ['1: /* -> This comment is never closed'],
    'module m() { /* b': ['1: /* -> This comment is never closed'],
    'echo("a);\necho("b");': ['1: "a); -> This string has no " at the end of its line'],
    'a=1+let(b=1) b;': ['1: let -> Put ( ) around this let and what follows it'],
    'a=for(i=b) i;': ['1: for -> "for" can only be used directly in a list, or as a statement'],
    'm() {function f()=1;}': ["1: function -> A function can't be defined here, only at the top level or directly in a module"],
    'a=é;': [`1: é -> The character "é" can't be used here`],
    'a b=1;': ['1: b -> Expected ( or =, but found b'],
  };
  for (const [source, expected] of Object.entries(cases)) assert.deepEqual(problemsOf(source), expected, source);
});

test('parsing goes on after a mistake', () => {
  const source = 'a = [1 2];\nmodule m() {\n  cube(1, );\n  sphere(,);\n  cube(2);\n}\nb = 3 +;\nc = 4;';
  assert.deepEqual(problemsOf(source), [
    '1: 2 -> Expected , or ], but found 2',
    '4: , -> Expected a value, but found ,',
    '7: ; -> Expected a value, but found ;',
  ]);
  const { statements } = parseFile('/m.scad', source);
  assert.deepEqual(statements.map((s) => s.name), ['m', 'c']);
  assert.equal(statements[0].body.length, 2);
  assert.match(problemsOf(`a=${'('.repeat(1e5)}1;`)[0], /nested too deeply/);
});

test('numbers are printed as OpenSCAD does', () => {
  const cases = { 0: 0, 123456789: '1.23457e+8', 0.000001: '1e-6', 0.00001: '0.00001', 100000: '100000', 1e6: '1e+6', 0.1: '0.1', '-2.50': '-2.5', 1200: '1200' };
  for (const [number, expected] of Object.entries(cases)) assert.equal(printNumber(Number(number)), String(expected));
});
