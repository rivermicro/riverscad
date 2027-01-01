import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { locate } from './engine/paths';
import { PROJECT_MOUNT } from './sources';

/** The folders that a model's files can be in, and where they are in the engine's file system. */
export class ProjectFolders {
  /** The workspace folder, or the model's own folder if it was opened on its own. */
  readonly root: vscode.Uri;
  readonly inWorkspace: boolean;
  readonly libraries: vscode.Uri[];
  /** The model's path in the engine's file system. */
  readonly main: string;

  constructor(model: vscode.Uri) {
    const folder = vscode.workspace.getWorkspaceFolder(model);
    this.inWorkspace = folder !== undefined;
    this.root = folder?.uri ?? vscode.Uri.joinPath(model, '..');
    this.main = PROJECT_MOUNT + path.posix.relative(this.root.path, model.path);
    const folders = vscode.workspace.getConfiguration('scad', model).get<string[]>('libraryFolders', []);
    this.libraries = folders.filter((f) => typeof f === 'string' && f.trim()).map((f) => this.resolve(f.trim()));
  }

  /** Where a file in the engine's file system really is. Undefined if outside the project and libraries. */
  toUri(file: string): vscode.Uri | undefined {
    const place = locate(file);
    const folder = place && [this.root, ...this.libraries][place.folder];
    return folder && vscode.Uri.joinPath(folder, place.relative);
  }

  /** The source at a path in the engine's file system, if there is such a file. */
  async read(file: string): Promise<string | undefined> {
    const uri = this.toUri(file);
    return uri && readText(uri);
  }

  private resolve(folder: string): vscode.Uri {
    if (/^~(?=$|[\\/])/.test(folder)) return vscode.Uri.file(path.join(os.homedir(), folder.slice(1)));
    return path.isAbsolute(folder) ? vscode.Uri.file(folder) : vscode.Uri.joinPath(this.root, folder);
  }
}

export function openDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
}

/** Prefers what an open editor shows over what is on disk. */
async function readText(uri: vscode.Uri): Promise<string | undefined> {
  const open = openDocument(uri);
  if (open) return open.getText();
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined; // missing or unreadable
  }
}
