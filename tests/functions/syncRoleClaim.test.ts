import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cert, deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

let app: App;

/** Espera a que el trigger corra. Los emuladores lo ejecutan en menos de 1s. */
async function waitForClaim(
  uid: string,
  predicate: (claims: Record<string, unknown>) => boolean,
  timeoutMs = 10_000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const user = await getAuth(app).getUser(uid);
    const claims = (user.customClaims ?? {}) as Record<string, unknown>;
    if (predicate(claims)) return claims;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`El claim de ${uid} no llegó al estado esperado a tiempo`);
}

describe('syncRoleClaim', () => {
  beforeAll(() => { app = initializeApp({ projectId: 'gramos-app-test' }, 'sync-test'); });
  afterAll(async () => { await deleteApp(app); });

  beforeEach(async () => {
    const auth = getAuth(app);
    const { users } = await auth.listUsers(1000);
    if (users.length) await auth.deleteUsers(users.map(u => u.uid));
  });

  it('pone role=employee en el claim al crear el documento del empleado', async () => {
    const user = await getAuth(app).createUser({ email: 'emp@test.mx', password: 'secreto123' });
    await getFirestore(app).doc(`users/${user.uid}`).set({
      uid: user.uid, name: 'Empleada', email: 'emp@test.mx', role: 'employee', pushToken: null,
    });

    const claims = await waitForClaim(user.uid, c => c.role === 'employee');
    expect(claims.role).toBe('employee');
    // El claim legado debe quedar en false, no ausente: storage.rules lo lee.
    expect(claims.admin).toBe(false);
  });

  it('escribe ambos claims para un admin, por compatibilidad con storage.rules', async () => {
    const user = await getAuth(app).createUser({ email: 'due@test.mx', password: 'secreto123' });
    await getFirestore(app).doc(`users/${user.uid}`).set({
      uid: user.uid, name: 'Dueña', email: 'due@test.mx', role: 'admin', pushToken: null,
    });

    const claims = await waitForClaim(user.uid, c => c.role === 'admin');
    expect(claims.role).toBe('admin');
    expect(claims.admin).toBe(true);
  });

  it('degrada el claim cuando el rol baja a customer', async () => {
    const user = await getAuth(app).createUser({ email: 'ex@test.mx', password: 'secreto123' });
    const ref = getFirestore(app).doc(`users/${user.uid}`);
    await ref.set({ uid: user.uid, name: 'Ex', email: 'ex@test.mx', role: 'employee', pushToken: null });
    await waitForClaim(user.uid, c => c.role === 'employee');

    await ref.update({ role: 'customer' });
    const claims = await waitForClaim(user.uid, c => c.role === 'customer');
    expect(claims.role).toBe('customer');
    expect(claims.admin).toBe(false);
  });
});
