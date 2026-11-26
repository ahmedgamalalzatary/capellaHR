import type {
  ConfigureConsumableInput,
  CorrectServiceExecutionInput,
  ListConsumableBalancesQuery,
  ListConsumableServicesQuery,
  RecordServiceConsumptionsInput,
  TransferConsumableStockInput,
  UpdateServiceExecutionStatusInput,
} from '@capella/contracts';

import type { ErpBranchContextResolver } from '../branch-context.js';
import type { ErpAccountIdentity } from '../hr-capabilities.js';

export type ConsumablesActor = ErpAccountIdentity | { role: 'reception'; accountId: number; branchId: number; shiftId: number };

export type ConsumableServiceEditor = { branchId: number; accountId: number } & (
  | { accountRole: ErpAccountIdentity['role'] }
  | { accountRole: 'reception'; shiftId: number }
);

export type ConsumablesErrorCode =
  | 'CONSUMABLE_PRODUCT_NOT_FOUND'
  | 'CONSUMABLE_NOT_CONFIGURED'
  | 'CONSUMABLE_BALANCE_NOT_ZERO'
  | 'CONSUMABLE_INSUFFICIENT_SELLABLE_STOCK'
  | 'CONSUMABLE_INSUFFICIENT_BALANCE'
  | 'CONSUMABLE_UNIT_MISMATCH'
  | 'CONSUMABLE_SERVICE_NOT_FOUND'
  | 'CONSUMABLE_SERVICE_ALREADY_COMPLETED'
  | 'CONSUMABLE_SERVICE_NOT_COMPLETED'
  | 'CONSUMABLE_SERVICE_CANCELLED'
  | 'CONSUMABLE_USAGE_DECISION_REQUIRED'
  | 'CONSUMABLE_DUPLICATE_USAGE'
  | 'CONSUMABLE_SERVICES_MUST_MATCH'
  | 'CONSUMABLE_SHIFT_CLOSED';

export class ConsumablesError extends Error {
  constructor(public readonly code: ConsumablesErrorCode, message: string) {
    super(message);
    this.name = 'ConsumablesError';
  }
}

export interface ConsumablesRepository {
  configure(productId: number, branchId: number, unit: 'ml' | 'gm', packageSize: string, accountId: number): Promise<unknown>;
  transfer(input: { productId: number; branchId: number; direction: 'reserve' | 'return'; packages: number; batches?: import("@capella/contracts").BatchSelection[] | undefined; note?: string; accountId: number }): Promise<unknown>;
  listBalances(branchId: number, query: ListConsumableBalancesQuery): Promise<{ items: unknown[]; total: number }>;
  listServices(branchId: number, query: ListConsumableServicesQuery, openedByAccountId?: number): Promise<{ items: unknown[]; total: number }>;
  updateStatus(input: ConsumableServiceEditor & { serviceQueueEntryIds: number[]; status: 'pending' | 'in_progress' | 'completed' }): Promise<unknown>;
  record(input: ConsumableServiceEditor & { serviceQueueEntryIds: number[]; usages: Array<{ productId: number; quantity: string; batches?: import("@capella/contracts").BatchSelection[] | undefined }> }): Promise<unknown>;
  correct(input: ConsumableServiceEditor & { serviceQueueEntryId: number; reason: string; usages: Array<{ productId: number; quantity: string; batches?: import("@capella/contracts").BatchSelection[] | undefined }> }): Promise<unknown>;
}

export const createConsumablesService = (dependencies: {
  repository: ConsumablesRepository;
  resolveBranchContext: ErpBranchContextResolver;
}) => {
  const resolveContext = async (actor: ConsumablesActor, branchId?: number): Promise<ConsumableServiceEditor> => {
    const identity: ErpAccountIdentity = actor.role === 'reception'
      ? { role: 'cashier', accountId: actor.accountId, branchId: actor.branchId }
      : actor;
    const context = await dependencies.resolveBranchContext(identity, branchId);
    const scope = { branchId: context.branchId, accountId: context.accountId };
    return actor.role === 'reception'
      ? { ...scope, accountRole: 'reception', shiftId: actor.shiftId }
      : { ...scope, accountRole: actor.role };
  };

  return {
    async configure(actor: ConsumablesActor, productId: number, input: ConfigureConsumableInput) {
      const context = await resolveContext(actor, input.branchId);
      return dependencies.repository.configure(productId, context.branchId, input.unit, input.packageSize, context.accountId);
    },
    async transfer(actor: ConsumablesActor, productId: number, input: TransferConsumableStockInput) {
      const context = await resolveContext(actor, input.branchId);
      return dependencies.repository.transfer({
        productId, branchId: context.branchId, direction: input.direction,
        ...(input.batches ? { batches: input.batches } : {}),
        packages: input.packages, ...(input.note ? { note: input.note } : {}), accountId: context.accountId,
      });
    },
    async listBalances(actor: ConsumablesActor, query: ListConsumableBalancesQuery) {
      const context = await resolveContext(actor, query.branchId);
      return dependencies.repository.listBalances(context.branchId, query);
    },
    async listServices(actor: ConsumablesActor, query: ListConsumableServicesQuery) {
      const context = await resolveContext(actor, query.branchId);
      return dependencies.repository.listServices(
        context.branchId,
        query,
        context.accountRole === 'cashier' ? context.accountId : undefined,
      );
    },
    async updateStatus(actor: ConsumablesActor, input: UpdateServiceExecutionStatusInput) {
      const context = await resolveContext(actor, input.branchId);
      return dependencies.repository.updateStatus({
        ...context,
        serviceQueueEntryIds: input.serviceQueueEntryIds, status: input.status,
      });
    },
    async record(actor: ConsumablesActor, input: RecordServiceConsumptionsInput) {
      if ((input.usages.length === 0) === !input.noConsumablesConfirmed) {
        throw new ConsumablesError(
          'CONSUMABLE_USAGE_DECISION_REQUIRED',
          input.usages.length === 0
            ? 'أكد عدم استخدام مستهلكات قبل إكمال الخدمة'
            : 'لا يمكن تأكيد عدم استخدام مستهلكات مع تسجيل كميات مستخدمة',
        );
      }
      const context = await resolveContext(actor, input.branchId);
      return dependencies.repository.record({
        ...context,
        serviceQueueEntryIds: input.serviceQueueEntryIds, usages: input.usages,
      });
    },
    async correct(actor: ConsumablesActor, serviceQueueEntryId: number, input: CorrectServiceExecutionInput) {
      const context = await resolveContext(actor, input.branchId);
      return dependencies.repository.correct({
        ...context,
        serviceQueueEntryId, reason: input.reason, usages: input.usages,
      });
    },
  };
};

export type ConsumablesService = ReturnType<typeof createConsumablesService>;
