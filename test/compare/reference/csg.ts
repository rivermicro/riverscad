// OpenSCAD's CSG output is meant to be a program that draws the same model, but
// text does not survive the trip unaided.

/** Escapes the strings of text(), which the engine writes out as they are. */
export function escapeText(csg: string): string {
  return csg.replace(/(\btext\(text = ")([\s\S]*?)(?=", size = )/g, (_, start: string, text: string) => {
    const escaped = text.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
    return start + escaped;
  });
}

/** `use` statements for the project's own fonts, which the CSG output leaves out. */
export function useFonts(files: string[]): string {
  return files
    .filter((file) => /\.(ttf|otf|ttc)$/i.test(file))
    .map((file) => `use <${file}>\n`)
    .join('');
}
