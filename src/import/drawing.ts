// What the readers of flat files give.

import type { Outline } from '../geometry/outlines';

/** Outlines that belong together. They can cross themselves and each other, and go either way round. */
export interface Drawing {
  outlines: Outline[];
  /** What is inside: where the outlines go around an odd number of times, or more often one way than the other. */
  rule: 'evenodd' | 'nonzero';
}
