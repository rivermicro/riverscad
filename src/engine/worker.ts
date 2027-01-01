// Runs the engine's jobs, one after the other. What it learns from one is kept for the next.

import { buildMarked, buildShapes, hasMarks, listParameters, runLanguage } from './engine';
import type { ExportFormat, StepFaces } from './formats';
import type { Model } from '../geometry/builder';
import type { TreeNode } from '../lang/tree';
import type { EngineResult, ExportResult, LogLine, Mesh, Overlays, Parameter, Project, WorkerRequest, WorkerResponse } from './protocol';
import { writeFlat } from '../export/flat.ts';
import { writeSolid } from '../export/solid.ts';

declare function postMessage(message: WorkerResponse, transfer: Transferable[]): void;

type Setup = Pick<WorkerRequest, 'kernel' | 'fonts'>;

interface Evaluation {
  log: LogLine[];
  dataFiles: string[];
  /** Not there if the model has errors. */
  built?: Model & { nodes: TreeNode[] };
}

const onReading = (reading: string | undefined) => postMessage({ reading }, []);

const explain = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function evaluate({ kernel, fonts }: Setup, project: Project, preview: boolean): Promise<Evaluation> {
  const { log, nodes, dataFiles, report } = runLanguage(project, preview);
  // No use in building a model that is not going to be shown.
  if (!nodes || log.some((l) => l.severity === 'error')) return { log, dataFiles };
  try {
    const built = await buildShapes(kernel, nodes, { files: project.files, fonts, onReading }, report);
    return { log, dataFiles, built: { ...built, nodes } };
  } catch (err) {
    log.push({ severity: 'error', text: `ERROR: The shapes could not be built: ${explain(err)}` });
    return { log, dataFiles };
  }
}

const findError = (log: LogLine[]) => log.find((l) => l.severity === 'error');

/** Also returns the shapes, for the overlays. */
async function getResult(setup: Setup, project: Project, preview: boolean): Promise<{ result: EngineResult; nodes: TreeNode[] }> {
  const start = performance.now();
  const result: EngineResult = { status: 'ok', flat: false, overlaysPending: false, dataFiles: [], log: [], durationMs: 0 };
  let nodes: TreeNode[] = [];
  try {
    const { log, dataFiles, built } = await evaluate(setup, project, preview);
    Object.assign(result, { log, dataFiles });
    // Building can find errors too.
    if (!built || findError(log)) {
      result.status = 'error';
    } else {
      ({ nodes } = built);
      result.flat = built.isFlat;
      result.mesh = built.mesh;
      if (!built.mesh) result.status = 'empty';
      result.overlaysPending = preview && hasMarks(nodes);
    }
  } catch (err) {
    result.status = 'error';
    result.log.push({ severity: 'error', text: `ERROR: The engine failed: ${explain(err)}` });
  }
  result.durationMs = performance.now() - start;
  return { result, nodes };
}

function getOverlays(nodes: TreeNode[]): Overlays {
  try {
    return buildMarked(nodes);
  } catch {
    return {}; // the model itself is fine, so show it without them
  }
}

const IS_EMPTY = 'The model is empty.';
const IS_FLAT = 'The model is 2D. Use SVG or DXF.';
const IS_SOLID = 'The model is 3D. SVG and DXF are for 2D models.';

/** The file, or why there is none. */
async function writeModel({ mesh, points, isFlat, outlines }: Model, format: ExportFormat, stepFaces: StepFaces): Promise<Uint8Array | string> {
  if (!mesh) return IS_EMPTY;
  if (format === 'svg' || format === 'dxf') return isFlat ? writeFlat(format, outlines!) : IS_SOLID;
  return isFlat ? IS_FLAT : ((await writeSolid(format, { ...mesh, positions: points! }, stepFaces)) ?? IS_EMPTY);
}

async function exportModel(setup: Setup, project: Project, format: ExportFormat, stepFaces: StepFaces): Promise<ExportResult> {
  const result: ExportResult = { warnings: [], dataFiles: [] };
  try {
    const { log, dataFiles, built } = await evaluate(setup, project, false);
    result.dataFiles = dataFiles;
    result.warnings = log.filter((l) => l.severity === 'warning').map((l) => l.text);
    const error = findError(log);
    const written = error || !built ? (error?.text ?? IS_EMPTY) : await writeModel(built, format, stepFaces);
    if (typeof written === 'string') result.error = written;
    else result.data = written;
  } catch (err) {
    result.error = `The engine failed: ${explain(err)}`;
  }
  return result;
}

function getParameters(project: Project): Parameter[] | undefined {
  try {
    return listParameters(project);
  } catch {
    return undefined; // the run for the model itself reports what is wrong
  }
}

const buffers = (...meshes: (Mesh | undefined)[]) =>
  meshes.flatMap((m) => (m ? [m.positions.buffer, m.indices.buffer, m.colors.buffer] : []));

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { project, job, ...setup } = event.data;
  if (job.kind === 'export') {
    const exported = await exportModel(setup, project, job.format, job.stepFaces);
    postMessage({ exported }, exported.data ? [exported.data.buffer] : []);
    return;
  }
  if (job.kind === 'parameters') {
    postMessage({ parameters: getParameters(project) }, []);
    return;
  }
  const { result, nodes } = await getResult(setup, project, job.kind === 'preview');
  postMessage({ result }, buffers(result.mesh));
  // The model itself should not have to wait for these.
  if (result.overlaysPending) {
    const overlays = getOverlays(nodes);
    postMessage({ overlays }, buffers(overlays.highlight, overlays.background));
  }
};
