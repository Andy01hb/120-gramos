import { describe, expect, it } from 'vitest';
import { reconcileDays } from '../../functions/src/reconcileDailyStats';
import type { DailyTotals } from '../../functions/src/reconcileDailyStats';

const ZERO_TOTALS: DailyTotals = { totalOrders: 0, totalRevenue: 0, byStatus: {}, byPaymentMethod: {} };

describe('reconcileDays (aislamiento de fallos del bucle de reconciliación)', () => {
  it('recalcula ambos días cuando ninguno falla', async () => {
    const called: string[] = [];
    await reconcileDays(['ayer', 'hoy'], async (dateKey) => {
      called.push(dateKey);
      return ZERO_TOTALS;
    });
    expect(called).toEqual(['ayer', 'hoy']);
  });

  // El hallazgo que motiva este test: un fallo en el primer día (ayer, el
  // que ya cerró y más probablemente necesite corrección) no debe impedir
  // que se intente el segundo.
  it('intenta el segundo día aunque el primero lance', async () => {
    const called: string[] = [];
    await expect(reconcileDays(['ayer', 'hoy'], async (dateKey) => {
      called.push(dateKey);
      if (dateKey === 'ayer') throw new Error('contención transitoria de Firestore');
      return ZERO_TOTALS;
    })).rejects.toThrow();

    expect(called).toEqual(['ayer', 'hoy']); // se intentaron los dos, en orden
  });

  it('intenta el primer día aunque el segundo lance', async () => {
    const called: string[] = [];
    await expect(reconcileDays(['ayer', 'hoy'], async (dateKey) => {
      called.push(dateKey);
      if (dateKey === 'hoy') throw new Error('contención transitoria de Firestore');
      return ZERO_TOTALS;
    })).rejects.toThrow();

    expect(called).toEqual(['ayer', 'hoy']);
  });

  it('no lanza si ningún día falló', async () => {
    await expect(reconcileDays(['ayer', 'hoy'], async () => ZERO_TOTALS)).resolves.toBeUndefined();
  });

  it('lanza si ambos días fallan', async () => {
    await expect(reconcileDays(['ayer', 'hoy'], async () => {
      throw new Error('Firestore no disponible');
    })).rejects.toThrow();
  });
});
