import * as vscode from 'vscode';
import type { Problem, SourceRange } from './engine/problems';
import type { SyntaxProblem } from './lang/source';

type ToUri = (file: string) => vscode.Uri | undefined;

/**
 * Shows errors and warnings in the code and in the Problems panel. Previews can
 * share files, or even be of the same model, so what they report is merged.
 * So is what the syntax checker finds, which needs no preview.
 */
export class ProblemReporter implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('scad');
  private readonly reports = new Map<object, [vscode.Uri, vscode.Diagnostic][]>();
  private readonly mistakes = new Map<string, [vscode.Uri, vscode.Diagnostic][]>();

  dispose(): void {
    this.collection.dispose();
  }

  /** Replaces what `source` reported before. */
  report(source: object, problems: Problem[], toUri: ToUri): void {
    this.reports.set(
      source,
      problems.flatMap((problem): [vscode.Uri, vscode.Diagnostic][] => {
        const uri = toUri(problem.file);
        return uri ? [[uri, toDiagnostic(problem, toUri)]] : [];
      }),
    );
    this.publish();
  }

  /** Replaces the mistakes in the syntax of one file. */
  reportSyntax(uri: vscode.Uri, problems: SyntaxProblem[]): void {
    const key = uri.toString();
    if (!problems.length && !this.mistakes.has(key)) return;
    if (problems.length) this.mistakes.set(key, problems.map((problem) => [uri, toSyntaxDiagnostic(problem)]));
    else this.mistakes.delete(key);
    this.publish();
  }

  clear(source: object): void {
    if (this.reports.delete(source)) this.publish();
  }

  private publish(): void {
    const files = new Map<string, { uri: vscode.Uri; diagnostics: Map<string, vscode.Diagnostic> }>();
    for (const [uri, diagnostic] of [...this.mistakes.values(), ...this.reports.values()].flat()) {
      const key = uri.toString();
      // The engine only says that something is wrong near a line. We know better.
      if (this.mistakes.has(key) && diagnostic.message.startsWith('Parser error:')) continue;
      const file = files.get(key) ?? { uri, diagnostics: new Map() };
      files.set(key, file);
      file.diagnostics.set(`${diagnostic.range.start.line} ${diagnostic.message}`, diagnostic);
    }
    this.collection.clear();
    for (const { uri, diagnostics } of files.values()) this.collection.set(uri, [...diagnostics.values()]);
  }
}

const toRange = ({ line, start, end }: SourceRange) => new vscode.Range(line, start, line, end);

function toSyntaxDiagnostic({ message, file, start, end }: SyntaxProblem): vscode.Diagnostic {
  const from = file.position(start);
  const to = file.position(end);
  const range = new vscode.Range(from.line, from.column, to.line, to.column);
  const diagnostic = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Error);
  diagnostic.source = 'OpenSCAD';
  return diagnostic;
}

function toDiagnostic(problem: Problem, toUri: ToUri): vscode.Diagnostic {
  const { Error, Warning } = vscode.DiagnosticSeverity;
  const severity = problem.severity === 'error' ? Error : Warning;
  const diagnostic = new vscode.Diagnostic(toRange(problem), problem.message, severity);
  diagnostic.source = 'OpenSCAD';
  diagnostic.relatedInformation = problem.related.flatMap((place) => {
    const uri = toUri(place.file);
    return uri ? [new vscode.DiagnosticRelatedInformation(new vscode.Location(uri, toRange(place)), place.message)] : [];
  });
  return diagnostic;
}
