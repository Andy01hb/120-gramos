import { describe, expect, it, vi } from 'vitest';

// hooks/useDashboardStats importa lib/firebase, que exige variables de entorno
// EXPO_PUBLIC_FIREBASE_* para inicializar la app. Este test solo ejercita
// statsDateKeys (una función pura), así que sustituimos el módulo para poder
// correr sin depender de .env ni de emuladores (mismo patrón que orderActions.test.ts).
vi.mock('../../lib/firebase', () => ({ db: {} }));

import { statsDateKeys } from '../../hooks/useDashboardStats';

// 2026-07-30T18:00:00Z === 30 de julio, mediodía en México.
const NOW = new Date('2026-07-30T18:00:00Z');

describe('statsDateKeys', () => {
  it('hoy es exactamente un día', () => {
    expect(statsDateKeys('today', NOW)).toEqual(['2026-07-30']);
  });

  it('la semana son siete días terminando hoy', () => {
    const keys = statsDateKeys('week', NOW);
    expect(keys).toHaveLength(7);
    expect(keys[0]).toBe('2026-07-24');
    expect(keys[6]).toBe('2026-07-30');
  });

  it('el mes va del día 1 a hoy', () => {
    const keys = statsDateKeys('month', NOW);
    expect(keys[0]).toBe('2026-07-01');
    expect(keys[keys.length - 1]).toBe('2026-07-30');
    expect(keys).toHaveLength(30);
  });

  it('usa el día mexicano, no el UTC', () => {
    // 2026-07-31T01:00:00Z === 30 de julio, 19:00 en México.
    expect(statsDateKeys('today', new Date('2026-07-31T01:00:00Z'))).toEqual(['2026-07-30']);
  });

  it('cruza el cambio de mes hacia atrás sin romperse', () => {
    const keys = statsDateKeys('week', new Date('2026-08-02T18:00:00Z'));
    expect(keys[0]).toBe('2026-07-27');
    expect(keys[6]).toBe('2026-08-02');
  });

  it('nunca devuelve más de 31 claves', () => {
    for (const period of ['today', 'week', 'month'] as const) {
      expect(statsDateKeys(period, NOW).length).toBeLessThanOrEqual(31);
    }
  });
});
