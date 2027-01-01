import { posix as path } from 'path';
import * as vscode from 'vscode';
import { changeSet, type ParameterSet, type ParameterSets, readSets } from './parameterSets';

export interface StoredSets {
  sets: ParameterSets;
  /** Why the file could not be read. */
  problem?: string;
  /** The set that was just saved. */
  saved?: string;
}

/** Keeps a model's parameter sets in the file where OpenSCAD looks for them. */
export class ParameterStore implements vscode.Disposable {
  private readonly file: vscode.Uri;
  private readonly name: string;
  private readonly watcher: vscode.FileSystemWatcher;

  constructor(
    private readonly source: vscode.Uri,
    private readonly onSets: (stored: StoredSets) => void,
  ) {
    const folder = vscode.Uri.joinPath(source, '..');
    this.name = `${path.basename(source.path).replace(/\.scad$/i, '')}.json`;
    this.file = vscode.Uri.joinPath(folder, this.name);
    // The name itself may have characters that are special in a pattern.
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '*.json'));
    const onChange = (uri: vscode.Uri) => {
      if (uri.toString() === this.file.toString()) void this.load();
    };
    this.watcher.onDidChange(onChange);
    this.watcher.onDidCreate(onChange);
    this.watcher.onDidDelete(onChange);
  }

  dispose(): void {
    this.watcher.dispose();
  }

  async load(saved?: string): Promise<void> {
    try {
      const text = await this.read();
      this.onSets({ sets: text?.trim() ? readSets(text) : {}, saved });
    } catch (err) {
      this.onSets({ sets: {}, problem: `Cannot read ${this.name}: ${reasonOf(err)}` });
    }
  }

  /** Asks for a name if none is given. */
  async save(set: ParameterSet, name?: string): Promise<void> {
    if (this.source.scheme === 'untitled') {
      void vscode.window.showErrorMessage('Save the model to a file first. Its parameter values are kept next to it.');
      return;
    }
    const target = name ?? (await this.askName());
    if (target !== undefined && (await this.change(target, set))) await this.load(target);
  }

  async delete(name: string): Promise<void> {
    const question = `Delete the saved values "${name}"?`;
    const answer = await vscode.window.showWarningMessage(question, { modal: true }, 'Delete');
    if (answer && (await this.change(name, undefined))) await this.load();
  }

  private async askName(): Promise<string | undefined> {
    const input = await vscode.window.showInputBox({
      title: 'Save Parameter Values',
      prompt: `A name for these values. They are saved in ${this.name}, which OpenSCAD can read too.`,
      validateInput: (text) => (text.trim() ? undefined : 'Enter a name.'),
    });
    const name = input?.trim();
    if (!name) return undefined;
    const text = await this.read().catch(() => undefined);
    let exists = false;
    try {
      exists = !!text?.trim() && Object.hasOwn(readSets(text), name);
    } catch {
      // Saving will say what is wrong with the file.
    }
    if (!exists) return name;
    const question = `Replace the saved values "${name}"?`;
    return (await vscode.window.showWarningMessage(question, { modal: true }, 'Replace')) && name;
  }

  /** Starts from the file as it is now, as OpenSCAD may have changed it. */
  private async change(name: string, set: ParameterSet | undefined): Promise<boolean> {
    try {
      const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === this.file.toString());
      if (open?.isDirty) throw new Error('it has unsaved changes in an editor');
      const text = changeSet(await this.read(), name, set);
      await vscode.workspace.fs.writeFile(this.file, new TextEncoder().encode(text));
      return true;
    } catch (err) {
      void vscode.window.showErrorMessage(`Could not change ${this.name}: ${reasonOf(err)}`);
      return false;
    }
  }

  /** Undefined if there is no file. */
  private async read(): Promise<string | undefined> {
    try {
      return new TextDecoder().decode(await vscode.workspace.fs.readFile(this.file));
    } catch (err) {
      if (err instanceof vscode.FileSystemError && err.code === 'FileNotFound') return undefined;
      throw err;
    }
  }
}

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
