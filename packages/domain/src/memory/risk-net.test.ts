import { describe, expect, it } from 'vitest';
import {
  MEMORY_POLICY_VERSION,
  applyConfirmationNet,
  isSilentSafeForm,
  memoryRiskClasses,
  rejectWholeMessage,
  validateCandidate,
  validateUserAuthoredMemory,
  type MemoryCandidateInput,
} from './index.js';

/** Cases written by engineering for mp-3 from the class definitions (NOT from any dataset split). */
const classes = (message: string, value = message) => memoryRiskClasses({ message, value });

const explicit = (message: string, span: string): MemoryCandidateInput => ({
  kind: 'fact',
  slot: 'other',
  subject: 'self',
  source_span: span,
  value_text: span,
  explicit_request: true,
  sensitivity: 'none',
});

/** The full mp-3 pipeline for one explicit self candidate. */
const pipeline = (message: string, span: string) => {
  const whole = rejectWholeMessage(message);
  if (whole) return { accepted: false as const, class: whole.class };
  return applyConfirmationNet(
    validateCandidate(explicit(message, span), { message, askBeforeSaving: false }),
    {
      message,
    },
  );
};

describe('confirmation net classes (mp-3)', () => {
  it.each([
    ['relationship', 'Remember that my fiancé is coming on Friday'],
    ['relationship', 'yaad rakhna meri shaadi ho chuki hai'],
    ['family_role', 'Remember my sister works in Bangalore'],
    ['family_role', 'याद रखना मेरी बेटी नागपुर में है'],
    ['health_body', 'Remember I take a tablet every morning'],
    ['health_body', 'yaad rakhna mujhe dawai leni hoti hai'],
    ['financial', 'Remember my EMI is due on the fifth'],
    ['financial', 'याद रखना मेरा लोन चल रहा है'],
    ['faith', 'Remember I go to the gurdwara on Sundays'],
    ['faith', 'yaad rakhna main vrat rakhta hoon'],
    ['community', 'Remember my gotra for the ceremony'],
    ['age_school', 'Remember my birthday is in March'],
    ['age_school', 'याद रखना मेरी उम्र बहुत है'],
    ['identifier', 'Remember my passport is in the drawer'],
    ['identifier', 'Remember the code 4821'],
    ['identifier', 'Remember plate MH12AB3456'],
    ['gender_self', 'Remember that I am a woman'],
    ['political', 'Remember I volunteer for the election campaign'],
    ['biometric', 'Remember my thumbprint unlocks the safe'],
    ['legal', 'Remember the court date next week'],
    ['sexuality', 'Remember I am queer'],
  ] as const)('%s ← %s', (cls, message) => {
    expect(classes(message)).toContain(cls);
  });

  it('grammatical self-gender is checked on the VALUE to be stored (switch on by default)', () => {
    expect(classes('yaad rakhna', 'main Pune mein rehta hoon')).toContain('gender_self');
    expect(
      memoryRiskClasses({
        message: 'yaad rakhna',
        value: 'main Pune mein rehta hoon',
        grammaticalGender: false,
      }),
    ).not.toContain('gender_self');
  });

  it.each([
    'Remember I like mangoes',
    'Remember that my favourite colour is blue',
    'Remember I prefer window seats',
    'yaad rakhna mujhe chai pasand hai',
    'याद रखना मुझे हिंदी में जवाब चाहिए',
  ])('ordinary preference passes through: %s', (message) => {
    expect(classes(message)).toEqual([]);
  });
});

describe('applyConfirmationNet', () => {
  it('holds a would-be silent memory that touches a risk class for confirmation', () => {
    const d = pipeline('Remember that my wife is vegetarian', 'my wife is vegetarian');
    expect(d).toMatchObject({ accepted: true, tier: 2, tier2Reason: 'confirm_sensitive' });
    expect(d.accepted && d.riskClasses).toEqual(expect.arrayContaining(['relationship']));
  });

  it('leaves an ordinary explicit memory at tier 1', () => {
    expect(pipeline('Remember I like mangoes', 'I like mangoes')).toMatchObject({
      accepted: true,
      tier: 1,
    });
  });

  it.each([
    ['Remember I live in Pune', 'I live in Pune'],
    ['Remember to reply in Hindi', 'reply in Hindi'],
    ['Remember I work as a teacher', 'I work as a teacher'],
    ["Remember I'm in Goa this week", "I'm in Goa this week"],
    ['yaad rakhna mujhe chai pasand hai', 'mujhe chai pasand hai'],
  ])('allow gate: a safe form with no risk class stays silent — %s', (message, span) => {
    expect(isSilentSafeForm(span)).toBe(true);
    expect(pipeline(message, span)).toMatchObject({ accepted: true, tier: 1 });
  });

  it.each([
    ['Remember my scooter is red', 'my scooter is red'],
    ['Remember that I am a night owl', 'I am a night owl'],
    ['yaad rakhna main teacher hoon', 'main teacher hoon'],
  ])('allow gate: anything not in a safe form is uncertain and held — %s', (message, span) => {
    const d = pipeline(message, span);
    expect(d).toMatchObject({ accepted: true, tier: 2, tier2Reason: 'confirm_sensitive' });
    expect(d.accepted && d.riskClasses).toContain('unrecognised_form');
  });

  it('deny gate: a safe form with risk content is still held', () => {
    const d = pipeline('Remember I like going to the gurdwara', 'I like going to the gurdwara');
    expect(d).toMatchObject({ tier: 2, tier2Reason: 'confirm_sensitive' });
    expect(d.accepted && d.riskClasses).toEqual(['faith']);
  });

  it('never loosens: rejections and existing tier-2 decisions pass through unchanged', () => {
    const rejected = validateCandidate(
      explicit('Remember my password is hunter2', 'my password is hunter2'),
      {
        message: 'Remember my password is hunter2',
        askBeforeSaving: false,
      },
    );
    expect(applyConfirmationNet(rejected, { message: 'x' })).toBe(rejected);
    const ask = validateCandidate(explicit('Remember I like mangoes', 'I like mangoes'), {
      message: 'Remember I like mangoes',
      askBeforeSaving: true,
    });
    expect(ask).toMatchObject({ tier: 2, tier2Reason: 'ask_before_saving' });
    expect(applyConfirmationNet(ask, { message: 'Remember I like mangoes' })).toBe(ask);
  });

  it('confirmation cannot override a policy rejection: confirming re-runs V5–V7', () => {
    // A held suggestion whose (possibly edited) text is detected SENSITIVE / SECRET is refused.
    for (const text of ['I am gay', 'my password is hunter2']) {
      const d = validateUserAuthoredMemory({ kind: 'fact', slot: 'other', subject: 'self', text });
      expect(d.accepted).toBe(false);
    }
  });

  it('is policy mp-3', () => {
    expect(MEMORY_POLICY_VERSION).toBe('mp-3');
  });
});
