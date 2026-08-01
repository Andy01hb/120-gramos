import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createActor, db, errorCode, resetEmulatorData, type TestActor } from '../helpers/callable';

const BASE_ORDER = {
  userId: 'cli-x', userName: 'Cliente', items: [], subtotal: 100,
  paymentStatus: 'paid', paymentMethod: 'cash', notes: null, createdAt: new Date(),
};

async function makeOrder(id: string, status: string): Promise<void> {
  await db().doc(`orders/${id}`).set({ ...BASE_ORDER, status, updatedAt: new Date() });
}

describe('cancelOrder', () => {
  let employee: TestActor;
  let customer: TestActor;

  beforeAll(async () => {
    await resetEmulatorData();
    employee = await createActor({ email: 'emp2@test.mx', role: 'employee', name: 'Empleada' });
    customer = await createActor({ email: 'cli2@test.mx', role: 'customer', name: 'Cliente' });
  });

  afterAll(async () => { await Promise.all([employee.dispose(), customer.dispose()]); });

  beforeEach(async () => {
    const snap = await db().collection('orders').get();
    await Promise.all(snap.docs.map(d => d.ref.delete()));
  });

  it('el empleado cancela un pedido en preparación', async () => {
    await makeOrder('c1', 'preparing');
    const res = await employee.call('cancelOrder', { orderId: 'c1', reason: 'El cliente se fue' });
    expect(res).toMatchObject({ ok: true, status: 'cancelled' });
    expect((await db().doc('orders/c1').get()).data()?.status).toBe('cancelled');
  });

  it('guarda el motivo en la auditoría', async () => {
    await makeOrder('c2', 'paid');
    await employee.call('cancelOrder', { orderId: 'c2', reason: 'Se acabó el insumo' });

    const events = await db().collection('orders/c2/events').get();
    expect(events.size).toBe(1);
    const evt = events.docs[0].data();
    expect(evt.reason).toBe('Se acabó el insumo');
    expect(evt.to).toBe('cancelled');
    expect(evt.by).toBe(employee.uid);
  });

  // Criterio 13 del spec.
  it('exige un motivo', async () => {
    await makeOrder('c3', 'paid');
    for (const bad of [
      { orderId: 'c3' },
      { orderId: 'c3', reason: '' },
      { orderId: 'c3', reason: '   ' },
      { orderId: 'c3', reason: 'x'.repeat(201) },
      { orderId: 'c3', reason: 42 },
    ]) {
      await expect(employee.call('cancelOrder', bad))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
    }
    expect((await db().doc('orders/c3').get()).data()?.status).toBe('paid');
  });

  it('no cancela un pedido ya completado', async () => {
    await makeOrder('c4', 'completed');
    await expect(employee.call('cancelOrder', { orderId: 'c4', reason: 'tarde' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'failed-precondition');
  });

  it('cancelar dos veces es idempotente', async () => {
    await makeOrder('c5', 'paid');
    await employee.call('cancelOrder', { orderId: 'c5', reason: 'primera' });
    const second = await employee.call('cancelOrder', { orderId: 'c5', reason: 'segunda' });

    expect(second).toMatchObject({ alreadyApplied: true });
    const events = await db().collection('orders/c5/events').get();
    expect(events.size).toBe(1);
  });

  it('un cliente no puede cancelar', async () => {
    await makeOrder('c6', 'paid');
    await expect(customer.call('cancelOrder', { orderId: 'c6', reason: 'ya no quiero' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
  });
});
