// OpenSCAD's `#` (highlight) and `%` (background) modifiers do not survive mesh
// export, but they do appear in its CSG export. This finds the marked subtrees
// there and returns them as standalone programs that can be rendered separately.

export interface MarkedParts {
  highlight: string;
  background: string;
}

/**
 * Whether a file marks anything with `#` or `%`, which decides if the CSG pass is
 * worth running. Telling `%` from modulo matters: libraries are full of `(i+1)%n`.
 */
export function usesModifiers(source: string): boolean {
  const token = /"(?:\\.|[^"\\])*"|\/\/.*|\/\*[\s\S]*?\*\/|[()[\]{};=#%]/g;
  let depth = 0; // inside () or []
  let assignment = false; // after `=`, so in an expression until the next `;`
  for (const [t] of source.matchAll(token)) {
    if (t === '(' || t === '[') depth++;
    else if (t === ')' || t === ']') depth--;
    else if (depth > 0) continue;
    else if (t === ';' || t === '{' || t === '}') assignment = false;
    else if (t === '=') assignment = true;
    else if ((t === '#' || t === '%') && !assignment) return true;
  }
  return false;
}

// Ancestors that change a part's shape or place. Booleans, hull() and so on are
// left out on purpose: a modifier shows the part itself, not what is left of it.
const KEEP = /^(multmatrix|linear_extrude|rotate_extrude|projection|offset|resize)\b/;

/**
 * Relies on the layout of OpenSCAD's own CSG output: one node per line,
 * tab-indented, `{` ending a line that opens a block, modifiers in column 0.
 */
export function extractMarkedParts(csg: string): MarkedParts {
  const parts: MarkedParts = { highlight: '', background: '' };
  const lines = csg.split('\n');
  const ancestors: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const [, marks, node] = /^([#%]*)\s*(.*)$/.exec(lines[i])!;
    if (node === '}') {
      ancestors.pop();
      continue;
    }
    const opens = node.endsWith('{');
    if (marks) {
      const body = opens ? [node, ...lines.slice(i + 1, endOfBlock(lines, i) + 1)] : [node];
      const wrappers = ancestors.filter((a) => KEEP.test(a));
      const part = [...wrappers, ...body, ...wrappers.map(() => '}')].join('\n') + '\n';
      if (marks.includes('#')) parts.highlight += part;
      if (marks.includes('%')) parts.background += part;
    }
    if (opens) ancestors.push(node);
  }
  return parts;
}

function endOfBlock(lines: string[], start: number): number {
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.endsWith('{')) depth++;
    else if (line === '}' && --depth === 0) return i;
  }
  return lines.length - 1;
}
