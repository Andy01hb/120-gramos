import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, doc, addDoc, deleteDoc, getDoc, getDocs,
  orderBy, query, setDoc, updateDoc, where,
} from 'firebase/firestore';
import { makeTestEnv, asAdmin, asCustomer, asEmployee, asGuest, seed } from '../helpers/emulator';

const ACTIVE = ['pending_payment', 'paid', 'preparing', 'ready'];

/**
 * Escenario compartido. Incluye a propósito un pedido `completed` y uno
 * `cancelled`: sin ellos, una consulta sin filtro pasaría por accidente y el
 * test más importante de esta suite no probaría nada.
 */
async function seedOrders(env: RulesTestEnvironment): Promise<void> {
  await seed(env, async (db) => {
    const base = { userId: 'cli1', userName: 'Cliente', items: [], subtotal: 100, createdAt: new Date() };
    await db.doc('orders/o-pending').set({ ...base, status: 'pending_payment' });
    await db.doc('orders/o-paid').set({ ...base, status: 'paid' });
    await db.doc('orders/o-preparing').set({ ...base, status: 'preparing' });
    await db.doc('orders/o-ready').set({ ...base, status: 'ready' });
    await db.doc('orders/o-completed').set({ ...base, status: 'completed' });
    await db.doc('orders/o-cancelled').set({ ...base, status: 'cancelled' });
    await db.doc('orders/o-ajeno').set({ ...base, userId: 'cli2', status: 'paid' });
    await db.doc('orders/o-paid/events/e1').set({
      at: new Date(), by: 'emp1', byName: 'Empleada', from: 'paid', to: 'preparing',
    });
  });
}

describe('reglas de orders', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => { env = await makeTestEnv(); });
  afterAll(async () => { await env.cleanup(); });
  beforeEach(async () => { await env.clearFirestore(); await seedOrders(env); });

  describe('lectura del empleado', () => {
    it('lee un pedido activo', async () => {
      const db = asEmployee(env).firestore();
      await assertSucceeds(getDoc(doc(db, 'orders/o-paid')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-preparing')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-ready')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-pending')));
    });

    it('NO lee un pedido completado ni uno cancelado', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'orders/o-completed')));
      await assertFails(getDoc(doc(db, 'orders/o-cancelled')));
    });

    it('consulta los pedidos activos con el filtro de la app', async () => {
      const db = asEmployee(env).firestore();
      await assertSucceeds(getDocs(query(
        collection(db, 'orders'),
        where('status', 'in', ACTIVE),
        orderBy('createdAt', 'desc'),
      )));
    });

    // Criterio 1 del spec.
    it('NO puede consultar los completados', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDocs(query(collection(db, 'orders'), where('status', '==', 'completed'))));
    });

    // El caso que hace que el RLS sea real: no hay consulta que evada el filtro.
    it('NO puede consultar la colección entera sin filtro', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDocs(collection(db, 'orders')));
    });

    it('NO puede colar completados ampliando el filtro `in`', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDocs(query(
        collection(db, 'orders'),
        where('status', 'in', [...ACTIVE, 'completed']),
      )));
    });
  });

  describe('lectura del cliente', () => {
    it('lee sus propios pedidos en cualquier estado', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertSucceeds(getDoc(doc(db, 'orders/o-paid')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-completed')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-cancelled')));
    });

    // Criterio 6 del spec.
    it('NO lee el pedido de otro cliente', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(getDoc(doc(db, 'orders/o-ajeno')));
    });

    it('consulta filtrando por su propio userId', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertSucceeds(getDocs(query(
        collection(db, 'orders'),
        where('userId', '==', 'cli1'),
        orderBy('createdAt', 'desc'),
      )));
    });

    it('NO puede consultar por el userId de otro', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(getDocs(query(collection(db, 'orders'), where('userId', '==', 'cli2'))));
    });
  });

  describe('lectura de la dueña y del invitado', () => {
    it('la dueña lee todo, activo o histórico', async () => {
      const db = asAdmin(env).firestore();
      await assertSucceeds(getDoc(doc(db, 'orders/o-completed')));
      await assertSucceeds(getDocs(collection(db, 'orders')));
    });

    it('un invitado no lee nada', async () => {
      const db = asGuest(env).firestore();
      await assertFails(getDoc(doc(db, 'orders/o-paid')));
      await assertFails(getDocs(collection(db, 'orders')));
    });

    // isAdmin() debe aceptar también el claim legado `admin: true` (sin
    // `role`) mientras dure la migración: storage.rules aún depende de él
    // hasta la Tarea 15. o-completed no es del uid legado ni un empleado
    // podría leerlo (está fuera de activeStatuses()): solo la rama admin
    // explica el acceso.
    it('el claim legado `admin: true` (sin `role`) también obtiene acceso de dueña', async () => {
      const legacy = env.authenticatedContext('viejo-admin', { admin: true }).firestore();
      await assertSucceeds(getDoc(doc(legacy, 'orders/o-completed')));
    });
  });

  describe('escritura directa: cerrada para todos', () => {
    // Criterio 2 del spec.
    it('el empleado no puede actualizar un pedido', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(updateDoc(doc(db, 'orders/o-paid'), { status: 'preparing' }));
    });

    it('la dueña tampoco puede actualizar directo: todo pasa por callable', async () => {
      const db = asAdmin(env).firestore();
      await assertFails(updateDoc(doc(db, 'orders/o-paid'), { status: 'preparing' }));
    });

    // Contraparte negativa de la prueba de lectura del claim legado: si
    // `allow write` alguna vez se relajara a `isAdmin()`, este claim no debe
    // colarse por una vía que la dueña con claim nuevo no tenga.
    it('el claim legado tampoco puede escribir directo', async () => {
      const legacy = env.authenticatedContext('viejo-admin', { admin: true }).firestore();
      await assertFails(updateDoc(doc(legacy, 'orders/o-paid'), { status: 'preparing' }));
    });

    it('nadie puede alterar el subtotal', async () => {
      await assertFails(updateDoc(doc(asEmployee(env).firestore(), 'orders/o-paid'), { subtotal: 1 }));
      await assertFails(updateDoc(doc(asAdmin(env).firestore(), 'orders/o-paid'), { subtotal: 1 }));
    });

    it('un cliente no puede crear un pedido', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(addDoc(collection(db, 'orders'), { userId: 'cli1', status: 'paid', subtotal: 0 }));
      await assertFails(setDoc(doc(db, 'orders/inventado'), { userId: 'cli1', status: 'paid', subtotal: 0 }));
    });

    it('nadie puede borrar un pedido', async () => {
      await assertFails(deleteDoc(doc(asAdmin(env).firestore(), 'orders/o-paid')));
      await assertFails(deleteDoc(doc(asEmployee(env).firestore(), 'orders/o-paid')));
    });
  });

  describe('auditoría', () => {
    // Criterio 5 del spec.
    it('el empleado NO lee los eventos de auditoría', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'orders/o-paid/events/e1')));
      await assertFails(getDocs(collection(db, 'orders/o-paid/events')));
    });

    it('el cliente NO lee los eventos ni de sus propios pedidos', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(getDocs(collection(db, 'orders/o-paid/events')));
    });

    it('la dueña sí los lee', async () => {
      await assertSucceeds(getDocs(collection(asAdmin(env).firestore(), 'orders/o-paid/events')));
    });

    it('nadie puede escribir un evento de auditoría', async () => {
      await assertFails(addDoc(collection(asAdmin(env).firestore(), 'orders/o-paid/events'), { by: 'x' }));
      await assertFails(addDoc(collection(asEmployee(env).firestore(), 'orders/o-paid/events'), { by: 'x' }));
    });
  });
});
