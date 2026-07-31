import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createActor, callAnonymously, db, errorCode, resetEmulatorData, type TestActor } from '../helpers/callable';

describe('createCounterOrder', () => {
  let employee: TestActor;
  let owner: TestActor;
  let customer: TestActor;

  beforeAll(async () => {
    await resetEmulatorData();
    employee = await createActor({ email: 'emp4@test.mx', role: 'employee', name: 'Empleada' });
    owner    = await createActor({ email: 'due4@test.mx', role: 'admin',    name: 'Dueña' });
    customer = await createActor({ email: 'cli4@test.mx', role: 'customer', name: 'Cliente' });
  });

  afterAll(async () => {
    await Promise.all([employee.dispose(), owner.dispose(), customer.dispose()]);
  });

  beforeEach(async () => {
    await db().doc('menu/cafe').set({
      name: 'Café', price: 50, available: true, category: 'bebidas', options: [],
    });
    const snap = await db().collection('orders').get();
    await Promise.all(snap.docs.map(d => d.ref.delete()));
  });

  const cashOrder = {
    items: [{ productId: 'cafe', name: 'Café', quantity: 2, unitPrice: 50, selections: [] }],
    paymentMethod: 'cash',
    customerName: 'Ana',
  };

  // Criterio 15 del spec.
  it('un empleado sí puede cobrar en efectivo', async () => {
    const res = await employee.call<{ orderId: string }>('createCounterOrder', cashOrder);
    const order = await db().doc(`orders/${res.orderId}`).get();
    expect(order.data()).toMatchObject({
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', userName: 'Ana', subtotal: 100,
    });
  });

  // CRÍTICO 1 del veredicto de rama: el pedido de mostrador NO debe llevar
  // el uid de quien cobra en `userId` (regla `userId == request.auth.uid`
  // le daría al empleado acceso permanente a esa venta, incluso ya
  // completed/cancelled). Quien cobró va solo en `createdBy`, que ninguna
  // regla de lectura consulta. Si esto se revierte a `userId: actor.uid`,
  // esta aserción falla de inmediato.
  it('el pedido de mostrador no lleva el uid del empleado en userId, solo en createdBy', async () => {
    const res = await employee.call<{ orderId: string }>('createCounterOrder', cashOrder);
    const order = await db().doc(`orders/${res.orderId}`).get();
    expect(order.data()?.userId).toBeNull();
    expect(order.data()?.createdBy).toBe(employee.uid);
  });

  it('la dueña sigue pudiendo cobrar', async () => {
    const res = await owner.call<{ orderId: string }>('createCounterOrder', cashOrder);
    expect((await db().doc(`orders/${res.orderId}`).get()).exists).toBe(true);
  });

  // Criterio 15 del spec.
  it('un cliente NO puede cobrar en caja', async () => {
    await expect(customer.call('createCounterOrder', cashOrder))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
  });

  it('un anónimo tampoco', async () => {
    await expect(callAnonymously('createCounterOrder', cashOrder))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'unauthenticated');
  });

  it('sigue exigiendo el nombre del cliente', async () => {
    await expect(employee.call('createCounterOrder', { ...cashOrder, customerName: '  ' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
  });

  // El caso positivo (precio correcto del menú → pedido creado con subtotal del
  // servidor) ya lo cubre "un empleado sí puede cobrar en efectivo" arriba.
  // validateOrderItems rechaza el precio manipulado en vez de recalcularlo en
  // silencio: si el menú cambió entre que el cliente lo cargó y pagó, cobrar
  // callado un precio que nunca vio sería peor que rechazar la solicitud.
  it('rechaza un precio manipulado por el cliente y no crea el pedido', async () => {
    await expect(employee.call('createCounterOrder', {
      ...cashOrder,
      items: [{ productId: 'cafe', name: 'Café', quantity: 2, unitPrice: 1, selections: [] }],
    })).rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');

    const snap = await db().collection('orders').get();
    expect(snap.empty).toBe(true);
  });
});
