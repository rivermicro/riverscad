import { posix as path } from 'path';
import * as vscode from 'vscode';
import { type ExportFormat, formatsFor, FORMATS_2D, FORMATS_3D, type StepFaces } from './engine/formats';
import type { ExportResult, ParameterValues, Project } from './engine/protocol';
import type { ProjectTracker } from './projectTracker';

// Each round can reveal further files to import; see MAX_ROUNDS in webview/main.ts.
const MAX_ROUNDS = 5;

type OnProgress = (text: string, percent?: number) => void;

/** VS Code wants to know how much was added. Its bar cannot go back. */
function showIn(progress: vscode.Progress<{ message?: string; increment?: number }>): OnProgress {
  let done = 0;
  return (message, percent = 0) => {
    const increment = Math.max(0, percent - done);
    done += increment;
    progress.report({ message, ...(increment && { increment }) });
  };
}

/** Saves a model to a file. The engine lives in the webview, so that does the work. */
export class Exporter implements vscode.Disposable {
  private readonly pending = new Map<number, (result: ExportResult | undefined) => void>();
  private readonly onProgress = new Map<number, (text: string, percent?: number) => void>();
  private lastId = 0;

  constructor(
    private readonly source: vscode.Uri,
    private readonly webview: vscode.Webview,
    private readonly tracker: ProjectTracker,
    /** Called with what it is doing, and with nothing once it is done. */
    private readonly onStatus: (text: string | undefined) => void,
  ) {}

  dispose(): void {
    for (const resolve of this.pending.values()) resolve(undefined);
    this.pending.clear();
  }

  async run(flat: boolean, parameters: ParameterValues): Promise<void> {
    const { source } = this;
    const formats = formatsFor(flat, this.settings().get<string>('export.format'));
    const name = path.basename(source.path).replace(/\.scad$/i, '');
    const target = await vscode.window.showSaveDialog({
      title: 'Export Model',
      defaultUri: vscode.Uri.joinPath(source, '..', `${name}.${formats[0]!.format}`),
      filters: Object.fromEntries(formats.map((f) => [f.label, f.format === 'step' ? ['step', 'stp'] : [f.format]])),
    });
    if (!target) return;

    const extension = path.extname(target.path).slice(1).toLowerCase().replace(/^stp$/, 'step');
    const known = [...FORMATS_3D, ...FORMATS_2D].find((f) => f.format === extension);
    if (!known) {
      const endings = formats.map((f) => `.${f.format}`).join(', ');
      void vscode.window.showErrorMessage(`Cannot export to "${path.basename(target.path)}". Use one of: ${endings}`);
      return;
    }
    const title = `Exporting ${path.basename(target.path)}`;
    this.onStatus(`${title}…`);
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, (progress, token) => {
        const show = showIn(progress);
        return this.save(target, known.format, parameters, token, (text, percent) => {
          show(text, percent);
          this.onStatus(`${title}… ${text}`.trimEnd());
        });
      });
    } finally {
      this.onStatus(undefined);
    }
  }

  private settings(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('scad', this.source);
  }

  /** Passes on how far an export is. */
  report(id: number, text: string, percent?: number): void {
    this.onProgress.get(id)?.(text, percent);
  }

  /** Passes on the webview's answer to an export request. */
  finish(id: number, result: ExportResult | undefined): void {
    this.pending.get(id)?.(result);
    this.pending.delete(id);
    this.onProgress.delete(id);
  }

  private async save(
    target: vscode.Uri,
    format: ExportFormat,
    parameters: ParameterValues,
    token: vscode.CancellationToken,
    onProgress: OnProgress,
  ): Promise<void> {
    const name = path.basename(target.path);
    try {
      const result = await this.evaluate(format, parameters, token, onProgress);
      if (!result || token.isCancellationRequested) return;
      if (!result.data) throw new Error(result.error);
      await vscode.workspace.fs.writeFile(target, result.data);
      const { warnings } = result;
      const note = warnings.length ? `, with warnings: ${warnings[0]}${warnings.length > 1 ? ' …' : ''}` : '';
      // Not awaited: the progress notification should close now.
      if (note) void vscode.window.showWarningMessage(`Exported ${name}${note}`);
      else void vscode.window.showInformationMessage(`Exported ${name}`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(`Could not export ${name}: ${reason}`);
    }
  }

  private async evaluate(
    format: ExportFormat,
    parameters: ParameterValues,
    token: vscode.CancellationToken,
    onProgress: OnProgress,
  ): Promise<ExportResult | undefined> {
    // A final render can import other files than the preview did.
    const found: string[] = [];
    for (let round = 0; ; round++) {
      const project = { ...(await this.tracker.snapshot(found)), parameters };
      if (token.isCancellationRequested) return undefined;
      const result = await this.request(format, project, token, onProgress);
      const missing = result?.dataFiles.filter((file) => !project.dataFiles.includes(file)) ?? [];
      if (!missing.length || round === MAX_ROUNDS) return result;
      found.push(...missing);
    }
  }

  private request(
    format: ExportFormat,
    project: Project,
    token: vscode.CancellationToken,
    onProgress: OnProgress,
  ): Promise<ExportResult | undefined> {
    const id = ++this.lastId;
    const stepFaces = this.settings().get<StepFaces>('export.step', 'faceted');
    return new Promise((resolve) => {
      const cancelSub = token.onCancellationRequested(() => {
        void this.webview.postMessage({ type: 'cancelExport' });
        this.finish(id, undefined);
      });
      this.onProgress.set(id, onProgress);
      this.pending.set(id, (result) => {
        cancelSub.dispose();
        resolve(result);
      });
      void this.webview.postMessage({ type: 'exportModel', id, format, stepFaces, project });
    });
  }
}
