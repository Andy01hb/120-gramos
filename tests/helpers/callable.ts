import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword, connectAuthEmulator } from 'firebase/auth';
import { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
import { initializeApp as initAdmin, getApps as getAdminApps } from 'firebase-admin/app';
import { getAuth as adminAuth } from 'firebase-admin/auth';
import { getFirestore as adminDb } from 'firebase-admin/firestore';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

export const PROJECT_ID = 'gramos-app-test';
const PASSWORD = 'secreto123';

export type TestRole = 'customer' | 'employee' | 'admin';

/** App de admin compartida, para sembrar datos saltándose las reglas. */
export function admin() {
  const existing = getAdminApps().find(a => a.name === 'test-admin');
  return existing ?? initAdmin({ projectId: PROJECT_ID }, 'test-admin');
}

export const db = () => adminDb(admin());

export interface TestActor {
  uid: string;
  /** Invoca una callable como este usuario. Lanza FunctionsError si falla. */
  call<T = any>(name: string, data?: unknown): Promise<T>;
  dispose(): Promise<void>;
}

/**
 * Crea una cuenta de Auth, escribe su documento en users/{uid} con el rol
 * pedido e inicia sesión con el SDK cliente contra el emulador.
 */
export async function createActor(opts: {
  email: string;
  role: TestRole;
  name?: string;
}): Promise<TestActor> {
  const name = opts.name ?? opts.email.split('@')[0];
  const user = await adminAuth(admin()).createUser({ email: opts.email, password: PASSWORD });

  await db().doc(`users/${user.uid}`).set({
    uid: user.uid, name, email: opts.email, role: opts.role, pushToken: null,
    createdAt: new Date(),
  });

  const app: FirebaseApp = initializeApp(
    { projectId: PROJECT_ID, apiKey: 'fake-api-key' },
    `client-${user.uid}`,
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  await signInWithEmailAndPassword(auth, opts.email, PASSWORD);

  const functions = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);

  return {
    uid: user.uid,
    async call<T>(fnName: string, data?: unknown): Promise<T> {
      const res = await httpsCallable(functions, fnName)(data);
      return res.data as T;
    },
    dispose: async () => { await deleteApp(app); },
  };
}

/** Invoca una callable sin sesión iniciada. */
export async function callAnonymously(fnName: string, data?: unknown): Promise<unknown> {
  const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'fake-api-key' }, `anon-${Math.random()}`);
  const functions = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  try {
    const res = await httpsCallable(functions, fnName)(data);
    return res.data;
  } finally {
    await deleteApp(app);
  }
}

/** Borra usuarios y pedidos entre tests. */
export async function resetEmulatorData(): Promise<void> {
  const auth = adminAuth(admin());
  const { users } = await auth.listUsers(1000);
  if (users.length) await auth.deleteUsers(users.map(u => u.uid));

  for (const col of ['users', 'orders', 'stats', 'menu']) {
    const snap = await db().collection(col).get();
    await Promise.all(snap.docs.map(async (d) => {
      const subs = await d.ref.listCollections();
      for (const sub of subs) {
        const subSnap = await sub.get();
        await Promise.all(subSnap.docs.map(s => s.ref.delete()));
      }
      await d.ref.delete();
    }));
  }
}

/** Extrae el código de error de una FunctionsError, p. ej. 'permission-denied'. */
export function errorCode(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  return code.replace(/^functions\//, '');
}
