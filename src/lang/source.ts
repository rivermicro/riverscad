/** The text of one file, with its position in the engine's file system. */
export class SourceFile {
  readonly path: string;
  readonly text: string;
  private lineStarts?: number[];

  constructor(path: string, text: string) {
    this.path = path;
    this.text = text;
  }

  /** Line and column of an offset, both counted from 0. */
  position(offset: number): { line: number; column: number } {
    const starts = (this.lineStarts ??= findLineStarts(this.text));
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (starts[middle]! <= offset) low = middle;
      else high = middle;
    }
    return { line: low, column: offset - starts[low]! };
  }
}

function findLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/** A piece of a file, by offsets into its text. */
export interface Span {
  file: SourceFile;
  start: number;
  end: number;
}

export interface SyntaxProblem extends Span {
  message: string;
  /** Where the code stopped making sense. That can be after the place to show, which is where to fix it. */
  foundAt: number;
}
