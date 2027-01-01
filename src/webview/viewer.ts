import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Mesh, Overlays } from '../engine/protocol';
import type { ColorScheme } from './colorSchemes';
import { findEdges } from './edges';
import { Gizmo } from './gizmo';
import { Guides } from './guides';

export interface CameraState {
  position: [number, number, number];
  target: [number, number, number];
}

/** Where the camera is: this far from the target, in this direction. */
interface Placement {
  target: THREE.Vector3;
  direction: THREE.Vector3;
  distance: number;
}

/** What is shown, which decides the colours. */
export type Look = 'preview' | 'render' | 'flat';

// For parts marked with # and %, in every colour scheme.
const HIGHLIGHT_COLOR = 0xf0506e;
const BACKGROUND_COLOR = 0xa8b0bc;
/** Faces that are less bright than this get light edges. */
const DARK = 0.05;
const VIEW_DIRECTION = new THREE.Vector3(0.35, -0.74, 0.57).normalize();
const FIELD_OF_VIEW = 22.5;
/** How long the camera takes to another standard view. */
const TURN_MS = 220;

/** Vertex colours are linear in three.js, while OpenSCAD's are sRGB bytes. */
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** Shows a model. Draws only when something changed, so an idle preview costs nothing. */
export class Viewer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 1000);
  private readonly controls: OrbitControls;
  private readonly model = new THREE.Group();
  private readonly edges = new THREE.Group();
  private readonly overlays = new THREE.Group();
  private readonly guides = new Guides();
  private bounds = new THREE.Sphere(new THREE.Vector3(), 10);
  private belowFloor = false;
  /** Whether the camera is where the user put it, so must stay there. */
  private placed = false;
  /** What the camera was last set up to show, if it was not the user who did. */
  private fitted: THREE.Sphere | undefined;
  private frame = 0;
  /** Where the camera is on its way to. */
  private turn: { start: number; from: Placement; to: Placement } | undefined;
  private readonly gizmo: Gizmo;
  private current: { mesh: Mesh; look: Look } | undefined;
  private showsEdges = false;

  constructor(
    private readonly container: HTMLElement,
    gizmo: HTMLElement,
    private scheme: ColorScheme,
    /** Gets nothing if the camera follows the model. */
    private readonly onCameraChange: (state: CameraState | undefined) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    container.append(this.renderer.domElement);

    this.camera.up.set(0, 0, 1);
    const light = new THREE.DirectionalLight(0xffffff, 2.2);
    light.position.set(-0.4, 0.6, 1); // relative to the camera
    this.camera.add(light);
    this.scene.add(this.camera, new THREE.AmbientLight(0xffffff, 1.1), this.guides, this.model, this.edges, this.overlays);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('change', () => this.requestDraw());
    this.controls.addEventListener('start', () => {
      this.placed = true;
      this.turn = undefined;
    });
    this.controls.addEventListener('end', () => this.saveCamera());

    this.gizmo = new Gizmo(gizmo, (direction) => this.lookFrom(direction));
    new ResizeObserver(() => this.resize()).observe(container);
    this.setScheme(scheme);
    this.resize();
    this.follow();
    this.fitted = undefined; // there is no model yet
  }

  setScheme(scheme: ColorScheme): void {
    this.scheme = scheme;
    this.scene.background = scheme.background ? new THREE.Color(scheme.background) : null;
    this.buildModel();
    this.requestDraw();
  }

  /**
   * Replaces the model. If its overlays are still to come, the old ones stay up
   * until then, so that they do not flicker on every edit.
   */
  setModel(mesh: Mesh | undefined, look: Look, overlaysPending: boolean): void {
    this.current = mesh && { mesh, look };
    this.buildModel();
    if (!overlaysPending) dispose(this.overlays);
    this.contentChanged();
  }

  private buildModel(): void {
    dispose(this.model);
    dispose(this.edges);
    if (!this.current) return;
    const { mesh, look } = this.current;
    const { [look]: colors } = this.scheme;
    const defaults = typeof colors === 'string' ? ([colors, colors] as const) : colors;
    this.model.add(...solid(mesh, defaults));
    if (this.showsEdges) this.edges.add(lines(mesh, defaults));
  }

  /** Finding the edges of a large model takes a moment, so that only happens if they are shown. */
  showEdges(isOn: boolean): void {
    if (this.showsEdges === isOn) return;
    this.showsEdges = isOn;
    this.buildModel();
    this.requestDraw();
  }

  setOverlays({ highlight, background }: Overlays): void {
    dispose(this.overlays);
    if (background) this.overlays.add(overlay(background, BACKGROUND_COLOR, 1));
    if (highlight) this.overlays.add(overlay(highlight, HIGHLIGHT_COLOR, 2));
    this.contentChanged();
  }

  /** Until the user moves the camera, it follows the model, but not for every small change. */
  private contentChanged(): void {
    const box = new THREE.Box3().setFromObject(this.model).expandByObject(this.overlays);
    if (!box.isEmpty()) {
      box.getBoundingSphere(this.bounds);
      this.bounds.radius = Math.max(this.bounds.radius, 1e-3);
      this.belowFloor = box.min.z < 0;
      if (!this.placed && !this.isFitted()) this.follow();
    }
    this.requestDraw();
  }

  private isFitted(): boolean {
    if (!this.fitted) return false;
    const { center, radius } = this.fitted;
    const reach = this.bounds.center.distanceTo(center) + this.bounds.radius;
    return reach < radius * 1.15 && this.bounds.radius > radius * 0.6;
  }

  /** Looks at the whole model from the default direction, and keeps doing so. */
  fit(): void {
    this.placed = false;
    this.follow(true);
    this.onCameraChange(undefined);
  }

  private follow(smoothly = false): void {
    const vertical = THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2);
    const horizontal = Math.atan(Math.tan(vertical) * this.camera.aspect);
    const distance = (this.bounds.radius * 1.1) / Math.sin(Math.min(vertical, horizontal));
    this.fitted = this.bounds.clone();
    this.moveTo({ target: this.bounds.center.clone(), direction: VIEW_DIRECTION, distance }, smoothly);
  }

  /** Looks at the same place as now from another side. */
  lookFrom(direction: THREE.Vector3): void {
    const { target, distance } = this.placement();
    // From exactly above or below, it would be open which way is up.
    this.placed = true;
    const tilted = direction.z ? direction.clone().add(new THREE.Vector3(0, -1e-4, 0)).normalize() : direction;
    this.moveTo({ target, direction: tilted, distance }, true);
  }

  private placement(): Placement {
    const offset = this.camera.position.clone().sub(this.controls.target);
    return { target: this.controls.target.clone(), distance: offset.length(), direction: offset.normalize() };
  }

  private moveTo(to: Placement, smoothly: boolean): void {
    if (smoothly && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.turn = { start: performance.now(), from: this.placement(), to };
    } else {
      this.turn = undefined;
      this.place(to);
      this.saveCamera();
    }
    this.requestDraw();
  }

  private place({ target, direction, distance }: Placement): void {
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(direction, distance);
    this.controls.update();
  }

  /** One step of the way to another view. */
  private continueTurn(): void {
    if (!this.turn) return;
    const { start, from, to } = this.turn;
    const time = Math.min((performance.now() - start) / TURN_MS, 1);
    const part = time * time * (3 - 2 * time);
    const rotation = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(from.direction, to.direction), part);
    this.place({
      target: from.target.clone().lerp(to.target, part),
      direction: time < 1 ? from.direction.clone().applyQuaternion(rotation) : to.direction,
      distance: THREE.MathUtils.lerp(from.distance, to.distance, part),
    });
    if (time < 1) {
      this.requestDraw();
    } else {
      this.turn = undefined;
      this.saveCamera();
    }
  }

  restoreCamera(state: CameraState): void {
    this.camera.position.fromArray(state.position);
    this.controls.target.fromArray(state.target);
    this.controls.update();
    this.placed = true;
    this.requestDraw();
  }

  showGuides(axes: boolean, grid: boolean): void {
    this.guides.show(axes, grid);
    this.requestDraw();
  }

  private saveCamera(): void {
    if (!this.placed) return;
    this.onCameraChange({
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
    });
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (!width || !height) return; // hidden
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    if (!this.placed && this.fitted) this.follow();
    this.requestDraw();
  }

  private updateGuides(): void {
    const distance = this.camera.position.distanceTo(this.controls.target);
    const height = this.container.clientHeight;
    const pixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(FIELD_OF_VIEW / 2))) / height;
    if (!(pixel > 0 && pixel < Infinity)) return; // hidden
    this.guides.update({
      reach: this.bounds.center.length() + this.bounds.radius,
      belowFloor: this.belowFloor,
      center: this.bounds.center,
      target: this.controls.target,
      pixel,
      height,
      color: this.scheme.grid,
    }, this.camera);
  }

  private requestDraw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.continueTurn();
      const distance = this.camera.position.distanceTo(this.bounds.center);
      const reach = this.bounds.center.length() + this.bounds.radius;
      this.camera.far = distance + reach * 5;
      this.camera.near = Math.max((distance - reach * 5) / 2, this.camera.far / 1e4);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
      this.updateGuides();
      this.renderer.render(this.scene, this.camera);
      this.gizmo.update(this.camera.quaternion);
    });
  }
}

/** Builds the model as OpenSCAD draws it: flat-shaded, coloured per face. */
function solid(mesh: Mesh, defaults: readonly [string, string]): THREE.Mesh[] {
  const opaque: number[] = [];
  const translucent: number[] = [];
  for (let t = 0; t < mesh.indices.length / 3; t++) {
    const alpha = mesh.colors[t * 4 + 3];
    (alpha === 0 || alpha === 255 ? opaque : translucent).push(t);
  }
  const result: THREE.Mesh[] = [];
  const add = (triangles: number[], transparent: boolean) => {
    if (!triangles.length) return;
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.75,
      side: THREE.DoubleSide,
      transparent,
      depthWrite: !transparent,
      // Just behind its edges, and behind `#` parts, which can be in the same place.
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    result.push(new THREE.Mesh(geometry(mesh, triangles, defaults), material));
  };
  add(opaque, false);
  add(translucent, true);
  return result;
}

/** The edges, dark on light faces and light on dark ones. */
function lines(mesh: Mesh, defaults: readonly [string, string]): THREE.LineSegments {
  const { positions, triangles } = findEdges(mesh);
  const fallback = defaults.map((color) => brightness(new THREE.Color(color).toArray()));
  const shades = new Float32Array(triangles.length * 6);
  triangles.forEach((t, i) => {
    const [r, g, b, alpha] = mesh.colors.subarray(t * 4, t * 4 + 4);
    const light = alpha === 0 ? fallback[r === 1 ? 1 : 0] : brightness([LINEAR[r], LINEAR[g], LINEAR[b]]);
    shades.fill(light > DARK ? 0.01 : 0.6, i * 6, i * 6 + 6);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(shades, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true }));
}

/** Of a linear colour, from 0 to 1. */
const brightness = ([r, g, b]: number[]): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function overlay(mesh: Mesh, color: number, order: number): THREE.Mesh {
  const all = Array.from({ length: mesh.indices.length / 3 }, (_, t) => t);
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.75,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  const object = new THREE.Mesh(geometry(mesh, all, ['white', 'white']), material);
  object.renderOrder = order;
  return object;
}

/** Unshared vertices, so that each triangle has its own normal and colour. */
function geometry(mesh: Mesh, triangles: number[], defaults: readonly [string, string]): THREE.BufferGeometry {
  const fallback = defaults.map((color) => new THREE.Color(color).toArray());
  const positions = new Float32Array(triangles.length * 9);
  const colors = new Float32Array(triangles.length * 12);
  triangles.forEach((t, n) => {
    const given = mesh.colors[t * 4 + 3] !== 0;
    const own = fallback[mesh.colors[t * 4] === 1 ? 1 : 0];
    for (let corner = 0; corner < 3; corner++) {
      const from = mesh.indices[t * 3 + corner] * 3;
      const to = n * 3 + corner;
      for (let k = 0; k < 3; k++) {
        positions[to * 3 + k] = mesh.positions[from + k];
        colors[to * 4 + k] = given ? LINEAR[mesh.colors[t * 4 + k]] : own[k];
      }
      colors[to * 4 + 3] = given ? mesh.colors[t * 4 + 3] / 255 : 1;
    }
  });
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  result.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  result.computeVertexNormals();
  return result;
}

function dispose(group: THREE.Group): void {
  group.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
      object.geometry.dispose();
      object.material.dispose();
    }
  });
  group.clear();
}
