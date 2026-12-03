import { describe, expect, it } from 'vitest';
import { initialPrescriptionInputSchema } from './initialPrescriptionInputSchema';

const validInput = {
  treatmentId: 'med_123',
  dispenseQuantity: 30,
  dispenseUnit: 'Each',
  fillsAllowed: 1,
  daysSupply: 30,
  instructions: 'Take one daily'
};

const messages = (input: unknown) =>
  initialPrescriptionInputSchema.safeParse(input).error?.issues.map((i) => i.message) ?? [];

describe('initialPrescriptionInputSchema', () => {
  it('accepts a valid prescription', () => {
    expect(initialPrescriptionInputSchema.safeParse(validInput).success).toBe(true);
  });

  it('reports a missing required field as required', () => {
    const { treatmentId: _omit, ...input } = validInput;
    expect(messages(input)).toEqual(['treatmentId is required']);
  });

  it('reports a wrongly typed required field as a type error', () => {
    expect(messages({ ...validInput, dispenseQuantity: '30' })).toEqual([
      'dispenseQuantity must be a number'
    ]);
  });

  it('reports a wrongly typed optional field as a type error', () => {
    expect(messages({ ...validInput, notes: 5 })).toEqual(['notes must be a string']);
  });

  it('enforces value constraints', () => {
    expect(messages({ ...validInput, fillsAllowed: 12 })).toEqual([
      'fillsAllowed must be 11 or fewer'
    ]);
  });
});
