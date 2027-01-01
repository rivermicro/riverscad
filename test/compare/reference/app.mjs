// What a preview would get from OpenSCAD's engine, in the form of src/engine/protocol.ts. This
// is how the extension worked before it had an engine of its own.

import { locate } from '../../../src/engine/paths.ts';
import { write3mf } from '../../../src/export/threemf.ts';
import { runOnce } from '../openscad.mjs';
import { escapeText, useFonts } from './csg.ts';
import { placeImports } from './log.ts';
import { extractMarkedParts, usesModifiers } from './modifiers.ts';
import { clearDefaultColors, parseOff } from './off.ts';

// Thickness given to 2D models so that they can be shown in the 3D view.
const SLAB = 0.01;
const PART = '/part.scad';

async function evaluate(project, format, preview = false) {
  const { main, files, libraries } = project;
  // `-D` would be too late: the engine adds those assignments after the file's own,
  // so a top-level `$fn = $preview ? 8 : 64` would not see it. Staying on the first
  // line keeps line numbers right. Without this, `$preview` is false.
  const sources = preview ? { ...files, [main]: `$preview = true; ${files[main]}` } : files;
  const dataFiles = new Set();
  const onLookup = (file) => {
    const found = /\.(?!scad$)\w+$/i.test(file) && locate(file);
    if (found) dataFiles.add(found.path);
  };
  const { log, text, output } = await runOnce(main, Object.entries(sources), libraries, format, onLookup);
  return { text, output, log: placeImports(log, project), dataFiles: [...dataFiles] };
}

const isFlat = ({ log }) => log.some((l) => l.text.includes('is not a 3D object'));
const findError = ({ log }) => log.find((l) => l.severity === 'error');

/** Renders a project's CSG form, or part of it, as a slab if it is two-dimensional. */
async function renderCsg({ files }, csg) {
  // Fonts come last, so that line numbers stay the same.
  const toProgram = (text) => ({ main: PART, files: { ...files, [PART]: `${text}\n${useFonts(Object.keys(files))}` }, libraries: [] });
  let result = await evaluate(toProgram(csg), 'off');
  if (isFlat(result)) result = await evaluate(toProgram(`linear_extrude(height = ${SLAB}) {\n${csg}\n}`), 'off');
  return result.text && clearDefaultColors(parseOff(result.text));
}

const getCsg = async (project, preview) => escapeText((await evaluate(project, 'csg', preview)).text ?? '');

async function getModel(project, preview) {
  const start = performance.now();
  const result = { status: 'ok', flat: false, dataFiles: [], log: [] };
  const answers = { result };
  try {
    const main = await evaluate(project, 'off', preview);
    Object.assign(result, { log: main.log, dataFiles: main.dataFiles, flat: isFlat(main) });
    // The exit code would not tell: a failed assert still exits 0.
    if (findError(main)) {
      result.status = 'error';
    } else {
      const isMarked = preview && Object.values(project.files).some((file) => typeof file === 'string' && usesModifiers(file));
      const csg = (result.flat || isMarked) && (await getCsg(project, preview));
      result.mesh = result.flat ? await renderCsg(project, csg) : main.text && clearDefaultColors(parseOff(main.text));
      if (!result.mesh) result.status = 'empty';
      if (isMarked) {
        const { highlight, background } = extractMarkedParts(csg);
        answers.overlays = {
          highlight: highlight ? await renderCsg(project, highlight) : undefined,
          background: background ? await renderCsg(project, background) : undefined,
        };
      }
    }
  } catch (err) {
    result.status = 'error';
    result.log.push({ severity: 'error', text: `ERROR: The engine failed: ${err.message ?? err}` });
  }
  result.durationMs = performance.now() - start;
  return answers;
}

async function exportModel(project, format) {
  const main = await evaluate(project, { stl: 'binstl', '3mf': 'off' }[format] ?? format);
  const result = { dataFiles: main.dataFiles, warnings: main.log.filter((l) => l.severity === 'warning').map((l) => l.text) };
  const error = findError(main);
  if (error) result.error = error.text;
  else if (main.output?.length) result.data = format === '3mf' ? await write3mf(parseOff(main.text)) : main.output;
  else if (isFlat(main)) result.error = 'The model is 2D. Use SVG or DXF.';
  else if (main.log.some((l) => l.text.includes('is not a 2D object'))) result.error = 'The model is 3D. SVG and DXF are for 2D models.';
  else result.error = 'The model is empty.';
  return result;
}

// The engine evaluates a model to list its parameters, though it reads them from the source
// alone. A failed assert ends that at once. It is on a line of its own because the comments
// around a parameter describe it.
const STOP = '__stop';

async function getParameters({ main, files }) {
  const alone = { main, files: { [main]: `${STOP} = assert(false) 0;\n${files[main]}` }, libraries: [] };
  const { text } = await evaluate(alone, 'param');
  // The list is left out if the model has none.
  return text && (JSON.parse(text).parameters ?? []).filter(({ name }) => name !== STOP);
}

/** Runs a job like the extension's worker, and returns all its answers together. */
export async function runJob(project, { kind, format }) {
  if (kind === 'export') return { exported: await exportModel(project, format) };
  if (kind === 'parameters') return { parameters: await getParameters(project) };
  return getModel(project, kind === 'preview');
}
