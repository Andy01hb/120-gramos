import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
  type RulesTestContext,
} from '@firebase/rules-unit-testing';

export const TEST_PROJECT_ID = 'gramos-app-test';

/** Entorno de reglas con firestore.rules y storage.rules reales del repo. */
export async function makeTestEnv(): Promise<RulesTestEnvironment> {
  return initializeTestEnvironment({
    projectId: TEST_PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
    storage: {
      host: '127.0.0.1',
      port: 9199,
      rules: readFileSync('storage.rules', 'utf8'),
    },
  });
}

// Los claims del token se pasan como segundo argumento de authenticatedContext.
// Un cliente NO lleva claim de rol: ese es justamente el caso por defecto.
export const asCustomer = (env: RulesTestEnvironment, uid = 'cli1'): RulesTestContext =>
  env.authenticatedContext(uid, {});

export const asEmployee = (env: RulesTestEnvironment, uid = 'emp1'): RulesTestContext =>
  env.authenticatedContext(uid, { role: 'employee' });

export const asAdmin = (env: RulesTestEnvironment, uid = 'owner'): RulesTestContext =>
  env.authenticatedContext(uid, { role: 'admin' });

export const asGuest = (env: RulesTestEnvironment): RulesTestContext =>
  env.unauthenticatedContext();

/** Siembra datos saltándose las reglas. Úsalo solo para preparar el escenario. */
export async function seed(
  env: RulesTestEnvironment,
  fn: (db: FirebaseFirestore.Firestore) => Promise<void>,
): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await fn(ctx.firestore() as unknown as FirebaseFirestore.Firestore);
  });
}
