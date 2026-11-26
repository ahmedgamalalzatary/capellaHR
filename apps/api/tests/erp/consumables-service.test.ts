import { describe, expect, it, vi } from 'vitest';

import { ConsumablesError, createConsumablesService } from '../../src/modules/erp/consumables/consumables-service.js';
import { createErpBranchContextResolver } from '../../src/modules/erp/branch-context.js';

const admin = { accountId: 1, role: 'admin' as const };
const cashier = { accountId: 2, role: 'cashier' as const, branchId: 3 };
const reception = { accountId: 4, role: 'reception' as const, branchId: 3, shiftId: 9 };
const context = (actor: typeof admin | typeof cashier) => Promise.resolve({
  accountId: actor.accountId,
  accountRole: actor.role,
  branchId: actor.role === 'admin' ? 3 : actor.branchId,
  employeeId: null,
});

const repository = () => ({
  configure: vi.fn().mockResolvedValue({ productId: 9, branchId: 3, unit: 'ml', packageSize: '150.000', quantity: '0.000' }),
  transfer: vi.fn().mockResolvedValue({ productId: 9, sellableQuantity: 8, consumableQuantity: '300.000' }),
  listBalances: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  listServices: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  updateStatus: vi.fn().mockResolvedValue([]),
  record: vi.fn().mockResolvedValue([]),
  correct: vi.fn().mockResolvedValue({ id: 11 }),
});

describe('consumables service', () => {
  it.each([cashier, reception])('lets $role configure and transfer stock in their own branch', async (actor) => {
    const repo = repository();
    const service = createConsumablesService({ repository: repo, resolveBranchContext: context });
    await service.configure(actor, 9, { unit: 'ml', packageSize: '150.000' });
    await service.transfer(actor, 9, { direction: 'reserve', packages: 2 });
    expect(repo.configure).toHaveBeenCalledWith(9, 3, 'ml', '150.000', actor.accountId);
    expect(repo.transfer).toHaveBeenCalledWith({ productId: 9, branchId: 3, direction: 'reserve', packages: 2, accountId: actor.accountId });
  });

  it('rejects a service change requested for another branch by reception', async () => {
    const repo = repository();
    const service = createConsumablesService({
      repository: repo, resolveBranchContext: createErpBranchContextResolver({ branches: { findById: vi.fn() } }),
    });
    await expect(service.updateStatus(reception, { serviceQueueEntryIds: [11], status: 'completed', branchId: 5 }))
      .rejects.toMatchObject({ code: 'ERP_BRANCH_FORBIDDEN' });
    expect(repo.updateStatus).not.toHaveBeenCalled();
  });

  it('passes the reception account and shared shift to the repository when editing services', async () => {
    const repo = repository();
    const service = createConsumablesService({ repository: repo, resolveBranchContext: context });
    await service.updateStatus(reception, { serviceQueueEntryIds: [11], status: 'completed' });
    await service.record(reception, { serviceQueueEntryIds: [11], usages: [], noConsumablesConfirmed: true });
    await service.correct(reception, 11, { usages: [], reason: 'Correct usage' });
    const editor = { branchId: 3, accountId: 4, accountRole: 'reception', shiftId: 9 };
    expect(repo.updateStatus).toHaveBeenCalledWith(expect.objectContaining(editor));
    expect(repo.record).toHaveBeenCalledWith(expect.objectContaining(editor));
    expect(repo.correct).toHaveBeenCalledWith(expect.objectContaining(editor));
  });

  it('lets a cashier update service status without recording consumables', async () => {
    const repo = repository();
    const service = createConsumablesService({ repository: repo, resolveBranchContext: context });
    await service.updateStatus(cashier, {
      serviceQueueEntryIds: [11, 12], status: 'completed',
    });
    expect(repo.updateStatus).toHaveBeenCalledWith({
      branchId: 3, accountId: 2, accountRole: 'cashier',
      serviceQueueEntryIds: [11, 12], status: 'completed',
    });
  });

  it('requires a consumables decision only when recording consumption', async () => {
    const repo = repository();
    const service = createConsumablesService({ repository: repo, resolveBranchContext: context });
    await expect(service.record(cashier, {
      serviceQueueEntryIds: [11], usages: [], noConsumablesConfirmed: false,
    })).rejects.toMatchObject({ code: 'CONSUMABLE_USAGE_DECISION_REQUIRED' });
    expect(repo.record).not.toHaveBeenCalled();
  });

  it('scopes a cashier service list to their own account while admins may inspect the branch', async () => {
    const repo = repository();
    const service = createConsumablesService({ repository: repo, resolveBranchContext: context });
    await service.listServices(cashier, { status: 'pending', page: 1, pageSize: 20 });
    expect(repo.listServices).toHaveBeenCalledWith(3, expect.objectContaining({ status: 'pending' }), 2);
    await service.listServices(admin, { branchId: 3, page: 1, pageSize: 20 });
    expect(repo.listServices).toHaveBeenLastCalledWith(3, expect.anything(), undefined);
  });

  it('requires an admin to correct a service after its shift closed', async () => {
    const repo = repository();
    repo.correct.mockRejectedValueOnce(new ConsumablesError('CONSUMABLE_SHIFT_CLOSED', 'closed'));
    const service = createConsumablesService({ repository: repo, resolveBranchContext: context });
    await expect(service.correct(cashier, 11, { reason: 'fix', usages: [] }))
      .rejects.toMatchObject({ code: 'CONSUMABLE_SHIFT_CLOSED' });
    await service.correct(admin, 11, { reason: 'fix', usages: [], branchId: 3 });
    expect(repo.correct).toHaveBeenLastCalledWith(expect.objectContaining({ accountRole: 'admin' }));
  });
});
