// OpenSCAD's engine, for Node.
//
// Every run gets a fresh instance, because it is a command-line program whose main() is not
// safe to call twice.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FONT_FILES } from '../../src/engine/fonts.ts';
import { root } from './corpora.mjs';
import { scriptFile, wasmFile } from './fetch-openscad.mjs';
import { measureMesh, measureSvg } from './measure.mjs';
import { appendLogLine } from './reference/log.ts';
import { parseOff } from './reference/off.ts';

const { default: OpenSCAD } = await import(pathToFileURL(scriptFile));
const wasm = await WebAssembly.compile(fs.readFileSync(wasmFile));

const FONT_DIR = '/fonts';
const FONT_CONFIG = `${FONT_DIR}/fonts.conf`;
const SUBSTITUTES = {
  'Liberation Sans': ['Arial', 'Helvetica', 'sans-serif', 'sans'],
  'Liberation Serif': ['Times New Roman', 'Times', 'serif'],
  'Liberation Mono': ['Courier New', 'Courier', 'monospace', 'mono'],
};
/** Without this, any font that is not available turns into Liberation Mono. */
const FONT_CONFIG_XML = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
<dir>${FONT_DIR}</dir>
${Object.entries(SUBSTITUTES)
  .flatMap(([ours, names]) =>
    names.map((name) => `<alias binding="same"><family>${name}</family><accept><family>${ours}</family></accept></alias>`),
  )
  .join('\n')}
<match target="pattern"><edit name="family" mode="append_last"><string>Liberation Sans</string></edit></match>
</fontconfig>
`;
const fonts = FONT_FILES.map((name) => [name, fs.readFileSync(path.join(root, 'vendor', 'liberation-fonts', name))]);

/** `onLookup` gets the name of every file that the engine looks for. */
export async function runOnce(model, files, libraries, format, onLookup) {
  const log = [];
  const onLine = (text) => appendLogLine(log, text);
  const instance = await OpenSCAD({
    noInitialRun: true,
    preRun: [({ ENV }) => Object.assign(ENV, { OPENSCADPATH: libraries.join(':'), FONTCONFIG_FILE: FONT_CONFIG })],
    print: onLine,
    printErr: onLine,
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(wasm, imports).then(done);
      return {};
    },
  });
  const { FS } = instance;
  FS.mkdirTree(FONT_DIR);
  FS.writeFile(FONT_CONFIG, FONT_CONFIG_XML);
  for (const [name, content] of fonts) FS.writeFile(`${FONT_DIR}/${name}`, content);
  for (const [file, content] of files) {
    FS.mkdirTree(path.posix.dirname(file));
    FS.writeFile(file, content);
  }
  if (onLookup) {
    const { stat } = FS;
    FS.stat = (file, ...rest) => {
      onLookup(file);
      return stat.call(FS, file, ...rest);
    };
  }
  const start = performance.now();
  const target = `/output.${format}`;
  instance.callMain([model, '--backend=manifold', `--export-format=${format}`, '-o', target]);
  const ms = performance.now() - start;
  const output = FS.analyzePath(target).exists ? FS.readFile(target) : undefined;
  return { log, ms, output, text: output && new TextDecoder().decode(output) };
}

/** Engines for comparison take a model and its files, and return this. */
export async function evaluate(model, { files, libraries }) {
  const csg = await runOnce(model, files, libraries, 'csg');
  // Many tests only compute something. Their tree has nothing but empty groups.
  const hasShapes = csg.text && /^\s*(?!group\(\);)\S.*;$/m.test(csg.text);
  let whole = hasShapes ? await runOnce(model, files, libraries, 'off') : { ...csg, text: undefined };
  let shape;
  if (whole.log.some((line) => line.text.includes('is not a 3D object'))) {
    whole = await runOnce(model, files, libraries, 'svg');
    shape = whole.text && measureSvg(whole.text);
  } else {
    shape = whole.text && measureMesh(parseOff(whole.text));
  }
  return {
    log: whole.log.filter((line) => line.severity !== 'info').map((line) => line.text),
    csg: csg.text,
    shape,
    ms: { language: Math.round(csg.ms), total: Math.round(whole.ms) },
  };
}
