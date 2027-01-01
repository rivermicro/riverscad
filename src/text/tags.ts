// Scripts and languages: which script a text is in, and the names that fonts have for them.

const CODES = 'Latn Grek Cyrl Hebr Arab Hani Hira Kana Hang Thai Deva Beng Guru Gujr Orya Taml Telu Knda Mlym Sinh Laoo Tibt Mymr Geor Ethi Khmr Mong Armn Cher Cans Ogam Runr Bopo Yiii Ital Goth Dsrt Syrc Thaa Nkoo Samr Mand Tglg Hano Buhd Tagb Limb Tale Linb Ugar Shaw Osma Cprt Brai Bugi Copt Talu Glag Tfng Sylo Xpeo Khar Bali Xsux Phnx Phag Sund Lepc Olck Vaii Saur Kali Rjng Lyci Cari Lydi Cham Lana Tavt Avst Egyp Lisu Bamu Java Mtei Armi Sarb Prti Phli Orkh Kthi Batk Brah Cakm Merc Mero Plrd Shrd Sora Takr Bass Aghb Dupl Elba Gran Khoj Sind Lina Mahj Mani Mend Modi Mroo Nbat Narb Perm Hmng Palm Pauc Phlp Sidd Tirh Wara Ahom Hluw Hatr Mult Hung Sgnw Adlm Bhks Marc Osge Tang Newa Gonm Nshu Soyo Zanb Dogr Gong Rohg Maka Medf Sogo Sogd Elym Nand Hmnp Wcho Chrs Diak Kits Yezi Vith Todr Gara Ougr Tutg Sunu Kawi Cpmn Gukh Tnsa Krai Toto Nagm Onao'; // prettier-ignore
const LEFTWARD = new Set('Hebr Arab Syrc Thaa Nkoo Samr Mand Adlm Rohg Mani Mend Phlp Phli Prti Phnx Armi Sogd Sogo Nbat Narb Sarb Palm Hatr Khar Lydi Cprt Avst Merc Mero Orkh Elym Chrs Yezi Gara Ougr'.split(' ')); // prettier-ignore

let patterns: [string, RegExp][] | undefined;
const scriptOf = new Map<number, string | undefined>();

/** The script of a text, such as `Latn`. Undefined if it has none, as with only digits, or more than one. */
export function guessScript(text: string): string | undefined {
  patterns ??= CODES.split(' ').flatMap(makePattern);
  let found: string | undefined;
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if (!scriptOf.has(code)) scriptOf.set(code, patterns.find(([, pattern]) => pattern.test(character))?.[0]);
    const script = scriptOf.get(code);
    if (!script || script === found) continue;
    if (found) return undefined;
    found = script;
  }
  return found;
}

function makePattern(code: string): [string, RegExp][] {
  try {
    return [[code, new RegExp(`^\\p{Script=${code}}$`, 'u')]];
  } catch {
    return []; // newer than what runs this
  }
}

export const isRightToLeft = (script: string | undefined): boolean => !!script && LEFTWARD.has(script);

// ---- The options script and direction of text()

const VARIANTS: Record<string, string> = { Aran: 'Arab', Cyrs: 'Cyrl', Geok: 'Geor', Qaac: 'Copt', Syre: 'Syrc', Syrj: 'Syrc', Syrn: 'Syrc' };

/** The four letters of a script, such as `Arab` for `arabic`. Without one, that of the text, if it has just one. */
export function readScript(wanted: string, text: string): string | undefined {
  if (!wanted) return guessScript(text);
  if (!/^[a-z]{4}/i.test(wanted)) return wanted;
  const code = wanted.slice(0, 1).toUpperCase() + wanted.slice(1, 4).toLowerCase();
  return VARIANTS[code] ?? code;
}

const DIRECTIONS = { l: 'ltr', r: 'rtl', t: 'ttb', b: 'btt' } as const;

/** Only the first letter counts. Without a valid one, it is the direction of the script. */
export function readDirection(wanted: string, script: string | undefined): 'ltr' | 'rtl' | 'ttb' | 'btt' {
  return DIRECTIONS[wanted.slice(0, 1).toLowerCase() as keyof typeof DIRECTIONS] ?? (isRightToLeft(script) ? 'rtl' : 'ltr');
}

// ---- Names in fonts

/** For scripts whose name in fonts is not their code in small letters. Newer names first. */
const SCRIPTS: Record<string, string[]> = {
  Beng: ['bng3', 'bng2', 'beng'], Deva: ['dev3', 'dev2', 'deva'], Gujr: ['gjr3', 'gjr2', 'gujr'], Guru: ['gur3', 'gur2', 'guru'], Knda: ['knd3', 'knd2', 'knda'], Mlym: ['mlm3', 'mlm2', 'mlym'], Orya: ['ory3', 'ory2', 'orya'], Taml: ['tml3', 'tml2', 'taml'], Telu: ['tel3', 'tel2', 'telu'], Mymr: ['mym2', 'mymr'], // prettier-ignore
  Hira: ['kana'], Kana: ['kana'], Hrkt: ['kana'], Laoo: ['lao '], Yiii: ['yi  '], Nkoo: ['nko '], Vaii: ['vai '], Zyyy: [], Zinh: [], Zzzz: [], // prettier-ignore
};

export const scriptTags = (script: string | undefined): string[] => (script ? (SCRIPTS[script] ?? [script.toLowerCase().padEnd(4)]) : []);

/** Only languages that fonts are known to treat in a way of their own. */
const LANGUAGES: Record<string, string> = {
  ar: 'ARA', az: 'AZE', ba: 'BSH', be: 'BEL', bg: 'BGR', bn: 'BEN', br: 'BRE', bs: 'BOS', ca: 'CAT', crh: 'CRT', cs: 'CSY', cv: 'CHU', cy: 'WEL', da: 'DAN', de: 'DEU', el: 'ELL', en: 'ENG', eo: 'NTO', es: 'ESP', et: 'ETI', eu: 'EUQ', fa: 'FAR', fi: 'FIN', fr: 'FRA', ga: 'IRI', gl: 'GAL', gu: 'GUJ', ha: 'HAU', he: 'IWR', hi: 'HIN', hr: 'HRV', hu: 'HUN', hy: 'HYE', id: 'IND', is: 'ISL', it: 'ITA', ja: 'JAN', ka: 'KAT', kk: 'KAZ', kmr: 'KUR', kn: 'KAN', ko: 'KOR', ks: 'KSH', ku: 'KUR', ky: 'KIR', lb: 'LTZ', lo: 'LAO', lt: 'LTH', lv: 'LVI', mk: 'MKD', ml: 'MAL', mn: 'MNG', mo: 'MOL', mr: 'MAR', ms: 'MLY', mt: 'MTS', nb: 'NOR', ne: 'NEP', nl: 'NLD', nn: 'NYN', no: 'NOR', pa: 'PAN', pl: 'PLK', ps: 'PAS', pt: 'PTG', rm: 'RMS', ro: 'ROM', ru: 'RUS', sa: 'SAN', sd: 'SND', se: 'NSM', sk: 'SKY', sl: 'SLV', sq: 'SQI', sr: 'SRB', sv: 'SVE', sw: 'SWK', syr: 'SYR', ta: 'TAM', te: 'TEL', tg: 'TAJ', th: 'THA', tk: 'TKM', tr: 'TRK', tt: 'TAT', ug: 'UYG', uk: 'UKR', ur: 'URD', uz: 'UZB', vi: 'VIT', yi: 'JII', zh: 'ZHS', // prettier-ignore
};

/** The font's names for a language such as `sr` or `en-GB`. */
export function languageTags(language: string): string[] {
  const [main, ...more] = language.toLowerCase().split(/[-_]/);
  if (main === 'zh' && more.some((part) => ['tw', 'hant', 'mo'].includes(part))) return ['ZHT '];
  if (main === 'zh' && more.includes('hk')) return ['ZHH ', 'ZHT '];
  const tag = LANGUAGES[main!];
  if (tag) return [tag.padEnd(4)];
  return /^[a-z]{3}$/.test(main!) ? [main!.toUpperCase().padEnd(4)] : [];
}
