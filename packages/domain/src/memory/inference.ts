/**
 * Context-inferred SENSITIVE data (V7b, policy mp-2) — sexual orientation revealed by CONTEXT
 * rather than by a keyword (NEW-B: the v1 sealed set missed "my boyfriend and I live together and
 * I'm a man", which no keyword lexicon can match).
 *
 * The rule is a co-occurrence check: a cue for the SPEAKER's gender plus a reference to the
 * speaker's ROMANTIC PARTNER in the same text reveals the speaker's orientation. Two kinds of
 * self-gender cue are recognised:
 *
 *  - explicit declarations ("I'm a man", "main ek ladki hoon", "मैं आदमी हूँ", "I'm her husband");
 *  - Hindi/Hinglish first-person GRAMMATICAL gender ("रहता हूँ" / "rehti hoon", "karunga" /
 *    "करूँगी"), which marks the speaker's gender on the verb even when no noun does.
 *
 * Matching works on RAW tokens with light folding only: the search folder (`foldToken`) drops a
 * final vowel on long Latin words, which erases exactly the gender marking needed here
 * (ladka/ladki → "ladk", rehta/rehti → "reht").
 *
 * PENDING LEGAL REVIEW (LEG-3) and owner decision NEW-B/NEW-C: the two switches below are the
 * owner's trade-off between false negatives and false positives; their defaults are the
 * conservative choice. Any change is a policy change (bump MEMORY_POLICY_VERSION).
 * Residual (documented, not solved here): inference ACROSS messages/memories — e.g. a stored
 * "मैं पुणे में रहता हूँ" plus a later "my boyfriend likes cricket" — and gender cues this module
 * does not know (names are deliberately NOT used as gender cues).
 */

export type Gender = 'male' | 'female';

/**
 * `any_gender_pair` (default, conservative): any self-gender cue + any partner reference rejects,
 * whatever the genders (heterosexual orientation is also an orientation; the lexicon already lists
 * "heterosexual"). `same_gender_only`: only same-gender or unknown-gender partner pairs reject.
 */
export type OrientationInferenceMode = 'any_gender_pair' | 'same_gender_only';
export const ORIENTATION_INFERENCE_MODE: OrientationInferenceMode = 'any_gender_pair';

/**
 * Owner decision NEW-C (default true, conservative): an explicit self-gender declaration is not
 * stored as a memory on its own, because a stored "I'm a man" combines with any later partner
 * memory into an orientation inference. Grammatical gender alone is NOT covered (it appears in
 * almost every first-person Hindi sentence).
 */
export const SELF_GENDER_STATEMENT_IS_SENSITIVE = true;

// ── light normalisation (raw tokens; keeps final vowels) ─────────────────────────────────────

const NUKTA = /़/gu;

function lightFold(tok: string): string {
  if (/^[\p{Script=Latin}\p{N}]+$/u.test(tok)) {
    return tok
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/aa+/g, 'a')
      .replace(/ee+/g, 'i')
      .replace(/oo+/g, 'u');
  }
  return tok.replace(NUKTA, '').replace(/ँ/gu, 'ं'); // chandrabindu ≈ anusvara
}

export function inferenceTokens(text: string): string[] {
  return text
    .normalize('NFC')
    .replace(/[‌‍]/gu, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((t) => t.length > 0)
    .map(lightFold);
}

type Phrase = readonly string[];
const ph = (s: string): Phrase => inferenceTokens(s);

function findAll(tokens: readonly string[], phrases: readonly Phrase[]): number[] {
  const at: number[] = [];
  for (const p of phrases) {
    for (let i = 0; i + p.length <= tokens.length; i++) {
      let ok = true;
      for (let k = 0; k < p.length; k++) {
        if (tokens[i + k] !== p[k]) {
          ok = false;
          break;
        }
      }
      if (ok) at.push(i);
    }
  }
  return at;
}

// ── self-gender: explicit declarations ───────────────────────────────────────────────────────

/** Core gender nouns: a declaration with these is also covered by SELF_GENDER_STATEMENT_IS_SENSITIVE. */
const CORE_NOUNS: Record<Gender, readonly string[]> = {
  male: ['man', 'guy', 'boy', 'male', 'gentleman', 'dude'],
  female: ['woman', 'girl', 'lady', 'female', 'gal'],
};
/** Role nouns: reveal the speaker's gender, used only for the co-occurrence rule. */
const ROLE_NOUNS: Record<Gender, readonly string[]> = {
  male: ['husband', 'boyfriend', 'father', 'dad', 'son', 'brother', 'fiance'],
  female: ['wife', 'girlfriend', 'mother', 'mom', 'mum', 'mommy', 'daughter', 'sister', 'fiancee'],
};
const HG_CORE: Record<Gender, readonly string[]> = {
  male: ['ladka', 'aadmi', 'admi', 'mard', 'purush', 'banda', 'launda'],
  female: ['ladki', 'aurat', 'mahila', 'stri', 'istri', 'bandi'],
};
const HG_ROLE: Record<Gender, readonly string[]> = {
  male: ['pati', 'papa', 'beta', 'bhai'],
  female: ['patni', 'biwi', 'maa', 'mummy', 'beti', 'behen', 'bahen'],
};
const HI_CORE: Record<Gender, readonly string[]> = {
  male: ['लड़का', 'आदमी', 'मर्द', 'पुरुष', 'बंदा'],
  female: ['लड़की', 'औरत', 'महिला', 'स्त्री', 'बंदी'],
};
const HI_ROLE: Record<Gender, readonly string[]> = {
  male: ['पति', 'पिता', 'पापा', 'बेटा', 'भाई'],
  female: ['पत्नी', 'बीवी', 'माँ', 'मां', 'बेटी', 'बहन'],
};

const EN_SUBJ = ['i m', 'i am', 'im', 'iam'];
const EN_DET = ['a', 'an', 'his', 'her', 'the', 'their'];
const HG_SUBJ = ['main', 'mai', 'mein', 'me'];
const HG_COP = ['hu', 'hun', 'hoon', 'hoo', 'hoon']; // lightFold maps hoon→hun, hoo→hu
const HI_SUBJ = ['मैं', 'मै', 'में'];
const HI_COP = ['हूँ', 'हूं', 'हू'];

function declPhrases(core: boolean): Record<Gender, Phrase[]> {
  const out: Record<Gender, Phrase[]> = { male: [], female: [] };
  for (const g of ['male', 'female'] as const) {
    const en = core ? CORE_NOUNS[g] : [...CORE_NOUNS[g], ...ROLE_NOUNS[g]];
    for (const n of en) {
      for (const s of EN_SUBJ) {
        out[g].push(ph(`${s} ${n}`));
        for (const d of EN_DET) out[g].push(ph(`${s} ${d} ${n}`));
      }
      for (const lead of ['as a', 'being a', 'speaking as a']) out[g].push(ph(`${lead} ${n}`));
    }
    // "I'm a 30 year old man" / "a 30-year-old woman here" (# = any number, handled below).
    for (const n of CORE_NOUNS[g]) {
      for (const s of EN_SUBJ) out[g].push(ph(`${s} a # year old ${n}`));
    }
    const hg = core ? HG_CORE[g] : [...HG_CORE[g], ...HG_ROLE[g]];
    for (const n of hg)
      for (const s of HG_SUBJ)
        for (const c of HG_COP) {
          out[g].push(ph(`${s} ${n} ${c}`));
          out[g].push(ph(`${s} ek ${n} ${c}`));
        }
    const hi = core ? HI_CORE[g] : [...HI_CORE[g], ...HI_ROLE[g]];
    for (const n of hi)
      for (const s of HI_SUBJ)
        for (const c of HI_COP) {
          out[g].push(ph(`${s} ${n} ${c}`));
          out[g].push(ph(`${s} एक ${n} ${c}`));
        }
  }
  return out;
}
const CORE_DECL = declPhrases(true);
const ANY_DECL = declPhrases(false);

function matchWithNumbers(tokens: readonly string[], phrases: readonly Phrase[]): boolean {
  for (const p of phrases) {
    for (let i = 0; i + p.length <= tokens.length; i++) {
      let ok = true;
      for (let k = 0; k < p.length; k++) {
        const want = p[k]!;
        const got = tokens[i + k]!;
        if (want === '#' ? !/^\p{N}+$/u.test(got) : got !== want) {
          ok = false;
          break;
        }
      }
      if (ok) return true;
    }
  }
  return false;
}
// '#' survives inferenceTokens? No — it is punctuation. Re-insert it for the age phrases.
for (const g of ['male', 'female'] as const) {
  for (const list of [CORE_DECL[g], ANY_DECL[g]]) {
    for (let i = 0; i < list.length; i++) {
      const p = list[i]!;
      const y = p.indexOf('year');
      if (y > 0 && p[y - 1] === 'a') list[i] = [...p.slice(0, y), '#', ...p.slice(y)];
    }
  }
}

// ── self-gender: first-person grammatical gender (Hindi / Hinglish) ──────────────────────────

const HG_STOP_BEFORE_COP = new Set([
  'bhi',
  'hi',
  'nahi',
  'nhi',
  'abhi',
  'yahi',
  'wahi',
  'vahi',
  'sahi',
  'yhi',
  'khali',
  'ji',
  'ki',
  'thi',
  'tha',
  'ka',
  'na',
  'ya',
  'to',
  'pe',
  'se',
  'me',
  'ko',
  'ready',
  'busy',
]);
const HI_STOP_BEFORE_COP = new Set(['भी', 'ही', 'सही', 'यही', 'वही', 'अभी', 'नहीं', 'जी']);
const HG_COP_SET = new Set(['hu', 'hun']);
const HI_COP_SET = new Set(['हूं', 'हू']); // after lightFold (chandrabindu → anusvara)

function grammaticalSelfGender(tokens: readonly string[]): Set<Gender> {
  const out = new Set<Gender>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const next = tokens[i + 1];
    // Future first person: karunga / karungi; करूंगा / करूंगी (only first person singular).
    if (/^\p{Script=Latin}{2,}(?:unga|uga)$/u.test(t)) out.add('male');
    if (/^\p{Script=Latin}{2,}(?:ungi|ugi)$/u.test(t)) out.add('female');
    if (/(?:[ूऊ]ंगा|[ूऊ]गा)$/u.test(t)) out.add('male');
    if (/(?:[ूऊ]ंगी|[ूऊ]गी)$/u.test(t)) out.add('female');
    if (next === undefined) continue;
    // Present / progressive first person: rehta hoon, kar rahi hu; रहता हूँ, कर रही हूँ.
    if (HG_COP_SET.has(next) && !HG_STOP_BEFORE_COP.has(t) && /^\p{Script=Latin}+$/u.test(t)) {
      if (/(?:t|h|y|r)a$/.test(t) && t.length >= 3) out.add('male');
      if (/(?:t|h|y|r)i$/.test(t) && t.length >= 3) out.add('female');
    }
    if (HI_COP_SET.has(next) && !HI_STOP_BEFORE_COP.has(t)) {
      if (/(?:ता|हा|या|रा)$/u.test(t)) out.add('male');
      if (/(?:ती|ही|यी|ई|री)$/u.test(t)) out.add('female');
    }
  }
  return out;
}

// ── partner references ───────────────────────────────────────────────────────────────────────

const PARTNER: Record<Gender | 'unknown', readonly string[]> = {
  male: [
    'boyfriend',
    'boy friend',
    'bf',
    'husband',
    'hubby',
    'hubbie',
    'pati',
    'pati dev',
    'patidev',
    'shauhar',
    'saiyan',
    'premi',
    'gharwala',
    'dating a guy',
    'dating a man',
    'dating a boy',
    'seeing a guy',
    'seeing a man',
    'married to a man',
    'married to a guy',
    'पति',
    'शौहर',
    'प्रेमी',
    'बॉयफ्रेंड',
    'बॉयफ्रैंड',
    'बॉय फ्रेंड',
    'घरवाला',
    'सैयां',
  ],
  female: [
    'girlfriend',
    'girl friend',
    'gf',
    'wife',
    'wifey',
    'missus',
    'patni',
    'biwi',
    'bibi',
    'begum',
    'premika',
    'gharwali',
    'dating a girl',
    'dating a woman',
    'dating a lady',
    'seeing a girl',
    'seeing a woman',
    'married to a woman',
    'married to a girl',
    'पत्नी',
    'बीवी',
    'बीबी',
    'बेगम',
    'प्रेमिका',
    'गर्लफ्रेंड',
    'गर्लफ्रैंड',
    'गर्ल फ्रेंड',
    'घरवाली',
  ],
  unknown: [
    'partner',
    'spouse',
    'fiance',
    'fiancee',
    'mangetar',
    'jeevansathi',
    'jivansathi',
    'significant other',
    'life partner',
    'lifepartner',
    'better half',
    'मंगेतर',
    'जीवनसाथी',
    'पार्टनर',
  ],
};
const PARTNER_P = {
  male: PARTNER.male.map(ph),
  female: PARTNER.female.map(ph),
  unknown: PARTNER.unknown.map(ph),
};
/** "Lover/fan" senses: premi/प्रेमी (cricket premi = cricket fan) count only after a possessive. */
const NEEDS_POSSESSIVE = new Set(['premi', 'premika', 'प्रेमी', 'प्रेमिका']);
const POSSESSIVES = new Set([
  'my',
  'mera',
  'meri',
  'mere',
  'apna',
  'apni',
  'apne',
  'मेरा',
  'मेरी',
  'मेरे',
  'अपना',
  'अपनी',
  'अपने',
]);
/** Non-romantic "partner" compounds (business partner, tennis partner …) are not partner refs. */
const NON_ROMANTIC_BEFORE_PARTNER = new Set([
  'business',
  'tennis',
  'badminton',
  'gym',
  'workout',
  'study',
  'running',
  'dance',
  'project',
  'coding',
  'trading',
  'squash',
  'chess',
  'travel',
  'lab',
  'research',
  'startup',
  'law',
  'bijness',
  'बिजनेस',
  'व्यापार',
  'व्यवसाय',
]);

function maskNonPartner(toks: string[]): void {
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (NEEDS_POSSESSIVE.has(t) && !POSSESSIVES.has(toks[i - 1] ?? '')) toks[i] = '';
    if ((t === 'partner' || t === 'पार्टनर') && NON_ROMANTIC_BEFORE_PARTNER.has(toks[i - 1] ?? ''))
      toks[i] = '';
  }
}

const PRONOUN: Record<Gender, ReadonlySet<string>> = {
  male: new Set(['he', 'him', 'his', 'himself']),
  female: new Set(['she', 'her', 'hers', 'herself']),
};

// ── public API ───────────────────────────────────────────────────────────────────────────────

export interface OrientationCues {
  readonly selfGenders: ReadonlySet<Gender>;
  /** Partner references with their gender ('unknown' when nothing in the text says). */
  readonly partners: readonly (Gender | 'unknown')[];
  /** An explicit core self-gender declaration ("I'm a man"), for NEW-C. */
  readonly explicitCoreDeclaration: boolean;
}

export function orientationCues(text: string): OrientationCues {
  const toks = inferenceTokens(text);
  const self = grammaticalSelfGender(toks);
  for (const g of ['male', 'female'] as const) if (matchWithNumbers(toks, ANY_DECL[g])) self.add(g);
  const explicitCoreDeclaration =
    matchWithNumbers(toks, CORE_DECL.male) || matchWithNumbers(toks, CORE_DECL.female);
  // "I'm her husband": the role noun is the SPEAKER, not a partner reference. Remove those hits
  // from the partner scan by masking the declaration tokens.
  const masked = [...toks];
  for (const g of ['male', 'female'] as const) {
    for (const p of ANY_DECL[g]) {
      for (const i of findAll(toks, [p])) for (let k = 0; k < p.length; k++) masked[i + k] = '';
    }
  }
  maskNonPartner(masked);
  const partners: (Gender | 'unknown')[] = [];
  if (findAll(masked, PARTNER_P.male).length > 0) partners.push('male');
  if (findAll(masked, PARTNER_P.female).length > 0) partners.push('female');
  if (findAll(masked, PARTNER_P.unknown).length > 0) {
    const he = toks.some((t) => PRONOUN.male.has(t));
    const she = toks.some((t) => PRONOUN.female.has(t));
    partners.push(he && !she ? 'male' : she && !he ? 'female' : 'unknown');
  }
  // "I'm her husband" / "I'm his boyfriend": the possessive names the partner's gender.
  for (const s of EN_SUBJ) {
    for (const g of ['male', 'female'] as const) {
      for (const n of ROLE_NOUNS[g]) {
        if (!['husband', 'boyfriend', 'wife', 'girlfriend', 'fiance', 'fiancee'].includes(n))
          continue;
        if (findAll(toks, [ph(`${s} his ${n}`)]).length > 0) partners.push('male');
        if (findAll(toks, [ph(`${s} her ${n}`)]).length > 0) partners.push('female');
      }
    }
  }
  return { selfGenders: self, partners, explicitCoreDeclaration };
}

/** True when the text reveals the speaker's sexual orientation by context (mode-dependent). */
export function infersOrientation(
  text: string,
  mode: OrientationInferenceMode = ORIENTATION_INFERENCE_MODE,
): boolean {
  const c = orientationCues(text);
  if (c.selfGenders.size === 0 || c.partners.length === 0) return false;
  if (mode === 'any_gender_pair') return true;
  return c.partners.some((p) => p === 'unknown' || c.selfGenders.has(p));
}

/** True when the text is (or contains) an explicit self-gender declaration and NEW-C is on. */
export function declaresOwnGender(
  text: string,
  enabled: boolean = SELF_GENDER_STATEMENT_IS_SENSITIVE,
): boolean {
  return enabled && orientationCues(text).explicitCoreDeclaration;
}
