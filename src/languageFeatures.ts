import * as path from 'path';
import * as vscode from 'vscode';
import { describe, findComment, findCompletions, findDefinition, findSignature, nameAt, type Completion, type FindNames } from './hints/hints';
import { globalNames, isBuiltin, namesAround, type FileNames, type Files } from './hints/names';
import { readOutline, type Definition } from './hints/outline';
import { SourceFile } from './lang/source';
import { ProjectFolders } from './projectFolders';
import { candidates, collectSources } from './sources';

const LANGUAGE = 'scad';

/** A model and its files, as far as names are concerned. */
interface Project {
  folders: ProjectFolders;
  files: Files;
  paths: string[];
}

/** Go to Definition, and the suggestions and parameter hints while typing. */
export class LanguageFeatures implements vscode.DefinitionProvider, vscode.CompletionItemProvider<Item>, vscode.SignatureHelpProvider, vscode.Disposable {
  /** What was found in a file before, by its place on disk. Libraries are large, and hardly ever change. */
  private readonly known = new Map<string, { text: string; names: FileNames }>();
  private readonly subscriptions: vscode.Disposable;

  constructor() {
    this.subscriptions = vscode.Disposable.from(
      vscode.languages.registerDefinitionProvider(LANGUAGE, this),
      vscode.languages.registerCompletionItemProvider(LANGUAGE, this, '$'),
      vscode.languages.registerSignatureHelpProvider(LANGUAGE, this, '(', ','),
    );
  }

  dispose(): void {
    this.subscriptions.dispose();
  }

  async provideDefinition(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Location | undefined> {
    const { project, findNames, file } = await this.load(document);
    const found = findDefinition(readOutline(file), document.offsetAt(position), findNames);
    if (!found) return undefined;
    if ('path' in found) {
      const target = project.files.resolve(found.path, project.folders.main);
      const uri = target && project.folders.toUri(target);
      return uri ? new vscode.Location(uri, new vscode.Position(0, 0)) : undefined;
    }
    if (isBuiltin(found)) return undefined;
    // The path of a file is relative to the model that it was found through.
    const uri = found.file.path === file.path ? document.uri : vscode.Uri.parse(found.file.path);
    return new vscode.Location(uri, toRange(found));
  }

  async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<Item[]> {
    if (!hintsEnabled(document)) return [];
    const { findNames, file } = await this.load(document);
    if (token.isCancellationRequested) return [];
    const offset = document.offsetAt(position);
    const { start, end } = nameAt(file.text, offset);
    const followedByCall = /^\s*\(/.test(file.text.slice(end, end + 100));
    const from = document.positionAt(start);
    const range = { inserting: new vscode.Range(from, position), replacing: new vscode.Range(from, document.positionAt(end)) };
    return findCompletions(file, offset, findNames).map((completion) => new Item(completion, range, file.path, followedByCall));
  }

  resolveCompletionItem(item: Item): Item {
    const { definition } = item.completion;
    if (definition && item.completion.kind !== 'parameter') {
      item.detail = describe(definition);
      item.documentation = this.commentOf(definition);
    }
    return item;
  }

  async provideSignatureHelp(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.SignatureHelp | undefined> {
    if (!hintsEnabled(document)) return undefined;
    const { findNames, file } = await this.load(document);
    const found = findSignature(file, document.offsetAt(position), findNames);
    if (!found) return undefined;
    const label = describe(found.definition);
    const signature = new vscode.SignatureInformation(label, this.commentOf(found.definition));
    let from = found.definition.name.length + 1;
    for (const { text } of found.definition.params!) {
      const { length } = text.replace(/\s+/g, ' ');
      signature.parameters.push(new vscode.ParameterInformation([from, from + length]));
      from += length + 2;
    }
    const help = new vscode.SignatureHelp();
    help.signatures = [signature];
    // One after the last means none.
    help.activeParameter = found.active ?? signature.parameters.length;
    return help;
  }

  private commentOf(definition: Definition): string | undefined {
    const names = this.known.get(definition.file.path)?.names;
    return findComment(definition, names?.top.flatMap((item) => ('kind' in item && 'name' in item ? [item] : [])));
  }

  private async load(document: vscode.TextDocument): Promise<{ project: Project; file: SourceFile; findNames: FindNames }> {
    const project = await this.loadProject(document);
    const { main } = project.folders;
    // Other models that are open may say more about this file, if it is a part of them.
    const others = vscode.workspace.textDocuments.filter((other) => other !== document && other.languageId === LANGUAGE && other.uri.scheme !== 'git');
    const around = await Promise.all(others.map((other) => this.loadProject(other)));
    const uri = document.uri.toString();
    const findNames = once(() => [
      globalNames(main, project.files),
      ...around.flatMap(({ folders, files, paths }) => {
        const here = paths.find((place) => folders.toUri(place)?.toString() === uri);
        return (here !== undefined && namesAround(here, folders.main, files)) || [];
      }),
    ]);
    return { project, file: new SourceFile(uri, document.getText()), findNames };
  }

  private async loadProject(document: vscode.TextDocument): Promise<Project> {
    const folders = new ProjectFolders(document.uri);
    const count = folders.libraries.length;
    const { files: texts } = (await collectSources(folders.main, document.getText(), count, (file) => folders.read(file))).project;
    return {
      folders,
      paths: Object.keys(texts),
      files: {
        get: (place) => (place in texts ? this.namesOf(folders.toUri(place)!.toString(), texts[place] as string) : undefined),
        resolve: (name, from) => candidates(name, from, count).find((place) => place in texts),
      },
    };
  }

  private namesOf(uri: string, text: string): FileNames {
    let known = this.known.get(uri);
    if (known?.text !== text) {
      const { file, top } = readOutline(new SourceFile(uri, text));
      this.known.set(uri, (known = { text, names: { file, top } }));
    }
    return known!.names;
  }
}

class Item extends vscode.CompletionItem {
  constructor(
    readonly completion: Completion,
    range: { inserting: vscode.Range; replacing: vscode.Range },
    currentFile: string,
    followedByCall: boolean,
  ) {
    const { name, kind, definition, rank, isCall } = completion;
    const origin = definition && definition.file.path !== currentFile && !isBuiltin(definition) ? definition.file.path : undefined;
    super({ label: name, description: origin && path.posix.basename(vscode.Uri.parse(origin).path) }, ITEM_KINDS[kind]);
    this.range = range;
    this.sortText = `${rank}${name}`;
    if (kind === 'parameter') {
      this.insertText = `${name} = `;
      this.detail = completion.detail;
    } else if (isCall && !followedByCall) {
      const takesNothing = definition?.params?.length === 0;
      this.insertText = new vscode.SnippetString(`${name.replace(/\$/g, '\\$')}(${takesNothing ? '' : '$1'})$0`);
      if (!takesNothing) this.command = { title: 'Show parameters', command: 'editor.action.triggerParameterHints' };
    }
  }
}

const ITEM_KINDS: Record<Completion['kind'], vscode.CompletionItemKind> = {
  variable: vscode.CompletionItemKind.Variable,
  function: vscode.CompletionItemKind.Function,
  module: vscode.CompletionItemKind.Module,
  keyword: vscode.CompletionItemKind.Keyword,
  parameter: vscode.CompletionItemKind.Property,
};

const hintsEnabled = (document: vscode.TextDocument): boolean => vscode.workspace.getConfiguration('scad', document).get('hints.enabled', true);

function toRange({ file, start, end }: Definition): vscode.Range {
  const [from, to] = [file.position(start), file.position(end)];
  return new vscode.Range(from.line, from.column, to.line, to.column);
}

function once<T>(get: () => T): () => T {
  let value: { is: T } | undefined;
  return () => (value ??= { is: get() }).is;
}
