// Go to Definition, suggestions and parameter hints. "|" marks the cursor in the code.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtins } from '../src/hints/builtins.ts';
import { describe, findComment, findCompletions, findDefinition, findSignature, nameAt } from '../src/hints/hints.ts';
import { globalNames, isBuiltin, namesAround } from '../src/hints/names.ts';
import { readOutline } from '../src/hints/outline.ts';
import { namedFunctions } from '../src/lang/drawings.ts';
import { functions } from '../src/lang/functions.ts';
import { modules } from '../src/lang/modules.ts';
import { SourceFile } from '../src/lang/source.ts';

const MAIN = '/m.scad';

function open(marked, others = {}) {
  const offset = marked.indexOf('|');
  const file = new SourceFile(MAIN, marked.replace('|', ''));
  const texts = { ...others, [MAIN]: file.text };
  const outlines = Object.fromEntries(Object.entries(texts).map(([path, text]) => [path, readOutline(new SourceFile(path, text))]));
  const files = { get: (path) => outlines[path], resolve: (name) => (`/${name}` in texts ? `/${name}` : undefined) };
  return { file, offset, files, findNames: () => [globalNames(MAIN, files)] };
}

/** The line of the definition, counted from 1, after the file if that is another one. */
function definition(marked, others) {
  const { file, offset, findNames } = open(marked, others);
  const found = findDefinition(readOutline(file), offset, findNames);
  if (!found || 'path' in found) return found?.path;
  if (isBuiltin(found)) return undefined;
  const line = found.file.position(found.start).line + 1;
  return found.file.path === MAIN ? line : `${found.file.path}:${line}`;
}

const complete = (marked, others) => {
  const { file, offset, findNames } = open(marked, others);
  return findCompletions(file, offset, findNames).sort((a, b) => a.rank - b.rank);
};
const names = (marked, others) => complete(marked, others).map(({ name }) => name);
/** The names that are not part of the language. */
const ownNames = (marked, others) => complete(marked, others).filter(({ rank }) => rank !== 3).map(({ name }) => name).sort().join(' ');

function signature(marked, others) {
  const { file, offset, findNames } = open(marked, others);
  const found = findSignature(file, offset, findNames);
  return found && `${describe(found.definition)} ${found.active === undefined ? '-' : found.definition.params[found.active].text}`;
}

test('the definition of a variable is the closest one that is visible', () => {
  assert.equal(definition('a = 1;\nb = |a;'), 1);
  assert.equal(definition('a = 1;\nmodule m(a) {\ncube(a|);\n}'), 2);
  assert.equal(definition('a = 1;\nmodule m() {\ncube(a|);\na = 3;\n}'), 4);
  assert.equal(definition('a = 1;\nmodule m() { a = 3; }\ncube(a|);'), 1);
  assert.equal(definition('a = 1;\nb = let(\na = a| + 1) a;'), 1);
  assert.equal(definition('a = 1;\nb = let(\na = a + 1) a|;'), 3);
  assert.equal(definition('a = 1;\nb = [let(\na = 2) a,\na|];'), 1);
  assert.equal(definition('a = 1;\nb = [for (\na = [1:2]) if (a > 1) a| else 0];'), 3);
  assert.equal(definition('b = [for (\ni = 0;\ni < 5;\ni = i + 1) i|];'), 2);
  assert.equal(definition('a = 1;\nb = true ? let(\na = 2) a : a|;'), 1);
  assert.equal(definition('a = 1;\nb = true ? let(\na = 2) a| : a;'), 3);
  assert.equal(definition('for (\ni = [1:2]) translate([i|, 0]) cube();'), 2);
  assert.equal(definition('i = 1;\nfor (\ni = [1:2]) cube();\ncube(i|);'), 1);
  assert.equal(definition('a = 1;\nfunction f(\na,\nb = a|) = a;'), 1);
  assert.equal(definition('a = 1;\nfunction f(\na,\nb = a) = a|;'), 3);
  assert.equal(definition('a = 1;\nf = function (\na) a|;'), 3);
  assert.equal(definition('a = 1;\nf = function (\na) g(1)(b = a)(a|);'), 3);
  // The last one counts.
  assert.equal(definition('a = 1;\na = 2;\nb = a|;'), 2);
  // Braces after a module have names of their own, and others do not.
  assert.equal(definition('a = 1;\nunion() {\na = 2;\n}\nb = a|;'), 1);
  assert.equal(definition('a = 1;\n{\na = 2;\n}\nb = a|;'), 3);
  assert.equal(definition('a = 1;\nb = v.a|;'), undefined);
  assert.equal(definition('b = |c;'), undefined);
});

test('functions, modules and variables with the same name are told apart', () => {
  const same = 'x = 1;\nfunction x() = 2;\nmodule x() cube();\n';
  assert.equal(definition(`${same}a = x|;`), 1);
  assert.equal(definition(`${same}a = x|();`), 2);
  assert.equal(definition(`${same}x|();`), 3);
  assert.equal(definition(`${same}translate([1, 2, 3]) x|();`), 3);
  assert.equal(definition(`${same}if (true) x|(); else x();`), 3);
  assert.equal(definition('x = function (a) a;\nb = x|(1);'), 1);
  assert.equal(definition('function x() = 1;\nmodule m(x) {\na = x|();\n}'), 1);
  assert.equal(definition('|cube(1);'), undefined);
});

test('a named argument leads to the parameter', () => {
  assert.equal(definition('module m(\nsize) cube(size);\nsize = 1;\nm(size| = 2);'), 2);
  assert.equal(definition('module m(\nsize) cube(size);\nsize = 1;\nm(size = size|);'), 3);
  assert.equal(definition('$fn = 1;\nmodule m() cube();\nm($fn| = 2);'), 1);
});

test('definitions are found in other files', () => {
  const others = {
    '/a.scad': 'include <b.scad>\nin_a = 1;\nfunction f() = 1;',
    '/b.scad': '\nin_b = 1;\nmodule m() cube();',
    '/c.scad': 'include <b.scad>\nx = 1;\nfunction f() = 2;\nuse <d.scad>',
    '/d.scad': 'module deep() cube();',
  };
  assert.equal(definition('include <a.scad>\nx = in_b|;', others), '/b.scad:2');
  assert.equal(definition('include <a.scad>\nm|();', others), '/b.scad:3');
  assert.equal(definition('use <c.scad>\nm|();', others), '/b.scad:3');
  assert.equal(definition('use <c.scad>\ny = x|;', others), undefined);
  assert.equal(definition('use <c.scad>\ndeep|();', others), undefined);
  assert.equal(definition('include <c.scad>\ndeep|();', others), '/d.scad:1');
  assert.equal(definition('use <c.scad>\ninclude <a.scad>\ny = f|();', others), '/a.scad:3');
  assert.equal(definition('include <a.scad>\nin_a = 2;\ny = in_a|;', others), 2);
  assert.equal(definition('in_a = 2;\ninclude <a.scad>\ny = in_a|;', others), '/a.scad:2');
  assert.equal(definition('include <a.s|cad>', others), 'a.scad');
  // Files that include each other do no harm.
  assert.equal(definition('include <a.scad>\nx = y|;', { '/a.scad': 'include <m.scad>\ny = 1;' }), '/a.scad:2');
});

test('a part of a library knows the names of the others', () => {
  const others = { '/lib.scad': 'include <one.scad>\ninclude <two.scad>', '/one.scad': 'a = 1;', '/two.scad': 'b = a;' };
  const { files } = open('use <lib.scad>|', others);
  assert.equal(namesAround('/two.scad', MAIN, files).variable.get('a').file.path, '/one.scad');
  assert.equal(namesAround('/other.scad', MAIN, files), undefined);
});

test('suggestions are what fits at the cursor', () => {
  const code = 'width = 1;\nfunction half(x) = x / 2;\nmodule box(size, center) { inner = 1; cube(size); }\n';
  assert.equal(ownNames(`${code}|`), 'box');
  assert.equal(ownNames(`${code}bo|`), 'box');
  assert.equal(ownNames(`${code}translate([1, 2, 3]) |`), 'box');
  assert.equal(ownNames(`${code}a = |;`), 'a half width');
  assert.equal(ownNames(`${code}a = 1 + wi|`), 'a half width');
  assert.equal(ownNames(`${code}box(|)`), 'center half size width');
  assert.equal(ownNames(`${code}box(1, ce|)`), 'center half size width');
  assert.equal(ownNames(`${code}box(size = 1, |)`), 'center half width');
  assert.equal(ownNames(`${code}box(ce| = 1)`), 'center size');
  assert.equal(ownNames(`${code}box([|])`), 'half width');
  assert.equal(ownNames(`module m(size) { inner = 1; cube(|`), 'center inner size');
  assert.equal(ownNames(`a = [for (i = [1:3]) |]`), 'a i');
  for (const nothing of ['// a|', '/* a| */', 'a = "b|";', 'a = v.|', 'a = 1|', 'a = 1.|', 'module a|', 'module m(a|', 'let (a|', 'use <a|']) {
    assert.deepEqual(names(nothing), [], nothing);
  }
});

test('a suggestion replaces the whole name, with its $', () => {
  const replaced = (marked) => {
    const offset = marked.indexOf('|');
    const text = marked.replace('|', '');
    const { start, end } = nameAt(text, offset);
    return text.slice(start, end);
  };
  assert.equal(replaced('a = $|;'), '$');
  assert.equal(replaced('a=$f|n+1'), '$fn');
  assert.equal(replaced('a = wi|dth;'), 'width');
  assert.equal(replaced('a = |;'), '');
});

test('suggestions include the language itself', () => {
  const statements = names('|');
  for (const name of ['cube', 'translate', 'for', 'module', 'include', '$fn']) assert.ok(statements.includes(name), name);
  for (const name of ['sin', 'PI', 'true']) assert.ok(!statements.includes(name), name);
  const values = names('a = |');
  for (const name of ['sin', 'PI', 'true', '$preview', 'let']) assert.ok(values.includes(name), name);
  for (const name of ['cube', 'module']) assert.ok(!values.includes(name), name);
  assert.deepEqual(names('cube(|)').slice(0, 2), ['size', 'center']);
});

test('parameter hints follow the cursor', () => {
  const code = 'module m(a, b = [1, 2], c) cube();\nfunction f(x) = x;\n';
  const m = 'm(a, b = [1, 2], c)';
  assert.equal(signature(`${code}m(|)`), `${m} a`);
  assert.equal(signature(`${code}m(|`), `${m} a`);
  assert.equal(signature(`${code}m(1, |)`), `${m} b = [1, 2]`);
  assert.equal(signature(`${code}m(1, [2, |3], 4)`), `${m} b = [1, 2]`);
  assert.equal(signature(`${code}m(1, 2, 3|)`), `${m} c`);
  assert.equal(signature(`${code}m(1, 2, 3, |)`), `${m} -`);
  assert.equal(signature(`${code}m(c = |)`), `${m} c`);
  assert.equal(signature(`${code}m(a = 1, |)`), `${m} b = [1, 2]`);
  assert.equal(signature(`${code}m(f(|))`), 'f(x) x');
  assert.equal(signature(`${code}m(f(1)|)`), `${m} a`);
  assert.equal(signature(`${code}m("a|")`), `${m} a`);
  assert.equal(signature(`${code}m(1); |`), undefined);
  assert.equal(signature(`${code}m(1 // |\n)`), undefined);
  assert.equal(signature('g = function (x, y) x;\na = g(1, |);'), 'g(x, y) y');
  assert.equal(signature('cube(|)'), 'cube(size = 1, center = false) size = 1');
});

test('unfinished code does not hide what is around it', () => {
  assert.equal(definition('module m(a) {\ntranslate([\ncube(a|);\n}\n'), 1);
  assert.equal(ownNames('module m(a) {\n  cube(a\n}\nmodule n(b) {\n  cube(|'), 'b center size');
  assert.equal(ownNames('a = 5\nb = 6;\nc = |'), 'a b c');
  assert.equal(definition('a = (1 + ;\nmodule m() cube();\nm|();'), 2);
  assert.equal(definition('}}) ;\na = 1;\nb = a|;'), 2);
  for (const source of ['(', '[', '{', 'module', 'function f', 'for (', 'let (a =', 'a = b ?', 'if (', 'else', '= 1', 'm(a, , b)', ') ) )', ''.padEnd(20000, '(')]) {
    readOutline(new SourceFile(MAIN, source));
  }
});

test('the comment above a definition describes it', () => {
  const comment = (source, name = 'm') => {
    const { definitions } = readOutline(new SourceFile(MAIN, source)).root;
    return findComment(definitions.findLast((item) => item.name === name), definitions);
  };
  assert.equal(comment('// One\n//   two\nmodule m();'), 'One\n  two');
  assert.equal(comment('/* One\n * two */\nm = 1;'), 'One\ntwo');
  assert.equal(comment('/* [Group] */\nm = 1;'), undefined);
  assert.equal(comment('// Else\n\nm = 1;'), undefined);
  assert.equal(comment('// Else\na = 1; m = 1;'), undefined);
  assert.equal(comment('//////\n// Module: m()\n// Synopsis: Makes it.\n// Usage:\nfunction m() = 1;\nmodule m() cube();'), 'Makes it.');
});

test('the built-in names are those that our engine has, with their parameters in the same order', () => {
  const find = (kind) => new Map(builtins.filter((item) => item.kind === kind).map((item) => [item.name, item.params.map(({ definition }) => definition.name)]));
  const [ownModules, ownFunctions] = [find('module'), find('function')];
  for (const [name, { params }] of modules) {
    const shown = ownModules.get(name);
    assert.ok(shown, name);
    assert.deepEqual(shown, params.filter((param) => shown.includes(param)), name);
  }
  for (const name of functions.keys()) assert.ok(ownFunctions.has(name), name);
  for (const [name, { params }] of namedFunctions) {
    const shown = ownFunctions.get(name);
    assert.deepEqual(shown, params.map((param) => param.name).filter((param) => shown.includes(param)), name);
  }
  const extra = new Set([...modules.keys(), ...functions.keys(), ...namedFunctions.keys(), 'children', 'for', 'intersection_for', 'let', 'echo', 'assert']);
  for (const name of [...ownModules.keys(), ...ownFunctions.keys()]) assert.ok(extra.has(name), name);
  for (const definition of builtins) assert.ok(findComment(definition), definition.name);
});
