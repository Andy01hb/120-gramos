import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { toMexicoDateKey } from './lib/mexicoDate';
import { buildDelta } from './lib/statsDelta';

/** Los marcadores solo protegen de reintentos, que se miden en minutos. */
const MARKER_TTL_DAYS = 30;

/**
 * Mantiene stats/daily-{YYYY-MM-DD} al día.
 *
 * Los triggers de Firestore son at-least-once: un increment ingenuo cuenta
 * doble al reintentarse. Por eso el incremento y un marcador con el id del
 * evento van en la MISMA transacción: o pasan los dos, o ninguno.
 */
export const aggregateOrderStats = onDocumentWritten('orders/{orderId}', async (event) => {
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();

  const delta = buildDelta(before, after);
  if (Object.values(delta).every(v => v === 0)) return; // nada relevante cambió

  // El día lo fija createdAt, que nunca cambia: un pedido pertenece a un solo día.
  // Si faltara (documento a medio escribir), la hora del evento es la mejor guía.
  const createdAtRaw = (after ?? before)?.createdAt as Timestamp | Date | undefined;
  const createdAt =
    createdAtRaw instanceof Timestamp ? createdAtRaw.toDate()
    : createdAtRaw instanceof Date ? createdAtRaw
    : new Date(event.time);

  const dateKey = toMexicoDateKey(createdAt);

  const db = admin.firestore();
  const statsRef = db.doc(`stats/daily-${dateKey}`);
  const markerRef = statsRef.collection('markers').doc(event.id);

  try {
    await db.runTransaction(async (tx) => {
      const marker = await tx.get(markerRef);
      if (marker.exists) return; // ya aplicado: reintento del mismo evento

      const update: Record<string, unknown> = {
        date: dateKey,
        updatedAt: FieldValue.serverTimestamp(),
      };
      for (const [path, value] of Object.entries(delta)) {
        if (value === 0) continue;
        const [head, tail] = path.split('.');
        if (tail === undefined) {
          update[head] = FieldValue.increment(value);
        } else {
          // { byStatus: { paid: increment(1) } } — con merge:true esto fusiona
          // sin pisar las demás claves del mapa.
          const nested = (update[head] as Record<string, unknown>) ?? {};
          nested[tail] = FieldValue.increment(value);
          update[head] = nested;
        }
      }

      tx.set(markerRef, {
        at: FieldValue.serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + MARKER_TTL_DAYS * 24 * 60 * 60 * 1000),
      });
      // update() falla si el documento no existe; set con merge crea o fusiona,
      // y los increments funcionan igual sobre campos inexistentes.
      tx.set(statsRef, update, { merge: true });
    });
  } catch (err: any) {
    // No relanzamos: un fallo aquí no debe reintentarse en bucle. La función
    // programada de reconciliación corrige el día completo cada noche.
    logger.error('aggregateOrderStats: falló', { orderId: event.params.orderId, err: err?.message });
  }
});
