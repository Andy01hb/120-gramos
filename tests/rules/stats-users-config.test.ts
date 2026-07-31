import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { makeTestEnv, asAdmin, asCustomer, asEmployee, asGuest, seed } from '../helpers/emulator';

describe('reglas de stats, users, settings y config', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => { env = await makeTestEnv(); });
  afterAll(async () => { await env.cleanup(); });

  beforeEach(async () => {
    await env.clearFirestore();
    await seed(env, async (db) => {
      await db.doc('stats/daily-2026-07-30').set({ date: '2026-07-30', totalOrders: 3, totalRevenue: 450 });
      await db.doc('stats/daily-2026-07-30/markers/evt-1').set({ at: new Date() });
      await db.doc('users/cli1').set({ uid: 'cli1', name: 'Cliente', email: 'c@t.mx', role: 'customer' });
      await db.doc('users/emp1').set({ uid: 'emp1', name: 'Empleada', email: 'e@t.mx', role: 'employee' });
      await db.doc('users/owner').set({ uid: 'owner', name: 'Dueña', email: 'd@t.mx', role: 'admin' });
      await db.doc('settings/stand').set({ mode: 'manual', isOpen: true });
      await db.doc('config/clip').set({ serialNumberPos: 'ABC123' });
      await db.doc('config/stripe').set({ mode: 'test', last4: '4242' });
    });
  });

  describe('stats: las cifras de venta', () => {
    // Criterio 3 del spec.
    it('el empleado NO lee el agregado diario', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'stats/daily-2026-07-30')));
      await assertFails(getDocs(collection(db, 'stats')));
    });

    it('el empleado NO lee los marcadores de idempotencia', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'stats/daily-2026-07-30/markers/evt-1')));
    });

    it('el cliente y el invitado tampoco', async () => {
      await assertFails(getDoc(doc(asCustomer(env, 'cli1').firestore(), 'stats/daily-2026-07-30')));
      await assertFails(getDoc(doc(asGuest(env).firestore(), 'stats/daily-2026-07-30')));
    });

    it('la dueña sí lee el agregado', async () => {
      await assertSucceeds(getDoc(doc(asAdmin(env).firestore(), 'stats/daily-2026-07-30')));
      await assertSucceeds(getDocs(collection(asAdmin(env).firestore(), 'stats')));
    });

    // El comodín recursivo {doc=**} existe para que el acceso de la dueña se
    // propague a subcolecciones como markers/. Si se degradara a {doc} simple,
    // estos dos casos fallarían aunque el resto de la suite siguiera en verde.
    it('la dueña sí lee los marcadores de idempotencia', async () => {
      const db = asAdmin(env).firestore();
      await assertSucceeds(getDoc(doc(db, 'stats/daily-2026-07-30/markers/evt-1')));
      await assertSucceeds(getDocs(collection(db, 'stats/daily-2026-07-30/markers')));
    });

    it('nadie escribe stats desde el cliente, ni la dueña', async () => {
      await assertFails(setDoc(doc(asAdmin(env).firestore(), 'stats/daily-2026-07-30'), { totalRevenue: 0 }));
      await assertFails(setDoc(doc(asEmployee(env).firestore(), 'stats/daily-2026-07-30'), { totalRevenue: 0 }));
    });
  });

  describe('users', () => {
    // Criterio 7 del spec: el ascenso a admin es la escalada más obvia.
    it('un cliente NO puede ascenderse a admin', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(updateDoc(doc(db, 'users/cli1'), { role: 'admin' }));
    });

    it('un empleado NO puede ascenderse a admin', async () => {
      const db = asEmployee(env, 'emp1').firestore();
      await assertFails(updateDoc(doc(db, 'users/emp1'), { role: 'admin' }));
    });

    it('un usuario sí puede cambiar su nombre', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertSucceeds(updateDoc(doc(db, 'users/cli1'), { name: 'Nuevo nombre' }));
    });

    it('un usuario NO lee el documento de otro', async () => {
      await assertFails(getDoc(doc(asCustomer(env, 'cli1').firestore(), 'users/emp1')));
      await assertFails(getDoc(doc(asEmployee(env, 'emp1').firestore(), 'users/cli1')));
    });

    it('la dueña lista los empleados para gestionarlos', async () => {
      const db = asAdmin(env).firestore();
      await assertSucceeds(getDocs(query(collection(db, 'users'), where('role', '==', 'employee'))));
    });

    it('nadie puede autocrearse como empleado', async () => {
      const db = asCustomer(env, 'nuevo').firestore();
      await assertFails(setDoc(doc(db, 'users/nuevo'), { uid: 'nuevo', name: 'X', email: 'x@t.mx', role: 'employee' }));
      await assertSucceeds(setDoc(doc(db, 'users/nuevo'), { uid: 'nuevo', name: 'X', email: 'x@t.mx', role: 'customer' }));
    });
  });

  describe('settings y config', () => {
    it('settings es de lectura pública y escritura solo de la dueña', async () => {
      await assertSucceeds(getDoc(doc(asGuest(env).firestore(), 'settings/stand')));
      await assertFails(updateDoc(doc(asEmployee(env).firestore(), 'settings/stand'), { isOpen: false }));
      await assertSucceeds(updateDoc(doc(asAdmin(env).firestore(), 'settings/stand'), { isOpen: false }));
    });

    // Criterio 4 del spec (revisado): el empleado necesita el serial de la
    // terminal Clip para cobrar en caja, así que config/* es de lectura de
    // personal. Lo que sigue cerrado para él es la escritura: no puede
    // cambiar a qué terminal van los cobros ni tocar el estado de Stripe.
    it('el empleado SÍ lee config (necesita el serial de Clip para cobrar) pero NO escribe', async () => {
      const db = asEmployee(env).firestore();
      await assertSucceeds(getDoc(doc(db, 'config/clip')));
      await assertSucceeds(getDoc(doc(db, 'config/stripe')));
      await assertFails(updateDoc(doc(db, 'config/clip'), { serialNumberPos: 'HACKED' }));
    });

    it('el cliente y el invitado NO leen config', async () => {
      await assertFails(getDoc(doc(asCustomer(env, 'cli1').firestore(), 'config/clip')));
      await assertFails(getDoc(doc(asGuest(env).firestore(), 'config/clip')));
    });

    it('la dueña sí lee y escribe config', async () => {
      const db = asAdmin(env).firestore();
      await assertSucceeds(getDoc(doc(db, 'config/clip')));
      await assertSucceeds(updateDoc(doc(db, 'config/clip'), { serialNumberPos: 'XYZ789' }));
    });
  });
});
