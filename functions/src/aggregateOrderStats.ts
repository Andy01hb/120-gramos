import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { toMexicoDateKey } from './lib/mexicoDate';
import { buildDelta } from './lib/statsDelta';

/** Los marcadores solo protegen de reintentos, que se miden en minutos. */
const MARKER_TTL_DAYS = 30;

/**
 * Aplica un delta a stats/daily-{dateKey} de forma idempotente respecto de
 * eventId: el incremento y un marcador con ese id van en la MISMA
 * transacción de Firestore, así que o pasan los dos, o ninguno. Si el
 * marcador ya existe, la transacción no toca nada — es la guarda que evita
 * que un reintento at-least-once cuente la misma venta dos veces.
 *
 * Recibe la instancia de Firestore por parámetro (no llama a
 * admin.firestore() internamente) porque este repo instala firebase-admin
 * dos veces —raíz para los tests, functions/ para el código— y son
 * instancias de módulo distintas; sin inyección, un test que la invocara
 * directamente fallaría con «The default Firebase app does not exist».
 *
 * Ojo: eso no basta para que un test pueda pasar db() de
 * tests/helpers/callable.ts (la copia de la raíz). FieldValue.increment y
 * FieldValue.serverTimestamp son sentinelas que @google-cloud/firestore solo
 * reconoce si nacieron de su MISMA copia del paquete; una instancia de
 * Firestore de la copia de la raíz no sabe serializar un sentinel construido
 * con el FieldValue de esta copia. Los tests que llaman a esta función
 * directamente (sin pasar por el trigger real) usan functionsDb() de
 * tests/helpers/callable.ts, que da una instancia nacida de esta misma copia.
 */
export async function applyStatsDelta(
  eventId: string,
  dateKey: string,
  delta: Record<string, number>,
  firestore: Firestore,
): Promise<void> {
  const statsRef = firestore.doc(`stats/daily-${dateKey}`);
  const markerRef = statsRef.collection('markers').doc(eventId);

  await firestore.runTransaction(async (tx) => {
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
}

/**
 * Mantiene stats/daily-{YYYY-MM-DD} al día.
 *
 * Los triggers de Firestore son at-least-once: un increment ingenuo cuenta
 * doble al reintentarse. Por eso la aplicación del delta vive en
 * applyStatsDelta, con el incremento y el marcador de idempotencia en la
 * misma transacción.
 */
export const aggregateOrderStats = onDocumentWritten('orders/{orderId}', async (event) => {
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();

  const delta = buildDelta(before, after);
  if (Object.values(delta).every(v => v === 0)) return; // nada relevante cambió

  // El día lo fija createdAt, que nunca cambia: un pedido pertenece a un solo día.
  // Antes, si faltaba, se usaba la hora del evento como respaldo — pero
  // reconcileDailyStats filtra con where('createdAt','>=',...), y las
  // desigualdades de Firestore EXCLUYEN documentos sin ese campo. Un pedido
  // sin createdAt que este trigger contara desaparecería del total a las
  // 03:00, en dirección de menos dinero. Ambos caminos deben acordar lo
  // mismo: sin createdAt, no cuenta.
  const createdAtRaw = (after ?? before)?.createdAt as Timestamp | Date | undefined;
  if (!createdAtRaw) {
    logger.warn('aggregateOrderStats: pedido sin createdAt, no se cuenta', { orderId: event.params.orderId });
    return;
  }
  const createdAt = createdAtRaw instanceof Timestamp ? createdAtRaw.toDate() : createdAtRaw;

  const dateKey = toMexicoDateKey(createdAt);

  try {
    await applyStatsDelta(event.id, dateKey, delta, admin.firestore());
  } catch (err: any) {
    // No relanzamos: un fallo aquí no debe reintentarse en bucle. La función
    // programada de reconciliación corrige el día completo cada noche.
    logger.error('aggregateOrderStats: falló', { orderId: event.params.orderId, err: err?.message });
  }
});
