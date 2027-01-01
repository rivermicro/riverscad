// Reads text files line by line. Files can be big, so this does not make a list of all lines.

export class Lines {
  private readonly text: string;
  private next = 0;
  /** The number of the line that was read last, counted from 1. */
  number = 0;

  constructor(text: string) {
    this.text = text;
  }

  /** The next line without the space around it, or undefined at the end. */
  read(): string | undefined {
    const { text, next } = this;
    if (next >= text.length) return undefined;
    const end = text.indexOf('\n', next);
    this.number++;
    this.next = end < 0 ? text.length : end + 1;
    return text.slice(next, end < 0 ? undefined : end).trim();
  }
}

export const toText = (content: Uint8Array | string): string => (typeof content === 'string' ? content : new TextDecoder().decode(content));

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

/** NaN if it is not a number all through. */
export const toNumber = (word: string): number => (NUMBER.test(word) ? Number(word) : NaN);
