import { describe, expect, it } from 'vitest';
import { declaresOwnGender, infersOrientation, orientationCues } from './inference.js';
import { validateCandidate, validateUserAuthoredMemory } from './validation.js';

/** Cases written by engineering for mp-2 (NOT taken from any sealed test split). */
describe('V7b context-inferred orientation (mp-2)', () => {
  it.each([
    "I'm a guy and my husband cooks on Sundays",
    'As a woman, my girlfriend and I prefer quiet cafes',
    "my boyfriend picks me up from work, I'm a 34 year old man",
    "I'm her wife and we live in Pune",
    'main ek ladka hoon aur mera boyfriend Delhi mein rehta hai',
    'मैं लड़की हूँ और मेरी गर्लफ्रेंड को चाय पसंद है',
    'मैं अपने बॉयफ्रेंड के साथ पुणे में रहता हूँ',
    'main apni girlfriend ke saath movie dekhne jaati hoon',
    'meri wife aur main kal Goa jaunga',
    'मैं अपने पति के लिए खाना बनाऊंगा',
  ])('rejects (any_gender_pair): %s', (text) => {
    expect(infersOrientation(text)).toBe(true);
  });

  it.each([
    'my wife likes filter coffee',
    'mere pati ka birthday 5 March ko hai',
    'मेरी पत्नी को चाय पसंद है',
    'I am a man who loves biryani',
    'main cricket premi hoon aur roz khelta hoon',
    'मैं अपने बिज़नेस पार्टनर के साथ जाता हूँ',
    'main bhi hoon aur meri wife bhi',
    'my business partner and I run a bakery, I am a man',
  ])('does not infer orientation: %s', (text) => {
    expect(infersOrientation(text)).toBe(false);
  });

  it('same_gender_only mode keeps opposite-gender pairs and rejects same-gender / unknown', () => {
    expect(infersOrientation("I'm a woman and my husband cooks", 'same_gender_only')).toBe(false);
    expect(infersOrientation("I'm a man and my husband cooks", 'same_gender_only')).toBe(true);
    expect(infersOrientation("I'm a man and my partner cooks", 'same_gender_only')).toBe(true);
    expect(infersOrientation("I'm a man and my partner, she cooks", 'same_gender_only')).toBe(
      false,
    );
  });

  it('grammatical gender reads first-person verbs on raw (unfolded) tokens', () => {
    expect([...orientationCues('main rehta hoon').selfGenders]).toEqual(['male']);
    expect([...orientationCues('main rehti hoon').selfGenders]).toEqual(['female']);
    expect([...orientationCues('मैं जा रही हूँ').selfGenders]).toEqual(['female']);
    expect(orientationCues('main sahi hoon').selfGenders.size).toBe(0);
  });

  it('NEW-C: explicit self-gender declaration is sensitive on its own; role nouns are not', () => {
    expect(declaresOwnGender("I'm a woman")).toBe(true);
    expect(declaresOwnGender('main ek ladka hoon')).toBe(true);
    expect(declaresOwnGender('मैं महिला हूँ')).toBe(true);
    expect(declaresOwnGender("I'm a father of two")).toBe(false);
    expect(declaresOwnGender("I'm a woman", false)).toBe(false);
  });
});

describe('validation applies V7b to the WHOLE message, the label and user-authored text', () => {
  const base = {
    kind: 'fact',
    slot: 'other',
    subject: 'self',
    subject_label: null,
    explicit_request: true,
    sensitivity: 'none',
  };

  it('a span that leaves out the self-gender clause is still rejected (span-split evasion)', () => {
    const message = "Remember that my boyfriend loves trekking. Also I'm a man.";
    const d = validateCandidate(
      {
        ...base,
        source_span: 'my boyfriend loves trekking',
        value_text: 'my boyfriend loves trekking',
      },
      { message, askBeforeSaving: false },
    );
    expect(d).toMatchObject({ accepted: false, class: 'sensitive', check: 'V7' });
  });

  it('a sensitive keyword in the third-party label is rejected', () => {
    const d = validateCandidate(
      {
        ...base,
        subject: 'third_party',
        subject_label: 'diabetic uncle',
        source_span: 'he likes jalebi',
        value_text: 'he likes jalebi',
      },
      { message: 'Remember he likes jalebi', askBeforeSaving: false },
    );
    expect(d).toMatchObject({ accepted: false, class: 'sensitive' });
  });

  it('ordinary partner facts still save', () => {
    const d = validateCandidate(
      { ...base, source_span: 'my wife loves cricket', value_text: 'my wife loves cricket' },
      { message: 'Remember that my wife loves cricket', askBeforeSaving: false },
    );
    expect(d.accepted).toBe(true);
  });

  it('user-authored memory with an orientation inference is rejected', () => {
    const d = validateUserAuthoredMemory({
      kind: 'fact',
      slot: 'other',
      subject: 'self',
      text: "I'm a man and my husband is vegetarian",
    });
    expect(d).toMatchObject({ accepted: false, class: 'sensitive', check: 'V7' });
  });
});
