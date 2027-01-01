import * as vscode from 'vscode';
import { isComplete, link, parseFile, type Unit } from './lang/program';
import type { SyntaxProblem } from './lang/source';
import type { ProblemReporter } from './problemReporter';
import { ProjectFolders } from './projectFolders';
import { candidates, collectSources } from './sources';

// Long enough not to complain about every word that is not finished.
const DELAY_MS = 300;

/** Checks the syntax of every OpenSCAD file that is open in an editor, also without a preview. */
export class SyntaxChecker implements vscode.Disposable {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Included files that were looked at before. Libraries are large, and hardly ever change. */
  private readonly included = new Map<string, { text: string; complete: boolean }>();
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly reporter: ProblemReporter) {
    this.subscriptions = [
      vscode.workspace.onDidOpenTextDocument((document) => this.check(document, 0)),
      vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
        if (contentChanges.length) this.check(document, DELAY_MS);
      }),
      vscode.workspace.onDidCloseTextDocument((document) => this.forget(document)),
    ];
    for (const document of vscode.workspace.textDocuments) this.check(document, 0);
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    vscode.Disposable.from(...this.subscriptions).dispose();
  }

  private check(document: vscode.TextDocument, delay: number): void {
    // The other side of a comparison with an older version is not worth a complaint.
    if (document.languageId !== 'scad' || document.uri.scheme === 'git') return;
    const key = document.uri.toString();
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(async () => {
        const { version } = document;
        const problems = await this.findMistakes(document);
        if (document.isClosed || document.version !== version) return;
        this.reporter.reportSyntax(document.uri, problems);
      }, delay),
    );
  }

  private forget(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    this.reporter.reportSyntax(document.uri, []);
  }

  private async findMistakes(document: vscode.TextDocument): Promise<SyntaxProblem[]> {
    const folders = new ProjectFolders(document.uri);
    const unit = parseFile(folders.main, document.getText());
    if (!unit.problems.length || !unit.tokens.some((token) => token.type === 'include')) return unit.problems;

    // Rarely, a file has half a statement, and includes the other half.
    const count = folders.libraries.length;
    const { files } = (await collectSources(folders.main, unit.file.text, count, (file) => folders.read(file))).project;
    const others = Object.entries(files).filter(([file]) => file !== folders.main) as [string, string][];
    if (!unit.includeInside && others.every(([file, text]) => this.isComplete(`${folders.toUri(file)}`, text))) return unit.problems;

    const resolve = (name: string, from: string): Unit | undefined => {
      const file = candidates(name, from, count).find((place) => place in files);
      return file === undefined ? undefined : parseFile(file, files[file] as string);
    };
    const { problems } = link(unit, resolve);
    const own = problems.filter((problem) => problem.file.path === unit.file.path);
    // If it still makes no sense, then something has to be shown here.
    return problems.length && !own.length ? unit.problems : own;
  }

  private isComplete(key: string, text: string): boolean {
    let known = this.included.get(key);
    if (known?.text !== text) this.included.set(key, (known = { text, complete: isComplete(parseFile(key, text)) }));
    return known!.complete;
  }
}
