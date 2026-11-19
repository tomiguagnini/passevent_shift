import type { Response } from 'express';
import { settlementDetail } from './service.js';

function csvCell(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  // Treat externally supplied text as text even when a spreadsheet interprets it as a formula.
  const text = /^[\t\r\n]|^\s*[=+\-@]/u.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}

export async function sendSettlementCsv(response: Response, id: string, businessId?: string) {
  const { closing, lines, totals } = await settlementDetail(id, businessId);
  const headings = [
    'Liquidación', 'Desde', 'Hasta', 'Fecha de cierre', 'Estado de liquidación', 'Fecha de transferencia',
    'Referencia bancaria', 'Transferencia en centavos', 'Movimiento', 'Reserva', 'Cancha', 'Fecha del turno',
    'Fecha del cobro o ajuste', 'Fecha efectiva', 'Proveedor', 'Referencia del movimiento', 'Tipo',
    'Bruto en centavos', 'Costo del proveedor en centavos', 'Quién absorbe el costo',
    'Comisión en centavos', 'Costo de servicio del movimiento en centavos', 'Neto del movimiento en centavos',
    'Costo de servicio del cierre en centavos', 'Neto del cierre en centavos',
  ];
  // Closing totals appear once so they can be summed without multiplying the service fee by the line count.
  const records = lines.map((line, index) => [
    closing.id, closing.from, closing.to, closing.closedAt, closing.status, closing.transferredOn,
    closing.transferReference, closing.transferredAmountCents, line.movementId, line.bookingCode,
    line.resourceName, line.startsAt, line.occurredAt, line.effectiveOn, line.provider, line.reference, line.kind,
    line.grossCents, line.providerFeeCents, line.providerFeeBearer, line.platformFeeCents, line.onlineServiceFeeCents, line.netCents,
    index === 0 ? totals.serviceFeeCents : null, index === 0 ? closing.netCents : null,
  ]);
  const csv = [headings, ...records].map(row => row.map(csvCell).join(',')).join('\r\n');
  response.set('Content-Disposition', `attachment; filename="liquidacion-${closing.id}.csv"`);
  response.type('text/csv').send(`\ufeff${csv}\r\n`);
}
