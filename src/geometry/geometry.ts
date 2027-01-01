// The geometry half of the engine, as the rest of the program sees it.

import Manifold from 'manifold-3d/manifold.js';
import type { TreeNode } from '../lang/tree';
import { Builder, type Marked, type Model, type Report } from './builder.ts';
import { Kernel } from './kernel.ts';
import { type Contents, Files, identify } from '../import/files.ts';
import { FontLibrary } from '../text/fonts.ts';

/** Starts the Manifold library from its compiled WebAssembly. */
async function loadKernel(wasm: WebAssembly.Module, isCareful: boolean): Promise<Kernel> {
  const options = {
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) {
      void WebAssembly.instantiate(wasm, imports).then(done);
      return {};
    },
  };
  const library = await (Manifold as (options: object) => ReturnType<typeof Manifold>)(options);
  library.setup();
  return new Kernel(library, isCareful);
}

/** What comes with a model: the files that it may import, and fonts by file name. */
export interface Extras {
  files: Contents;
  fonts: Record<string, Uint8Array>;
  /** Gets the path of a file before it is read, and undefined after that. */
  onReading?: (file: string | undefined) => void;
}

/** Keeps what it has built, so that an edit only takes the time for what changed. */
export class Geometry {
  private readonly wasm: WebAssembly.Module;
  /** What does not survive a crash of the library. */
  private running: { builder: Builder; files: Files } | undefined;
  private fonts: { library: FontLibrary; id: string } | undefined;
  private isCareful = false;

  constructor(wasm: WebAssembly.Module) {
    this.wasm = wasm;
  }

  async build(nodes: TreeNode[], extras: Extras, report: Report): Promise<Model> {
    for (;;) {
      this.running ??= await this.start();
      const { builder, files } = this.running;
      files.onReading = extras.onReading;
      await files.prepare(nodes, extras.files);
      const fonts = this.takeFonts(extras);
      const messages: Parameters<Report>[] = [];
      try {
        const model = builder.build(nodes, { files, fonts: fonts.library, fontsId: fonts.id }, (...message) => messages.push(message));
        for (const message of messages) report(...message);
        return model;
      } catch (err) {
        // The library cannot be used any more after a crash. In rare cases it crashes when it
        // works out many steps at once, so the second time it has to go one by one.
        this.running = undefined;
        if (this.isCareful) throw err;
        this.isCareful = true;
      }
    }
  }

  private async start() {
    const kernel = await loadKernel(this.wasm, this.isCareful);
    return { builder: new Builder(kernel), files: new Files(kernel.triangulate) };
  }

  /** Reading fonts takes time, so this only starts again if there are others. */
  private takeFonts({ files, fonts }: Extras): { library: FontLibrary; id: string } {
    const own = Object.entries(files).filter((file): file is [string, Uint8Array] => /\.(ttf|otf)$/i.test(file[0]) && typeof file[1] !== 'string');
    const id = [...Object.keys(fonts), ...own.map(([path, content]) => `${path} ${identify(content)}`)].join();
    if (this.fonts?.id !== id) this.fonts = { library: new FontLibrary({ ...fonts, ...Object.fromEntries(own) }), id };
    return this.fonts;
  }

  /** The parts marked `#` and `%` of the model that was built last. */
  buildMarked(nodes: TreeNode[]): Marked {
    return this.running?.builder.buildMarked(nodes) ?? {};
  }
}
