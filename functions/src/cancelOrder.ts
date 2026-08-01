import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireRole } from './lib/roles';
import { auditEventData } from './lib/audit';
import { isLegalTransition } from './lib/orderStatus';
import type { OrderStatus } from './lib/types';

const MAX_REASON = 200;

/**
 * Cancela un pedido. El motivo es obligatorio: una cancelación sin explicación
 * es exactamente el hueco que la auditoría existe para cerrar.
 * Los reembolsos NO ocurren aquí; son solo de la dueña y viven fuera de O1.
 */
export const cancelOrder = onCall(async (request) => {
  const actor = await requireRole(request.auth?.uid, ['employee', 'admin']);

  const { orderId, reason } = (request.data ?? {}) as { orderId?: unknown; reason?: unknown };

  if (typeof orderId !== 'string' || !orderId) {
    throw new HttpsError('invalid-argument', 'Falta el identificador del pedido');
  }
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new HttpsError('invalid-argument', 'Debes indicar el motivo de la cancelación');
  }
  const cleanReason = reason.trim();
  if (cleanReason.length > MAX_REASON) {
    throw new HttpsError('invalid-argument', 'El motivo es demasiado largo');
  }

  const db = admin.firestore();
  const orderRef = db.doc(`orders/${orderId}`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw new HttpsError('not-found', 'El pedido no existe');

    const current = snap.data()?.status as OrderStatus;

    if (current === 'cancelled') {
      return { ok: true as const, status: 'cancelled' as const, alreadyApplied: true };
    }
    if (!isLegalTransition(current, 'cancelled')) {
      throw new HttpsError('failed-precondition', `No se puede cancelar un pedido en "${current}"`);
    }

    tx.update(orderRef, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
    tx.set(orderRef.collection('events').doc(), auditEventData(actor, current, 'cancelled', cleanReason));

    return { ok: true as const, status: 'cancelled' as const, alreadyApplied: false };
  });
});
