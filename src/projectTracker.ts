import * as vscode from 'vscode';
import type { Project } from './engine/protocol';
import { openDocument, ProjectFolders } from './projectFolders';
import { collectSources } from './sources';

/**
 * Keeps track of one model: collects its files, and reports the project again
 * whenever one of them changes, in an editor (saved or not, unless the settings say so) or on disk.
 */
export class ProjectTracker implements vscode.Disposable {
  private folders: ProjectFolders;
  private watchers: vscode.Disposable[] = [];
  private readonly subscriptions: vscode.Disposable[];
  private watched = new Set<string>();
  /** What the model is known to import, by engine path. */
  private dataFiles: string[] = [];
  /** Imported files can be large, so they are only read again when they change. */
  private dataCache = new Map<string, Uint8Array>();
  private readonly dataWatchers = new Map<string, vscode.Disposable>();
  private latest = 0;
  /** The model itself, as it was last. */
  private text = '';
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly source: vscode.Uri,
    private readonly onProject: (project: Project, notices: string[], final: boolean) => void,
  ) {
    this.folders = new ProjectFolders(source);
    this.watchFolders();
    this.subscriptions = [
      vscode.workspace.onDidChangeTextDocument((e) => {
        // A document that has nothing to save was read again, because its file changed.
        if (e.contentChanges.length && !(this.waitsForSave && e.document.isDirty)) this.onChange(e.document.uri);
      }),
      vscode.workspace.onDidSaveTextDocument(({ uri }) => {
        if (this.waitsForSave) this.onChange(uri);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        // What was typed since the last save is to show now.
        if (e.affectsConfiguration('scad.preview.update', source) && !this.waitsForSave) this.onChange(source);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration('scad.libraryFolders', source)) return;
        this.folders = new ProjectFolders(source);
        this.watchFolders();
        void this.update();
      }),
    ];
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.latest++; // drops an update that is still collecting
    vscode.Disposable.from(...this.watchers, ...this.dataWatchers.values(), ...this.subscriptions).dispose();
  }

  /** Called with what a run of the model tried to import. Reports the project again if that is news. */
  setDataFiles(files: string[]): void {
    const known = new Set(this.dataFiles);
    this.dataFiles = files;
    if (files.some((file) => !known.has(file))) void this.update();
  }

  /** Collects the model and reports it, at once. `final` asks for a render of it rather than a preview. */
  async update(final = false): Promise<void> {
    clearTimeout(this.timer);
    const current = ++this.latest;
    const { project, notices, watched, data } = await this.collect(this.dataFiles);
    if (current !== this.latest) return; // a newer update overtook this one

    this.watched = watched;
    this.watchData(data.map(({ uri }) => uri));
    // Only what is watched may be cached, or changes to it would go unnoticed.
    this.dataCache = new Map(data.flatMap(({ uri, content }) => (content ? [[uri.toString(), content]] : [])));
    this.onProject(project, notices, final);
  }

  /** The model as it is now, along with more data files than it is known to import. */
  async snapshot(extraDataFiles: string[]): Promise<Project> {
    return (await this.collect([...new Set([...this.dataFiles, ...extraDataFiles])])).project;
  }

  /** Where a file in the engine's file system really is. Undefined if outside the project and libraries. */
  toUri(file: string): vscode.Uri | undefined {
    return this.folders.toUri(file);
  }

  private async collect(dataFiles: string[]) {
    const { folders } = this;
    const toUri = (file: string) => folders.toUri(file);
    // If the file is gone, then it stays as it was.
    this.text = openDocument(this.source)?.getText() ?? (await folders.read(folders.main)) ?? this.text;
    const [sources, notices, data] = await Promise.all([
      collectSources(folders.main, this.text, folders.libraries.length, (file) => folders.read(file)),
      missingFolders(folders.libraries),
      Promise.all(
        dataFiles.map(async (file) => {
          const uri = toUri(file);
          return uri ? [{ file, uri, content: await this.readData(uri) }] : [];
        }),
      ).then((found) => found.flat()),
    ]);

    const files = { ...sources.project.files };
    for (const { file, content } of data) if (content) files[file] = content;
    const project: Project = { ...sources.project, files, dataFiles };
    const uris = [...Array.from(sources.dependencies, toUri), ...data.map(({ uri }) => uri)];
    return { project, notices, data, watched: new Set(uris.flatMap((uri) => uri?.toString() ?? [])) };
  }

  private async readData(uri: vscode.Uri): Promise<Uint8Array | undefined> {
    const open = openDocument(uri);
    if (open?.isDirty) return new TextEncoder().encode(open.getText());
    const cached = this.dataCache.get(uri.toString());
    if (cached) return cached;
    try {
      // A plain copy: the webview channel does not take Node's Buffer.
      return new Uint8Array(await vscode.workspace.fs.readFile(uri));
    } catch {
      return undefined; // missing or unreadable
    }
  }

  /** Watches the folders holding imported files, which may be of any type. */
  private watchData(files: vscode.Uri[]): void {
    const wanted = new Map(files.map((file) => vscode.Uri.joinPath(file, '..')).map((f) => [f.toString(), f]));
    for (const [key, watcher] of this.dataWatchers) {
      if (wanted.has(key)) continue;
      watcher.dispose();
      this.dataWatchers.delete(key);
    }
    for (const [key, folder] of wanted) {
      if (!this.dataWatchers.has(key)) this.dataWatchers.set(key, this.watch(folder, '*'));
    }
  }

  private watch(folder: vscode.Uri, pattern: string): vscode.Disposable {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, pattern));
    const onChange = (uri: vscode.Uri) => {
      this.dataCache.delete(uri.toString());
      // Saving has been noticed already, and would start everything twice.
      if (!(this.waitsForSave && openDocument(uri))) this.onChange(uri);
    };
    watcher.onDidChange(onChange);
    watcher.onDidCreate(onChange);
    watcher.onDidDelete(onChange);
    return watcher;
  }

  private settings(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('scad', this.source);
  }

  private get waitsForSave(): boolean {
    return this.settings().get<string>('preview.update') === 'onSave';
  }

  private watchFolders(): void {
    const { root, inWorkspace, libraries } = this.folders;
    vscode.Disposable.from(...this.watchers).dispose();
    this.watchers = [root, ...libraries].map((folder, i) => {
      // A model opened on its own may sit in a huge folder; do not watch all of it.
      return this.watch(folder, i === 0 && !inWorkspace ? '*.scad' : '**/*.scad');
    });
  }

  private onChange(uri: vscode.Uri): void {
    if (!this.watched.has(uri.toString())) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.update(), this.settings().get<number>('preview.debounceMs', 400));
  }
}

/** A mistyped setting would otherwise only show up as an unexplained missing file. */
async function missingFolders(folders: vscode.Uri[]): Promise<string[]> {
  const notices = await Promise.all(
    folders.map(async (folder) => {
      const stat = await vscode.workspace.fs.stat(folder).then((s) => s, () => undefined);
      if (stat && stat.type & vscode.FileType.Directory) return [];
      return [`WARNING: Library folder not found: ${folder.fsPath} (setting scad.libraryFolders)`];
    }),
  );
  return notices.flat();
}
