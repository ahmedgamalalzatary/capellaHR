import { describe, expect, it } from 'vitest';

import { bookingDiscountSchema, discountedBookingValue } from '../../../../src/index.ts';

describe('booking discount', () => {
  it('takes a percentage off every waiting service, before and after a first sale', () => {
    const discount = { kind: 'percentage' as const, value: '10.00' };
    expect(discountedBookingValue({ prices: ['200.00', '150.00', null], discount, anySold: false })).toBe(31500n);
    expect(discountedBookingValue({ prices: ['150.00'], discount, anySold: true })).toBe(13500n);
  });

  it('gives a fixed amount once and never goes below zero', () => {
    const discount = { kind: 'fixed' as const, value: '50.00' };
    expect(discountedBookingValue({ prices: ['200.00'], discount, anySold: false })).toBe(15000n);
    expect(discountedBookingValue({ prices: ['200.00'], discount, anySold: true })).toBe(20000n);
    expect(discountedBookingValue({ prices: ['30.00'], discount, anySold: false })).toBe(0n);
  });

  it('refuses zero and percentages above 100', () => {
    expect(bookingDiscountSchema.safeParse({ kind: 'fixed', value: '0' }).success).toBe(false);
    expect(bookingDiscountSchema.safeParse({ kind: 'percentage', value: '101' }).success).toBe(false);
    expect(bookingDiscountSchema.parse({ kind: 'percentage', value: '10' })).toEqual({ kind: 'percentage', value: '10.00' });
  });
});
