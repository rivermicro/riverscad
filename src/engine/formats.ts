/** What a model can be exported as. */
export const FORMATS_3D = [
  { format: 'stl', label: 'STL (3D printing)' },
  { format: '3mf', label: '3MF (3D printing, with colours)' },
  { format: 'step', label: 'STEP (CAD)' },
  { format: 'glb', label: 'GLB (viewers and web, with colours)' },
  { format: 'ply', label: 'PLY (mesh tools, with colours)' },
  { format: 'off', label: 'OFF' },
  { format: 'obj', label: 'OBJ' },
  { format: 'amf', label: 'AMF' },
] as const;

export const FORMATS_2D = [
  { format: 'svg', label: 'SVG' },
  { format: 'dxf', label: 'DXF' },
] as const;

/** The formats to choose from, with the one that is wanted most first. */
export function formatsFor(flat: boolean, preferred: string | undefined): { format: ExportFormat; label: string }[] {
  const formats = flat ? FORMATS_2D : FORMATS_3D;
  return [...formats].sort((a, b) => Number(b.format === preferred) - Number(a.format === preferred));
}

/**
 * The faces in STEP files.
 * - `faceted`: triangles in the same plane are one face.
 * - `triangles`: each triangle is a face.
 */
export type StepFaces = 'faceted' | 'triangles';

export type ExportFormat = (typeof FORMATS_3D | typeof FORMATS_2D)[number]['format'];
