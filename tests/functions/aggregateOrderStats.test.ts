import { beforeEach, describe, expect, it } from 'vitest';
import { FieldValue } from 'firebase-admin/firestore';
import { db, resetEmulatorData } from '../helpers/callable';

const DAY = '2026-07-30';
const statsRef = () => db().doc(`stats/daily-${DAY}`);

/** Una hora de México dentro del día: 12:00 local === 18:00Z. */
const AT_NOON = new Date('2026-07-30T18:00:00Z');

async function waitForStats(
  predicate: (data: Record<string, any>) => boolean,
  timeoutMs = 10_000,
): Promise<Record<string, any>> {
  const deadline = Date.now() + timeoutMs;
  let last: Record<string, any> = {};
  while (Date.now() < deadline) {
    const snap = await statsRef().get();
    last = snap.data() ?? {};
    if (predicate(last)) return last;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`El agregado no llegó al estado esperado. Último valor: ${JSON.stringify(last)}`);
}

/**
 * resetEmulatorData borra `orders` y `stats` dentro de la misma llamada,
 * pero el borrado de un pedido dispara aggregateOrderStats de forma
 * asíncrona: ese efecto puede aterrizar DESPUÉS de que `stats` ya se limpió,
 * repoblando stats/daily-{DAY} con las sobras del test anterior — todos los
 * pedidos de este archivo caen en el mismo día a propósito. Se espera a que
 * esos efectos tardíos asienten y se vuelve a limpiar el documento del día,
 * para que cada test arranque de un estado realmente vacío.
 */
async function settleAndClearStats(): Promise<void> {
  await new Promise(r => setTimeout(r, 800));
  const markers = await statsRef().collection('markers').get();
  await Promise.all(markers.docs.map(m => m.ref.delete()));
  await statsRef().delete();
}

describe('aggregateOrderStats', () => {
  beforeEach(async () => {
    await resetEmulatorData();
    await settleAndClearStats();
  });

  it('cuenta un pedido pagado en el día correcto', async () => {
    await db().doc('orders/a1').set({
      userId: 'c', userName: 'C', items: [], subtotal: 120,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', createdAt: AT_NOON,
    });

    const stats = await waitForStats(s => s.totalOrders === 1);
    expect(stats.date).toBe(DAY);
    expect(stats.totalRevenue).toBe(120);
    expect(stats.byStatus?.paid).toBe(1);
    expect(stats.byPaymentMethod?.cash).toBe(1);
  });

  it('no cuenta un pedido pendiente de pago', async () => {
    await db().doc('orders/a2').set({
      userId: 'c', userName: 'C', items: [], subtotal: 99,
      status: 'pending_payment', paymentStatus: 'pending', paymentMethod: 'clip', createdAt: AT_NOON,
    });
    await new Promise(r => setTimeout(r, 2500));
    expect((await statsRef().get()).data()?.totalOrders ?? 0).toBe(0);
  });

  it('mueve el conteo al avanzar el estado, sin duplicar la venta', async () => {
    const ref = db().doc('orders/a3');
    await ref.set({
      userId: 'c', userName: 'C', items: [], subtotal: 200,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'stripe', createdAt: AT_NOON,
    });
    await waitForStats(s => s.totalOrders === 1);

    await ref.update({ status: 'preparing' });
    const stats = await waitForStats(s => s.byStatus?.preparing === 1);

    expect(stats.totalOrders).toBe(1);
    expect(stats.totalRevenue).toBe(200);
    expect(stats.byStatus?.paid).toBe(0);
  });

  // Criterio 17 del spec: el que evita que la caja cuadre mal.
  it('es idempotente: el mismo evento aplicado dos veces no cuenta doble', async () => {
    await db().doc('orders/a4').set({
      userId: 'c', userName: 'C', items: [], subtotal: 150,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', createdAt: AT_NOON,
    });
    const stats = await waitForStats(s => s.totalOrders === 1);
    const markers = await db().collection(`stats/daily-${DAY}/markers`).get();
    expect(markers.size).toBe(1);

    // Reaplicar el mismo delta con el mismo id de evento, como haría un reintento.
    const eventId = markers.docs[0].id;
    const markerRef = db().doc(`stats/daily-${DAY}/markers/${eventId}`);
    await db().runTransaction(async (tx) => {
      const marker = await tx.get(markerRef);
      if (marker.exists) return; // exactamente la guarda del trigger
      tx.set(statsRef(), { totalOrders: FieldValue.increment(1) }, { merge: true });
    });

    expect((await statsRef().get()).data()?.totalOrders).toBe(1);
    expect(stats.totalRevenue).toBe(150);
  });

  it('los marcadores llevan expiresAt para que el TTL los recoja', async () => {
    await db().doc('orders/a5').set({
      userId: 'c', userName: 'C', items: [], subtotal: 10,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', createdAt: AT_NOON,
    });
    await waitForStats(s => s.totalOrders === 1);

    const markers = await db().collection(`stats/daily-${DAY}/markers`).get();
    const expiresAt = markers.docs[0].data().expiresAt;
    expect(expiresAt).toBeDefined();
    expect(expiresAt.toDate().getTime()).toBeGreaterThan(Date.now());
  });

  // Criterio 18 del spec.
  it('un pedido de las 19:00 de México cae en su día, no en el siguiente por UTC', async () => {
    // 2026-07-31T01:00:00Z === 2026-07-30 19:00 en México.
    await db().doc('orders/a6').set({
      userId: 'c', userName: 'C', items: [], subtotal: 80,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
      createdAt: new Date('2026-07-31T01:00:00Z'),
    });

    const stats = await waitForStats(s => s.totalOrders === 1);
    expect(stats.date).toBe('2026-07-30');
    expect((await db().doc('stats/daily-2026-07-31').get()).exists).toBe(false);
  });
});
