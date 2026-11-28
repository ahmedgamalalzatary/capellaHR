import { type createDatabase } from '@capella/database';
import { cashierSessions } from '@capella/database/schema';
import { and, eq, isNull } from 'drizzle-orm';

/**
 * A refund needs an open shift at the moment it happens. Tests that refund on a
 * later day than the sale close the fixture's shift and open a fresh one a
 * minute before the refund, as a cashier would that morning.
 *
 * `restore` puts the fixture's shift back, for suites that go on selling on it.
 */
export const openShiftAt = async (
  database: ReturnType<typeof createDatabase>,
  input: { branchId: number; accountId: number; at: Date },
) => {
  const [open] = await database.select().from(cashierSessions).where(and(
    eq(cashierSessions.branchId, input.branchId),
    isNull(cashierSessions.closedAt),
  ));
  if (open) {
    await database.update(cashierSessions).set({
      closedAt: open.openedAt, closedByAccountId: input.accountId,
    }).where(eq(cashierSessions.id, open.id));
  }
  const sessionId = Number((await database.insert(cashierSessions).values({
    branchId: input.branchId,
    openedByAccountId: input.accountId,
    openedAt: new Date(input.at.getTime() - 60_000),
  }))[0].insertId);
  const restore = async () => {
    const [opened] = await database.select().from(cashierSessions)
      .where(eq(cashierSessions.id, sessionId));
    await database.update(cashierSessions).set({
      closedAt: opened!.openedAt, closedByAccountId: input.accountId,
    }).where(eq(cashierSessions.id, sessionId));
    if (open) {
      await database.update(cashierSessions).set({ closedAt: null, closedByAccountId: null })
        .where(eq(cashierSessions.id, open.id));
    }
  };
  return { sessionId, restore };
};
