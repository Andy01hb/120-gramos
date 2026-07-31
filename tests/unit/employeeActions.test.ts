import { describe, expect, it, vi } from 'vitest';

// lib/employeeActions importa lib/firebase, que exige variables de entorno
// EXPO_PUBLIC_FIREBASE_* para inicializar la app. Estos tests no llaman a
// ninguna callable ni a Auth de verdad, así que sustituimos el módulo para
// correr sin depender de .env ni de emuladores (mismo patrón que
// tests/unit/orderActions.test.ts).
vi.mock('../../lib/firebase', () => ({ app: {}, auth: {} }));

import {
  describeCreateAccountError,
  describeSetupEmailFailed,
  describeRevokeError,
} from '../../lib/employeeActions';

const fnError = (code: string, message = '') => Object.assign(new Error(message), { code });

describe('describeCreateAccountError', () => {
  // Esta rama es la de "la cuenta NO llegó a existir": la callable falló.
  it('explica un correo repetido', () => {
    expect(describeCreateAccountError(fnError('functions/already-exists'))).toContain('Ya existe');
  });

  it('explica la falta de permisos', () => {
    expect(describeCreateAccountError(fnError('functions/permission-denied'))).toContain('permiso');
  });

  it('no filtra códigos crudos ante un error desconocido', () => {
    const msg = describeCreateAccountError(fnError('functions/internal'));
    expect(msg).not.toContain('functions/');
    expect(msg.length).toBeGreaterThan(0);
  });
});

describe('describeSetupEmailFailed', () => {
  // Esta es la rama que distingue de la anterior: aquí la cuenta SÍ se creó,
  // solo falló el correo. El mensaje no puede sonar a que el alta falló.
  it('deja claro que la cuenta sí se creó', () => {
    const msg = describeSetupEmailFailed('Ana');
    expect(msg).toContain('Ana');
    expect(msg).toContain('ya tiene cuenta');
  });

  it('nunca dice que no se pudo crear la cuenta', () => {
    const msg = describeSetupEmailFailed('Ana').toLowerCase();
    expect(msg).not.toContain('no se pudo crear la cuenta');
  });

  it('ofrece una salida: reenviar o usar "olvidé mi contraseña"', () => {
    const msg = describeSetupEmailFailed('Ana');
    expect(msg).toContain('reenviarlo');
    expect(msg.toLowerCase()).toContain('olvidé mi contraseña');
  });
});

describe('describeRevokeError', () => {
  it('explica la falta de permisos, igual que al dar de alta', () => {
    expect(describeRevokeError(fnError('functions/permission-denied'))).toContain('permiso');
  });

  it('da un mensaje genérico ante cualquier otro código, sin filtrarlo crudo', () => {
    const msg = describeRevokeError(fnError('functions/internal'));
    expect(msg).not.toContain('functions/');
    expect(msg.length).toBeGreaterThan(0);
  });
});
