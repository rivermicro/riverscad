// How OpenSCAD's engine understands a file, without running it.

import { variantOf } from './mutate.mjs';
import { runOnce } from './openscad.mjs';
import { withoutLayout } from './print-tree.mjs';

// It always evaluates the model too, but not beyond this.
const STOP = '__stop = assert(false) 0;\n';

export async function evaluate(name, { files, libraries }) {
  const { model, source } = variantOf(name, (file) => Buffer.from(files.get(file)).toString('utf8'));
  const needed = model === name ? files : [];
  const { log, text } = await runOnce(model, [...needed, [model, STOP + source]], libraries, 'ast');
  const messages = log
    .filter((line) => line.location && !/^(TRACE|ERROR: Assertion)|was assigned on line|Can't (open|find)/.test(line.text))
    .map(({ text, location: { file, line } }) => ({
      text: text.replace(/^\w+: | in file .*$/g, ''),
      error: text.startsWith('ERROR'),
      file,
      line: file === model ? line - 1 : line,
    }));
  return { messages, tree: text && withoutLayout(text).replace(withoutLayout(STOP), '') };
}
