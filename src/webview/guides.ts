import * as THREE from 'three';
import { AXIS_COLORS } from './gizmo';

/** The least distance between two marks, in pixels. */
const MIN_GAP = 60;
/** Marks closer than this, because an axis points at the viewer, get no numbers. */
const MIN_LABEL_GAP = 28;
/** How many marks there are at most to each side of what is looked at. */
const MAX_MARKS = 60;
const FONT_SIZE = 11;
/** Between an axis and its numbers. */
const LABEL_SPACE = 3;

const AXES = [
  { direction: new THREE.Vector3(1, 0, 0), color: AXIS_COLORS.x },
  { direction: new THREE.Vector3(0, 1, 0), color: AXIS_COLORS.y },
  { direction: new THREE.Vector3(0, 0, 1), color: AXIS_COLORS.z },
];

/** What the guides have to cover, and how it is looked at. */
export interface GuideView {
  /** How far the model reaches from the origin. */
  reach: number;
  belowFloor: boolean;
  /** The middle of the model. */
  center: THREE.Vector3;
  target: THREE.Vector3;
  /** The size of a pixel at the target. */
  pixel: number;
  /** The height of the view in pixels. */
  height: number;
  color: string;
}

interface LabelSize {
  width: number;
  height: number;
}

/** The axes, with coordinates on them, and the grid. Their step follows the zoom. */
export class Guides extends THREE.Group {
  private readonly axes = new THREE.Group();
  private readonly labels = AXES.map(() => new THREE.Group());
  private readonly grid = new THREE.Group();
  private readonly textures = new Map<string, THREE.CanvasTexture>();
  private built = '';

  constructor() {
    super();
    this.add(this.axes, ...this.labels, this.grid);
  }

  show(axes: boolean, grid: boolean): void {
    this.axes.visible = axes;
    this.grid.visible = grid;
  }

  update(view: GuideView, camera: THREE.PerspectiveCamera): void {
    const step = niceStep(view.pixel * MIN_GAP);
    const reach = Math.ceil((view.reach * 1.5) / step);
    const ranges = AXES.map(({ direction }, axis): [number, number] => {
      const center = Math.round(view.target.dot(direction) / step);
      const lowest = axis === 2 && !view.belowFloor ? 0 : -reach;
      return [Math.max(lowest, center - MAX_MARKS), Math.min(reach, center + MAX_MARKS)];
    });
    const wanted = JSON.stringify([step, ranges, view.color]);
    if (wanted !== this.built) {
      this.built = wanted;
      this.build(step, ranges, view.color);
    }

    const unit = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / view.height;
    const onScreen = (point: THREE.Vector3) => {
      const { x, y } = point.clone().project(camera);
      return new THREE.Vector2(x * camera.aspect, y).multiplyScalar(view.height / 2);
    };
    // Straight from a side, perspective makes the model cover just a part of the numbers
    // at its edges, so "30" would read "3".
    const sight = camera.getWorldDirection(new THREE.Vector3());
    const isStraight = AXES.some(({ direction }) => Math.abs(direction.dot(sight)) > 0.999);
    AXES.forEach(({ direction }, axis) => {
      const near = direction.clone().multiplyScalar(view.target.dot(direction));
      const from = onScreen(near);
      const along = onScreen(near.addScaledVector(direction, step)).sub(from);
      const labels = this.labels[axis];
      labels.visible = this.axes.visible && along.length() >= MIN_LABEL_GAP;
      if (!labels.visible) return;
      // Beside the axis, and away from the model, which would cover them.
      const aside = new THREE.Vector2(-along.y, along.x).normalize();
      if (aside.dot(onScreen(view.center).sub(from)) > 0) aside.negate();
      for (const sprite of labels.children as THREE.Sprite[]) {
        const { width, height } = sprite.userData as LabelSize;
        const distance = (Math.abs(aside.x) * width + Math.abs(aside.y) * height) / 2 + LABEL_SPACE;
        sprite.material.depthTest = !isStraight;
        sprite.scale.set(width * unit, height * unit, 1);
        sprite.center.set(0.5 - (aside.x * distance) / width, 0.5 - (aside.y * distance) / height);
      }
    });
  }

  private build(step: number, ranges: [number, number][], color: string): void {
    for (const group of [this.axes, this.grid, ...this.labels]) clear(group);
    if (this.textures.size > 500) {
      for (const texture of this.textures.values()) texture.dispose();
      this.textures.clear();
    }

    AXES.forEach(({ direction, color }, axis) => {
      const [from, to] = ranges[axis];
      const at = (mark: number) => direction.clone().multiplyScalar(mark * step);
      if (to > 0) this.axes.add(lines([at(Math.max(from, 0)), at(to)], color, 1));
      if (from < 0) this.axes.add(lines([at(from), at(Math.min(to, 0))], color, 0.4));
      for (let mark = from; mark <= to; mark++) {
        if (!mark) continue;
        const sprite = this.label(String(Number((mark * step).toPrecision(9))), color);
        sprite.position.copy(at(mark));
        this.labels[axis].add(sprite);
      }
    });

    const [[left, right], [front, back]] = ranges;
    const points: THREE.Vector3[] = [];
    for (let x = left; x <= right; x++) points.push(new THREE.Vector3(x, front), new THREE.Vector3(x, back));
    for (let y = front; y <= back; y++) points.push(new THREE.Vector3(left, y), new THREE.Vector3(right, y));
    this.grid.add(lines(points.map((point) => point.multiplyScalar(step)), color, 0.18));
  }

  private label(text: string, color: string): THREE.Sprite {
    const key = `${color} ${text}`;
    let map = this.textures.get(key);
    if (!map) this.textures.set(key, (map = draw(text, color)));
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, sizeAttenuation: false, depthWrite: false }));
    sprite.renderOrder = 3; // over what `#` and `%` show
    sprite.userData = map.userData;
    return sprite;
  }
}

/** The smallest of 1, 2, 5, 10, 20, … that is not smaller than `size`. */
export function niceStep(size: number): number {
  const power = 10 ** Math.floor(Math.log10(size));
  return ([1, 2, 5].find((n) => n * power >= size) ?? 10) * power;
}

function lines(points: THREE.Vector3[], color: string, opacity: number): THREE.LineSegments {
  const material = new THREE.LineBasicMaterial({ color, opacity, transparent: opacity < 1, depthWrite: opacity === 1 });
  return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), material);
}

function draw(text: string, color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  const font = `${FONT_SIZE}px ${getComputedStyle(document.body).fontFamily}`;
  context.font = font;
  const width = Math.ceil(context.measureText(text).width) + 2;
  const height = FONT_SIZE + 4;
  const scale = window.devicePixelRatio;
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  context.scale(scale, scale); // a new size has reset the context
  context.font = font;
  context.fillStyle = color;
  context.textBaseline = 'middle';
  context.fillText(text, 1, height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.userData = { width, height } satisfies LabelSize;
  return texture;
}

/** Removes what is in the group. The labels' textures stay, for the next ones. */
function clear(group: THREE.Group): void {
  for (const object of group.children) {
    if (object instanceof THREE.LineSegments) object.geometry.dispose();
    if (object instanceof THREE.LineSegments || object instanceof THREE.Sprite) object.material.dispose();
  }
  group.clear();
}
