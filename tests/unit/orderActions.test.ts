import { describe, expect, it, vi } from 'vitest';

// lib/orderActions importa lib/firebase, que exige variables de entorno
// EXPO_PUBLIC_FIREBASE_* para inicializar la app. Este test no necesita una
// app real (no llama a las callables), así que la sustituimos para poder
// correr sin depender de .env ni de emuladores.
vi.mock('../../lib/firebase', () => ({ app: {} }));

import { describeOrderError, ACTIVE_STATUSES } from '../../lib/orderActions';
import { ACTIVE_STATUSES as ACTIVE_STATUSES_FUNCTIONS } from '../../functions/src/lib/orderStatus';

const fnError = (code: string, message = '') => Object.assign(new Error(message), { code });

describe('describeOrderError', () => {
  it('explica una carrera entre dos empleados sin jerga', () => {
    const msg = describeOrderError(fnError('functions/failed-precondition', 'El pedido ya está en "ready"'));
    expect(msg).toContain('alguien más');
  });

  it('explica la falta de permisos', () => {
    expect(describeOrderError(fnError('functions/permission-denied'))).toContain('permiso');
  });

  it('explica un pedido que ya no existe', () => {
    expect(describeOrderError(fnError('functions/not-found'))).toContain('no existe');
  });

  it('explica la falta de conexión y sugiere reintentar', () => {
    const msg = describeOrderError(fnError('functions/unavailable'));
    expect(msg.toLowerCase()).toContain('conexión');
    expect(msg.toLowerCase()).toContain('inténtalo');
  });

  it('no filtra códigos crudos al usuario ante un error desconocido', () => {
    const msg = describeOrderError(fnError('functions/internal'));
    expect(msg).not.toContain('functions/');
    expect(msg.length).toBeGreaterThan(0);
  });

  it('tolera cualquier basura sin romperse', () => {
    expect(typeof describeOrderError(null)).toBe('string');
    expect(typeof describeOrderError('texto suelto')).toBe('string');
    expect(typeof describeOrderError(undefined)).toBe('string');
  });
});

describe('ACTIVE_STATUSES del cliente', () => {
  it('coincide con el orden que esperan las reglas de Firestore', () => {
    expect(ACTIVE_STATUSES).toEqual(['pending_payment', 'paid', 'preparing', 'ready']);
  });

  // Cierra el triángulo cliente / functions / firestore.rules: hay tres copias
  // independientes de esta lista (lib/orderActions.ts, functions/src/lib/
  // orderStatus.ts y activeStatuses() en firestore.rules). Si alguien agrega
  // un estado activo aquí y en functions pero olvida las reglas, esta
  // aserción no lo detecta por sí sola, pero junto con
  // 'activeStatuses() de firestore.rules' (tests/rules/orders.test.ts) cierra
  // el triángulo completo: cualquier desincronización entre las tres copias
  // hace fallar al menos una de las dos.
  it('coincide exactamente con ACTIVE_STATUSES de functions/src/lib/orderStatus', () => {
    expect(ACTIVE_STATUSES).toEqual(ACTIVE_STATUSES_FUNCTIONS);
  });
});
