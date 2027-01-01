// What we need to know about characters, beyond what JavaScript knows itself. From the Unicode Character Database 15.

const isMarkPattern = /^\p{M}$/u;
const isHiddenPattern = /^\p{Default_Ignorable_Code_Point}$/u;
const isTransparentPattern = /^[\p{Mn}\p{Me}\p{Cf}]$/u;

const memo = <T>(find: (code: number) => T): ((code: number) => T) => {
  const known = new Map<number, T>();
  return (code) => {
    let value = known.get(code);
    if (value === undefined) known.set(code, (value = find(code)));
    return value;
  };
};

/** Accents and the like, which go with the character before them. */
export const isMark = memo((code) => isMarkPattern.test(String.fromCodePoint(code)));

/** Marks that take no space of their own. */
export const isAccent = memo((code) => /^\p{Mn}$/u.test(String.fromCodePoint(code)));

/** Characters that only say something about others, such as joiners. Nothing of them is to be seen. */
export const isHidden = memo((code) => {
  // These do take space if the font does not have them.
  if ([0x115f, 0x1160, 0x3164, 0xffa0].includes(code)) return false;
  return isHiddenPattern.test(String.fromCodePoint(code));
});

// ---- Joining, as in Arabic

/** Whether a letter joins with the one before it (R), the one after it (L), both (D), neither (U), or is not one (T). */
export type Joining = 'R' | 'L' | 'D' | 'C' | 'U' | 'T';

const JOINING: [Joining, string][] = [
  ['R', '622-625 627 629 62f-632 648 671-673 675-677 688-699 6c0 6c3-6cb 6cd 6cf 6d2-6d3 6d5 6ee-6ef 710 715-719 71e 728 72a 72c 72f 74d 759-75b 76b-76c 771 773-774 778-779 840 846-847 849 854 856-858 867 869-86a 870-882 88e 8aa-8ac 8ae 8b1-8b2 8b9 10ac5 10ac7 10ac9-10aca 10ace-10ad2 10add 10ae1 10ae4 10aef 10b81 10b83-10b85 10b89 10b8c 10b8e-10b8f 10b91 10ba9-10bac 10d22 10f33 10f54 10f74-10f75 10fb4-10fb6 10fb9-10fba 10fbd 10fc2-10fc3 10fc9'], // prettier-ignore
  ['L', 'a872 10acd 10ad7 10d00 10fcb'],
  ['D', '620 626 628 62a-62e 633-63f 641-647 649-64a 66e-66f 678-687 69a-6bf 6c1-6c2 6cc 6ce 6d0-6d1 6fa-6fc 6ff 712-714 71a-71d 71f-727 729 72b 72d-72e 74e-758 75c-76a 76d-770 772 775-777 77a-77f 7ca-7ea 841-845 848 84a-853 855 860 862-865 868 886 889-88d 8a0-8a9 8af-8b0 8b3-8b8 8ba-8c8 1807 1820-1878 1887-18a8 18aa a840-a871 10ac0-10ac4 10ad3-10ad6 10ad8-10adc 10ade-10ae0 10aeb-10aee 10b80 10b82 10b86-10b88 10b8a-10b8b 10b8d 10b90 10bad-10bae 10d01-10d21 10d23 10f30-10f32 10f34-10f44 10f51-10f53 10f70-10f73 10f76-10f81 10fb0 10fb2-10fb3 10fb8 10fbb-10fbc 10fbe-10fbf 10fc1 10fc4 10fca 1e900-1e943'], // prettier-ignore
  ['C', '640 7fa 883-885 180a 200d'],
  ['T', '1e944-1e94b'],
  ['U', '600-605 6dd 890-891 8e2 180e 200c 2066-2069 110bd 110cd'],
];

const readRanges = (text: string): [number, number][] =>
  text.split(' ').map((range) => {
    const [first, last] = range.split('-').map((code) => parseInt(code, 16));
    return [first!, last ?? first!];
  });

let joiningRanges: [Joining, [number, number][]][] | undefined;

export const joiningOf = memo((code): Joining => {
  joiningRanges ??= JOINING.map(([joining, text]) => [joining, readRanges(text)]);
  for (const [joining, ranges] of joiningRanges) if (ranges.some(([first, last]) => code >= first && code <= last)) return joining;
  return isTransparentPattern.test(String.fromCodePoint(code)) ? 'T' : 'U';
});

// ---- Mirroring, as of brackets from right to left

/** Where each even one and the next are each other's mirror image. */
const NEIGHBOURS = '28-29 f3a-f3d 169b-169c 2039-203a 2045-2046 207d-207e 208d-208e 223c-223d 2252-2255 2264-226b 226e-228b 228f-2292 22a2-22a3 22b0-22b7 22c9-22cc 22d0-22d1 22d6-22ed 22f0-22f1 2308-230b 2329-232a 2768-2775 27c3-27c6 27c8-27c9 27d5-27d6 27dd-27de 27e2-27ef 2983-298c 298e-298f 2991-2998 29a4-29a5 29a8-29af 29c0-29c1 29c4-29c5 29cf-29d2 29d4-29d5 29d8-29db 29e8-29e9 29f8-29f9 29fc-29fd 2a2b-2a2e 2a34-2a35 2a3c-2a3d 2a64-2a65 2a79-2aa2 2aa6-2aad 2aaf-2ad6 2aec-2aed 2af7-2afa 2e02-2e05 2e09-2e0a 2e0c-2e0d 2e1c-2e1d 2e20-2e29 2e55-2e5c 3008-3011 3014-301b fe59-fe5e fe64-fe65 ff08-ff09 ff5f-ff60 ff62-ff63'; // prettier-ignore
const PAIRS = '3c-3e 5b-5d 7b-7d ab-bb 2208-220b 2209-220c 220a-220d 2215-29f5 221f-2bfe 2220-29a3 2221-299b 2222-29a0 2224-2aee 2243-22cd 2245-224c 2298-29b8 22a6-2ade 22a8-2ae4 22a9-2ae3 22ab-2ae5 22b8-27dc 22f2-22fa 22f3-22fb 22f4-22fc 22f6-22fd 22f7-22fe 27cb-27cd 298d-2990 ff1c-ff1e ff3b-ff3d ff5b-ff5d'; // prettier-ignore

let mirrors: Map<number, number> | undefined;

export function mirrorOf(code: number): number {
  if (!mirrors) {
    mirrors = new Map();
    const pairs = readRanges(PAIRS);
    for (const [first, last] of readRanges(NEIGHBOURS)) for (let one = first; one < last; one += 2) pairs.push([one, one + 1]);
    for (const [one, other] of pairs) mirrors.set(one, other).set(other, one);
  }
  return mirrors.get(code) ?? code;
}

// ---- The order of marks

/** Marks that fonts expect in another order than Unicode's: shadda before the vowels, and the points of Hebrew. */
const MARK_ORDER: Record<number, number> = {
  0x64b: 28, 0x8f0: 28, 0x64c: 29, 0x8f1: 29, 0x64d: 30, 0x8f2: 30, 0x64e: 31, 0x618: 31, 0x64f: 32, 0x619: 32, 0x650: 33, 0x61a: 33, 0x651: 27, 0x652: 34, 0x670: 35, // prettier-ignore
  0x5b0: 22, 0x5b1: 15, 0x5b2: 16, 0x5b3: 17, 0x5b4: 23, 0x5b5: 18, 0x5b6: 19, 0x5b7: 20, 0x5b8: 21, 0x5c7: 21, 0x5b9: 14, 0x5ba: 14, 0x5bb: 24, 0x5bc: 12, 0x5bd: 25, 0x5bf: 13, 0x5c1: 10, 0x5c2: 11, 0xfb1e: 26, // prettier-ignore
};

const isReordered = (first: number, second: number) => {
  const text = String.fromCodePoint(first, second);
  return text.normalize('NFD') !== text && text.normalize('NFD').codePointAt(0) === second;
};

/**
 * Where a mark comes among those on the same letter, as its canonical combining class. JavaScript
 * only tells us what it does with marks in the wrong order, so for the less common classes this is between two others.
 */
export const markClass = memo((code): number => {
  return MARK_ORDER[code] ?? generalClass(code);
});

/** The same, with those of Hebrew and Arabic among the common ones by their place. */
const USUAL: [number, string][] = [
  [220, '5b0-5b8 5bb 5bd 5c7 64d 650 61a 8f2'],
  [228, '5b9-5ba 5c2'],
  [214, '5bf'],
  [230, 'fb1e 618-619 64b-64c 64e-64f 651-652 670 711 8f0-8f1'],
  [232, '5c1'],
  [1, '5bc'],
];

export const generalClass = memo((code): number => {
  if (code < 0x300 || !isMark(code)) return 0;
  for (const [value, text] of USUAL) if (readRanges(text).some(([first, last]) => code >= first && code <= last)) return value;
  let below = 0;
  for (const [sample, value] of SAMPLES) {
    if (isReordered(code, sample)) below = value;
    else if (isReordered(sample, code)) return below + 1;
    // Neither goes in front of the other: the same class, or this one never moves.
    else return isReordered(code, 0x334) || isReordered(0x345, code) ? value : 0;
  }
  return below;
});

const SAMPLES: [number, number][] = [[0x334, 1], [0x93c, 7], [0x94d, 9], [0x321, 202], [0x1dce, 214], [0x31b, 216], [0x302a, 218], [0x316, 220], [0x59a, 222], [0x302e, 224], [0x5ae, 228], [0x300, 230], [0x315, 232], [0x35c, 233], [0x35d, 234], [0x345, 240]]; // prettier-ignore
