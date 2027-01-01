import { FONT_FILES } from './fonts';
import type { ExportFormat, StepFaces } from './formats';
import type { EngineResult, ExportResult, Job, Overlays, Parameter, Project, WorkerRequest, WorkerResponse } from './protocol';

export interface Assets {
  workerUrl: string;
  kernel: WebAssembly.Module;
  fonts: Record<string, Uint8Array>;
}

export interface EngineUrls {
  kernelWasm: string;
  worker: string;
  /** The folder with the files named in FONT_FILES. */
  fonts: string;
}

/** Gets the path of a file that is being read, and undefined once that is done. */
export type OnReading = (file: string | undefined) => void;

/** Runs one job at a time in a worker. Starting a job cancels the previous one. */
export class Engine {
  /** For whoever runs jobs to set, once the worker has built their model. A new worker has not. */
  knowsModel = false;
  private generation = 0;
  private worker: Worker | undefined;
  private isBusy = false;

  constructor(private readonly assets: Promise<Assets>) {}

  /**
   * Resolves to undefined if the job was cancelled or superseded. If the result
   * says overlays are pending, `onOverlays` gets them later, unless a new job starts.
   */
  run(
    project: Project,
    kind: 'preview' | 'render',
    onOverlays: (overlays: Overlays) => void,
    onReading: OnReading,
  ): Promise<EngineResult | undefined> {
    return this.start(project, { kind }, (data, resolve) => {
      if ('reading' in data) {
        onReading(data.reading);
        return false;
      }
      if ('result' in data) resolve(data.result);
      if ('overlays' in data) onOverlays(data.overlays);
      return !('result' in data && data.result.overlaysPending);
    });
  }

  /** Resolves to undefined if the job was cancelled or superseded. */
  export(project: Project, format: ExportFormat, stepFaces: StepFaces, onReading: OnReading): Promise<ExportResult | undefined> {
    return this.start(project, { kind: 'export', format, stepFaces }, (data, resolve) => {
      if ('reading' in data) onReading(data.reading);
      if ('exported' in data) resolve(data.exported);
      return 'exported' in data;
    });
  }

  /** Resolves to undefined if the source has a syntax error, or if the job was cancelled or superseded. */
  parameters(project: Project): Promise<Parameter[] | undefined> {
    return this.start(project, { kind: 'parameters' }, (data, resolve) => {
      if ('parameters' in data) resolve(data.parameters);
      return true;
    });
  }

  /** `onResponse` returns whether the worker is done. */
  private async start<T>(
    project: Project,
    job: Job,
    onResponse: (data: WorkerResponse, resolve: (value: T | undefined) => void) => boolean,
  ): Promise<T | undefined> {
    this.cancel();
    const generation = this.generation;
    const { workerUrl, ...setup } = await this.assets;
    if (generation !== this.generation) return undefined;

    return new Promise((resolve, reject) => {
      const worker = (this.worker ??= new Worker(workerUrl, { type: 'module' }));
      this.isBusy = true;
      this.onCancel = () => resolve(undefined);
      worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
        if (!onResponse(data, resolve)) return;
        this.isBusy = false;
        // The worker is faster the next time, as it knows the files and the shapes that did
        // not change. Exports are rare, so their memory is better freed.
        if (job.kind === 'export') this.stopWorker();
      };
      worker.onerror = (event) => {
        this.stopWorker();
        reject(new Error(event.message || 'the engine worker failed to start'));
      };
      const request: WorkerRequest = { ...setup, project, job };
      worker.postMessage(request);
    });
  }

  /** The engine cannot be interrupted, so cancelling means killing its worker. */
  cancel(): void {
    this.generation++;
    if (this.isBusy) this.stopWorker();
    this.onCancel?.();
    this.onCancel = undefined;
  }

  private onCancel: (() => void) | undefined;

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = undefined;
    this.isBusy = false;
    this.knowsModel = false;
  }
}

/** Loads what every job needs. Engines can share it. */
export async function loadAssets(urls: EngineUrls): Promise<Assets> {
  const get = async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`could not load ${url}: HTTP ${response.status}`);
    return response;
  };
  const loadFont = async (name: string) =>
    [name, new Uint8Array(await (await get(`${urls.fonts}/${name}`)).arrayBuffer())] as const;
  const compile = async (url: string) => WebAssembly.compile(await (await get(url)).arrayBuffer());
  const [worker, kernel, fonts] = await Promise.all([
    get(urls.worker).then((r) => r.blob()),
    compile(urls.kernelWasm),
    Promise.all(FONT_FILES.map(loadFont)),
  ]);
  return {
    // Webviews only allow workers from blob: URLs.
    workerUrl: URL.createObjectURL(new Blob([worker], { type: 'text/javascript' })),
    kernel,
    fonts: Object.fromEntries(fonts),
  };
}
