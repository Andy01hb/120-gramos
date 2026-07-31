/**
 * Asigna el claim `role` a todos los usuarios existentes.
 *
 * Se corre UNA vez, en el paso 2 del despliegue de O1, después de publicar
 * syncRoleClaim y antes de que las reglas dejen de aceptar el claim legado.
 * Es idempotente: correrlo dos veces no hace daño.
 *
 * Uso:
 *   GOOGLE_APPLICATION_CREDENTIALS=/ruta/service-account.json \
 *   npx tsx scripts/backfillRoleClaims.ts [--dry-run]
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const DRY_RUN = process.argv.includes('--dry-run');

async function main(): Promise<void> {
  const app = initializeApp({ credential: applicationDefault(), projectId: 'gramos-app' });
  const auth = getAuth(app);
  const db = getFirestore(app);

  let processed = 0;
  let updated = 0;
  let pageToken: string | undefined;

  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) {
      processed++;
      const snap = await db.doc(`users/${user.uid}`).get();
      const role = (snap.data()?.role as string) ?? 'customer';
      const shouldBeAdmin = role === 'admin';
      const current = (user.customClaims ?? {}) as Record<string, unknown>;

      if (current.role === role && current.admin === shouldBeAdmin) continue;

      console.log(`${DRY_RUN ? '[dry-run] ' : ''}${user.uid} (${user.email ?? 'sin email'}): ` +
        `${String(current.role ?? 'sin claim')} -> ${role}`);

      if (!DRY_RUN) {
        await auth.setCustomUserClaims(user.uid, { ...current, role, admin: shouldBeAdmin });
      }
      updated++;
    }
    pageToken = page.pageToken;
  } while (pageToken);

  console.log(`\nProcesados: ${processed}. Actualizados: ${updated}.`);
  if (DRY_RUN) console.log('Modo dry-run: no se escribió nada.');
}

main().catch((err) => { console.error(err); process.exit(1); });
