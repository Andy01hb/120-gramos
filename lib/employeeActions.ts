import { getFunctions, httpsCallable } from 'firebase/functions';
import { sendPasswordResetEmail } from 'firebase/auth';
import { app, auth } from './firebase';

const functions = () => getFunctions(app, 'us-central1');

/**
 * Da de alta la cuenta del empleado. No envía nada: el correo de contraseña
 * es una fase aparte (ver sendEmployeeSetupEmail) para poder distinguir cuál
 * de las dos falló.
 */
export async function createEmployeeAccount(
  name: string,
  email: string,
): Promise<{ uid: string; email: string }> {
  const call = httpsCallable<{ name: string; email: string }, { uid: string; email: string }>(
    functions(), 'createEmployee',
  );
  const res = await call({ name, email });
  return res.data;
}

/**
 * Dispara el correo de "crear tu contraseña". Se llama SOLO después de que
 * createEmployeeAccount haya tenido éxito: si fallara antes, se generaría un
 * enlace de restablecimiento para una cuenta que no llegó a existir.
 */
export async function sendEmployeeSetupEmail(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email);
}

/** Quita el acceso de un empleado (lo vuelve customer). */
export async function revokeEmployeeAccess(uid: string): Promise<void> {
  const call = httpsCallable<{ uid: string; role: string }, { ok: true }>(functions(), 'setUserRole');
  await call({ uid, role: 'customer' });
}

function callableCode(err: unknown): string {
  const raw = (err as { code?: string } | null | undefined)?.code ?? '';
  return raw.replace(/^functions\//, '');
}

/**
 * Traduce el error de crear la cuenta. Esta rama es solo para cuando la
 * cuenta NO llegó a existir; si el fallo fue el envío del correo con la
 * cuenta ya creada, usa describeSetupEmailFailed en su lugar.
 */
export function describeCreateAccountError(err: unknown): string {
  const code = callableCode(err);
  if (code === 'already-exists') return 'Ya existe una cuenta con ese correo.';
  if (code === 'permission-denied') return 'No tienes permiso para dar de alta empleados.';
  return 'No se pudo crear la cuenta. Inténtalo de nuevo.';
}

/**
 * Mensaje para cuando la cuenta SÍ se creó pero el correo de contraseña
 * falló al enviarse. Nunca debe leerse como "no se pudo crear la cuenta":
 * eso sería falso, y quien lo lea reintentaría el alta y chocaría con un
 * already-exists que contradice lo que se le acaba de decir.
 */
export function describeSetupEmailFailed(name: string): string {
  return `${name} ya tiene cuenta, pero no se pudo enviar el correo para crear su `
    + 'contraseña. Puedes reenviarlo desde la lista de abajo, o decirle que use '
    + '"olvidé mi contraseña" en la pantalla de acceso.';
}

/** Traduce el error de quitar el acceso de un empleado. */
export function describeRevokeError(err: unknown): string {
  const code = callableCode(err);
  if (code === 'permission-denied') return 'No tienes permiso para quitar el acceso.';
  return 'No se pudo quitar el acceso. Inténtalo de nuevo.';
}
