import type { OrderStatus, PaymentMethod } from './types';

export interface Contribution {
  revenue: number;
  status: OrderStatus;
  method: PaymentMethod;
}

/**
 * Lo que un pedido aporta al agregado del día. Solo cuentan los pagados:
 * un pedido pendiente todavía no es venta.
 */
export function contributionOf(data: Record<string, unknown> | undefined): Contribution | null {
  if (!data) return null;
  if (data.paymentStatus !== 'paid') return null;
  return {
    revenue: typeof data.subtotal === 'number' ? data.subtotal : 0,
    status: data.status as OrderStatus,
    // Los pedidos anteriores a la introducción de paymentMethod son de Stripe.
    method: (data.paymentMethod as PaymentMethod) ?? 'stripe',
  };
}

/**
 * Delta a aplicar sobre stats/daily-{fecha}, en notación de rutas de campo.
 * Se calcula como (aporte después − aporte antes), de modo que sirve igual
 * para altas, cambios de estado, bajas y borrados.
 */
export function buildDelta(
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
): Record<string, number> {
  const b = contributionOf(before);
  const a = contributionOf(after);

  const delta: Record<string, number> = {
    totalOrders: (a ? 1 : 0) - (b ? 1 : 0),
    totalRevenue: (a?.revenue ?? 0) - (b?.revenue ?? 0),
  };

  const bump = (key: string, by: number): void => {
    delta[key] = (delta[key] ?? 0) + by;
  };

  if (b) {
    bump(`byStatus.${b.status}`, -1);
    bump(`byPaymentMethod.${b.method}`, -1);
  }
  if (a) {
    bump(`byStatus.${a.status}`, 1);
    bump(`byPaymentMethod.${a.method}`, 1);
  }

  return delta;
}
