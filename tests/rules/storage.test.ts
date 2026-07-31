import { afterAll, beforeAll, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { getBytes, ref, uploadBytes } from 'firebase/storage';
import { makeTestEnv, asAdmin, asCustomer, asEmployee, asGuest } from '../helpers/emulator';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

describe('reglas de Storage', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    env = await makeTestEnv();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await uploadBytes(ref(ctx.storage(), 'menu/existente.png'), PNG);
    });
  });
  afterAll(async () => { await env.cleanup(); });

  it('las imágenes del menú son de lectura pública', async () => {
    await assertSucceeds(getBytes(ref(asGuest(env).storage(), 'menu/existente.png')));
  });

  it('la dueña puede subir imágenes con el claim de rol nuevo', async () => {
    await assertSucceeds(uploadBytes(ref(asAdmin(env).storage(), 'menu/nueva.png'), PNG));
    await assertSucceeds(uploadBytes(ref(asAdmin(env).storage(), 'banners/nuevo.png'), PNG));
    await assertSucceeds(uploadBytes(ref(asAdmin(env).storage(), 'home/nuevo.png'), PNG));
  });

  it('el empleado NO puede subir imágenes', async () => {
    await assertFails(uploadBytes(ref(asEmployee(env).storage(), 'menu/pirata.png'), PNG));
    await assertFails(uploadBytes(ref(asEmployee(env).storage(), 'home/pirata.png'), PNG));
  });

  it('el cliente y el invitado tampoco', async () => {
    await assertFails(uploadBytes(ref(asCustomer(env, 'cli1').storage(), 'menu/pirata.png'), PNG));
    await assertFails(uploadBytes(ref(asGuest(env).storage(), 'menu/pirata.png'), PNG));
  });

  it('el claim legado sigue funcionando durante la migración', async () => {
    const legacy = env.authenticatedContext('viejo-admin', { admin: true });
    await assertSucceeds(uploadBytes(ref(legacy.storage(), 'menu/legado.png'), PNG));
  });
});
