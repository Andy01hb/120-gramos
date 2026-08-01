import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { requireRole } from './lib/roles';
import type { UserRole } from './lib/types';

const MAX_NAME = 60;
const VALID_ROLES: UserRole[] = ['customer', 'employee', 'admin'];
// Deliberadamente laxo: validar correos con precisión es imposible y Firebase
// Auth rechaza los que no puede usar. Esto solo atrapa la basura evidente.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Da de alta a un empleado. El correo de contraseña lo dispara el cliente. */
export const createEmployee = onCall(async (request) => {
  await requireRole(request.auth?.uid, ['admin']);

  const { name, email } = (request.data ?? {}) as { name?: unknown; email?: unknown };

  if (typeof name !== 'string' || !name.trim()) {
    throw new HttpsError('invalid-argument', 'Falta el nombre del empleado');
  }
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    throw new HttpsError('invalid-argument', 'El correo no es válido');
  }

  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();

  if (cleanName.length > MAX_NAME) {
    throw new HttpsError('invalid-argument', 'El nombre es demasiado largo');
  }

  let user: admin.auth.UserRecord;
  try {
    user = await admin.auth().createUser({ email: cleanEmail, displayName: cleanName });
  } catch (err: any) {
    if (err?.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'Ya existe una cuenta con ese correo');
    }
    logger.error('createEmployee: falló al crear la cuenta', { err: err?.message });
    throw new HttpsError('internal', 'No se pudo crear la cuenta');
  }

  await admin.firestore().doc(`users/${user.uid}`).set({
    uid: user.uid,
    name: cleanName,
    email: cleanEmail,
    role: 'employee',
    pushToken: null,
    createdAt: FieldValue.serverTimestamp(),
  });

  logger.info('createEmployee: alta completada', { uid: user.uid });
  return { uid: user.uid, email: cleanEmail };
});

/** Cambia el rol de un usuario y revoca sus tokens para que muerda ya. */
export const setUserRole = onCall(async (request) => {
  const actor = await requireRole(request.auth?.uid, ['admin']);

  const { uid, role } = (request.data ?? {}) as { uid?: unknown; role?: unknown };

  if (typeof uid !== 'string' || !uid) {
    throw new HttpsError('invalid-argument', 'Falta el usuario');
  }
  if (typeof role !== 'string' || !VALID_ROLES.includes(role as UserRole)) {
    throw new HttpsError('invalid-argument', 'Rol inválido');
  }
  // Sin esto, un error de dedo deja el panel sin nadie que pueda administrarlo.
  if (uid === actor.uid) {
    throw new HttpsError('failed-precondition', 'No puedes cambiar tu propio rol');
  }

  const db = admin.firestore();
  const userRef = db.doc(`users/${uid}`);
  const snap = await userRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'El usuario no existe');

  await userRef.update({ role });
  await admin.auth().revokeRefreshTokens(uid);

  logger.info('setUserRole: rol actualizado', { uid, role, by: actor.uid });
  return { ok: true as const, uid, role: role as UserRole };
});
