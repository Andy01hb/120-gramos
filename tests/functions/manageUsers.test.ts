import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAuth } from 'firebase-admin/auth';
import { admin, createActor, callAnonymously, db, errorCode, resetEmulatorData, type TestActor } from '../helpers/callable';

describe('createEmployee y setUserRole', () => {
  let owner: TestActor;
  let employee: TestActor;
  let customer: TestActor;

  beforeAll(async () => {
    await resetEmulatorData();
    owner    = await createActor({ email: 'due3@test.mx', role: 'admin',    name: 'Dueña' });
    employee = await createActor({ email: 'emp3@test.mx', role: 'employee', name: 'Empleada' });
    customer = await createActor({ email: 'cli3@test.mx', role: 'customer', name: 'Cliente' });
  });

  afterAll(async () => {
    await Promise.all([owner.dispose(), employee.dispose(), customer.dispose()]);
  });

  describe('createEmployee', () => {
    it('la dueña crea un empleado con cuenta de Auth y documento en Firestore', async () => {
      const res = await owner.call<{ uid: string; email: string }>('createEmployee', {
        name: 'Nueva Empleada', email: 'nueva@test.mx',
      });

      expect(res.email).toBe('nueva@test.mx');

      const authUser = await getAuth(admin()).getUser(res.uid);
      expect(authUser.email).toBe('nueva@test.mx');

      const docSnap = await db().doc(`users/${res.uid}`).get();
      expect(docSnap.data()).toMatchObject({ role: 'employee', name: 'Nueva Empleada', email: 'nueva@test.mx' });
    });

    it('normaliza el correo a minúsculas y recorta espacios', async () => {
      const res = await owner.call<{ uid: string; email: string }>('createEmployee', {
        name: '  Otro  ', email: '  MAYUS@Test.MX  ',
      });
      expect(res.email).toBe('mayus@test.mx');
      const docSnap = await db().doc(`users/${res.uid}`).get();
      expect(docSnap.data()?.name).toBe('Otro');
    });

    it('rechaza un correo repetido con un mensaje entendible', async () => {
      await expect(owner.call('createEmployee', { name: 'Duplicada', email: 'nueva@test.mx' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'already-exists');
    });

    it('rechaza datos inválidos', async () => {
      for (const bad of [
        {},
        { name: 'Sin correo' },
        { email: 'sin@nombre.mx' },
        { name: 'X', email: 'no-es-correo' },
        { name: '', email: 'a@b.mx' },
        { name: 'x'.repeat(61), email: 'largo@b.mx' },
      ]) {
        await expect(owner.call('createEmployee', bad))
          .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
      }
    });

    // Criterio 14 del spec.
    it('un empleado NO puede crear empleados', async () => {
      await expect(employee.call('createEmployee', { name: 'Cómplice', email: 'complice@test.mx' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
    });

    it('un cliente y un anónimo tampoco', async () => {
      await expect(customer.call('createEmployee', { name: 'X', email: 'x1@test.mx' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
      await expect(callAnonymously('createEmployee', { name: 'X', email: 'x2@test.mx' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'unauthenticated');
    });
  });

  describe('setUserRole', () => {
    it('la dueña degrada a un empleado a cliente', async () => {
      const created = await owner.call<{ uid: string }>('createEmployee', {
        name: 'Temporal', email: 'temporal@test.mx',
      });

      const res = await owner.call('setUserRole', { uid: created.uid, role: 'customer' });
      expect(res).toMatchObject({ ok: true, role: 'customer' });
      expect((await db().doc(`users/${created.uid}`).get()).data()?.role).toBe('customer');
    });

    it('revoca los tokens al cambiar el rol, para que el cambio muerda de inmediato', async () => {
      const created = await owner.call<{ uid: string }>('createEmployee', {
        name: 'Revocable', email: 'revocable@test.mx',
      });
      // El emulador de Auth no fija tokensValidAfterTime al crear una cuenta
      // sin contraseña (como hace createEmployee): queda undefined hasta la
      // primera revocación. Epoch 0 representa "nunca revocado".
      const beforeRaw = (await getAuth(admin()).getUser(created.uid)).tokensValidAfterTime;
      const before = beforeRaw ? new Date(beforeRaw).getTime() : 0;

      await new Promise(r => setTimeout(r, 1100)); // la marca tiene resolución de segundos
      await owner.call('setUserRole', { uid: created.uid, role: 'customer' });

      const after = (await getAuth(admin()).getUser(created.uid)).tokensValidAfterTime;
      expect(new Date(after!).getTime()).toBeGreaterThan(before);
    });

    it('rechaza un rol que no existe', async () => {
      await expect(owner.call('setUserRole', { uid: employee.uid, role: 'superadmin' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
    });

    it('la dueña no puede degradarse a sí misma', async () => {
      await expect(owner.call('setUserRole', { uid: owner.uid, role: 'customer' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'failed-precondition');
    });

    // El nombre anterior de este test ('no permite quedarse sin ninguna
    // dueña') afirmaba justo lo contrario de lo que prueba: no existe
    // protección de "último admin" más allá de que la dueña no puede
    // degradarse a SÍ MISMA (cubierto arriba). Degradar a un segundo admin
    // que no es quien hace la llamada sí se permite, aunque eso deje a la
    // cuenta que llama como única dueña.
    it('degradar a un segundo admin sí se permite (no hay protección de "último admin")', async () => {
      const segunda = await owner.call<{ uid: string }>('createEmployee', {
        name: 'Segunda', email: 'segunda@test.mx',
      });
      await owner.call('setUserRole', { uid: segunda.uid, role: 'admin' });
      // Ahora hay dos admins: degradar a la segunda debe permitirse.
      await expect(owner.call('setUserRole', { uid: segunda.uid, role: 'employee' })).resolves.toBeTruthy();
    });

    // Criterio 14 del spec.
    it('un empleado NO puede ascenderse a sí mismo', async () => {
      await expect(employee.call('setUserRole', { uid: employee.uid, role: 'admin' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
      expect((await db().doc(`users/${employee.uid}`).get()).data()?.role).toBe('employee');
    });

    it('rechaza un uid inexistente', async () => {
      await expect(owner.call('setUserRole', { uid: 'fantasma', role: 'employee' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'not-found');
    });
  });
});
