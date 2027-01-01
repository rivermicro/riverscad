// The preview's colours, all chosen for RiverSCAD.

export interface ColorScheme {
  /** The editor's own background if left out. */
  background?: string;
  grid: string;
  /** Faces without a colour of their own, and those where another part was cut away. */
  preview: readonly [face: string, cut: string];
  /** The same, in a render. */
  render: readonly [face: string, cut: string];
  /** A two-dimensional model in a render. */
  flat: string;
}

export const DEFAULT_SCHEME = 'Editor theme';

const scheme = (
  background: string | undefined,
  grid: string,
  face: string,
  cut: string,
  renderFace: string,
  renderCut: string,
  flat: string,
): ColorScheme => ({ background, grid, preview: [face, cut], render: [renderFace, renderCut], flat });

/** Also listed in package.json. */
export const COLOR_SCHEMES: Record<string, ColorScheme> = {
  [DEFAULT_SCHEME]: scheme(undefined, '#7f8794', '#f2b63d', '#5fae9b', '#f2b63d', '#5fae9b', '#f2b63d'),
  Paper: scheme('#f7f5f0', '#4a4a46', '#e39a3b', '#4f8f86', '#e39a3b', '#4f8f86', '#4f8f86'),
  Porcelain: scheme('#eef1f5', '#3d4654', '#6f9fd0', '#e0875a', '#6f9fd0', '#e0875a', '#5b86b5'),
  Meadow: scheme('#eaf2e6', '#35452f', '#6fae5a', '#e3c65b', '#6fae5a', '#e3c65b', '#5c9a6d'),
  Blueprint: scheme('#1f4673', '#a9c4e4', '#d9e6f5', '#f0a64b', '#d9e6f5', '#f0a64b', '#bcd3ec'),
  Graphite: scheme('#2a2d31', '#a3a9b2', '#c3c9d1', '#e2835f', '#c3c9d1', '#e2835f', '#93b3c9'),
  Ember: scheme('#2b1f1c', '#b89f94', '#ec8a4f', '#8a5a78', '#ec8a4f', '#8a5a78', '#d9a15c'),
  Midnight: scheme('#0f1420', '#9aa6bd', '#62c3c9', '#8f7bd6', '#62c3c9', '#8f7bd6', '#62c3c9'),
};
