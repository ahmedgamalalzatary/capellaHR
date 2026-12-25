'use client';

import { Input, Label, Select } from '@capella/ui';


import { type AdjustmentKind } from './sale-primitives';

export function AdjustmentInput(props: {
  label: string;
  kind: AdjustmentKind;
  value: string;
  onKind: (kind: AdjustmentKind) => void;
  onValue: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5 lg:flex lg:items-center lg:gap-2 lg:space-y-0">
      <Label className="lg:w-14 lg:shrink-0">{props.label}</Label>
      <div className="flex gap-2 lg:min-w-0 lg:flex-1">
        <Select
          aria-label={`نوع ${props.label}`}
          className="w-auto shrink-0 px-2"
          value={props.kind}
          onChange={(event) => props.onKind(event.target.value as AdjustmentKind)}
        >
          <option value="percentage">نسبة %</option>
          <option value="fixed">مبلغ ثابت</option>
        </Select>
        <Input
          aria-label={`قيمة ${props.label}`}
          inputMode="decimal"
          className="text-start"
          value={props.value}
          onChange={(event) => props.onValue(event.target.value)}
        />
      </div>
    </div>
  );
}
