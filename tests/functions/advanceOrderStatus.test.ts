import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createActor, callAnonymously, db, errorCode, resetEmulatorData, type TestActor } from '../helpers/callable';

const BASE_ORDER = {
  userId: 'cli-x', userName: 'Cliente', items: [], subtotal: 100,
  paymentStatus: 'paid', paymentMethod: 'cash', notes: null, createdAt: new Date(),
};

async function makeOrder(id: string, status: string): Promise<void> {
  await db().doc(`orders/${id}`).set({ ...BASE_ORDER, status, updatedAt: new Date() });
}

describe('advanceOrderStatus', () => {
  let employee: TestActor;
  let owner: TestActor;
  let customer: TestActor;

  beforeAll(async () => {
    await resetEmulatorData();
    employee = await createActor({ email: 'emp@test.mx', role: 'employee', name: 'Empleada' });
    owner    = await createActor({ email: 'due@test.mx', role: 'admin',    name: 'Dueña' });
    customer = await createActor({ email: 'cli@test.mx', role: 'customer', name: 'Cliente' });
  });

  afterAll(async () => {
    await Promise.all([employee.dispose(), owner.dispose(), customer.dispose()]);
  });

  beforeEach(async () => {
    const snap = await db().collection('orders').get();
    await Promise.all(snap.docs.map(d => d.ref.delete()));
  });

  it('el empleado avanza paid → preparing', async () => {
    await makeOrder('o1', 'paid');
    const res = await employee.call('advanceOrderStatus', { orderId: 'o1', from: 'paid', to: 'preparing' });
    expect(res).toMatchObject({ ok: true, status: 'preparing', alreadyApplied: false });

    const after = await db().doc('orders/o1').get();
    expect(after.data()?.status).toBe('preparing');
  });

  it('deja un evento de auditoría firmado con el uid y el nombre', async () => {
    await makeOrder('o2', 'preparing');
    await employee.call('advanceOrderStatus', { orderId: 'o2', from: 'preparing', to: 'ready' });

    const events = await db().collection('orders/o2/events').get();
    expect(events.size).toBe(1);
    const evt = events.docs[0].data();
    expect(evt.by).toBe(employee.uid);
    expect(evt.byName).toBe('Empleada');
    expect(evt.from).toBe('preparing');
    expect(evt.to).toBe('ready');
    expect(evt.expiresAt).toBeDefined();
  });

  // Criterio 9 del spec.
  it('rechaza saltarse estados', async () => {
    await makeOrder('o3', 'paid');
    await expect(employee.call('advanceOrderStatus', { orderId: 'o3', from: 'paid', to: 'completed' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
    expect((await db().doc('orders/o3').get()).data()?.status).toBe('paid');
  });

  it('rechaza avanzar desde un estado terminal', async () => {
    await makeOrder('o4', 'cancelled');
    await expect(employee.call('advanceOrderStatus', { orderId: 'o4', from: 'cancelled', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
  });

  // Criterio 10 del spec: el más importante de esta suite.
  it('NUNCA permite poner paid desde el cliente, ni siendo la dueña', async () => {
    await makeOrder('o5', 'pending_payment');
    for (const actor of [employee, owner]) {
      await expect(actor.call('advanceOrderStatus', { orderId: 'o5', from: 'pending_payment', to: 'paid' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
    }
    expect((await db().doc('orders/o5').get()).data()?.status).toBe('pending_payment');
  });

  // Criterio 12 del spec.
  it('es idempotente: repetir la misma llamada no aplica el cambio dos veces', async () => {
    await makeOrder('o6', 'paid');
    const first  = await employee.call('advanceOrderStatus', { orderId: 'o6', from: 'paid', to: 'preparing' });
    const second = await employee.call('advanceOrderStatus', { orderId: 'o6', from: 'paid', to: 'preparing' });

    expect(first).toMatchObject({ alreadyApplied: false });
    expect(second).toMatchObject({ ok: true, status: 'preparing', alreadyApplied: true });

    const events = await db().collection('orders/o6/events').get();
    expect(events.size).toBe(1); // el segundo intento no dejó rastro
  });

  // Criterio 11 del spec.
  it('con dos llamadas concurrentes distintas, exactamente una gana', async () => {
    await makeOrder('o7', 'preparing');
    const results = await Promise.allSettled([
      employee.call('advanceOrderStatus', { orderId: 'o7', from: 'preparing', to: 'ready' }),
      owner.call('advanceOrderStatus',    { orderId: 'o7', from: 'preparing', to: 'cancelled' }),
    ]);

    const ok = results.filter(r => r.status === 'fulfilled');
    const ko = results.filter(r => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(ko).toHaveLength(1);
    expect(errorCode((ko[0] as PromiseRejectedResult).reason)).toBe('failed-precondition');
  });

  it('rechaza cuando el estado esperado no coincide con el real', async () => {
    await makeOrder('o8', 'ready');
    await expect(employee.call('advanceOrderStatus', { orderId: 'o8', from: 'paid', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'failed-precondition');
  });

  it('rechaza un pedido inexistente', async () => {
    await expect(employee.call('advanceOrderStatus', { orderId: 'fantasma', from: 'paid', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'not-found');
  });

  it('rechaza a un cliente y a un anónimo', async () => {
    await makeOrder('o9', 'paid');
    await expect(customer.call('advanceOrderStatus', { orderId: 'o9', from: 'paid', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
    await expect(callAnonymously('advanceOrderStatus', { orderId: 'o9', from: 'paid', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'unauthenticated');
  });

  it('rechaza argumentos con forma inválida', async () => {
    await makeOrder('o10', 'paid');
    for (const bad of [
      {},
      { orderId: 'o10' },
      { orderId: 'o10', from: 'paid' },
      { orderId: 'o10', from: 'paid', to: 'entregado' },
      { orderId: 42, from: 'paid', to: 'preparing' },
    ]) {
      await expect(employee.call('advanceOrderStatus', bad))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
    }
  });
});
