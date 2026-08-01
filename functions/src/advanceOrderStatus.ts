import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireRole } from './lib/roles';
import { auditEventData } from './lib/audit';
import { isLegalTransition, isOrderStatus, CLIENT_FORBIDDEN_TARGETS } from './lib/orderStatus';
import type { OrderStatus } from './lib/types';

interface Input {
  orderId?: unknown;
  from?: unknown;
  to?: unknown;
}

/**
 * Única vía para avanzar el estado de un pedido.
 *
 * minInstances: 1 porque está en el camino crítico de un cliente esperando
 * en el mostrador; un arranque en frío de 1-3 s ahí se nota.
 */
export const advanceOrderStatus = onCall({ minInstances: 1 }, async (request) => {
  const actor = await requireRole(request.auth?.uid, ['employee', 'admin']);

  const { orderId, from, to } = (request.data ?? {}) as Input;

  if (typeof orderId !== 'string' || !orderId) {
    throw new HttpsError('invalid-argument', 'Falta el identificador del pedido');
  }
  if (!isOrderStatus(from) || !isOrderStatus(to)) {
    throw new HttpsError('invalid-argument', 'Estado de pedido inválido');
  }
  // El estado de pago solo lo escriben los webhooks de pago.
  if (CLIENT_FORBIDDEN_TARGETS.includes(to)) {
    throw new HttpsError('permission-denied', 'El estado de pago no se establece desde la app');
  }
  if (!isLegalTransition(from, to)) {
    throw new HttpsError('invalid-argument', `Transición inválida: ${from} → ${to}`);
  }

  const db = admin.firestore();
  const orderRef = db.doc(`orders/${orderId}`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw new HttpsError('not-found', 'El pedido no existe');

    const current = snap.data()?.status as OrderStatus;

    // Alguien ya lo dejó donde queríamos: no-op real, no error.
    if (current === to) {
      return { ok: true as const, status: to, alreadyApplied: true };
    }
    if (current !== from) {
      throw new HttpsError('failed-precondition', `El pedido ya está en "${current}"`);
    }

    tx.update(orderRef, { status: to, updatedAt: FieldValue.serverTimestamp() });
    tx.set(orderRef.collection('events').doc(), auditEventData(actor, from, to));

    return { ok: true as const, status: to, alreadyApplied: false };
  });
});
