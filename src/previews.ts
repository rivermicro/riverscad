import * as path from 'path';
import * as vscode from 'vscode';
import type { ExportResult, ParameterValues, SourceLocation } from './engine/protocol';
import type { Problem } from './engine/problems';
import { Exporter } from './exporter';
import type { ParameterSet } from './parameterSets';
import { ParameterStore } from './parameterStore';
import { type Look, previewPage } from './previewPage';
import type { ProblemReporter } from './problemReporter';
import { ProjectTracker } from './projectTracker';
import { StatusBar, type Status } from './statusBar';

type WebviewMessage =
  | { type: 'ready' }
  | { type: 'dataFiles'; files: string[] }
  | { type: 'problems'; problems: Problem[] }
  | { type: 'saveSet'; set: ParameterSet; name?: string }
  | { type: 'deleteSet'; name: string }
  | { type: 'render' }
  | { type: 'status'; status: Status }
  | { type: 'openSettings' }
  | { type: 'reveal'; location: SourceLocation }
  | { type: 'export'; flat: boolean; parameters: ParameterValues }
  | { type: 'exportProgress'; id: number; percent?: number; text: string }
  | { type: 'exported'; id: number; result: ExportResult | undefined };

interface Preview {
  source: vscode.Uri;
  status?: Status;
  /** What an export is doing. */
  exporting?: string;
  panel: vscode.WebviewPanel;
  tracker: ProjectTracker;
}

/** What a panel is restored from. The webview keeps it, with more of its own. */
interface SavedPanel {
  source?: string;
}

const VIEW_TYPE = 'scad.preview';

/**
 * The previews, one for each model. They are panels of their own rather than editors of the
 * file, so that VS Code adds nothing above them. All rendering happens in the webview
 * (src/webview/); this class only feeds it the model and the files the model includes.
 */
export class Previews implements vscode.WebviewPanelSerializer<SavedPanel> {
  private readonly open = new Map<string, Preview>();
  /** The preview that was active last, which commands apply to. */
  private active: Preview | undefined;
  private readonly statusBar = new StatusBar();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly reporter: ProblemReporter,
  ) {
    context.subscriptions.push(
      this.statusBar,
      vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, this),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        const preview = editor && this.open.get(editor.document.uri.toString());
        if (preview) this.activate(preview);
      }),
    );
  }

  /** Opens the preview of a model, or brings it back to the front. */
  public show(source: vscode.Uri, viewColumn: vscode.ViewColumn): void {
    const known = this.open.get(source.toString());
    // When it goes to the side, the code is what one goes on with.
    const preserveFocus = viewColumn === vscode.ViewColumn.Beside;
    if (known) {
      known.panel.reveal(undefined, preserveFocus);
      return;
    }
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, '', { viewColumn, preserveFocus }, { retainContextWhenHidden: true });
    this.fill(panel, source);
  }

  /** Called for the previews that were open when VS Code was closed. */
  public async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: SavedPanel | undefined): Promise<void> {
    if (state?.source) this.fill(panel, vscode.Uri.parse(state.source));
    else panel.dispose();
  }

  private activate(preview: Preview | undefined): void {
    this.active = preview;
    this.showStatus();
  }

  /** What the preview itself is doing comes first, then an export. */
  private showStatus(): void {
    if (!this.active) return this.statusBar.hide();
    const { source, status, exporting } = this.active;
    this.statusBar.show(source, exporting && status?.kind !== 'busy' ? { text: exporting, kind: 'busy', stats: '' } : status);
  }

  private fill(panel: vscode.WebviewPanel, source: vscode.Uri): void {
    const { webview } = panel;
    panel.title = `Preview ${path.posix.basename(source.path)}`;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    };
    const getLook = (): Look => {
      const settings = vscode.workspace.getConfiguration('scad.preview', source);
      return { colorScheme: settings.get('colorScheme'), show: settings.get('show') };
    };
    webview.html = this.getHtmlForWebview(webview, source, getLook());

    const tracker = new ProjectTracker(source, (project, notices, final) => {
      void webview.postMessage({ type: 'projectChanged', project, notices, final });
    });
    const exporter = new Exporter(source, webview, tracker, (text) => {
      preview.exporting = text;
      if (this.active === preview) this.showStatus();
    });
    const store = new ParameterStore(source, (stored) => {
      void webview.postMessage({ type: 'parameterSets', ...stored });
    });
    const preview: Preview = { source, panel, tracker };
    this.activate(preview);
    this.open.set(source.toString(), preview);

    const subscriptions = vscode.Disposable.from(
      tracker,
      exporter,
      store,
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!['colorScheme', 'show'].some((name) => e.affectsConfiguration(`scad.preview.${name}`, source))) return;
        void webview.postMessage({ type: 'look', look: getLook() });
      }),
      panel.onDidChangeViewState(() => {
        if (panel.active) this.activate(preview);
      }),
      webview.onDidReceiveMessage((message: WebviewMessage) => {
        switch (message.type) {
          case 'ready':
            void tracker.update();
            void store.load();
            break;
          case 'dataFiles':
            tracker.setDataFiles(message.files);
            break;
          case 'problems':
            this.reporter.report(preview, message.problems, (file) => tracker.toUri(file));
            break;
          case 'saveSet':
            void store.save(message.set, message.name);
            break;
          case 'deleteSet':
            void store.delete(message.name);
            break;
          case 'render':
            void tracker.update(true);
            break;
          case 'status':
            preview.status = message.status;
            if (this.active === preview) this.showStatus();
            break;
          case 'openSettings':
            void vscode.commands.executeCommand('scad.openSettings');
            break;
          case 'reveal':
            void reveal(tracker.toUri(message.location.file), message.location.line, panel);
            break;
          case 'export':
            void exporter.run(message.flat, message.parameters);
            break;
          case 'exportProgress':
            exporter.report(message.id, message.text, message.percent);
            break;
          case 'exported':
            exporter.finish(message.id, message.result);
            break;
        }
      }),
    );
    panel.onDidDispose(() => {
      subscriptions.dispose();
      this.open.delete(source.toString());
      this.reporter.clear(preview);
      if (this.active === preview) this.activate([...this.open.values()].at(-1));
    });
  }

  /** Invoked by the `scad.render` command. */
  public render(): void {
    void this.getActive()?.tracker.update(true);
  }

  /** Invoked by the `scad.export` command. The webview knows if the model is 2D, so it goes first. */
  public export(): void {
    void this.getActive()?.panel.webview.postMessage({ type: 'requestExport' });
  }

  private getActive(): Preview | undefined {
    if (!this.active) void vscode.window.showInformationMessage('Open an OpenSCAD preview first.');
    return this.active;
  }

  private getHtmlForWebview(webview: vscode.Webview, source: vscode.Uri, look: Look): string {
    const asset = (name: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', name)).toString();

    const config = {
      source: source.toString(),
      kernelWasm: asset('manifold.wasm'),
      worker: asset('engine-worker.js'),
      fonts: asset('fonts'),
      look,
    };
    const { cspSource } = webview;
    return previewPage(config, { script: asset('webview.js'), style: asset('webview.css'), cspSource, nonce: getNonce() });
  }
}

/** Shows a line of the source. It goes where that file is open already, or else next to the preview. */
async function reveal(uri: vscode.Uri | undefined, line: number, panel: vscode.WebviewPanel): Promise<void> {
  if (!uri) return;
  const isText = ({ input }: vscode.Tab) => input instanceof vscode.TabInputText && input.uri.toString() === uri.toString();
  const groups = vscode.window.tabGroups.all;
  const group = groups.find(({ tabs }) => tabs.some(isText)) ?? groups.find(({ viewColumn }) => viewColumn !== panel.viewColumn);
  const position = new vscode.Position(line - 1, 0);
  try {
    await vscode.window.showTextDocument(uri, {
      viewColumn: group?.viewColumn ?? vscode.ViewColumn.Beside,
      selection: new vscode.Range(position, position),
    });
  } catch (err) {
    void vscode.window.showErrorMessage(`Could not open the file: ${err instanceof Error ? err.message : err}`);
  }
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
