import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { makeTestEnv, asGuest, asCustomer } from '../helpers/emulator';

describe('arnés de pruebas de reglas', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => { env = await makeTestEnv(); });
  afterAll(async () => { await env.cleanup(); });
  beforeEach(async () => { await env.clearFirestore(); });

  it('un invitado puede leer el menú', async () => {
    await assertSucceeds(getDoc(doc(asGuest(env).firestore(), 'menu/cafe')));
  });

  it('un cliente no puede escribir el menú', async () => {
    await assertFails(
      setDoc(doc(asCustomer(env).firestore(), 'menu/cafe'), { name: 'Café', price: 50 }),
    );
  });
});
