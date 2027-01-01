// Webview front end: runs the engine on every change and shows the result.

import { Engine, loadAssets, type OnReading } from '../engine/client';
import type { ExportFormat, StepFaces } from '../engine/formats';
import { parseLogLine } from '../engine/log';
import type { ParameterSets } from '../parameterSets';
import type { Look, PageConfig } from '../previewPage';
import type { Status } from '../statusBar';
import type { EngineResult, ExportResult, Mesh, ParameterValues, Project } from '../engine/protocol';
import { findProblems } from '../engine/problems';
import { COLOR_SCHEMES, DEFAULT_SCHEME } from './colorSchemes';
import { SIDE_KEYS, SIDES } from './gizmo';
import { Messages } from './messages';
import { ParameterPanel } from './parameterPanel';
import { type Durations, expectedFor, type Progress, type RunKind, watchProgress } from './progress';
import { Viewer, type CameraState } from './viewer';

/** Kept by VS Code for as long as the preview tab exists. */
interface SavedState {
  /** The model's URI. The extension needs it to restore the preview. */
  source?: string;
  camera?: CameraState;
  /** Undefined until someone uses the button, which leaves it to the settings. */
  hideAxes?: boolean;
  hideGrid?: boolean;
  showEdges?: boolean;
  /** Parameters set to other values than in the code. */
  parameters?: ParameterValues;
  /** The saved set that they come from. */
  parameterSet?: string;
  showParameters?: boolean;
  hideMessages?: boolean;
  /** How long runs took, which tells how far the next one is. */
  durations?: Durations;
}

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): SavedState | undefined;
  setState(state: SavedState): void;
};

type ExtensionMessage =
  | { type: 'projectChanged'; project: Project; notices: string[]; final: boolean }
  | { type: 'parameterSets'; sets: ParameterSets; problem?: string; saved?: string }
  | { type: 'look'; look: Look }
  | { type: 'requestExport' }
  | { type: 'exportModel'; id: number; format: ExportFormat; stepFaces: StepFaces; project: Project }
  | { type: 'cancelExport' };

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
}

const vscode = acquireVsCodeApi();
const config = JSON.parse(el('scad-config').textContent ?? '') as PageConfig;
let { look } = config;
const findScheme = (name = DEFAULT_SCHEME) => COLOR_SCHEMES[name] ?? COLOR_SCHEMES[DEFAULT_SCHEME];
const assets = loadAssets(config);
assets.catch(() => undefined); // reported when a job needs them
const engine = new Engine(assets);
// Separate, so that editing does not cancel an export.
const exportEngine = new Engine(assets);
const parameterEngine = new Engine(assets);

const cancelBtn = el<HTMLButtonElement>('cancelBtn');

let state: SavedState = vscode.getState() ?? {};
const save = (change: SavedState) => vscode.setState((state = { ...state, ...change }));
save({ source: config.source });

let viewer: Viewer | undefined;
try {
  viewer = new Viewer(el('view'), el('gizmo'), findScheme(look.colorScheme), (camera) => save({ camera }));
  if (state.camera) viewer.restoreCamera(state.camera);
} catch (err) {
  // Without WebGL the status and log are still useful.
  el('view').textContent = `3D view unavailable: ${err instanceof Error ? err.message : err}`;
}

const messages = new Messages(
  el('messages'),
  !state.hideMessages,
  (isOpen) => save({ hideMessages: !isOpen }),
  (location) => vscode.postMessage({ type: 'reveal', location }),
);

let project: Project | undefined;
/** Warnings from outside the engine, such as a library folder that does not exist. */
let notices: string[] = [];
/** Whether to render the final model. Any edit goes back to the preview. */
let final = false;
/** Whether the next project is the same one, with the files that were missing. */
let awaitingFiles = false;
/** Whether the model on screen is two-dimensional. */
let flat = false;

// One imported file can lead to the next, but a model that makes up a new name
// every time must not keep this going forever.
const MAX_ROUNDS = 5;
let rounds = 0;

const parametersBtn = el<HTMLButtonElement>('parametersBtn');
const parameterPanel = new ParameterPanel(el('parameters'), state.parameters ?? {}, state.parameterSet, {
  onChange(parameters) {
    save({ parameters });
    showParameterState();
    // Like an edit of the code, but without its delay, so that sliders feel direct.
    final = false;
    clearTimeout(parameterTimer);
    parameterTimer = setTimeout(() => void run(), PARAMETER_DELAY_MS);
  },
  onSelect: (parameterSet) => save({ parameterSet }),
  onSave: (set, name) => vscode.postMessage({ type: 'saveSet', set, name }),
  onDelete: (name) => vscode.postMessage({ type: 'deleteSet', name }),
});
// Long enough that dragging a slider does not start a render for every pixel.
const PARAMETER_DELAY_MS = 60;
let parameterTimer: ReturnType<typeof setTimeout> | undefined;
/** Whether the model has any parameters. */
let hasParameters = false;
let parameterSource: unknown;

function showParameterState() {
  const changed = Object.keys(state.parameters ?? {}).length;
  parametersBtn.hidden = !hasParameters;
  const label = changed ? `Parameters, ${changed} changed` : 'Parameters';
  parametersBtn.title = `${label} (P)`;
  parametersBtn.setAttribute('aria-label', label);
  el('changes').textContent = String(changed);
  el('changes').hidden = !changed;
  parametersBtn.setAttribute('aria-expanded', String(!!state.showParameters));
  el('parameters').hidden = !hasParameters || !state.showParameters;
}

async function updateParameters(project: Project) {
  const source = project.files[project.main];
  if (source === parameterSource) return;
  parameterSource = source;
  const parameters = await parameterEngine.parameters(project).catch(() => undefined);
  if (!parameters) return; // keep them while the code is broken
  hasParameters = parameters.length > 0;
  parameterPanel.setParameters(parameters);
  showParameterState();
}

// Most updates are faster than this, and showing each would only flicker.
const BUSY_DELAY_MS = 150;

/** The size of the model on screen. */
let stats = '';

/** VS Code shows it in the status bar. */
function setStatus(text: string, kind: Exclude<Status['kind'], 'busy'>) {
  stopProgress();
  cancelBtn.hidden = el('progress').hidden = true;
  vscode.postMessage({ type: 'status', status: { text, kind, stats } satisfies Status });
}

let stopProgress = () => {};

/** Shows that something is going on, until there is another status. Returns what to call when a file is read. */
function showBusy(text: string, expected?: number): OnReading {
  stopProgress();
  let file: string | undefined;
  let progress: Progress = { text: '' };
  let isShown = false;
  const show = () => {
    if (!isShown) return;
    const doing = file ? `Reading ${file}` : text;
    const note = progress.percent === undefined ? undefined : `Estimated from the last time, which took ${Math.round(expected! / 1000)} s`;
    vscode.postMessage({ type: 'status', status: { text: `${doing}… ${progress.text}`.trim(), kind: 'busy', stats, note } satisfies Status });
    showBar(progress.percent);
    cancelBtn.hidden = false;
  };
  const timer = setTimeout(() => {
    isShown = true;
    show();
  }, BUSY_DELAY_MS);
  const stopWatching = watchProgress(expected, (now) => {
    progress = now;
    show();
  });
  stopProgress = () => {
    clearTimeout(timer);
    stopWatching();
    isShown = false;
  };
  return (path) => {
    const name = path?.slice(path.lastIndexOf('/') + 1);
    if (name === file) return;
    file = name;
    show();
  };
}

/** The line below the buttons. It slides if there is no percentage. */
function showBar(percent: number | undefined) {
  const bar = el('progress');
  bar.hidden = false;
  bar.classList.toggle('known', percent !== undefined);
  bar.style.setProperty('--done', `${percent ?? 0}%`);
  if (percent === undefined) bar.removeAttribute('aria-valuenow');
  else bar.setAttribute('aria-valuenow', String(percent));
}

const keepDuration = (kind: RunKind, start: number) => save({ durations: { ...state.durations, [kind]: Math.round(performance.now() - start) } });

function showResult(result: EngineResult) {
  if (result.status === 'error') {
    // Keep the last good model on screen while the code is broken.
    setStatus('Failed', 'error');
  } else {
    const look = !final ? 'preview' : result.flat ? 'flat' : 'render';
    viewer?.setModel(result.mesh, look, result.overlaysPending);
    el('empty').hidden = result.status !== 'empty' || result.overlaysPending;
    flat = result.flat;
    const triangles = (result.mesh?.indices.length ?? 0) / 3;
    const kind = result.flat ? '2D' : `${triangles.toLocaleString()} triangles`;
    stats = result.mesh ? `${sizeOf(result.mesh, result.flat)} · ${kind}` : '';
    setStatus(`${final ? 'Rendered' : 'Preview'} in ${Math.round(result.durationMs)} ms`, 'ok');
  }
  messages.show([...notices.flatMap((n) => parseLogLine(n) ?? []), ...result.log]);
}

/**
 * Tells the extension what the model imports. Returns true if it will send the
 * project again with files that this run did not have.
 */
function reportDataFiles(result: EngineResult, given: string[]): boolean {
  const missing = result.dataFiles.filter((file) => !given.includes(file));
  if (missing.length && rounds < MAX_ROUNDS) {
    rounds++;
    awaitingFiles = true;
    vscode.postMessage({ type: 'dataFiles', files: [...given, ...missing] });
    return true;
  }
  rounds = 0;
  // A broken model may stop before its imports, so do not forget them then.
  // A render may import other files than the preview, which needs its own.
  if (!final && result.status === 'ok' && given.some((file) => !result.dataFiles.includes(file))) {
    vscode.postMessage({ type: 'dataFiles', files: result.dataFiles.filter((file) => given.includes(file)) });
  }
  return false;
}

async function exportModel(id: number, format: ExportFormat, stepFaces: StepFaces, project: Project) {
  let result: ExportResult | undefined;
  const start = performance.now();
  let file: string | undefined;
  const expected = expectedFor(`export-${format}`, state.durations ?? {});
  const stop = watchProgress(expected, ({ percent, text }) => {
    vscode.postMessage({ type: 'exportProgress', id, percent, text: file ? `Reading ${file}… ${text}` : text });
  });
  try {
    result = await exportEngine.export(project, format, stepFaces, (path) => (file = path?.slice(path.lastIndexOf('/') + 1)));
    if (result?.data) keepDuration(`export-${format}`, start);
  } catch (err) {
    result = { error: err instanceof Error ? err.message : String(err), warnings: [], dataFiles: [] };
  }
  stop();
  vscode.postMessage({ type: 'exported', id, result });
}

/** The model's width, depth and height. */
function sizeOf({ positions }: Mesh, flat: boolean): string {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  positions.forEach((v, i) => {
    min[i % 3] = Math.min(min[i % 3], v);
    max[i % 3] = Math.max(max[i % 3], v);
  });
  const size = max.map((v, axis) => String(Number((v - min[axis]).toFixed(2))));
  return size.slice(0, flat ? 2 : 3).join(' × ');
}

async function run() {
  if (!project) return;
  clearTimeout(parameterTimer);
  const current = { ...project, parameters: state.parameters };
  const given = current.dataFiles;
  const start = performance.now();
  const job = final ? 'render' : 'preview';
  engine.cancel();
  const kind: RunKind = engine.knowsModel ? job : `${job}-new`;
  const onReading = showBusy(final ? 'Rendering' : 'Updating preview', expectedFor(kind, state.durations ?? {}));
  try {
    const result = await engine.run(current, job, (overlays) => viewer?.setOverlays(overlays), onReading);
    if (!result) return; // a newer run or Cancel took over
    if (reportDataFiles(result, given)) {
      engine.cancel(); // no use for the overlays
      return;
    }
    if (result.status !== 'error') {
      engine.knowsModel = true;
      keepDuration(kind, start);
    }
    showResult(result);
    vscode.postMessage({ type: 'problems', problems: findProblems(result.log, current) });
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), 'error');
  }
}

const requestExport = () => vscode.postMessage({ type: 'export', flat, parameters: state.parameters ?? {} });

const hidesAxes = () => state.hideAxes ?? look.show?.coordinates === false;
const hidesGrid = () => state.hideGrid ?? look.show?.grid === false;
const showsEdges = () => state.showEdges ?? look.show?.edges === true;
const showParts = () => {
  el('axesBtn').setAttribute('aria-pressed', String(!hidesAxes()));
  el('gridBtn').setAttribute('aria-pressed', String(!hidesGrid()));
  el('edgesBtn').setAttribute('aria-pressed', String(showsEdges()));
  viewer?.showGuides(!hidesAxes(), !hidesGrid());
  viewer?.showEdges(showsEdges());
};
showParts();

/** What the buttons do, and the keys for the same. */
const actions: [id: string, key: string, run: () => void][] = [
  ['renderBtn', 'r', () => vscode.postMessage({ type: 'render' })],
  ['exportBtn', 'e', requestExport],
  ['fitBtn', 'f', () => viewer?.fit()],
  ['axesBtn', 'a', () => {
    save({ hideAxes: !hidesAxes() });
    showParts();
  }],
  ['gridBtn', 'g', () => {
    save({ hideGrid: !hidesGrid() });
    showParts();
  }],
  ['edgesBtn', 'w', () => {
    save({ showEdges: !showsEdges() });
    showParts();
  }],
  ['parametersBtn', 'p', () => {
    save({ showParameters: !state.showParameters });
    showParameterState();
  }],
  ['cancelBtn', 'Escape', () => {
    engine.cancel();
    setStatus('Cancelled', 'idle');
  }],
];
for (const [id, , act] of actions) el(id).addEventListener('click', act);
el('settingsBtn').addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));

window.addEventListener('keydown', (event) => {
  const isTyping = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
  if (isTyping || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  const side = SIDE_KEYS[event.key];
  if (side) viewer?.lookFrom(SIDES[side].direction);
  const action = actions.find(([, key]) => key === event.key);
  if (action && !el(action[0]).hidden) action[2]();
});

window.addEventListener('message', (event: MessageEvent<ExtensionMessage>) => {
  const message = event.data;
  switch (message.type) {
    case 'projectChanged':
      final = message.final || (awaitingFiles && final);
      awaitingFiles = false;
      ({ project, notices } = message);
      void updateParameters(project);
      void run();
      break;
    case 'parameterSets':
      parameterPanel.setSets(message.sets, message.problem, message.saved);
      break;
    case 'look':
      ({ look } = message);
      viewer?.setScheme(findScheme(look.colorScheme));
      showParts();
      break;
    case 'requestExport':
      requestExport();
      break;
    case 'exportModel':
      void exportModel(message.id, message.format, message.stepFaces, message.project);
      break;
    case 'cancelExport':
      exportEngine.cancel();
      break;
  }
});

showBusy('Loading engine');
vscode.postMessage({ type: 'ready' });
