import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, doc, addDoc, deleteDoc, getDoc, getDocs,
  orderBy, query, setDoc, updateDoc, where,
} from 'firebase/firestore';
import { makeTestEnv, asAdmin, asCustomer, asEmployee, asGuest, seed } from '../helpers/emulator';

// lib/orderActions importa lib/firebase, que exige variables de entorno
// EXPO_PUBLIC_FIREBASE_* para inicializar la app (ver tests/unit/orderActions.test.ts).
// Este archivo no llama a ninguna callable, así que la sustituimos igual.
vi.mock('../../lib/firebase', () => ({ app: {} }));

// Importado, no redeclarado: I2 del veredicto de rama. Antes este archivo
// tenía su propia copia hardcodeada de la lista, y era la tercera de tres
// (junto con firestore.rules y functions/src/lib/orderStatus.ts) que podía
// desincronizarse en silencio.
import { ACTIVE_STATUSES as ACTIVE } from '../../lib/orderActions';

// I2 del veredicto de rama: activeStatuses() en firestore.rules es la tercera
// copia independiente de esta lista (junto con lib/orderActions.ts y
// functions/src/lib/orderStatus.ts, comparadas entre sí en
// tests/unit/orderActions.test.ts). Leemos el archivo de reglas como texto
// porque no hay forma de importar una función de un .rules — si alguien
// agrega un estado activo en las copias de TS y olvida esta, el triángulo se
// rompe aquí, no en producción con la cola del empleado en blanco.
describe('sincronía de ACTIVE_STATUSES con firestore.rules', () => {
  it('activeStatuses() en firestore.rules contiene exactamente ACTIVE_STATUSES', () => {
    const rulesText = readFileSync('firestore.rules', 'utf8');
    const match = rulesText.match(/function activeStatuses\(\)\s*{\s*return\s*\[([^\]]*)\]/);
    if (!match) throw new Error('No se encontró activeStatuses() en firestore.rules');
    const listed = [...match[1].matchAll(/'([^']*)'/g)].map(m => m[1]);
    expect(listed).toEqual(ACTIVE);
  });
});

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

    // CRÍTICO 1 del veredicto de rama: createCounterOrder.ts escribía
    // `userId: actor.uid` en los pedidos de mostrador. Como la regla concede
    // lectura sin restricción de estado a `signedIn() && userId ==
    // request.auth.uid`, el empleado quedaba dueño para siempre de cada
    // venta que procesaba — incluidas las ya completed/cancelled — y podía
    // releer su histórico completo con `where('userId','==',<su uid>)`.
    // El arreglo separa los dos significados: el pedido de mostrador ahora
    // lleva `userId: null` y `createdBy: <uid del empleado>`. `createdBy` no
    // aparece en ninguna condición de la regla, así que por sí solo no
    // concede nada. Este test fija esa propiedad: si alguien "arregla" esto
    // en el futuro añadiendo `createdBy == request.auth.uid` a la regla de
    // lectura (reintroduciendo el mismo agujero bajo otro nombre de campo),
    // o si createCounterOrder vuelve a escribir el uid del empleado en
    // `userId`, esta aserción deja de cumplirse.
    it('NO lee un pedido completado que él mismo procesó en caja (createdBy no es userId)', async () => {
      await seed(env, async (db) => {
        await db.doc('orders/o-mostrador-completado').set({
          userId: null,
          createdBy: 'emp1',
          userName: 'Cliente de mostrador',
          items: [],
          subtotal: 100,
          createdAt: new Date(),
          status: 'completed',
        });
      });
      const db = asEmployee(env).firestore(); // uid por defecto: 'emp1'
      await assertFails(getDoc(doc(db, 'orders/o-mostrador-completado')));
      await assertFails(getDocs(query(collection(db, 'orders'), where('createdBy', '==', 'emp1'))));
    });

    // Criterio 8 del spec: "permitido, y devuelve exactamente los activos".
    // Antes este test solo comprobaba la primera mitad (assertSucceeds sin
    // mirar el resultado): una regla que devolviera de más — imposible de
    // hecho, dado que `list` se evalúa por documento, pero no algo que este
    // test hubiera notado — habría pasado igual.
    it('consulta los pedidos activos con el filtro de la app y obtiene exactamente esos', async () => {
      const db = asEmployee(env).firestore();
      const snap = await assertSucceeds(getDocs(query(
        collection(db, 'orders'),
        where('status', 'in', ACTIVE),
        orderBy('createdAt', 'desc'),
      )));
      // o-ajeno también es 'paid' (es de otro cliente, cli2): activo es
      // activo sin importar de quién sea, por eso entra en el resultado.
      expect(snap.docs.map(d => d.id).sort()).toEqual(
        ['o-pending', 'o-paid', 'o-preparing', 'o-ready', 'o-ajeno'].sort(),
      );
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
