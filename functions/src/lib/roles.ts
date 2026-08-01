import { HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import type { UserRole } from './types';

export interface Actor {
  uid: string;
  role: UserRole;
  name: string;
}

/**
 * Resuelve el rol AUTORITATIVO leyendo users/{uid} con el Admin SDK.
 *
 * No mira el custom claim a propósito: el claim vive hasta una hora en el
 * token y eso haría que un empleado dado de baja siguiera pudiendo actuar.
 * Las lecturas sí usan el claim (ver firestore.rules); las mutaciones, no.
 */
export async function requireRole(
  uid: string | undefined,
  allowed: UserRole[],
): Promise<Actor> {
  if (!uid) throw new HttpsError('unauthenticated', 'Debes iniciar sesión');

  const snap = await admin.firestore().doc(`users/${uid}`).get();
  const data = snap.data();
  const role = (data?.role as UserRole) ?? 'customer';

  if (!allowed.includes(role)) {
    throw new HttpsError('permission-denied', 'No tienes permiso para esta acción');
  }

  return { uid, role, name: (data?.name as string) ?? 'Desconocido' };
}
