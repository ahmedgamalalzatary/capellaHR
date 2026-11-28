export type PayrollCalculationInput = {
  baseSalary: string;
  fullMonthWorkdays: number;
  eligibleWorkdays: number;
  requiredMinutes: number;
  overtimeMinutes: number;
  shortageMinutes: number;
  bonuses: string;
  commission?: string;
  deductions: string;
  commissionDeductions?: string;
  advances: string;
  priorNegativeCarry: string;
  /** Signed: credits the employee for a write-off or cash payment, debits a forfeited salary. */
  deactivationAdjustment?: string;
};

/** Evidence must use the database's absolute instant, independent of its session time zone. */
export const payrollEvidenceTimestamp = (epochSeconds: string | null) => epochSeconds === null
  ? null : new Date(Math.round(Number(epochSeconds) * 1000)).toISOString();

const toCents = (amount: string) => {
  const negative = amount.startsWith('-');
  const unsigned = negative ? amount.slice(1) : amount;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
  return negative ? -cents : cents;
};

const fromCents = (cents: bigint) => {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  return `${negative ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
};

export const settleCommission = (input: {
  earned: string;
  paid: string;
  priorCarry: string;
  reversals: string;
}) => {
  const earned = toCents(input.earned);
  const paid = toCents(input.paid);
  const debt = toCents(input.priorCarry) + toCents(input.reversals);
  const paidApplied = earned < paid ? earned : paid;
  const afterPaid = earned - paidApplied;
  const priorRecovery = afterPaid < debt ? afterPaid : debt;
  return {
    payable: fromCents(afterPaid - priorRecovery),
    paidApplied: fromCents(paidApplied),
    priorRecovery: fromCents(priorRecovery),
    carry: fromCents(debt - priorRecovery + paid - paidApplied),
  };
};

const payrollSnapshotMaxCents = 99_999_999_999_999n;
export const isPayrollSnapshotAmount = (amount: string) => {
  const cents = toCents(amount);
  return cents >= -payrollSnapshotMaxCents && cents <= payrollSnapshotMaxCents;
};

export const monthEnd = (payrollMonth: string) => {
  const [year, monthNumber] = payrollMonth.split('-').map(Number) as [number, number];
  return `${payrollMonth}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, '0')}`;
};

/**
 * The workday count payroll prorates against, derived the same way for a day-based
 * bonus as for the base salary: the length of the month less the weekly days off taken
 * in it. A short month and a month with many days off both raise what a day is worth.
 */
export const fullMonthWorkdaysFor = (input: {
  payrollMonth: string;
  weeklyDaysOff: string[];
}) => {
  const [year, monthNumber] = input.payrollMonth.split('-').map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const takenInMonth = new Set(input.weeklyDaysOff
    .filter((date) => date.startsWith(`${input.payrollMonth}-`))).size;
  return Math.max(0, daysInMonth - takenInMonth);
};

export const bonusDaysAmount = (input: {
  days: number;
  baseSalary: string;
  fullMonthWorkdays: number;
}) => {
  if (!Number.isInteger(input.days) || input.days <= 0) return '0.00';
  const workdays = BigInt(input.fullMonthWorkdays);
  if (workdays <= 0n) return '0.00';
  return fromCents(roundRatio(toCents(input.baseSalary) * BigInt(input.days), workdays));
};

const roundRatio = (numerator: bigint, denominator: bigint) => {
  if (denominator <= 0n) return 0n;
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const rounded = (absolute + denominator / 2n) / denominator;
  return negative ? -rounded : rounded;
};

export const calculatePayroll = (input: PayrollCalculationInput) => {
  const baseSalary = toCents(input.baseSalary);
  const hasAttendanceRate = input.fullMonthWorkdays > 0 && input.requiredMinutes > 0;
  const proratedNumerator = baseSalary * BigInt(input.eligibleWorkdays);
  const proratedDenominator = BigInt(input.fullMonthWorkdays);
  const proratedBase = !hasAttendanceRate
    ? 0n
    : roundRatio(proratedNumerator, proratedDenominator);
  const attendanceRateDenominator = proratedDenominator * BigInt(input.requiredMinutes);
  const overtimeAmount = !hasAttendanceRate
    ? 0n
    : roundRatio(proratedNumerator * BigInt(input.overtimeMinutes), attendanceRateDenominator);
  const attendanceDeductionAmount = !hasAttendanceRate
    ? 0n
    : roundRatio(proratedNumerator * BigInt(input.shortageMinutes), attendanceRateDenominator);
  const netSalary = proratedBase
    + overtimeAmount
    + toCents(input.bonuses)
    + toCents(input.commission ?? '0.00')
    - attendanceDeductionAmount
    - toCents(input.deductions)
    - toCents(input.commissionDeductions ?? '0.00')
    - toCents(input.advances)
    + toCents(input.priorNegativeCarry)
    + toCents(input.deactivationAdjustment ?? '0.00');

  return {
    proratedBase: fromCents(proratedBase),
    overtimeAmount: fromCents(overtimeAmount),
    attendanceDeductionAmount: fromCents(attendanceDeductionAmount),
    netSalary: fromCents(netSalary),
  };
};

/**
 * Splits the attendance deduction into the absent days and the hours short on days
 * worked. Absent days are priced at the same per-minute rate as the total, and the
 * short hours take the rest, so the two always add up to the stored deduction to
 * the cent. `absenceMinutes` already counts an absence without permission twice.
 */
export const splitAttendanceDeduction = (input: {
  baseSalary: string;
  fullMonthWorkdays: number;
  eligibleWorkdays: number;
  requiredMinutes: number;
  shortageMinutes: number;
  absenceMinutes: number;
  attendanceDeductionAmount: string;
}) => {
  const total = toCents(input.attendanceDeductionAmount);
  const absenceMinutes = Math.min(input.absenceMinutes, input.shortageMinutes);
  const priced = input.fullMonthWorkdays > 0 && input.requiredMinutes > 0
    ? roundRatio(
      toCents(input.baseSalary) * BigInt(input.eligibleWorkdays) * BigInt(absenceMinutes),
      BigInt(input.fullMonthWorkdays) * BigInt(input.requiredMinutes),
    )
    : 0n;
  const absence = priced < 0n ? 0n : priced > total ? total : priced;
  return {
    absenceMinutes,
    absenceDeductionAmount: fromCents(absence),
    workShortageMinutes: input.shortageMinutes - absenceMinutes,
    workShortageDeductionAmount: fromCents(total - absence),
  };
};

export const addPayrollMonths = (month: string, offset: number) => {
  const [year, monthNumber] = month.split('-').map(Number) as [number, number];
  const absolute = year * 12 + monthNumber - 1 + offset;
  const targetYear = Math.floor(absolute / 12);
  const targetMonth = absolute % 12 + 1;
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}`;
};

export const isValidInstallmentSchedule = (amount: string, count: number, startMonth: string) => {
  if (!Number.isInteger(count) || count < 1 || count > 12) return false;
  const [year, monthNumber] = startMonth.split('-').map(Number) as [number, number];
  if (year < 1 || year > 9999 || monthNumber < 1 || monthNumber > 12) return false;
  if (toCents(amount) < BigInt(count)) return false;
  return year * 12 + monthNumber - 1 + count - 1 <= 9999 * 12 + 11;
};

export const splitInstallments = (amount: string, count: number, startMonth: string) => {
  if (!isValidInstallmentSchedule(amount, count, startMonth)) {
    throw new RangeError('Invalid advance installment schedule');
  }
  const total = toCents(amount);
  const installment = total / BigInt(count);
  const finalInstallment = total - installment * BigInt(count - 1);
  return Array.from({ length: count }, (_, index) => ({
    ordinal: index + 1,
    payrollMonth: addPayrollMonths(startMonth, index),
    amount: fromCents(index === count - 1 ? finalInstallment : installment),
  }));
};

export const payrollMonthStart = (month: string) => `${month}-01`;
export const calendarMonthInTimeZone = (instant: Date, timeZone = 'Africa/Cairo') => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit',
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  return `${value('year')}-${value('month')}`;
};
