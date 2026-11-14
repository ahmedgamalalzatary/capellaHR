'use client';

import { CircleMinus } from 'lucide-react';

import { AdjustmentView } from '../../financial-adjustments/components/adjustment-view';
import {
  createDeduction,
  deleteDeduction,
  listDeductions,
  updateDeduction,
} from '../api/deductions-api';
import { deductionQueryKeys } from '../query-keys';

export function DeductionsView() {
  return (
    <AdjustmentView
      api={{
        list: listDeductions,
        create: (input) => createDeduction({ ...input, reason: input.reason ?? '' }),
        update: (id, input) => updateDeduction(id, { ...input, reason: input.reason ?? '' }),
        remove: deleteDeduction,
      }}
      queryKeys={deductionQueryKeys}
      reasonLabel="سبب الخصم"
      reasonMaxLength={200}
      labels={{
        title: 'الخصومات',
        description: 'الخصومات اليدوية لكل شهر راتب، وتُطرح من صافي الراتب.',
        icon: CircleMinus,
        addLabel: 'إضافة خصم',
        formTitleCreate: 'خصم جديد',
        formTitleEdit: 'تعديل الخصم',
        emptyTitle: 'لا توجد خصومات',
        emptyDescription: 'يمكن إضافة خصم يدوي للموظف عن الشهر الحالي أو شهر سابق غير معتمد.',
        loadErrorTitle: 'تعذر تحميل الخصومات',
        loadingText: 'جارٍ تحميل الخصومات…',
        totalNoun: 'خصم',
      }}
    />
  );
}
