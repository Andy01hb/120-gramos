import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as admin from 'firebase-admin';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { toMexicoDateKey, mexicoDayBounds } from './lib/mexicoDate';
import { contributionOf } from './lib/statsDelta';
import type { OrderStatus, PaymentMethod } from './lib/types';

export interface DailyTotals {
  totalOrders: number;
  totalRevenue: number;
  byStatus: Partial<Record<OrderStatus, number>>;
  byPaymentMethod: Partial<Record<PaymentMethod, number>>;
}

/**
 * Recalcula un día completo desde los pedidos y sobrescribe el agregado.
 *
 * Es la red bajo el trigger incremental: si un evento se perdió o se aplicó
 * mal, esto lo corrige. Escribe con set() SIN merge a propósito, para que los
 * mapas queden exactamente como el recálculo dice y no arrastren restos.
 */
export async function recomputeDay(
  dateKey: string,
  // Inyectable: los tests importan esta función directamente y su copia de
  // firebase-admin no es la misma instancia de módulo que la de aquí.
  firestore?: admin.firestore.Firestore,
): Promise<DailyTotals> {
  const { start, end } = mexicoDayBounds(dateKey);
  const db = firestore ?? admin.firestore();

  const snap = await db.collection('orders')
    .where('createdAt', '>=', Timestamp.fromDate(start))
    .where('createdAt', '<', Timestamp.fromDate(end))
    .get();

  const totals: DailyTotals = {
    totalOrders: 0, totalRevenue: 0, byStatus: {}, byPaymentMethod: {},
  };

  for (const doc of snap.docs) {
    const contribution = contributionOf(doc.data());
    if (!contribution) continue;
    totals.totalOrders += 1;
    totals.totalRevenue += contribution.revenue;
    totals.byStatus[contribution.status] = (totals.byStatus[contribution.status] ?? 0) + 1;
    totals.byPaymentMethod[contribution.method] = (totals.byPaymentMethod[contribution.method] ?? 0) + 1;
  }

  await db.doc(`stats/daily-${dateKey}`).set({
    date: dateKey,
    ...totals,
    updatedAt: FieldValue.serverTimestamp(),
    reconciledAt: FieldValue.serverTimestamp(),
  });

  return totals;
}

/**
 * Recalcula cada dateKey de forma aislada: el fallo de uno no debe impedir
 * que se intenten los demás. El día de ayer va primero porque ya cerró y es
 * el que más probablemente necesite corrección — precisamente el que no
 * debe poder tumbar el recálculo de hoy si revienta.
 *
 * Si alguno falló, lanza al final (después de haber intentado todos) para
 * que el fallo llegue al monitoreo de Cloud Functions y a las alertas de
 * error. Fallar en silencio cada noche daría una falsa sensación de red.
 *
 * `recompute` es inyectable para poder probar el aislamiento sin Firestore:
 * en producción es recomputeDay tal cual, usando el app por defecto.
 */
export async function reconcileDays(
  dateKeys: string[],
  recompute: (dateKey: string) => Promise<DailyTotals> = (dateKey) => recomputeDay(dateKey),
): Promise<void> {
  let anyFailed = false;

  for (const dateKey of dateKeys) {
    try {
      const totals = await recompute(dateKey);
      logger.info('reconcileDailyStats: día recalculado', { dateKey, ...totals });
    } catch (err: any) {
      anyFailed = true;
      logger.error('reconcileDailyStats: falló el recálculo de un día', { dateKey, err: err?.message });
    }
  }

  if (anyFailed) {
    throw new Error('reconcileDailyStats: al menos un día falló al recalcular; ver logs anteriores');
  }
}

/**
 * Cada noche a las 03:00 de México recalcula ayer y hoy. Ayer porque ya cerró;
 * hoy porque a esa hora "hoy" son las primeras horas y sale casi gratis.
 */
export const reconcileDailyStats = onSchedule(
  { schedule: '0 3 * * *', timeZone: 'America/Mexico_City' },
  async () => {
    const now = new Date();
    const today = toMexicoDateKey(now);
    const yesterday = toMexicoDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));

    await reconcileDays([yesterday, today]);
  },
);
