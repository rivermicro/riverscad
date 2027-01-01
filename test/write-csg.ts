// Shows what the language half of the engine makes of a model, in a form that OpenSCAD writes too.

import { printNumber } from '../src/lang/print.ts';
import type { Smoothness, TreeNode } from '../src/lang/tree';
import { print, type Value } from '../src/lang/values.ts';

/** Writes a shape tree in OpenSCAD's CSG format, which is a model without variables and modules. */
export function writeCsg(nodes: TreeNode[]): string {
  const list = (values: number[]) => `[${values.map(printNumber).join(', ')}]`;
  const lists = (values: number[][]) => `[${values.map(list).join(', ')}]`;
  const round = ({ fn, fa, fs }: Smoothness) => `$fn = ${printNumber(fn)}, $fa = ${printNumber(fa)}, $fs = ${printNumber(fs)}`;
  const value = (v: Value): string => {
    if (typeof v === 'number') return printNumber(v);
    if (Array.isArray(v)) return `[${v.map(value).join(', ')}]`;
    return print(v);
  };
  /** OpenSCAD only takes care of special characters here. */
  const quoted = (text: string) => JSON.stringify(text);
  const options = (pairs: [string, Value][]) => pairs.map(([name, v]) => `${name} = ${value(v)}`);

  const describe = (node: TreeNode): string => {
    switch (node.type) {
      case 'minkowski':
      case 'render':
        return `convexity = ${node.convexity}`;
      case 'multmatrix':
        return lists(node.matrix);
      case 'color':
        return list(node.color);
      case 'resize':
        return `newsize = ${list(node.size)}, auto = [${node.auto.map(Number)}], convexity = ${node.convexity}`;
      case 'offset': {
        const { radius, delta, chamfer } = node;
        const amount = delta === undefined ? `r = ${printNumber(radius!)}` : `delta = ${printNumber(delta)}, chamfer = ${chamfer}`;
        return `${amount}, ${round(node.smoothness)}`;
      }
      case 'projection':
        return `cut = ${node.cut}, convexity = ${node.convexity}`;
      case 'linear_extrude': {
        const { direction, twist, slices, segments, scale, convexity } = node;
        const parts = [`height = ${printNumber(node.height)}`];
        if (direction) parts.push(`v = ${list(direction)}`);
        if (node.center) parts.push('center = true');
        if (twist) parts.push(`twist = ${printNumber(twist)}`);
        if (slices !== undefined) parts.push(`slices = ${slices}`);
        if (segments !== undefined) parts.push(`segments = ${segments}`);
        if (scale[0] !== scale[1]) parts.push(`scale = ${list(scale)}`);
        else if (scale[0] !== 1) parts.push(`scale = ${printNumber(scale[0])}`);
        if (slices === undefined || segments === undefined) parts.push(round(node.smoothness));
        if (convexity > 1) parts.push(`convexity = ${convexity}`);
        return parts.join(', ');
      }
      case 'rotate_extrude':
        return `angle = ${printNumber(node.angle)}, start = ${printNumber(node.start)}, convexity = ${node.convexity}, ${round(node.smoothness)}`;
      case 'cube':
      case 'square':
        return `size = ${list(node.size)}, center = ${node.center}`;
      case 'sphere':
      case 'circle':
        return `${round(node.smoothness)}, r = ${printNumber(node.radius)}`;
      case 'cylinder':
        return `${round(node.smoothness)}, h = ${printNumber(node.height)}, r1 = ${printNumber(node.bottom)}, r2 = ${printNumber(node.top)}, center = ${node.center}`;
      case 'polygon':
        return `points = ${lists(node.points)}, paths = ${node.paths ? lists(node.paths) : 'undef'}, convexity = ${node.convexity}`;
      case 'polyhedron':
        return `points = ${lists(node.points)}, faces = ${lists(node.faces)}, convexity = ${node.convexity}`;
      case 'text':
        return [...options(node.options), round(node.smoothness)].join(', ');
      case 'import':
      case 'surface':
        return [`file = ${quoted(node.file)}`, ...node.options.map(([name, v]) => `${name} = ${typeof v === 'string' ? quoted(v) : value(v)}`), ...(node.smoothness ? [round(node.smoothness)] : [])].join(', ');
      default:
        return '';
    }
  };

  const text: string[] = [];
  const write = (node: TreeNode) => {
    // `!` has done its work by now.
    const modifiers = (node.modifiers.includes('%') ? '%' : '') + (node.modifiers.includes('#') ? '#' : '');
    text.push(`${modifiers}${node.type}(${describe(node)})${node.children.length ? ' {' : ';'}`);
    if (!node.children.length) return;
    node.children.forEach(write);
    text.push('}');
  };
  nodes.forEach(write);
  return text.join('\n');
}
