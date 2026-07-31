import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { validateOrderItems, OrderItem } from './validateOrderItems';
import { clipAuthToken, clipWebhookUrl, clipCreatePayment } from './clipApi';
import { requireRole } from './lib/roles';

interface CounterOrderInput {
  items: OrderItem[];
  notes?: string;
  paymentMethod: 'clip' | 'cash';
  serialNumberPos?: string;
  customerName?: string;
}

/**
 * Counter (POS) order created by staff in the admin app.
 *  - 'cash': marked paid immediately and sent to the kitchen queue.
 *  - 'clip': a charge is started on the physical Clip terminal; the order stays
 *    pending until clipWebhook confirms the card was approved.
 * Orders are written here with the Admin SDK (Firestore rules forbid client creates),
 * mirroring the Stripe webhook path.
 */
export const createCounterOrder = onCall({ secrets: [clipAuthToken], minInstances: 1 }, async (request) => {
  // El personal de mostrador cobra; los clientes no.
  const actor = await requireRole(request.auth?.uid, ['employee', 'admin']);

  const db = admin.firestore();

  const { items, notes, paymentMethod, serialNumberPos, customerName } = request.data as CounterOrderInput;

  if (paymentMethod !== 'clip' && paymentMethod !== 'cash') {
    throw new HttpsError('invalid-argument', 'Método de pago inválido');
  }
  // Every counter order must be under a name so the kitchen knows who to give it to.
  const name = customerName?.trim();
  if (!name) throw new HttpsError('invalid-argument', 'Falta el nombre del cliente');
  if (name.length > 60) throw new HttpsError('invalid-argument', 'El nombre es demasiado largo');
  if (notes && notes.length > 200) throw new HttpsError('invalid-argument', 'Las notas son demasiado largas');

  const subtotal = await validateOrderItems(items);

  const orderRef = db.collection('orders').doc();
  const orderId = orderRef.id;
  const baseOrder = {
    // Sin userId: el cliente de mostrador no tiene cuenta. NO poner aquí el
    // uid de quien cobra (createdBy) — eso convertiría cada venta procesada
    // en "propia" bajo la regla `userId == request.auth.uid`, dándole al
    // empleado acceso permanente a su histórico completo, incluidos los
    // pedidos ya completed/cancelled.
    userId: null,
    // Quién capturó el pedido en caja. Es auditoría de operación, no de
    // propiedad: no aparece en ninguna condición de lectura de las reglas.
    createdBy: actor.uid,
    userName: name,
    items,
    subtotal,
    notes: notes ?? null,
    paymentMethod,
    paymentIntentId: orderId,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  // ── Cash: paid immediately ──────────────────────────────────────────────────
  if (paymentMethod === 'cash') {
    await orderRef.set({ ...baseOrder, status: 'paid', paymentStatus: 'paid' });
    return { orderId, paymentMethod };
  }

  // ── Clip card terminal ──────────────────────────────────────────────────────
  if (!serialNumberPos) {
    throw new HttpsError('invalid-argument', 'Falta el número de serie de la terminal Clip');
  }

  // Create the order as pending first so the UI can watch it via onSnapshot
  await orderRef.set({
    ...baseOrder,
    status: 'pending_payment',
    paymentStatus: 'pending',
    clipReference: orderId,
  });

  try {
    const clipRes = await clipCreatePayment({
      amount: Number(subtotal.toFixed(2)), // Clip expects pesos, not cents
      reference: orderId,
      serialNumberPos,
      webhookUrl: clipWebhookUrl.value() || undefined,
    });

    await orderRef.update({
      clipRequestId: clipRes.pinpad_request_id,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return { orderId, paymentMethod, clipRequestId: clipRes.pinpad_request_id };
  } catch (err: any) {
    logger.error('createCounterOrder: Clip charge failed', { orderId, err: err?.message });
    await orderRef.update({
      status: 'cancelled',
      paymentStatus: 'failed',
      updatedAt: FieldValue.serverTimestamp(),
    });
    throw new HttpsError(
      'unavailable',
      'No se pudo iniciar el cobro en la terminal Clip. Verifica que esté encendida y conectada a internet.'
    );
  }
});
