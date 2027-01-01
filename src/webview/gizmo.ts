import { Quaternion, Vector3 } from 'three';

const SVG = 'http://www.w3.org/2000/svg';
const SIZE = 76;
const REACH = 27;

interface Side {
  direction: Vector3;
  name: string;
  label?: string;
  color: string;
}

/** Shared with the axes in the view. */
export const AXIS_COLORS = { x: '#e0564f', y: '#4caf62', z: '#4c8df0' };

export const SIDES: Record<string, Side> = {
  right: { direction: new Vector3(1, 0, 0), name: 'Right', label: 'X', color: AXIS_COLORS.x },
  back: { direction: new Vector3(0, 1, 0), name: 'Back', label: 'Y', color: AXIS_COLORS.y },
  top: { direction: new Vector3(0, 0, 1), name: 'Top', label: 'Z', color: AXIS_COLORS.z },
  left: { direction: new Vector3(-1, 0, 0), name: 'Left', color: AXIS_COLORS.x },
  front: { direction: new Vector3(0, -1, 0), name: 'Front', color: AXIS_COLORS.y },
  bottom: { direction: new Vector3(0, 0, -1), name: 'Bottom', color: AXIS_COLORS.z },
};

/** Keys that look at a side. */
export const SIDE_KEYS: Record<string, string> = { '1': 'front', '2': 'right', '3': 'top', '4': 'back', '5': 'left', '6': 'bottom' };

function create<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}, ...children: Node[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  node.append(...children);
  return node;
}

/** A small set of axes that turns with the model. Clicking an end looks from there. */
export class Gizmo {
  private readonly svg = create('svg', { viewBox: `${-SIZE / 2} ${-SIZE / 2} ${SIZE} ${SIZE}` });
  private readonly ends: { direction: Vector3; group: SVGGElement; line?: SVGLineElement }[];

  constructor(container: HTMLElement, onPick: (direction: Vector3) => void) {
    this.ends = Object.entries(SIDES).map(([side, { direction, name, label, color }]) => {
      const key = Object.keys(SIDE_KEYS).find((k) => SIDE_KEYS[k] === side);
      const title = create('title', {}, document.createTextNode(`${name} (${key})`));
      const circle = label
        ? create('circle', { r: 8, fill: color, 'stroke-width': 1.5 })
        : create('circle', { r: 5, fill: color, 'fill-opacity': 0.35, stroke: color });
      const group = create('g', {}, title, circle);
      const line = label ? create('line', { stroke: color, 'stroke-width': 2 }) : undefined;
      if (label) group.append(create('text', {}, document.createTextNode(label)));
      group.addEventListener('click', () => onPick(direction));
      return { direction, group, line };
    });
    this.svg.append(...this.ends.flatMap(({ line }) => line ?? []));
    // The keys and the buttons' titles say the same.
    this.svg.setAttribute('aria-hidden', 'true');
    container.append(this.svg);
  }

  update(camera: Quaternion): void {
    const inverse = camera.clone().invert();
    const placed = this.ends.map((end) => ({ ...end, at: end.direction.clone().applyQuaternion(inverse) }));
    for (const { at, group, line } of placed) {
      const [x, y] = [at.x * REACH, -at.y * REACH];
      group.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
      line?.setAttribute('x2', x.toFixed(2));
      line?.setAttribute('y2', y.toFixed(2));
    }
    // What is nearer covers what is further away.
    const order = placed.sort((a, b) => a.at.z - b.at.z).map(({ group }) => group);
    const current = this.svg.querySelectorAll('g');
    if (order.some((group, i) => group !== current[i])) this.svg.append(...order);
  }
}
