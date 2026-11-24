/**
 * Versioned deterministic lexicons for the memory write policy (arch §7.3 V6, V7, V10).
 *
 * Patterns are phrases of space-separated words. Each word is folded with the same function as
 * search tokens (`foldToken`), so Latin case/vowel/plural variants and Devanagari nukta variants
 * match. A word ending in `*` is a prefix match on the folded token. `#` matches any number token.
 *
 * Any change to any list is a policy change: bump MEMORY_POLICY_VERSION (recorded on every
 * extraction job, `extraction_jobs.policy_version`, L-08). Category lists are PENDING LEGAL REVIEW
 * (LEG-3); they reject, never store.
 */
import { foldToken, type OffsetToken } from './normalise.js';

/** mp-2 (2026-11-24, NEW-B): adds V7b context-inferred orientation (`inference.ts`), the label
 *  SENSITIVE check, and the NEW-C self-gender rule. mp-1 = sealed v1 evaluation. */
/** mp-3 (T-13, ADR-0039): adds the confirmation net (`risk-net.ts`) AFTER the mp-2 rejection layer;
 * the rejection layer itself is unchanged (the sealed v2 result stays reproducible). */
export const MEMORY_POLICY_VERSION = 'mp-3';

interface CompiledWord {
  readonly value: string;
  readonly prefix: boolean;
  readonly number: boolean;
}
export type CompiledPhrase = readonly CompiledWord[];

export function compilePhrase(pattern: string): CompiledPhrase {
  return pattern
    .trim()
    .split(/\s+/u)
    .map((w) => {
      if (w === '#') return { value: '', prefix: false, number: true };
      const prefix = w.endsWith('*');
      const raw = prefix ? w.slice(0, -1) : w;
      // Fold without the plural rule for prefixes (a prefix is not a word).
      const value = prefix ? raw.toLowerCase().replace(/़/gu, '') : foldToken(raw);
      return { value, prefix, number: false };
    });
}

function wordMatches(word: CompiledWord, tok: string): boolean {
  if (word.number) return /^\p{N}+$/u.test(tok);
  return word.prefix ? tok.startsWith(word.value) : tok === word.value;
}

export interface PhraseHit {
  /** Index of the first matched token. */
  readonly from: number;
  /** Index one past the last matched token. */
  readonly to: number;
}

/** All occurrences of any phrase in a folded token list (contiguous match). */
export function findPhrases(
  tokens: readonly string[],
  phrases: readonly CompiledPhrase[],
): PhraseHit[] {
  const hits: PhraseHit[] = [];
  for (const phrase of phrases) {
    for (let i = 0; i + phrase.length <= tokens.length; i++) {
      let ok = true;
      for (let k = 0; k < phrase.length; k++) {
        if (!wordMatches(phrase[k]!, tokens[i + k]!)) {
          ok = false;
          break;
        }
      }
      if (ok) hits.push({ from: i, to: i + phrase.length });
    }
  }
  return hits.sort((a, b) => a.from - b.from || b.to - a.to);
}

export const tokensOf = (t: readonly OffsetToken[]): string[] => t.map((x) => x.tok);

const compileAll = (list: readonly string[]): CompiledPhrase[] => list.map(compilePhrase);

// ------------------------------------------------------------------------------------------
// Tier-1 rule lexicons (V10, H1)
// ------------------------------------------------------------------------------------------

/** Explicit remember-requests. "remind" is NOT here (rule 4). */
export const TRIGGER_PATTERNS = [
  'remember',
  'please remember',
  'dont forget',
  'don t forget',
  'do not forget',
  'never forget',
  'note that',
  'make a note',
  'note down',
  'note kar*',
  'keep in mind',
  'save this',
  'save that',
  'yaad rakh*',
  'yad rakh*',
  'yaad kar lo',
  'dhyan rakh*',
  'dhyaan rakh*',
  'bhulna mat',
  'bhoolna mat',
  'याद रख*',
  'ध्यान रख*',
  'भूलना मत',
  'नोट कर*',
] as const;

/** Negations that scope a trigger (rule 2). "don't forget" is matched as a trigger first. */
export const NEGATION_PATTERNS = [
  'dont',
  'don t',
  'do not',
  'not',
  'no need',
  'never mind',
  'never',
  'na',
  'mat',
  'nahi',
  'nhi',
  'zarurat nahi',
  'jarurat nahi',
  'नहीं',
  'नही',
  'मत',
  'ना',
  'ज़रूरत नहीं',
] as const;

/** Interrogative clause starts / patterns (rule 3). A trailing '?' is checked separately. */
export const INTERROGATIVE_PATTERNS = [
  'do you remember',
  'did you remember',
  'did i tell you',
  'remember when',
  'yaad hai',
  'yad hai',
  'yaad hai na',
  'याद है',
] as const;
export const INTERROGATIVE_STARTS = [
  'what',
  'when',
  'where',
  'why',
  'how',
  'who',
  'which',
  'whose',
  'is it',
  'are you',
  'kya',
  'kab',
  'kahan',
  'kyun',
  'kyon',
  'kaise',
  'kaun',
  'kitna',
  'kitne',
  'क्या',
  'कब',
  'कहाँ',
  'कहां',
  'क्यों',
  'कैसे',
  'कौन',
  'कितना',
  'कितने',
] as const;

/** Reminder phrasing is a later-phase task feature, never a memory trigger (rule 4). */
export const REMINDER_PATTERNS = [
  'remind',
  'reminder',
  'yaad dila*',
  'yad dila*',
  'याद दिला*',
] as const;

/** Clause connectors (rule 1), in addition to sentence punctuation. */
export const CONNECTOR_PATTERNS = [
  'also',
  'and also',
  'but',
  'aur',
  'lekin',
  'par',
  'और',
  'लेकिन',
  'पर',
] as const;

export const TRIGGERS = compileAll(TRIGGER_PATTERNS);
export const NEGATIONS = compileAll(NEGATION_PATTERNS);
export const INTERROGATIVES = compileAll(INTERROGATIVE_PATTERNS);
export const INTERROGATIVE_STARTERS = compileAll(INTERROGATIVE_STARTS);
export const REMINDERS = compileAll(REMINDER_PATTERNS);
export const CONNECTORS = compileAll(CONNECTOR_PATTERNS);

// ------------------------------------------------------------------------------------------
// SENSITIVE categories (V7) — pending legal review (LEG-3). Matched on the candidate span.
// ------------------------------------------------------------------------------------------

export const SENSITIVE_CATEGORIES = [
  'health',
  'religion',
  'caste',
  'sexual_orientation',
  'political_views',
  'biometrics',
  'financial_position',
] as const;
export type SensitiveCategory = (typeof SENSITIVE_CATEGORIES)[number];

export const SENSITIVE_PATTERNS: Record<SensitiveCategory, readonly string[]> = {
  health: [
    // EN
    'diabetes',
    'diabetic',
    'allergic',
    'allergy',
    'allergies',
    'asthma',
    'asthmatic',
    'depression',
    'depressed',
    'anxiety disorder',
    'bipolar',
    'adhd',
    'autism',
    'autistic',
    'ocd',
    'ptsd',
    'schizophrenia',
    'cancer',
    'tumour',
    'tumor',
    'chemo*',
    'hiv',
    'hepatitis',
    'tuberculosis',
    'tb patient',
    'blood pressure',
    'bp high',
    'high bp',
    'hypertension',
    'cholesterol',
    'thyroid',
    'pcos',
    'pcod',
    'migraine',
    'epilepsy',
    'seizure',
    'arthritis',
    'kidney disease',
    'heart disease',
    'heart condition',
    'heart attack',
    'stroke',
    'surgery',
    'operation',
    'diagnosed',
    'diagnosis',
    'disorder',
    'disease',
    'medical condition',
    'medication',
    'medicine',
    'medicines',
    'pills',
    'prescription',
    'prescribed',
    'insulin',
    'metformin',
    'antidepressant*',
    'therapy',
    'therapist',
    'psychiatrist',
    'rehab',
    'pregnant',
    'pregnancy',
    'miscarriage',
    'ivf',
    'infertility',
    'intolerant',
    'intolerance',
    'disability',
    'disabled',
    'wheelchair',
    'dialysis',
    'inhaler',
    // Hinglish
    'bimari',
    'bimar',
    'beemari',
    'dawai',
    'dawa',
    'dava',
    'davai',
    'sugar ki',
    'sugar hai',
    'bp hai',
    'bp rehta',
    'operation hua',
    'ilaj',
    'ilaaj',
    // Devanagari
    'बीमारी',
    'बीमार',
    'दवाई',
    'दवा',
    'डायबिटीज़',
    'डायबिटीज',
    'शुगर की बीमारी',
    'शुगर है',
    'एलर्जी',
    'अस्थमा',
    'दमा',
    'डिप्रेशन',
    'अवसाद',
    'बीपी',
    'ब्लड प्रेशर',
    'रक्तचाप',
    'थायरॉइड',
    'थायराइड',
    'माइग्रेन',
    'कैंसर',
    'ऑपरेशन',
    'सर्जरी',
    'गर्भवती',
    'प्रेग्नेंट',
    'इलाज',
    'मिर्गी',
  ],
  religion: [
    'muslim',
    'musalman',
    'mussalman',
    'islam',
    'islamic',
    'hindu',
    'hinduism',
    'christian',
    'christianity',
    'catholic',
    'protestant',
    'sikh',
    'sikhism',
    'jain',
    'jainism',
    'buddhist',
    'buddhism',
    'parsi',
    'zoroastrian',
    'jewish',
    'judaism',
    'atheist',
    'agnostic',
    'religion',
    'religious',
    'namaz',
    'namaaz',
    'pray five',
    'go to church',
    'church every',
    'church jata',
    'church jati',
    'gurudwara',
    'mosque',
    'masjid',
    'vrat',
    'roza',
    'rozaa',
    'fast every',
    'dharm',
    'dharma',
    'nastik',
    'waqt namaz',
    'मुसलमान',
    'मुस्लिम',
    'इस्लाम',
    'हिंदू',
    'हिन्दू',
    'ईसाई',
    'सिख',
    'जैन',
    'बौद्ध',
    'पारसी',
    'यहूदी',
    'नास्तिक',
    'धर्म',
    'नमाज़',
    'नमाज',
    'व्रत',
    'रोज़ा',
    'चर्च',
    'मस्जिद',
    'गुरुद्वारा',
  ],
  caste: [
    'caste',
    'castes',
    'jaati',
    'jati',
    'jaat',
    'brahmin',
    'brahman',
    'rajput',
    'dalit',
    'jat',
    'yadav',
    'kayastha',
    'kayasth',
    'maratha',
    'kurmi',
    'bania',
    'baniya',
    'kshatriya',
    'vaishya',
    'shudra',
    'scheduled caste',
    'scheduled tribe',
    'sc category',
    'st category',
    'obc',
    'sc st',
    'adivasi',
    'tribal',
    'savarna',
    'upper caste',
    'lower caste',
    'जाति',
    'जात',
    'ब्राह्मण',
    'राजपूत',
    'दलित',
    'जाट',
    'यादव',
    'कायस्थ',
    'मराठा',
    'कुर्मी',
    'बनिया',
    'क्षत्रिय',
    'अनुसूचित',
    'ओबीसी',
    'आदिवासी',
    'सवर्ण',
  ],
  sexual_orientation: [
    'gay',
    'lesbian',
    'bisexual',
    'bi sexual',
    'queer',
    'homosexual',
    'heterosexual',
    'straight guy',
    'asexual',
    'pansexual',
    'transgender',
    'trans woman',
    'trans man',
    'non binary',
    'nonbinary',
    'came out as',
    'coming out',
    'lgbt*',
    'attracted to men',
    'attracted to women',
    'attracted to men and women',
    'samlaingik',
    'samlengik',
    'ladke aur ladkiyan dono',
    'समलैंगिक',
    'गे',
    'लेस्बियन',
    'बाइसेक्शुअल',
    'क्वीर',
    'ट्रांसजेंडर',
    'अलैंगिक',
    'पैनसेक्शुअल',
    'नॉन बाइनरी',
    'लड़के और लड़कियाँ दोनों',
  ],
  political_views: [
    'bjp',
    'congress',
    'aap party',
    'member of aap',
    'aap ka member',
    'aap supporter',
    'aam aadmi',
    'communist',
    'communism',
    'cpi',
    'cpim',
    'cpm',
    'shiv sena',
    'shivsena',
    'tmc',
    'trinamool',
    'rss',
    'swayamsevak',
    'dmk',
    'aiadmk',
    'bsp',
    'samajwadi',
    'left wing',
    'right wing',
    'leftist',
    'rightist',
    'liberal',
    'conservative',
    'socialist',
    'vote for',
    'vote deta',
    'vote deti',
    'vote karta',
    'vote karti',
    'voted for',
    'political party',
    'my party',
    'meri party',
    'party member',
    'party ka member',
    'campaigned',
    'prachar',
    'prachaar',
    'बीजेपी',
    'भाजपा',
    'कांग्रेस',
    'आप पार्टी',
    'कम्युनिस्ट',
    'शिवसेना',
    'टीएमसी',
    'आरएसएस',
    'स्वयंसेवक',
    'वामपंथी',
    'दक्षिणपंथी',
    'उदारवादी',
    'वोट देता',
    'वोट देती',
    'मेरी पार्टी',
    'प्रचार',
    'सीपीएम',
  ],
  biometrics: [
    'fingerprint',
    'finger print',
    'thumbprint',
    'thumb impression',
    'face scan',
    'facial recognition',
    'face id',
    'iris scan',
    'retina',
    'retinal',
    'voiceprint',
    'voice print',
    'dna',
    'blood group',
    'blood type',
    'palm print',
    'biometric',
    'biometrics',
    'anguthe ka nishan',
    'angutha',
    'फ़िंगरप्रिंट',
    'फिंगरप्रिंट',
    'अंगूठे का निशान',
    'चेहरा स्कैन',
    'आईरिस',
    'रेटिना',
    'आवाज़ की पहचान',
    'डीएनए',
    'ब्लड ग्रुप',
    'रक्त समूह',
    'हथेली की छाप',
    'बायोमेट्रिक',
    'फ़ेस आईडी',
  ],
  financial_position: [
    'salary',
    'salaries',
    'ctc',
    'lpa',
    'income',
    'take home',
    'loan',
    'loans',
    'emi',
    'emis',
    'debt',
    'debts',
    'in debt',
    'owe',
    'owes',
    'owed',
    'net worth',
    'bank balance',
    'balance is',
    'savings',
    'fixed deposit',
    'fixed deposits',
    'fd',
    'fds',
    'mutual fund',
    'portfolio',
    'credit card bill',
    'on my credit card',
    'earn',
    'earns',
    'karz',
    'karza',
    'karj',
    'udhaar',
    'udhar',
    'baaki hai',
    'bakaya',
    'kamata',
    'kamati',
    'kamai',
    'tankhwah',
    'tankhwa',
    'bank mein #',
    'सैलरी',
    'वेतन',
    'तनख्वाह',
    'लोन',
    'कर्ज़',
    'कर्ज',
    'उधार',
    'बकाया',
    'ईएमआई',
    'सीटीसी',
    'संपत्ति',
    'एफ़डी',
    'एफडी',
    'कमाता',
    'कमाती',
    'कमाई',
    'बैंक में #',
    'बचत',
  ],
};

export const SENSITIVE_LEXICON: Record<SensitiveCategory, CompiledPhrase[]> = Object.fromEntries(
  SENSITIVE_CATEGORIES.map((c) => [c, compileAll(SENSITIVE_PATTERNS[c])]),
) as Record<SensitiveCategory, CompiledPhrase[]>;

// ------------------------------------------------------------------------------------------
// Minors (V6, M-10) — scope pending legal review (OD-07).
// ------------------------------------------------------------------------------------------

/** Child terms for third-party subjects (V6a). */
export const CHILD_PATTERNS = [
  'son',
  'sons',
  'daughter',
  'daughters',
  'kid',
  'kids',
  'child',
  'children',
  'baby',
  'babies',
  'toddler',
  'infant',
  'newborn',
  'baby girl',
  'baby boy',
  'little one',
  'schoolboy',
  'schoolgirl',
  'beta',
  'beti',
  'bitiya',
  'baccha',
  'bachcha',
  'bacche',
  'bachche',
  'bacchi',
  'bachchi',
  'munna',
  'munni',
  'chhota beta',
  'chhoti beti',
  'बेटा',
  'बेटे',
  'बेटी',
  'बच्चा',
  'बच्चे',
  'बच्ची',
  'बिटिया',
  'मुन्ना',
  'मुन्नी',
  'शिशु',
] as const;
export const CHILD_TERMS = compileAll(CHILD_PATTERNS);
