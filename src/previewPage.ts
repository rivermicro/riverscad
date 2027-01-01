import type { EngineUrls } from './engine/client';

/** The settings for how a preview looks. */
export interface Look {
  colorScheme?: string;
  /** What to show until someone uses the buttons for it. */
  show?: { coordinates?: boolean; grid?: boolean; edges?: boolean };
}

/** What the page gets to know from the start. */
export type PageConfig = EngineUrls & {
  /** The model's URI. */
  source: string;
  look: Look;
};

export interface PageSources {
  script: string;
  style: string;
  /** Where the webview may load files from. */
  cspSource: string;
  nonce: string;
}

// Drawn on a 16 × 16 grid, in the colour of the text around them.
const ICONS = {
  render: '<path d="M4.5 3v10l8-5z" fill="currentColor" stroke-linejoin="round"/>',
  export: '<path d="M8 2v8M5 7l3 3 3-3M3 13h10"/>',
  fit: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/><circle cx="8" cy="8" r="1.5"/>',
  axes: '<path d="M8 9V2.5M8 9l5.5 3.2M8 9l-5.5 3.2"/>',
  grid: '<path d="M2.5 2.5h11v11h-11zM6.2 2.5v11M9.8 2.5v11M2.5 6.2h11M2.5 9.8h11"/>',
  edges: '<path d="M8 1.8l5.4 3.1v6.2L8 14.2l-5.4-3.1V4.9zM2.6 4.9L8 8l5.4-3.1M8 8v6.2"/>',
  parameters: '<path d="M2.5 5h5M11.5 5h2M2.5 11h2M8.5 11h5"/><circle cx="9.5" cy="5" r="2"/><circle cx="6.5" cy="11" r="2"/>',
  settings: '<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.9M8 12.3v1.9M1.8 8h1.9M12.3 8h1.9M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4"/><circle cx="8" cy="8" r="4.3"/>',
  cancel: '<path d="M4 4l8 8M12 4l-8 8"/>',
  chevron: '<path d="M4 6l4 4 4-4"/>',
};

const icon = (name: keyof typeof ICONS): string =>
  `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

export function previewPage(config: PageConfig, { script, style, cspSource, nonce }: PageSources): string {
  // The engine needs WebAssembly (`wasm-unsafe-eval`) and runs in a Worker built from a blob:
  // URL. It fetches its own files from the webview's origin (`connect-src`).
  const csp = [
    `default-src 'none'`,
    `style-src ${cspSource}`,
    `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    `connect-src ${cspSource}`,
    `worker-src blob:`,
  ].join('; ');

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp};" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>RiverSCAD</title>
  <link rel="stylesheet" href="${style}" />
</head>
<body>
  <header id="bar">
    <div id="toolbar" role="toolbar" aria-label="Preview">
      <button id="cancelBtn" class="icon" title="Cancel (Esc)" aria-label="Cancel" hidden>${icon('cancel')}</button>
      <button id="renderBtn" class="icon" title="Render the final model (R)" aria-label="Render">${icon('render')}</button>
      <button id="exportBtn" class="icon" title="Export… (E)" aria-label="Export">${icon('export')}</button>
      <button id="fitBtn" class="icon" title="Show the whole model (F)" aria-label="Show the whole model">${icon('fit')}</button>
      <button id="axesBtn" class="icon" title="Axes with coordinates (A)" aria-label="Axes with coordinates">${icon('axes')}</button>
      <button id="gridBtn" class="icon" title="Grid (G)" aria-label="Grid">${icon('grid')}</button>
      <button id="edgesBtn" class="icon" title="Edges (W)" aria-label="Edges">${icon('edges')}</button>
      <button id="parametersBtn" class="icon" title="Parameters (P)" aria-label="Parameters" aria-controls="parameters" hidden>${icon('parameters')}<span id="changes" class="badge" hidden></span></button>
      <button id="settingsBtn" class="icon" title="Settings" aria-label="Settings">${icon('settings')}</button>
    </div>
    <div id="progress" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100" hidden></div>
  </header>
  <main id="content">
    <div id="stage">
      <div id="view"></div>
      <div id="gizmo"></div>
      <div id="empty" hidden>The model is empty</div>
    </div>
    <aside id="parameters" aria-label="Parameters" hidden></aside>
  </main>
  <section id="messages" aria-label="Messages" hidden>
    <button id="messagesBtn" aria-controls="log"><span id="counts"></span>${icon('chevron')}</button>
    <div id="log"></div>
  </section>
  <script type="application/json" id="scad-config">${JSON.stringify(config)}</script>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}
