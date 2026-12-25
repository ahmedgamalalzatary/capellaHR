'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@capella/ui';

import { ClientPicker, type Client } from '@/features/clients';

/** Who the sale is for. */
export function SaleClientStep({
  branchId,
  client,
  selectClient,
}: {
  branchId?: number;
  client: Client | null;
  selectClient: (next: Client | null) => void;
}) {
  return (
    <Card className="shadow-card lg:shrink-0">
      <CardHeader className="lg:px-4 lg:py-2.5"><CardTitle>العميل</CardTitle></CardHeader>
      <CardContent className="p-5 lg:p-3">
        <ClientPicker selected={client} onSelect={selectClient} {...(branchId === undefined ? {} : { branchId })} />
      </CardContent>
    </Card>
  );
}
