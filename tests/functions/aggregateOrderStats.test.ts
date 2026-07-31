import { beforeEach, describe, expect, it } from 'vitest';
import { applyStatsDelta } from '../../functions/src/aggregateOrderStats';
import { db, functionsDb, resetEmulatorData } from '../helpers/callable';

const statsRef = (dateKey: string) => db().doc(`stats/daily-${dateKey}`);

async function waitForStats(
  dateKey: string,
  predicate: (data: Record<string, any>) => boolean,
  timeoutMs = 10_000,
): Promise<Record<string, any>> {
  const deadline = Date.now() + timeoutMs;
  let last: Record<string, any> = {};
  while (Date.now() < deadline) {
    const snap = await statsRef(dateKey).get();
    last = snap.data() ?? {};
    if (predicate(last)) return last;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`El agregado no llegó al estado esperado. Último valor: ${JSON.stringify(last)}`);
}

describe('aggregateOrderStats', () => {
  beforeEach(async () => { await resetEmulatorData(); });

  // Cada test usa su propio día mexicano. resetEmulatorData borra `orders`
  // dentro de su beforeEach, y ese borrado dispara aggregateOrderStats de
  // forma asíncrona; si dos tests compartieran día, ese efecto tardío del
  // test anterior podría aterrizar sobre el agregado del test siguiente. Con
  // días separados esa carrera desaparece de raíz, sin relojes ni esperas.

  it('cuenta un pedido pagado en el día correcto', async () => {
    const DAY = '2026-07-20';
    await db().doc('orders/d20-a').set({
      userId: 'c', userName: 'C', items: [], subtotal: 120,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
      createdAt: new Date('2026-07-20T18:00:00Z'), // 12:00 México
    });

    const stats = await waitForStats(DAY, s => s.totalOrders === 1);
    expect(stats.date).toBe(DAY);
    expect(stats.totalRevenue).toBe(120);
    expect(stats.byStatus?.paid).toBe(1);
    expect(stats.byPaymentMethod?.cash).toBe(1);
  });

  it('no cuenta un pedido pendiente de pago', async () => {
    const DAY = '2026-07-21';
    const createdAt = new Date('2026-07-21T18:00:00Z'); // 12:00 México

    await db().doc('orders/d21-pending').set({
      userId: 'c', userName: 'C', items: [], subtotal: 99,
      status: 'pending_payment', paymentStatus: 'pending', paymentMethod: 'clip', createdAt,
    });
    // Un pedido pagado en el mismo día: si el pendiente contara, el total
    // llegaría a 2, no a 1. Afirma la ausencia sin depender de un tiempo fijo.
    await db().doc('orders/d21-paid').set({
      userId: 'c', userName: 'C', items: [], subtotal: 50,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', createdAt,
    });

    const stats = await waitForStats(DAY, s => s.totalOrders === 1);
    expect(stats.totalRevenue).toBe(50);
    expect(stats.byStatus?.paid).toBe(1);
  });

  it('mueve el conteo al avanzar el estado, sin duplicar la venta', async () => {
    const DAY = '2026-07-22';
    const ref = db().doc('orders/d22-a');
    await ref.set({
      userId: 'c', userName: 'C', items: [], subtotal: 200,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'stripe',
      createdAt: new Date('2026-07-22T18:00:00Z'), // 12:00 México
    });
    await waitForStats(DAY, s => s.totalOrders === 1);

    await ref.update({ status: 'preparing' });
    const stats = await waitForStats(DAY, s => s.byStatus?.preparing === 1);

    expect(stats.totalOrders).toBe(1);
    expect(stats.totalRevenue).toBe(200);
    expect(stats.byStatus?.paid).toBe(0);
  });

  // Criterio 17 del spec: el que evita que la caja cuadre mal.
  //
  // Se llama directamente a applyStatsDelta —la función real que usa el
  // trigger, no una copia de su guarda— dos veces con el mismo eventId, tal
  // como haría Firestore al reintentar la entrega de un evento. Si alguien
  // moviera el tx.get(markerRef) fuera de la transacción (justo la ventana
  // que este diseño existe para cerrar), la segunda llamada volvería a
  // incrementar y este test lo notaría.
  it('es idempotente: el mismo evento aplicado dos veces no cuenta doble', async () => {
    const DAY = '2026-07-23';
    const eventId = 'retry-evt-a4';
    const delta = {
      totalOrders: 1,
      totalRevenue: 150,
      'byStatus.paid': 1,
      'byPaymentMethod.cash': 1,
    };

    // No se usa db() (la copia raíz de firebase-admin): applyStatsDelta usa
    // internamente el FieldValue de la copia de functions/, que solo
    // serializa contra una instancia de Firestore de esa misma copia.
    const firestore = functionsDb();
    await applyStatsDelta(eventId, DAY, delta, firestore);
    await applyStatsDelta(eventId, DAY, delta, firestore); // reintento del mismo evento

    const stats = (await statsRef(DAY).get()).data();
    expect(stats?.totalOrders).toBe(1);
    expect(stats?.totalRevenue).toBe(150);
    expect(stats?.byStatus?.paid).toBe(1);
    expect(stats?.byPaymentMethod?.cash).toBe(1);

    const markers = await db().collection(`stats/daily-${DAY}/markers`).get();
    expect(markers.size).toBe(1);
  });

  it('los marcadores llevan expiresAt para que el TTL los recoja', async () => {
    const DAY = '2026-07-24';
    await db().doc('orders/d24-a').set({
      userId: 'c', userName: 'C', items: [], subtotal: 10,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
      createdAt: new Date('2026-07-24T18:00:00Z'), // 12:00 México
    });
    await waitForStats(DAY, s => s.totalOrders === 1);

    const markers = await db().collection(`stats/daily-${DAY}/markers`).get();
    const expiresAt = markers.docs[0].data().expiresAt;
    expect(expiresAt).toBeDefined();
    expect(expiresAt.toDate().getTime()).toBeGreaterThan(Date.now());
  });

  // I4 del veredicto de rama: antes, un pedido sin createdAt caía a
  // `new Date(event.time)` y SÍ se contaba aquí, mientras que
  // reconcileDailyStats filtra con where('createdAt','>=',...) — las
  // desigualdades de Firestore excluyen documentos sin ese campo — y NO lo
  // cuenta. A las 03:00 el pedido desaparecía del total: menos dinero que el
  // que el trigger había registrado. Ahora ambos caminos acuerdan lo mismo:
  // sin createdAt, no cuenta en ninguno de los dos.
  it('un pedido pagado sin createdAt no se cuenta (evitaría que la reconciliación lo restara de más)', async () => {
    const DAY = '2026-07-27';
    await db().doc('orders/d27-con-fecha').set({
      userId: 'c', userName: 'C', items: [], subtotal: 60,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
      createdAt: new Date('2026-07-27T18:00:00Z'), // 12:00 México
    });
    // Punto de sincronización determinista: cuando este pedido (que sí tiene
    // createdAt) ya se contó, el trigger del pedido sin createdAt — si fuera
    // a contarlo — ya tuvo tiempo de sobra para hacerlo también.
    await waitForStats(DAY, s => s.totalOrders === 1);

    await db().doc('orders/d27-sin-fecha').set({
      userId: 'c', userName: 'C', items: [], subtotal: 999,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
      // Sin createdAt a propósito.
    });
    await new Promise(r => setTimeout(r, 1500)); // deja correr el trigger

    const stats = (await statsRef(DAY).get()).data();
    expect(stats?.totalOrders).toBe(1); // el pedido sin createdAt no se sumó
    expect(stats?.totalRevenue).toBe(60);
  });

  // Criterio 18 del spec.
  it('un pedido de las 19:00 de México cae en su día, no en el siguiente por UTC', async () => {
    const DAY = '2026-07-25';
    // 2026-07-26T01:00:00Z === 2026-07-25 19:00 en México: cruza el día en
    // UTC pero no en México. Una implementación que usara UTC directo
    // fallaría este test.
    await db().doc('orders/d25-a').set({
      userId: 'c', userName: 'C', items: [], subtotal: 80,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
      createdAt: new Date('2026-07-26T01:00:00Z'),
    });

    const stats = await waitForStats(DAY, s => s.totalOrders === 1);
    expect(stats.date).toBe(DAY);
    expect((await db().doc('stats/daily-2026-07-26').get()).exists).toBe(false);
  });
});
