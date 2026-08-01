import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import * as logger from 'firebase-functions/logger';
import type { UserRole } from './lib/types';

/**
 * Mantiene el claim de rol sincronizado con users/{uid}.role.
 *
 * Escribe DOS claims a propósito:
 *  - `role`: la fuente de verdad nueva, que leen firestore.rules y storage.rules.
 *  - `admin`: el claim legado, hasta que el paso 6 del despliegue lo retire.
 *
 * Un usuario necesita un ID token fresco para que un claim nuevo surta efecto;
 * el cliente lo fuerza al detectar el cambio en users/{uid} (ver AuthContext).
 */
export const syncRoleClaim = onDocumentWritten('users/{uid}', async (event) => {
  const uid = event.params.uid;
  const after = event.data?.after?.data();
  const role: UserRole = (after?.role as UserRole) ?? 'customer';
  const shouldBeAdmin = role === 'admin';

  try {
    const user = await admin.auth().getUser(uid);
    const current = (user.customClaims ?? {}) as Record<string, unknown>;

    if (current.role === role && current.admin === shouldBeAdmin) return; // ya sincronizado

    await admin.auth().setCustomUserClaims(uid, { ...current, role, admin: shouldBeAdmin });
    logger.info('syncRoleClaim: actualizado', { uid, role });
  } catch (err: any) {
    // El documento puede escribirse antes de que exista la cuenta de Auth
    // (o después de borrarla). No es un error operativo.
    if (err?.code === 'auth/user-not-found') {
      logger.warn('syncRoleClaim: no existe la cuenta de Auth', { uid });
      return;
    }
    logger.error('syncRoleClaim: falló', { uid, err: err?.message });
  }
});
