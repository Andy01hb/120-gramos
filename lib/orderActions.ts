import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from './firebase';
import type { OrderStatus } from '../types';

/**
 * Debe coincidir con ACTIVE_STATUSES en functions/src/lib/orderStatus.ts
 * y con activeStatuses() en firestore.rules. Si estos tres se desincronizan,
 * las consultas del empleado empiezan a fallar con permission-denied.
 */
export const ACTIVE_STATUSES: OrderStatus[] = ['pending_payment', 'paid', 'preparing', 'ready'];

const functions = () => getFunctions(app, 'us-central1');

/** Avanza el estado de un pedido. `from` implementa concurrencia optimista. */
export async function advanceOrder(
  orderId: string,
  from: OrderStatus,
  to: OrderStatus,
): Promise<{ alreadyApplied: boolean }> {
  const call = httpsCallable<
    { orderId: string; from: OrderStatus; to: OrderStatus },
    { ok: true; status: OrderStatus; alreadyApplied: boolean }
  >(functions(), 'advanceOrderStatus');
  const res = await call({ orderId, from, to });
  return { alreadyApplied: res.data.alreadyApplied };
}

/** Cancela un pedido. El motivo es obligatorio y lo valida también el servidor. */
export async function cancelOrder(orderId: string, reason: string): Promise<void> {
  const call = httpsCallable<{ orderId: string; reason: string }, { ok: true }>(
    functions(), 'cancelOrder',
  );
  await call({ orderId, reason });
}

/** Traduce el error de una callable a algo que la empleada pueda accionar. */
export function describeOrderError(err: unknown): string {
  const raw = (err as { code?: string } | null | undefined)?.code ?? '';
  const code = raw.replace(/^functions\//, '');

  switch (code) {
    case 'failed-precondition':
      return 'Parece que alguien más ya movió este pedido. Actualiza y vuelve a intentarlo.';
    case 'permission-denied':
      return 'No tienes permiso para hacer esto.';
    case 'not-found':
      return 'Este pedido ya no existe.';
    case 'invalid-argument':
      return 'Ese cambio no es válido para este pedido.';
    case 'unauthenticated':
      return 'Tu sesión expiró. Vuelve a iniciar sesión.';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'Sin conexión con el servidor. Inténtalo de nuevo.';
    default:
      return 'No se pudo completar la acción. Inténtalo de nuevo.';
  }
}
