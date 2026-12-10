import * as zod from 'zod';
import { CALENDAR_DATE_FORMAT } from '../../../utils/formatDate';
import { differenceInHours, isToday, parse } from 'date-fns';

export const NOTES_MAX_LENGTH = 210;

const isNotInThePast = (value: string) => {
  const parsed = parse(value, CALENDAR_DATE_FORMAT, new Date());
  return differenceInHours(parsed, new Date()) >= 0 || isToday(parsed);
};

// Zod 4 reports both missing and wrongly-typed values as `invalid_type`;
// a missing value has `input === undefined`.
const typeError =
  (requiredMessage: string, invalidTypeMessage: string) => (issue: { input?: unknown }) =>
    issue.input === undefined ? requiredMessage : invalidTypeMessage;

export const initialPrescriptionInputSchema = zod.object({
  externalId: zod.string({ error: 'externalId must be a string' }).optional(),
  treatmentId: zod
    .string({ error: typeError('treatmentId is required', 'treatmentId must be a string') })
    .min(1, 'treatmentId is required'),
  dispenseQuantity: zod
    .number({
      error: typeError('dispenseQuantity is required', 'dispenseQuantity must be a number')
    })
    .positive('dispenseQuantity must be greater than 0'),
  dispenseUnit: zod
    .string({ error: typeError('dispenseUnit is required', 'dispenseUnit must be a string') })
    .min(1, 'dispenseUnit is required'),
  dispenseAsWritten: zod.boolean({ error: 'dispenseAsWritten must be a boolean' }).optional(),
  fillsAllowed: zod
    .number({ error: typeError('fillsAllowed is required', 'fillsAllowed must be a number') })
    .min(1, 'fillsAllowed must be 1 or greater')
    .max(11, 'fillsAllowed must be 11 or fewer'),
  daysSupply: zod
    .number({ error: typeError('daysSupply is required', 'daysSupply must be a number') })
    .min(1, 'daysSupply must be 1 or greater'),
  instructions: zod
    .string({ error: typeError('instructions is required', 'instructions must be a string') })
    // Check that value isn't just whitespace
    .refine((value) => value.trim().length > 0, 'instructions is required'),
  notes: zod
    .string({ error: 'notes must be a string' })
    .max(NOTES_MAX_LENGTH, `notes must be ${NOTES_MAX_LENGTH} characters or fewer`)
    .optional(),
  doNotFillBeforeDate: zod
    .string({ error: 'doNotFillBeforeDate must be a string' })
    .optional()
    .refine(
      (value) => !value || isNotInThePast(value),
      `doNotFillBeforeDate must be today or a future date in ${CALENDAR_DATE_FORMAT} format`
    )
});

export type InitialPrescriptionInput = zod.infer<typeof initialPrescriptionInputSchema>;
