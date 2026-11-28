'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { Button, Label, Modal, Select } from '@capella/ui';

import { useBranches } from '@/hooks/use-branches';

import { listBranchCashiers } from '../api/cashier-sessions-api';
import { cashierSessionQueryKeys } from '../query-keys';

interface AdminOpenShiftDialogProps {
  /** The branch picked in the top bar, offered first. */
  defaultBranchId: number;
  pending: boolean;
  serverError: string | null;
  onConfirm: (branchId: number) => void;
  onCancel: () => void;
}

/**
 * An Admin opens a shift on a branch's behalf. Every branch has one cashier
 * login, and the shift belongs to it, so choosing the branch chooses the cashier.
 */
export function AdminOpenShiftDialog({
  defaultBranchId,
  pending,
  serverError,
  onConfirm,
  onCancel,
}: AdminOpenShiftDialogProps) {
  const [branchId, setBranchId] = useState(defaultBranchId);
  const branchesQuery = useBranches();
  const cashiersQuery = useQuery({
    queryKey: cashierSessionQueryKeys.branchCashiers,
    queryFn: listBranchCashiers,
  });

  const branches = branchesQuery.data ?? [];
  const cashier = cashiersQuery.data?.find((row) => row.branchId === branchId);
  const loading = branchesQuery.isPending || cashiersQuery.isPending;

  return (
    <Modal title="فتح الوردية" dismissOnBackdrop={!pending} onClose={onCancel}>
      <p className="text-sm text-muted">
        ستُفتح الوردية باسم كاشير الفرع، فيبيع عليها ويغلقها كأنه فتحها.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="admin-open-shift-branch">الفرع</Label>
        <Select
          id="admin-open-shift-branch"
          value={String(branchId)}
          disabled={pending || branchesQuery.isPending}
          onChange={(event) => setBranchId(Number(event.target.value))}
        >
          {branches.length === 0 ? <option value={String(branchId)}>…</option> : null}
          {branches.map((branch) => (
            <option key={branch.id} value={String(branch.id)}>{branch.name}</option>
          ))}
        </Select>
      </div>
      {loading ? null : cashier ? (
        <p className="text-sm">
          <span className="text-muted">الكاشير: </span>
          <span className="font-medium text-ink">{cashier.cashierUsername}</span>
        </p>
      ) : (
        <p role="alert" className="text-sm text-danger">لا يوجد حساب كاشير نشط لهذا الفرع.</p>
      )}
      {serverError ? <p role="alert" className="text-sm text-danger">{serverError}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending || !cashier} onClick={() => onConfirm(branchId)}>
          تأكيد فتح الوردية
        </Button>
        <Button variant="ghost" disabled={pending} onClick={onCancel}>
          إلغاء
        </Button>
      </div>
    </Modal>
  );
}
