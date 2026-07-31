import { afterAll, beforeAll, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment, type RulesTestContext } from '@firebase/rules-unit-testing';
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

  // Matriz completa: las tres rutas de escritura solo-admin contra los tres
  // actores sin permiso. Cada celda es un caso nombrado para que, si una ruta
  // quedara mal protegida, el nombre del test que falla la señale sin ambigüedad.
  const paths = ['menu', 'banners', 'home'] as const;
  const unauthorized: Array<[string, (env: RulesTestEnvironment) => RulesTestContext]> = [
    ['el empleado', (e) => asEmployee(e)],
    ['el cliente', (e) => asCustomer(e)],
    ['el invitado', (e) => asGuest(e)],
  ];

  for (const path of paths) {
    for (const [actorName, actorFn] of unauthorized) {
      it(`${actorName} NO puede subir a ${path}/`, async () => {
        await assertFails(uploadBytes(ref(actorFn(env).storage(), `${path}/pirata.png`), PNG));
      });
    }
  }

  it('el claim legado sigue funcionando durante la migración', async () => {
    const legacy = env.authenticatedContext('viejo-admin', { admin: true });
    await assertSucceeds(uploadBytes(ref(legacy.storage(), 'menu/legado.png'), PNG));
  });
});
