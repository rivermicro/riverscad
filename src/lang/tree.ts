// The shape tree: what a model consists of, once the language has done its work.

import type { Span } from './source';
import type { Value } from './values';

/** How finely round shapes are made: $fn, $fa and $fs. */
export interface Smoothness {
  fn: number;
  fa: number;
  fs: number;
}

export type Vector2 = [number, number];
export type Vector3 = [number, number, number];
/** Four rows of four. */
export type Matrix = number[][];

export interface Polyhedron {
  type: 'polyhedron';
  points: Vector3[];
  /** Points in clockwise order, seen from outside. */
  faces: number[][];
  convexity: number;
}

export type Shape =
  | { type: 'group' | 'union' | 'difference' | 'intersection' | 'hull' | 'fill' }
  | { type: 'minkowski' | 'render'; convexity: number }
  | { type: 'multmatrix'; matrix: Matrix }
  | { type: 'color'; color: number[] }
  | { type: 'resize'; size: Vector3; auto: [boolean, boolean, boolean]; convexity: number }
  | { type: 'offset'; radius?: number; delta?: number; chamfer: boolean; smoothness: Smoothness }
  | { type: 'projection'; cut: boolean; convexity: number }
  | {
      type: 'linear_extrude';
      height: number;
      direction?: Vector3;
      center: boolean;
      twist: number;
      slices?: number;
      segments?: number;
      scale: Vector2;
      convexity: number;
      smoothness: Smoothness;
    }
  | { type: 'rotate_extrude'; angle: number; start: number; convexity: number; smoothness: Smoothness }
  | { type: 'cube'; size: Vector3; center: boolean }
  | { type: 'sphere' | 'circle'; radius: number; smoothness: Smoothness }
  | { type: 'cylinder'; height: number; bottom: number; top: number; center: boolean; smoothness: Smoothness }
  | { type: 'square'; size: Vector2; center: boolean }
  | { type: 'polygon'; points: Vector2[]; paths?: number[][]; convexity: number }
  | Polyhedron
  | { type: 'text'; options: [string, Value][]; smoothness: Smoothness }
  | { type: 'import' | 'surface'; file: string; options: [string, Value][]; smoothness?: Smoothness };

export type TreeNode = Shape & {
  children: TreeNode[];
  /** Any of `!`, `#` and `%`. */
  modifiers: string;
  /** The module call that made it. */
  source: Span;
};

/** What `!` leaves of a tree. */
export function findRoots(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((node) => (node.modifiers.includes('!') ? [node, ...findRoots(node.children)] : findRoots(node.children)));
}
