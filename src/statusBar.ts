import * as vscode from 'vscode';

/** How the last run of a preview went, or what it is doing now. */
export interface Status {
  text: string;
  kind: 'idle' | 'busy' | 'ok' | 'error';
  /** The size of the model on screen. */
  stats: string;
  /** More about it, for the tooltip. */
  note?: string;
}

const ICONS: Record<Status['kind'], string> = { idle: 'circle-slash', busy: 'loading~spin', ok: 'check', error: 'error' };

const MAX_LENGTH = 60;

/** Shows the status of one preview. */
export class StatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('scad.status', vscode.StatusBarAlignment.Right, 200);

  constructor() {
    this.item.name = 'RiverSCAD';
  }

  dispose(): void {
    this.item.dispose();
  }

  show(source: vscode.Uri, status: Status | undefined): void {
    if (!status) return this.hide();
    const { text, kind, stats, note } = status;
    const short = text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}…` : text;
    // "$(" would start an icon.
    const plain = short.replace(/\$\(/g, '$ (');
    this.item.text = `$(${ICONS[kind]}) ${[plain, kind === 'error' ? '' : stats].filter(Boolean).join(' · ')}`;
    this.item.tooltip = `${vscode.workspace.asRelativePath(source)}: ${text}${note ? `\n${note}` : ''}`;
    this.item.command = { title: 'Show Preview', command: 'scad.showPreview', arguments: [source] };
    this.item.show();
  }

  hide(): void {
    this.item.hide();
  }
}
