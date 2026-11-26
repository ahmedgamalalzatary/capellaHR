import {
  clientIdParamsSchema,
  clientVisitHistoryQuerySchema,
  completeSaleSchema,
  invoiceBranchQuerySchema,
  invoiceHistoryQuerySchema,
  invoiceParamsSchema,
  invoiceLineParamsSchema,
  quoteSaleInputSchema,
  refundInvoiceSchema,
  refundQuoteInputSchema,
  reassignInvoiceLineSchema,
  recordInvoicePaymentSchema,
  voidInvoiceSchema,
} from '@capella/contracts';
import { StockBatchError } from '../stock/index.js';
import { Router, type NextFunction, type Response } from 'express';
import { ZodError } from 'zod';

import { responseRequestId } from '../../../shared/http/index.js';
import { ErpBranchContextError } from '../branch-context.js';
import { erpActorFromLocals } from '../erp-actor.js';
import type { ErpAccountIdentity } from '../hr-capabilities.js';
import { SaleError, type SaleService } from './sale-service.js';

const actorFrom = (response: Response): ErpAccountIdentity => {
  const actor = erpActorFromLocals(response.locals.actor);
  if (!actor) {
    throw new ErpBranchContextError(
      'ERP_BRANCH_FORBIDDEN',
      'غير مصرح لك بتنفيذ هذا الإجراء',
    );
  }
  return actor;
};

const failure = (
  response: Response,
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
) => response.status(status).json({
  error: {
    code,
    message,
    ...extra,
    requestId: responseRequestId(response),
  },
});

const handleError = (error: unknown, response: Response, next: NextFunction) => {
  if (error instanceof StockBatchError) {
    response.status(409).json({ error: { code: error.code, message: error.message, requestId: responseRequestId(response) } });
    return;
  }
  if (error instanceof ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of error.issues) {
      const field = issue.path.join('.') || '_root';
      (fieldErrors[field] ??= []).push(issue.message);
    }
    failure(response, 400, 'SALE_VALIDATION_FAILED', 'بيانات البيع غير صالحة', { fieldErrors });
    return;
  }
  if (error instanceof ErpBranchContextError) {
    const status = error.code === 'ERP_BRANCH_REQUIRED'
      ? 400
      : error.code === 'ERP_BRANCH_NOT_FOUND'
        ? 404
        : 403;
    failure(response, status, error.code, error.message);
    return;
  }
  if (error instanceof SaleError) {
    const status = error.code === 'CLIENT_NOT_FOUND' || error.code === 'INVOICE_NOT_FOUND'
      ? 404
      : error.code === 'REASSIGN_ADMIN_REQUIRED' || error.code === 'REFUND_ADMIN_REQUIRED'
        || error.code === 'VOID_ADMIN_REQUIRED'
        ? 403
      : error.code === 'SALE_VALIDATION_FAILED'
        ? 400
        : 409;
    failure(response, status, error.code, error.message, {
      ...(error.code === 'PAYMENT_TOTAL_MISMATCH' ? { payments: [error.message] } : {}),
      ...error.details,
    });
    return;
  }
  next(error);
};

export const createErpSalesRouter = (service: SaleService) => {
  const router = Router();

  router.post('/quote', async (request, response, next) => {
    try {
      const input = quoteSaleInputSchema.parse(request.body);
      response.json({ data: await service.quote(actorFrom(response), input) });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.post('/', async (request, response, next) => {
    try {
      const input = completeSaleSchema.parse(request.body);
      response.status(201).json({ data: await service.complete(actorFrom(response), input) });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.get('/clients/:clientId/visits', async (request, response, next) => {
    try {
      const { id: clientId } = clientIdParamsSchema.parse({ id: request.params.clientId });
      const query = clientVisitHistoryQuerySchema.parse(request.query);
      const result = await service.listClientVisits(actorFrom(response), clientId, query);
      response.json({
        data: result.items,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: result.total,
          totalPages: Math.ceil(result.total / query.pageSize),
        },
      });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.get('/', async (request, response, next) => {
    try {
      const query = invoiceHistoryQuerySchema.parse(request.query);
      const result = await service.listInvoices(actorFrom(response), query);
      response.json({
        data: result.items,
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total: result.total,
          totalPages: Math.ceil(result.total / query.pageSize),
          ...('summary' in result ? { summary: result.summary } : {}),
        },
      });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.post('/:invoiceId/refunds', async (request, response, next) => {
    try {
      const { invoiceId } = invoiceParamsSchema.parse({ invoiceId: request.params.invoiceId });
      const input = refundInvoiceSchema.parse(request.body);
      response.status(201).json({ data: await service.refund(actorFrom(response), invoiceId, input) });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.post('/invoices/:invoiceId/queue/:queueEntryId/reassign', async (request, response, next) => {
    try {
      const actor = actorFrom(response);
      if (actor.role !== 'admin') throw new SaleError('REASSIGN_ADMIN_REQUIRED');
      const { invoiceId, lineId: queueEntryId } = invoiceLineParamsSchema.parse({
        invoiceId: request.params.invoiceId, lineId: request.params.queueEntryId,
      });
      const input = reassignInvoiceLineSchema.parse(request.body);
      response.status(201).json({ data: await service.reassignQueue(
        actor, invoiceId, queueEntryId, input,
      ) });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.post('/invoices/:invoiceId/payments', async (request, response, next) => {
    try {
      const { invoiceId } = invoiceParamsSchema.parse({ invoiceId: request.params.invoiceId });
      const input = recordInvoicePaymentSchema.parse(request.body);
      response.status(201).json({
        data: await service.recordPayment(actorFrom(response), invoiceId, input),
      });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.post('/:invoiceId/refunds/quote', async (request, response, next) => {
    try {
      const { invoiceId } = invoiceParamsSchema.parse({ invoiceId: request.params.invoiceId });
      const input = refundQuoteInputSchema.parse(request.body);
      response.json({ data: await service.quoteRefund(actorFrom(response), invoiceId, input) });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.post('/:invoiceId/void', async (request, response, next) => {
    try {
      const { invoiceId } = invoiceParamsSchema.parse({ invoiceId: request.params.invoiceId });
      const input = voidInvoiceSchema.parse(request.body);
      response.status(201).json({ data: await service.void(actorFrom(response), invoiceId, input) });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  router.get('/:invoiceId', async (request, response, next) => {
    try {
      const { invoiceId } = invoiceParamsSchema.parse({ invoiceId: request.params.invoiceId });
      const { branchId } = invoiceBranchQuerySchema.parse(request.query);
      response.json({ data: await service.getInvoice(actorFrom(response), invoiceId, branchId) });
    } catch (error) {
      handleError(error, response, next);
    }
  });

  return router;
};
