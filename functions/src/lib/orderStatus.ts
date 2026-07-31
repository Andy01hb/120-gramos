import type { OrderStatus } from './types';

/** Transiciones legales. Un estado con lista vacía es terminal. */
export const LEGAL_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ['paid', 'cancelled'],
  paid:            ['preparing', 'cancelled'],
  preparing:       ['ready', 'cancelled'],
  ready:           ['completed', 'cancelled'],
  completed:       [],
  cancelled:       [],
};

/**
 * Destinos que NUNCA puede pedir el cliente, sin importar su rol.
 * El estado de pago solo lo escriben stripeWebhook, clipWebhook y la rama
 * de efectivo de createCounterOrder.
 */
export const CLIENT_FORBIDDEN_TARGETS: OrderStatus[] = ['paid'];

/** Estados que un empleado puede ver. El orden importa: es el de la consulta. */
export const ACTIVE_STATUSES: OrderStatus[] = [
  'pending_payment',
  'paid',
  'preparing',
  'ready',
];

const ALL_STATUSES = Object.keys(LEGAL_TRANSITIONS) as OrderStatus[];

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && (ALL_STATUSES as string[]).includes(value);
}

export function isLegalTransition(from: OrderStatus, to: OrderStatus): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}
