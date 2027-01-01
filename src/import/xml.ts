// Reads XML, as far as the formats that we import need it: without namespaces, and of DTDs only the texts that they define.

export type Attributes = Record<string, string>;

export interface XmlHandler {
  /** Names of tags come without their namespace prefix, those of attributes with it. */
  open(name: string, attributes: Attributes): void;
  close(name: string): void;
  /** Can come in pieces. */
  text?(text: string): void;
}

const ENTITIES = Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });
/** Texts that contain each other can get longer than any memory. */
const LONGEST_ENTITY = 10_000;

function decode(text: string, entities: Map<string, string>): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|([\w.:-]+));/gi, (whole, hex, decimal, name) => {
    if (name !== undefined) return entities.get(name) ?? whole;
    const code = hex !== undefined ? parseInt(hex, 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const withoutPrefix = (name: string): string => name.slice(name.indexOf(':') + 1);

const TAG = /<(?:!--[\s\S]*?-->|!\[CDATA\[([\s\S]*?)\]\]>|\?[\s\S]*?\?>|!DOCTYPE(?:[^["'>]|"[^"]*"|'[^']*'|\[[\s\S]*?\]\s*(?=>))*>|\/([^\s>]+)\s*>|([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*)>)/y;
const ENTITY = /<!ENTITY\s+([\w.:-]+)\s+(?:"([^"]*)"|'([^']*)')/g;
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Throws an error with the line if the text is not well-formed. */
export function readXml(text: string, handler: XmlHandler): void {
  const open: string[] = [];
  const fail = (what: string, at: number): never => {
    throw new Error(`${what} at line ${text.slice(0, at).split('\n').length}`);
  };
  const entities = new Map(ENTITIES);
  let at = 0;
  let count = 0;
  while (at < text.length) {
    const start = text.indexOf('<', at);
    const between = text.slice(at, start < 0 ? undefined : start);
    if (between && handler.text && open.length) handler.text(decode(between, entities));
    if (start < 0) break;
    TAG.lastIndex = start;
    const match = TAG.exec(text);
    if (!match) return fail('Bad tag', start);
    at = TAG.lastIndex;
    const [, data, closed, opened, rest] = match;
    if (data !== undefined) handler.text?.(data);
    else if (closed !== undefined) {
      if (open.pop() !== closed) fail(`Unexpected </${closed}>`, start);
      handler.close(withoutPrefix(closed));
    } else if (opened !== undefined) {
      const attributes: Attributes = {};
      let end = 0;
      for (const { 0: whole, 1: name, 2: double, 3: single, index } of rest!.matchAll(ATTRIBUTE)) {
        if (index > end + 1 && rest!.slice(end, index).trim()) fail('Bad attribute', start);
        end = index + whole.length;
        attributes[name!] = decode(double ?? single!, entities);
      }
      if (rest!.length > end + 1 && !/^\s*\/?$/.test(rest!.slice(end))) fail('Bad attribute', start);
      count++;
      handler.open(withoutPrefix(opened), attributes);
      if (rest!.endsWith('/')) handler.close(withoutPrefix(opened));
      else open.push(opened);
    } else if (match[0].startsWith('<!D')) {
      for (const [, name, double, single] of match[0].matchAll(ENTITY)) {
        const value = decode(double ?? single!, entities);
        if (value.length < LONGEST_ENTITY) entities.set(name!, value);
      }
    }
  }
  if (open.length) fail(`<${open.at(-1)}> is not closed`, text.length);
  if (!count) fail('No tags', 0);
}
