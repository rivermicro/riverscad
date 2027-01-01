// The expected sizes are what OpenSCAD's engine gives.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { FontLibrary, isFont } from '../src/text/fonts.ts';
import { drawText } from '../src/text/layout.ts';
import { readPattern } from '../src/text/pattern.ts';
import { guessScript, readDirection, readScript } from '../src/text/tags.ts';

const FOLDER = new URL('../vendor/liberation-fonts/', import.meta.url);
const files = Object.fromEntries(fs.readdirSync(FOLDER).filter((name) => name.endsWith('.ttf')).map((name) => [name, new Uint8Array(fs.readFileSync(new URL(name, FOLDER)))])); // prettier-ignore
const library = new FontLibrary(files);
const USUAL = { size: 10, spacing: 1, font: '', direction: 'ltr', language: 'en', script: 'Latn', halign: 'default', valign: 'default' };

/** The box around a text, its number of outlines, and its warnings. */
function draw(text, options = {}, smoothness = {}, fonts = library) {
  const warnings = [];
  const { outlines, rule } = drawText({ ...USUAL, ...options, text }, { fn: 0, fa: 12, fs: 2, ...smoothness }, fonts, (message) => warnings.push(message));
  assert.equal(rule, 'nonzero');
  const points = outlines.flat();
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const box = points.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : undefined;
  return { box, count: outlines.length, points: points.length, warnings };
}

function checkBox(text, options, expected) {
  const { box, warnings } = draw(text, options);
  assert.deepEqual(warnings, []);
  expected.forEach((value, i) => assert.ok(Math.abs(box[i] - value) < 2e-3, `${text} ${JSON.stringify(options)}: ${box} is not ${expected}`));
}

/** The name of the file that a font comes from. */
function nameOf(pattern, fonts = library, from = files) {
  const font = fonts.find(pattern);
  return font && Object.keys(from).find((name) => font.table('glyf').buffer === from[name].buffer);
}

/** A copy of a font with another name of as many letters. */
function rename(file, from, to) {
  const copy = Buffer.from(file);
  for (const encode of [(text) => Buffer.from(text, 'latin1'), (text) => Buffer.from(text, 'utf16le').swap16()]) {
    for (let at = copy.indexOf(encode(from)); at >= 0; at = copy.indexOf(encode(from), at + 1)) encode(to).copy(copy, at);
  }
  return new Uint8Array(copy);
}

test('sizes and alignment', () => {
  checkBox('Hello, World!', {}, [1.139, -1.777, 77.982, 10.063]);
  checkBox('Ag', { halign: 'center', valign: 'center' }, [-8.467, -6.216, 7.598, 6.22]);
  checkBox('Ag', { halign: 'right', valign: 'top', size: 25 }, [-42.403, -31.093, -2.239, -0.001]);
  checkBox('Ag', { valign: 'bottom', font: 'Times:style=Bold' }, [0.136, 0.001, 16.838, 12.234]);
  checkBox('Ag', { size: -10 }, [-16.093, -9.555, -0.027, 2.882]);
  checkBox('AVA To', { spacing: 1.5 }, [0.027, -0.136, 60.414, 9.555]);
  checkBox('Ag', { direction: 'ttb' }, [-4.605, -24.719, 4.604, -1.737]);
  checkBox('Ag', { direction: 'ttb', halign: 'left', valign: 'center' }, [0.002, -11.685, 9.21, 11.298]);
  checkBox('Ag', { direction: 'btt', valign: 'bottom', halign: 'right' }, [-9.214, 1.743, -0.005, 24.719]);
  checkBox('(a', { direction: 'rtl' }, [0.59, -2.875, 11.488, 10.063]);
  checkBox('x\u0301\u0323', {}, [0.156, -2.109, 6.795, 12.389]);
  checkBox('\u05d0\u05d1 (1)', { direction: 'rtl', script: 'Hebr' }, [0.861, -2.875, 37.685, 10.063]);
  checkBox('\u0416\ufb01\u00c5\ue000', { font: 'Liberation Mono' }, [0, 0, 31.087, 11.067]);
});

test('curves are divided by the size and $fn', () => {
  const pointsOf = (fn, size = 10) => draw('O', { size }, { fn }).points;
  assert.equal(pointsOf(1), pointsOf(8));
  assert.ok(pointsOf(64) > pointsOf(8));
  assert.ok(pointsOf(0, 100) > pointsOf(0, 1));
});

test('texts without anything to see', () => {
  for (const text of ['', ' ', '\u200b']) assert.deepEqual(draw(text, { halign: 'wrong' }), { box: undefined, count: 0, points: 0, warnings: [] });
  assert.equal(draw('a', { size: 0 }).count, 0);
  assert.ok(draw('a\ud800b\n').count > 0);
});

test('wrong options give warnings', () => {
  assert.deepEqual(draw('A', { halign: 'wrong', valign: '' }).warnings, [
    `Unknown value for the halign parameter (use "left", "right" or "center"): 'wrong'`,
    `Unknown value for the valign parameter (use "baseline", "bottom", "top" or "center"): ''`,
  ]);
  assert.deepEqual(draw('A', { direction: 'ttb', valign: 'baseline' }).warnings, [`Don't use valign="baseline" with vertical layouts`]);
  assert.deepEqual(draw('A', { font: ':charset=xxx' }), { box: undefined, count: 0, points: 0, warnings: [`Can't get font :charset=xxx`] });
});

test('fonts are found by their names', () => {
  const expected = {
    '': 'Sans-Regular',
    Nope: 'Sans-Regular',
    'liberation  SANS': 'Sans-Regular',
    Arial: 'Sans-Regular',
    'Times New Roman': 'Serif-Regular',
    'mono:bold': 'Mono-Bold',
    'Liberation Sans:style=Bold Italic': 'Sans-BoldItalic',
    'Liberation Sans:style=BoldItalic': 'Sans-Regular',
    'Liberation Serif:style=italic': 'Serif-Italic',
    'Liberation Serif-12:bold:italic': 'Serif-BoldItalic',
    'Nope, Liberation Mono:style=Nope,Bold': 'Mono-Bold',
    ':weight=200': 'Sans-Bold',
    'Courier:slant=oblique': 'Mono-Italic',
    'Liberation Sans:charset=41-5a 61': 'Sans-Regular',
  };
  for (const [pattern, name] of Object.entries(expected)) assert.equal(nameOf(pattern), `Liberation${name}.ttf`, pattern);
  for (const pattern of ['Arial:Style=Bold', 'Arial:weight=abc', 'Arial:charset=zz', 'Arial:size=x']) assert.equal(library.find(pattern), undefined, pattern);
});

test('fonts of a project', () => {
  const own = rename(files['LiberationSerif-Regular.ttf'], 'Liberation Serif', 'Comic Sans Neue!');
  const withOwn = { ...files, 'own.ttf': own, 'copy.ttf': new Uint8Array(files['LiberationSans-Regular.ttf']), 'junk.ttf': new Uint8Array(900) };
  const fonts = new FontLibrary(withOwn);
  assert.equal(nameOf('comic sans neue!:style=Bold', fonts, withOwn), 'own.ttf');
  assert.equal(nameOf('Nope,Comic Sans Neue!', fonts, withOwn), 'own.ttf');
  assert.equal(nameOf('Liberation Sans', fonts, withOwn), 'LiberationSans-Regular.ttf');
  assert.ok(isFont(own));
  assert.ok(!isFont(withOwn['junk.ttf']));
  assert.ok(!isFont(new Uint8Array()));
});

test('damaged fonts do not stop anything', () => {
  const whole = files['LiberationSans-Regular.ttf'];
  for (let i = 0; i < 60; i++) {
    const damaged = new Uint8Array(i % 3 ? whole : whole.subarray(0, (whole.length * i) / 60));
    for (let at = i * 7; i % 3 && at < damaged.length; at += i * 97 + 1) damaged[at] = (at * 31) & 255;
    for (const direction of ['ltr', 'ttb']) draw('\u00c4 fi A\u0301', { direction }, {}, new FontLibrary({ 'a.ttf': damaged }));
  }
});

test('features of fonts', () => {
  const featuresOf = (text) => readPattern(`Arial:fontfeatures=${text}`).features;
  assert.deepEqual(featuresOf('-liga;+kern'), [{ tag: 'liga', value: 0 }, { tag: 'kern', value: 1 }]); // prettier-ignore
  assert.deepEqual(featuresOf('ss01=2,-kern'), [{ tag: 'ss01', value: 2 }]);
  assert.deepEqual(featuresOf('nothing'), []);
  const widthOf = (font) => draw('AVAV', { font }).box[2];
  assert.ok(widthOf('Arial:fontfeatures=-kern') > widthOf('Arial') + 1);
});

test('scripts and directions', () => {
  assert.equal(guessScript('abc 1'), 'Latn');
  assert.equal(guessScript('12'), undefined);
  assert.equal(guessScript('a\u03b1'), undefined);
  assert.equal(readScript('arabic', 'abc'), 'Arab');
  assert.equal(readScript('', '\u05d0'), 'Hebr');
  assert.equal(readDirection('', 'Hebr'), 'rtl');
  assert.equal(readDirection('Top', 'Hebr'), 'ttb');
  assert.equal(readDirection('wrong', undefined), 'ltr');
});
