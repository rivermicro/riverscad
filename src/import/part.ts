// What the readers of solid files give.

import type { TriangleMesh } from '../geometry/mesh';

/** One object in a file. */
export interface Part {
  mesh: TriangleMesh;
  /** Red, green, blue and alpha of each triangle, from 0 to 255. An alpha of zero stands for no colour. */
  colors?: Uint8Array;
}

export interface Report {
  (kind: 'WARNING' | 'ERROR' | 'DEPRECATED', message: string): void;
}
