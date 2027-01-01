// Writes 3MF files: a zip archive with the mesh as XML.

import { DEFAULT_COLOR, type ExportMesh, toNumberText } from './mesh.ts';
import { zip } from './zip.ts';

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;

const RELATIONSHIPS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

export function write3mf(mesh: ExportMesh): Promise<Uint8Array> {
  return zip([
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', RELATIONSHIPS],
    ['3D/3dmodel.model', modelXml(mesh)],
  ]);
}

export function modelXml({ positions, indices, colors }: ExportMesh): string {
  const n = toNumberText;
  const vertices: string[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    vertices.push(`<vertex x="${n(positions[i])}" y="${n(positions[i + 1])}" z="${n(positions[i + 2])}"/>`);
  }

  const coloured = colors.some((c, i) => i % 4 === 3 && c > 0);
  const palette = new Map<string, number>();
  const triangles: string[] = [];
  for (let t = 0; t < indices.length / 3; t++) {
    const given = colors.subarray(t * 4, t * 4 + 4);
    let material = '';
    if (coloured) {
      const color = '#' + Array.from(given[3] ? given : DEFAULT_COLOR).map((c) => c.toString(16).padStart(2, '0').toUpperCase()).join('');
      if (!palette.has(color)) palette.set(color, palette.size);
      material = ` pid="1" p1="${palette.get(color)}"`;
    }
    const [v1, v2, v3] = indices.subarray(t * 3, t * 3 + 3);
    triangles.push(`<triangle v1="${v1}" v2="${v2}" v3="${v3}"${material}/>`);
  }

  const bases = Array.from(palette.keys(), (color) => `<base name="${color}" displaycolor="${color}"/>`);
  // An object whose triangles use materials must name a default one.
  const materials = bases.length ? `<basematerials id="1">${bases.join('')}</basematerials>\n` : '';
  const fallback = bases.length ? ' pid="1" pindex="0"' : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources>
${materials}<object id="2" type="model"${fallback}><mesh>
<vertices>
${vertices.join('\n')}
</vertices>
<triangles>
${triangles.join('\n')}
</triangles>
</mesh></object>
</resources>
<build><item objectid="2"/></build>
</model>`;
}
