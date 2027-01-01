import * as vscode from 'vscode';
import { LanguageFeatures } from './languageFeatures';
import { ProblemReporter } from './problemReporter';
import { Previews } from './previews';
import { SyntaxChecker } from './syntaxChecker';

export function activate(context: vscode.ExtensionContext): void {
  const reporter = new ProblemReporter();
  const previews = new Previews(context, reporter);
  context.subscriptions.push(reporter, new SyntaxChecker(reporter), new LanguageFeatures());

  const show = (viewColumn: vscode.ViewColumn) => (uri?: vscode.Uri) => {
    const source = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (source) previews.show(source, viewColumn);
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('scad.showPreview', show(vscode.ViewColumn.Active)),
    vscode.commands.registerCommand('scad.showPreviewToSide', show(vscode.ViewColumn.Beside)),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('scad.render', () => {
      previews.render();
    }),
    vscode.commands.registerCommand('scad.openSettings', () => {
      void vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${context.extension.id}`);
    }),
    vscode.commands.registerCommand('scad.export', () => {
      previews.export();
    }),
  );
}

export function deactivate(): void {
  // Nothing to clean up explicitly; panels/workers are disposed via
  // context.subscriptions and per-editor Disposables.
}
