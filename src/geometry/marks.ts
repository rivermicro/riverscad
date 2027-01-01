// Parts marked `#` and `%`, which are drawn over the model.

import type { TreeNode } from '../lang/tree';

// Ancestors that change a part's shape or place. Booleans, hull() and so on are left
// out on purpose: a mark shows the part itself, not what is left of it.
const KEPT = new Set<TreeNode['type']>(['multmatrix', 'linear_extrude', 'rotate_extrude', 'projection', 'offset', 'resize']);

export interface MarkedParts {
  highlight: TreeNode[];
  background: TreeNode[];
}

/** The marked parts, each where it is in the model. */
export function findMarkedParts(nodes: TreeNode[]): MarkedParts {
  const parts: MarkedParts = { highlight: [], background: [] };
  const visit = (node: TreeNode, ancestors: TreeNode[]) => {
    if (/[#%]/.test(node.modifiers)) {
      const part = ancestors.reduceRight<TreeNode>((inner, outer) => ({ ...outer, modifiers: '', children: [inner] }), { ...node, modifiers: '' });
      if (node.modifiers.includes('#')) parts.highlight.push(part);
      if (node.modifiers.includes('%')) parts.background.push(part);
    }
    const inner = KEPT.has(node.type) ? [...ancestors, node] : ancestors;
    for (const child of node.children) visit(child, inner);
  };
  for (const node of nodes) visit(node, []);
  return parts;
}
