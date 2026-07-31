import { beforeEach, describe, expect, it } from 'vitest';
import { db, functionsDb, resetEmulatorData } from '../helpers/callable';
import { recomputeDay } from '../../functions/src/reconcileDailyStats';

async function seedOrder(id: string, createdAt: Date, over: Record<string, unknown> = {}): Promise<void> {
  await db().doc(`orders/${id}`).set({
    userId: 'c', userName: 'C', items: [], subtotal: 100,
    status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
    createdAt, ...over,
  });
}

// El trigger real aggregateOrderStats está vivo en el emulador durante estos
// tests (no hay forma de excluirlo) y reacciona de forma asíncrona a
// cualquier escritura en `orders`, incrementando stats/daily-{dateKey} con
// merge:true. recomputeDay hace un set() sin merge; si el trigger aterriza
// DESPUÉS de ese set(), su incremento se suma sobre el valor ya recalculado
// y el test que lee el documento después ve un número inflado. Se espera
// aquí a que el trigger asiente (su marcador exista) antes de seguir, para
// que el set() de recomputeDay sea la última escritura.
async function waitForTriggerSettled(dateKey: string, expectedMarkers: number, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const markers = await db().collection(`stats/daily-${dateKey}/markers`).get();
    if (markers.size >= expectedMarkers) return;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`El trigger de agregación no asentó ${expectedMarkers} marcador(es) a tiempo para ${dateKey}`);
}

describe('recomputeDay', () => {
  beforeEach(async () => { await resetEmulatorData(); });

  // Cada test usa su propio día mexicano (como en aggregateOrderStats.test.ts):
  // resetEmulatorData borra `orders` y `stats` en su beforeEach, y ese borrado
  // dispara aggregateOrderStats de forma asíncrona. Con días distintos, el
  // efecto tardío de un test no puede aterrizar sobre el agregado del
  // siguiente.

  it('recalcula el día desde cero a partir de los pedidos', async () => {
    const DAY = '2026-08-01';
    const AT_NOON = new Date('2026-08-01T18:00:00Z');
    await seedOrder('r1', AT_NOON);
    await seedOrder('r2', AT_NOON, { subtotal: 250, status: 'completed', paymentMethod: 'stripe' });
    await seedOrder('r3', AT_NOON, { paymentStatus: 'pending', status: 'pending_payment' });

    const totals = await recomputeDay(DAY, functionsDb());

    expect(totals.totalOrders).toBe(2); // el pendiente no cuenta
    expect(totals.totalRevenue).toBe(350);
    expect(totals.byStatus.paid).toBe(1);
    expect(totals.byStatus.completed).toBe(1);
    expect(totals.byPaymentMethod.cash).toBe(1);
    expect(totals.byPaymentMethod.stripe).toBe(1);
  });

  // Criterio 19 del spec.
  it('corrige un agregado manipulado a mano', async () => {
    const DAY = '2026-08-02';
    const AT_NOON = new Date('2026-08-02T18:00:00Z');
    await seedOrder('r4', AT_NOON);
    // Deja asentar el trigger real antes de corromper el agregado a mano,
    // para que el set() de recomputeDay más abajo sea la última escritura.
    await waitForTriggerSettled(DAY, 1);

    await db().doc(`stats/daily-${DAY}`).set({
      date: DAY, totalOrders: 999, totalRevenue: 999_999, byStatus: { paid: 999 }, byPaymentMethod: {},
    });

    await recomputeDay(DAY, functionsDb());

    const fixed = (await db().doc(`stats/daily-${DAY}`).get()).data();
    expect(fixed?.totalOrders).toBe(1);
    expect(fixed?.totalRevenue).toBe(100);
    expect(fixed?.byStatus.paid).toBe(1);
  });

  it('deja el día en ceros cuando no hubo pedidos', async () => {
    const DAY = '2026-08-03';
    const totals = await recomputeDay(DAY, functionsDb());
    expect(totals.totalOrders).toBe(0);
    expect(totals.totalRevenue).toBe(0);

    const written = (await db().doc(`stats/daily-${DAY}`).get()).data();
    expect(written?.totalOrders).toBe(0);
  });

  it('no mete pedidos del día vecino', async () => {
    const DAY = '2026-08-04';
    const AT_NOON = new Date('2026-08-04T18:00:00Z');
    await seedOrder('r5', AT_NOON);
    // 06:00Z del 05 === 00:00 del 05 en México: ya es otro día.
    await seedOrder('r6', new Date('2026-08-05T06:00:00Z'), { subtotal: 500 });
    // 05:59:59Z del 05 === 23:59:59 del 04 en México: todavía cuenta.
    await seedOrder('r7', new Date('2026-08-05T05:59:59Z'), { subtotal: 7 });

    const totals = await recomputeDay(DAY, functionsDb());
    expect(totals.totalOrders).toBe(2);
    expect(totals.totalRevenue).toBe(107);
  });

  // Criterio 16 del spec (I3 del veredicto de rama): los tests anteriores
  // comparan el retorno de recomputeDay contra números calculados a mano,
  // pero ninguno lee stats/daily-{fecha} — el documento que aggregateOrderStats
  // (el trigger incremental) realmente dejó. Es decir, ninguno compara los
  // DOS caminos de conteo entre sí, que es justo lo que pide el criterio.
  // Este sí: siembra pedidos, deja asentar el trigger, lee su documento, y lo
  // compara contra un recálculo independiente sobre los mismos pedidos.
  it('el documento que dejó el trigger incremental coincide con un recálculo independiente', async () => {
    const DAY = '2026-08-07';
    const AT_NOON = new Date('2026-08-07T18:00:00Z');
    await seedOrder('r9', AT_NOON);
    await seedOrder('r10', AT_NOON, { subtotal: 75, status: 'completed', paymentMethod: 'clip' });
    await seedOrder('r11', AT_NOON, { paymentStatus: 'pending', status: 'pending_payment' }); // no cuenta

    await waitForTriggerSettled(DAY, 2); // solo r9 y r10 están pagados

    const triggerDoc = (await db().doc(`stats/daily-${DAY}`).get()).data();
    const recomputed = await recomputeDay(DAY, functionsDb());

    expect(triggerDoc?.totalOrders).toBe(recomputed.totalOrders);
    expect(triggerDoc?.totalRevenue).toBe(recomputed.totalRevenue);
    expect(triggerDoc?.byStatus).toEqual(recomputed.byStatus);
    expect(triggerDoc?.byPaymentMethod).toEqual(recomputed.byPaymentMethod);
  });

  it('sobrescribe los mapas en vez de fusionarlos, para que no queden restos', async () => {
    const DAY = '2026-08-06';
    const AT_NOON = new Date('2026-08-06T18:00:00Z');
    await db().doc(`stats/daily-${DAY}`).set({
      date: DAY, totalOrders: 1, totalRevenue: 50,
      byStatus: { ready: 1 }, byPaymentMethod: { clip: 1 },
    });
    await seedOrder('r8', AT_NOON);
    // Deja asentar el trigger real antes de recalcular, por la misma razón
    // que en el test anterior: si aterrizara después, el incremento del
    // trigger se sumaría sobre el valor ya recalculado por recomputeDay.
    await waitForTriggerSettled(DAY, 1);

    await recomputeDay(DAY, functionsDb());

    const fixed = (await db().doc(`stats/daily-${DAY}`).get()).data();
    expect(fixed?.byStatus.ready).toBeUndefined();
    expect(fixed?.byPaymentMethod.clip).toBeUndefined();
    expect(fixed?.byStatus.paid).toBe(1);
  });
});
