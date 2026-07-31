# O1 — Modelo de identidad y RLS de empleados · Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Introducir el rol `employee` con una frontera de autorización verificable, de modo que un empleado opere la cola de pedidos y la caja sin acceso al historial, las cifras de venta, el menú ni la configuración.

**Architecture:** La autorización de **lectura** se resuelve con custom claims en el ID token (cero lecturas extra por evaluación de regla). Toda **mutación** de pedidos deja de ser escritura directa y pasa por Cloud Functions callable que revalidan el rol contra Firestore, validan la transición contra una máquina de estados explícita y escriben una entrada de auditoría en la misma transacción. Las cifras del dashboard se mueven a un documento agregado por día mantenido por un trigger idempotente.

**Tech Stack:** Expo 56 / expo-router / React Native Web · Firebase (Firestore, Auth, Storage, Cloud Functions v2 sobre Node 22) · TypeScript · Vitest + `@firebase/rules-unit-testing` contra los emuladores de Firebase.

**Spec:** `docs/superpowers/specs/2026-07-30-o1-identidad-y-rls-design.md`
**Rama:** `feat/o1-identidad-y-rls`

## Global Constraints

Estas reglas aplican a **todas** las tareas. No se repiten en cada una.

- **Rol de la dueña se llama `admin`,** no `owner`. No renombrar.
- **`UserRole` es exactamente** `'customer' | 'employee' | 'admin'`.
- **Claim del token:** `{ role: 'employee' | 'admin' }`. Los clientes no llevan claim.
- **Durante toda la migración las reglas aceptan el claim legado:** `request.auth.token.role == 'admin' || request.auth.token.admin == true`. El claim legado se retira solo en el paso 6 del despliegue (Tarea 15).
- **`to === 'paid'` se rechaza siempre desde el cliente.** El estado de pago solo lo escriben `stripeWebhook`, `clipWebhook` y la rama de efectivo de `createCounterOrder`.
- **Estados activos** (los que ve un empleado), en este orden exacto: `['pending_payment', 'paid', 'preparing', 'ready']`.
- **Zona horaria del corte de día:** `America/Mexico_City`. México abolió el horario de verano en 2022, así que el desfase es **UTC-6 fijo** todo el año. El código puede depender de eso, pero debe decirlo en un comentario.
- **Idioma:** todos los mensajes de error visibles al usuario van en español. Los comentarios de código, en español. Los nombres de símbolos, en inglés (sigue el estilo del repo).
- **`firestore.indexes.json` no se modifica.** O1 no requiere índices nuevos; el índice `(status ASC, createdAt DESC)` ya existe.
- **TTL:** todo documento de las subcolecciones `events` y `markers` lleva un campo `expiresAt` de tipo `Timestamp`.
- **Commits frecuentes,** uno por tarea como mínimo, con el formato del repo (`feat:`, `fix:`, `chore:`, `test:`, `docs:`).
- **Los emuladores deben estar corriendo** para todas las tareas de la 3 en adelante: `npm run emulators` en una terminal aparte.

---

## Mapa de archivos

### Infraestructura de pruebas (nueva — el proyecto no tiene ninguna)

| Archivo | Responsabilidad |
|---|---|
| `vitest.config.ts` | Configuración del runner. Sin paralelismo entre archivos: el emulador es estado compartido. |
| `tests/helpers/emulator.ts` | Arranque del entorno de reglas, contextos autenticados por rol, sembrado de datos. |
| `tests/helpers/callable.ts` | Cliente autenticado contra el emulador de Functions, para invocar callables como un usuario real. |
| `tests/rules/*.test.ts` | Un archivo por colección: `orders`, `stats`, `users`, `menu-settings-config`, `storage`. |
| `tests/functions/*.test.ts` | Un archivo por callable y uno por trigger. |
| `tests/unit/*.test.ts` | Funciones puras: máquina de estados y fecha de México. Sin emulador. |

### Backend

| Archivo | Responsabilidad |
|---|---|
| `functions/src/lib/types.ts` | **Crear.** `UserRole`, `OrderStatus`, `PaymentMethod` para el proyecto de funciones. |
| `functions/src/lib/orderStatus.ts` | **Crear.** Máquina de estados. Función pura, sin dependencias de Firebase. |
| `functions/src/lib/mexicoDate.ts` | **Crear.** `toMexicoDateKey`, `mexicoDayBounds`. Funciones puras. |
| `functions/src/lib/roles.ts` | **Crear.** `requireRole`: lee el rol autoritativo de Firestore. |
| `functions/src/lib/audit.ts` | **Crear.** `auditEventData`: construye la entrada de auditoría con su `expiresAt`. |
| `functions/src/syncRoleClaim.ts` | **Crear.** Reemplaza `syncAdminClaim.ts`. |
| `functions/src/syncAdminClaim.ts` | **Eliminar** en la Tarea 3. |
| `functions/src/advanceOrderStatus.ts` | **Crear.** Callable. `minInstances: 1`. |
| `functions/src/cancelOrder.ts` | **Crear.** Callable. |
| `functions/src/manageUsers.ts` | **Crear.** `createEmployee` y `setUserRole`. Viven juntas: comparten validación y cambian por los mismos motivos. |
| `functions/src/aggregateOrderStats.ts` | **Crear.** Trigger idempotente sobre `orders/{orderId}`. |
| `functions/src/reconcileDailyStats.ts` | **Crear.** Función programada nocturna. |
| `functions/src/createCounterOrder.ts` | **Modificar.** Chequeo de rol y `minInstances: 1`. |
| `functions/src/index.ts` | **Modificar.** Exports. |
| `scripts/backfillRoleClaims.ts` | **Crear.** Script de un solo uso, corre con credenciales de admin. |
| `firestore.rules` | **Modificar.** |
| `storage.rules` | **Modificar.** |
| `firebase.json` | **Modificar.** Bloque `emulators`. |

### Cliente

| Archivo | Responsabilidad |
|---|---|
| `types/index.ts` | **Modificar.** `UserRole`, `OrderEvent`, `DailyStats`. |
| `lib/adminNav.ts` | **Crear.** Declaración única de la navegación del panel con su rol mínimo. |
| `lib/orderActions.ts` | **Crear.** Envoltorios cliente de las callables, con traducción de errores. |
| `contexts/AuthContext.tsx` | **Modificar.** `isAdmin`/`isEmployee`/`isStaff` y refresco de token al cambiar el rol. |
| `app/_layout.tsx` | **Modificar.** Rama de empleado en `RootGuard`. |
| `components/admin/RoleGuard.tsx` | **Crear.** Guard declarativo por pantalla. |
| `app/(admin)/_layout.tsx` | **Modificar.** Consume `adminNav`, guard de staff. |
| `components/admin/WebSidebar.tsx` | **Modificar.** Consume `adminNav`. |
| `app/(admin)/index.tsx`, `stand.tsx`, `menu-mgmt.tsx`, `payments.tsx` | **Modificar.** Envolver en `RoleGuard requiredRole="admin"`. |
| `app/(admin)/orders/index.tsx`, `orders/[id].tsx` | **Modificar.** Transiciones vía callable; ocultar completados al empleado. |
| `app/(admin)/employees.tsx` | **Crear.** Alta y gestión de empleados. |
| `hooks/useDashboardStats.ts` | **Modificar.** Lee el agregado en vez de escanear pedidos. |

### Desviación deliberada respecto al spec

El spec nombró `stats/daily-{fecha}/events/*` a los marcadores de idempotencia. El plan los llama **`markers`** en lugar de `events`, para que no compartan nombre de grupo de colección con la auditoría de pedidos. Son dos políticas TTL con retenciones distintas (30 días contra 18 meses) y conviene poder distinguirlas por nombre. La regla `match /stats/{doc=**}` los cubre igual.

---

## Task 1: Infraestructura de pruebas y emuladores

Sin esto ninguna otra tarea es verificable. La tarea termina con un test trivial que corre contra el emulador y pasa.

**Files:**
- Modify: `firebase.json`
- Modify: `package.json`
- Create: `vitest.config.ts`
- Create: `tests/helpers/emulator.ts`
- Test: `tests/rules/smoke.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces: `makeTestEnv(): Promise<RulesTestEnvironment>`, `asCustomer(env, uid)`, `asEmployee(env, uid)`, `asAdmin(env, uid)`, `asGuest(env)`, `seed(env, fn)` desde `tests/helpers/emulator.ts`.

- [ ] **Step 1: Instalar dependencias de prueba**

```bash
npm i -D vitest @firebase/rules-unit-testing firebase-admin
```

Se instalan con `@latest` a propósito: `@firebase/rules-unit-testing` tiene una dependencia de pares sobre `firebase`, que en este repo está en `^12.13.0`. Fijar aquí una versión que no puedo verificar sin red sería peor que dejar que npm resuelva el par. Si npm reporta un conflicto de peer deps, resolverlo tomando la mayor versión de `@firebase/rules-unit-testing` compatible con `firebase@12`.

- [ ] **Step 2: Añadir el bloque `emulators` a `firebase.json`**

Insertar como clave de primer nivel, junto a `firestore` y `functions`:

```json
"emulators": {
  "auth":      { "port": 9099 },
  "functions": { "port": 5001 },
  "firestore": { "port": 8080 },
  "storage":   { "port": 9199 },
  "ui":        { "enabled": true, "port": 4000 },
  "singleProjectMode": true
}
```

- [ ] **Step 3: Añadir scripts a `package.json`**

En el objeto `scripts`, junto a los existentes:

```json
"emulators": "firebase emulators:start --only auth,firestore,functions,storage --project gramos-app-test",
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 4: Crear `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globals: true,
    // Los emuladores son estado compartido: dos archivos en paralelo se
    // pisan los datos sembrados. La suite es chica; la secuencialidad no duele.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
```

- [ ] **Step 5: Crear `tests/helpers/emulator.ts`**

```ts
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
  type RulesTestContext,
} from '@firebase/rules-unit-testing';

export const TEST_PROJECT_ID = 'gramos-app-test';

/** Entorno de reglas con firestore.rules y storage.rules reales del repo. */
export async function makeTestEnv(): Promise<RulesTestEnvironment> {
  return initializeTestEnvironment({
    projectId: TEST_PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync('firestore.rules', 'utf8'),
    },
    storage: {
      host: '127.0.0.1',
      port: 9199,
      rules: readFileSync('storage.rules', 'utf8'),
    },
  });
}

// Los claims del token se pasan como segundo argumento de authenticatedContext.
// Un cliente NO lleva claim de rol: ese es justamente el caso por defecto.
export const asCustomer = (env: RulesTestEnvironment, uid = 'cli1'): RulesTestContext =>
  env.authenticatedContext(uid, {});

export const asEmployee = (env: RulesTestEnvironment, uid = 'emp1'): RulesTestContext =>
  env.authenticatedContext(uid, { role: 'employee' });

export const asAdmin = (env: RulesTestEnvironment, uid = 'owner'): RulesTestContext =>
  env.authenticatedContext(uid, { role: 'admin' });

export const asGuest = (env: RulesTestEnvironment): RulesTestContext =>
  env.unauthenticatedContext();

/** Siembra datos saltándose las reglas. Úsalo solo para preparar el escenario. */
export async function seed(
  env: RulesTestEnvironment,
  fn: (db: FirebaseFirestore.Firestore) => Promise<void>,
): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await fn(ctx.firestore() as unknown as FirebaseFirestore.Firestore);
  });
}
```

- [ ] **Step 6: Escribir el test de humo**

Crear `tests/rules/smoke.test.ts`. Verifica que el arnés funciona usando una regla que **ya existe** hoy: el menú es de lectura pública y de escritura solo-admin.

```ts
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { makeTestEnv, asGuest, asCustomer } from '../helpers/emulator';

describe('arnés de pruebas de reglas', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => { env = await makeTestEnv(); });
  afterAll(async () => { await env.cleanup(); });
  beforeEach(async () => { await env.clearFirestore(); });

  it('un invitado puede leer el menú', async () => {
    await assertSucceeds(getDoc(doc(asGuest(env).firestore(), 'menu/cafe')));
  });

  it('un cliente no puede escribir el menú', async () => {
    await assertFails(
      setDoc(doc(asCustomer(env).firestore(), 'menu/cafe'), { name: 'Café', price: 50 }),
    );
  });
});
```

- [ ] **Step 7: Arrancar los emuladores y correr el test**

En una terminal: `npm run emulators`
En otra: `npx vitest run tests/rules/smoke.test.ts`

Esperado: **2 passed**. Si falla con `ECONNREFUSED`, los emuladores no están arriba. Si falla con un error de peer dependency al importar `@firebase/rules-unit-testing`, volver al Step 1.

- [ ] **Step 8: Añadir artefactos de emulador a `.gitignore`**

Añadir al final de `.gitignore`:

```
# Emuladores de Firebase
firebase-debug.log
firestore-debug.log
ui-debug.log
firebase-export-*/
```

- [ ] **Step 9: Commit**

```bash
git add firebase.json package.json package-lock.json vitest.config.ts .gitignore tests/
git commit -m "test: infraestructura de pruebas con emuladores de Firebase y Vitest"
```

---

## Task 2: Funciones puras — máquina de estados y fecha de México

Ambas son puras y sin dependencias de Firebase, así que se prueban sin emulador y son la base de las Tareas 6, 7, 10 y 11.

**Files:**
- Create: `functions/src/lib/types.ts`
- Create: `functions/src/lib/orderStatus.ts`
- Create: `functions/src/lib/mexicoDate.ts`
- Modify: `types/index.ts`
- Test: `tests/unit/orderStatus.test.ts`
- Test: `tests/unit/mexicoDate.test.ts`

**Interfaces:**
- Consumes: nada.
- Produces:
  - `UserRole`, `OrderStatus`, `PaymentMethod` (`functions/src/lib/types.ts`)
  - `LEGAL_TRANSITIONS: Record<OrderStatus, OrderStatus[]>`, `isLegalTransition(from: OrderStatus, to: OrderStatus): boolean`, `isOrderStatus(v: unknown): v is OrderStatus`, `CLIENT_FORBIDDEN_TARGETS: OrderStatus[]`, `ACTIVE_STATUSES: OrderStatus[]` (`functions/src/lib/orderStatus.ts`)
  - `toMexicoDateKey(d: Date): string`, `mexicoDayBounds(dateKey: string): { start: Date; end: Date }` (`functions/src/lib/mexicoDate.ts`)
  - En el cliente: `UserRole` con `'employee'`, más las interfaces `OrderEvent` y `DailyStats` (`types/index.ts`)

- [ ] **Step 1: Escribir los tests que fallan**

Crear `tests/unit/orderStatus.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import {
  isLegalTransition,
  isOrderStatus,
  CLIENT_FORBIDDEN_TARGETS,
  ACTIVE_STATUSES,
} from '../../functions/src/lib/orderStatus';

describe('máquina de estados de pedidos', () => {
  it('permite el camino feliz completo', () => {
    expect(isLegalTransition('pending_payment', 'paid')).toBe(true);
    expect(isLegalTransition('paid', 'preparing')).toBe(true);
    expect(isLegalTransition('preparing', 'ready')).toBe(true);
    expect(isLegalTransition('ready', 'completed')).toBe(true);
  });

  it('permite cancelar desde cualquier estado no terminal', () => {
    expect(isLegalTransition('pending_payment', 'cancelled')).toBe(true);
    expect(isLegalTransition('paid', 'cancelled')).toBe(true);
    expect(isLegalTransition('preparing', 'cancelled')).toBe(true);
    expect(isLegalTransition('ready', 'cancelled')).toBe(true);
  });

  it('rechaza saltarse estados', () => {
    expect(isLegalTransition('paid', 'completed')).toBe(false);
    expect(isLegalTransition('paid', 'ready')).toBe(false);
    expect(isLegalTransition('pending_payment', 'preparing')).toBe(false);
  });

  it('rechaza retroceder', () => {
    expect(isLegalTransition('ready', 'preparing')).toBe(false);
    expect(isLegalTransition('preparing', 'paid')).toBe(false);
  });

  it('trata completed y cancelled como terminales', () => {
    expect(isLegalTransition('completed', 'ready')).toBe(false);
    expect(isLegalTransition('completed', 'cancelled')).toBe(false);
    expect(isLegalTransition('cancelled', 'paid')).toBe(false);
    expect(isLegalTransition('cancelled', 'preparing')).toBe(false);
  });

  it('marca paid como destino prohibido para el cliente', () => {
    expect(CLIENT_FORBIDDEN_TARGETS).toContain('paid');
  });

  it('expone los estados activos en el orden acordado', () => {
    expect(ACTIVE_STATUSES).toEqual(['pending_payment', 'paid', 'preparing', 'ready']);
  });

  it('valida la forma de un estado desconocido', () => {
    expect(isOrderStatus('paid')).toBe(true);
    expect(isOrderStatus('entregado')).toBe(false);
    expect(isOrderStatus(undefined)).toBe(false);
    expect(isOrderStatus(3)).toBe(false);
  });
});
```

Crear `tests/unit/mexicoDate.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { toMexicoDateKey, mexicoDayBounds } from '../../functions/src/lib/mexicoDate';

describe('corte de día en America/Mexico_City', () => {
  it('las 19:00 de México siguen siendo el mismo día, aunque en UTC ya sea el siguiente', () => {
    // 2026-07-30T01:00:00Z === 2026-07-29 19:00 en México (UTC-6).
    expect(toMexicoDateKey(new Date('2026-07-30T01:00:00Z'))).toBe('2026-07-29');
  });

  it('el mediodía de México cae en su propio día', () => {
    expect(toMexicoDateKey(new Date('2026-07-30T18:00:00Z'))).toBe('2026-07-30');
  });

  it('justo después de medianoche en México ya es el día nuevo', () => {
    // 2026-07-30T06:00:01Z === 2026-07-30 00:00:01 en México.
    expect(toMexicoDateKey(new Date('2026-07-30T06:00:01Z'))).toBe('2026-07-30');
  });

  it('justo antes de medianoche en México sigue siendo el día anterior', () => {
    expect(toMexicoDateKey(new Date('2026-07-30T05:59:59Z'))).toBe('2026-07-29');
  });

  it('los límites del día abarcan exactamente 24 horas desde las 06:00Z', () => {
    const { start, end } = mexicoDayBounds('2026-07-30');
    expect(start.toISOString()).toBe('2026-07-30T06:00:00.000Z');
    expect(end.toISOString()).toBe('2026-07-31T06:00:00.000Z');
  });

  it('los límites contienen la fecha que los generó y excluyen la siguiente', () => {
    const { start, end } = mexicoDayBounds('2026-07-30');
    expect(toMexicoDateKey(start)).toBe('2026-07-30');
    expect(toMexicoDateKey(new Date(end.getTime() - 1))).toBe('2026-07-30');
    expect(toMexicoDateKey(end)).toBe('2026-07-31');
  });
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `npx vitest run tests/unit/`
Expected: FAIL — `Cannot find module '../../functions/src/lib/orderStatus'`.

- [ ] **Step 3: Crear `functions/src/lib/types.ts`**

El proyecto de funciones tiene su propio `tsconfig.json` con `include: ["src"]`, así que no puede importar `types/index.ts` de la raíz. Esta duplicación es deliberada y mínima: solo los tipos que el backend necesita.

```ts
export type UserRole = 'customer' | 'employee' | 'admin';

export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'cancelled';

export type PaymentMethod = 'stripe' | 'clip' | 'cash';
```

- [ ] **Step 4: Crear `functions/src/lib/orderStatus.ts`**

```ts
import type { OrderStatus } from './types';

/** Transiciones legales. Un estado con lista vacía es terminal. */
export const LEGAL_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ['paid', 'cancelled'],
  paid:            ['preparing', 'cancelled'],
  preparing:       ['ready', 'cancelled'],
  ready:           ['completed', 'cancelled'],
  completed:       [],
  cancelled:       [],
};

/**
 * Destinos que NUNCA puede pedir el cliente, sin importar su rol.
 * El estado de pago solo lo escriben stripeWebhook, clipWebhook y la rama
 * de efectivo de createCounterOrder.
 */
export const CLIENT_FORBIDDEN_TARGETS: OrderStatus[] = ['paid'];

/** Estados que un empleado puede ver. El orden importa: es el de la consulta. */
export const ACTIVE_STATUSES: OrderStatus[] = [
  'pending_payment',
  'paid',
  'preparing',
  'ready',
];

const ALL_STATUSES = Object.keys(LEGAL_TRANSITIONS) as OrderStatus[];

export function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && (ALL_STATUSES as string[]).includes(value);
}

export function isLegalTransition(from: OrderStatus, to: OrderStatus): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}
```

- [ ] **Step 5: Crear `functions/src/lib/mexicoDate.ts`**

```ts
/**
 * México abolió el horario de verano en 2022, así que America/Mexico_City
 * es UTC-6 todo el año. mexicoDayBounds depende de ese desfase fijo; si eso
 * cambiara, este archivo es el único lugar que hay que tocar.
 */
const MEXICO_UTC_OFFSET = '-06:00';

/** Clave de día YYYY-MM-DD según el calendario de Ciudad de México. */
export function toMexicoDateKey(d: Date): string {
  // 'en-CA' produce exactamente YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** Rango [start, end) en UTC que corresponde a un día mexicano. */
export function mexicoDayBounds(dateKey: string): { start: Date; end: Date } {
  const start = new Date(`${dateKey}T00:00:00${MEXICO_UTC_OFFSET}`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}
```

- [ ] **Step 6: Correr los tests para verificar que pasan**

Run: `npx vitest run tests/unit/`
Expected: **14 passed**.

- [ ] **Step 7: Actualizar `types/index.ts` del cliente**

Reemplazar la línea `export type UserRole = 'customer' | 'admin';` por:

```ts
export type UserRole = 'customer' | 'employee' | 'admin';

/** Roles que pueden entrar al panel. */
export type StaffRole = Extract<UserRole, 'employee' | 'admin'>;
```

Y añadir al final del archivo:

```ts
// ── Auditoría de pedidos ──────────────────────────────────────────────────────
export interface OrderEvent {
  at: Timestamp | Date;
  by: string;          // uid de quien actuó
  byName: string;      // nombre al momento del evento
  from: OrderStatus;
  to: OrderStatus;
  reason?: string;     // obligatorio en cancelaciones
  expiresAt: Timestamp | Date;
}

// ── Agregados diarios ─────────────────────────────────────────────────────────
export interface DailyStats {
  date: string;        // YYYY-MM-DD en America/Mexico_City
  totalOrders: number;
  totalRevenue: number;
  byStatus: Partial<Record<OrderStatus, number>>;
  byPaymentMethod: Partial<Record<PaymentMethod, number>>;
  updatedAt: Timestamp | Date;
}
```

`byStatus` y `byPaymentMethod` son `Partial` a propósito: el agregado se construye con incrementos, así que una clave no aparece hasta que hay al menos un pedido con ese valor.

- [ ] **Step 8: Verificar que el cliente sigue compilando**

Run: `npx tsc --noEmit`
Expected: sin errores. Si aparecen errores en pantallas que comparan `role === 'admin'`, **no los arregles aquí** — se atienden en la Tarea 12. Anota cuáles son.

- [ ] **Step 9: Commit**

```bash
git add functions/src/lib/ types/index.ts tests/unit/
git commit -m "feat: máquina de estados de pedidos, corte de día en México y tipos del rol employee"
```

---

## Task 3: Propagación del rol al claim y backfill

**Files:**
- Create: `functions/src/syncRoleClaim.ts`
- Delete: `functions/src/syncAdminClaim.ts`
- Create: `scripts/backfillRoleClaims.ts`
- Modify: `functions/src/index.ts`
- Test: `tests/functions/syncRoleClaim.test.ts`

**Interfaces:**
- Consumes: `UserRole` de `functions/src/lib/types.ts` (Tarea 2).
- Produces: la función desplegada `syncRoleClaim`. A partir de aquí, todo token de un usuario con `role` distinto de `customer` lleva `{ role }` **y** el claim legado `{ admin }`.

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/functions/syncRoleClaim.test.ts`. Este test habla con los emuladores de Auth y Firestore mediante `firebase-admin`, apuntado por variables de entorno.

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cert, deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

let app: App;

/** Espera a que el trigger corra. Los emuladores lo ejecutan en menos de 1s. */
async function waitForClaim(
  uid: string,
  predicate: (claims: Record<string, unknown>) => boolean,
  timeoutMs = 10_000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const user = await getAuth(app).getUser(uid);
    const claims = (user.customClaims ?? {}) as Record<string, unknown>;
    if (predicate(claims)) return claims;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`El claim de ${uid} no llegó al estado esperado a tiempo`);
}

describe('syncRoleClaim', () => {
  beforeAll(() => { app = initializeApp({ projectId: 'gramos-app-test' }, 'sync-test'); });
  afterAll(async () => { await deleteApp(app); });

  beforeEach(async () => {
    const auth = getAuth(app);
    const { users } = await auth.listUsers(1000);
    if (users.length) await auth.deleteUsers(users.map(u => u.uid));
  });

  it('pone role=employee en el claim al crear el documento del empleado', async () => {
    const user = await getAuth(app).createUser({ email: 'emp@test.mx', password: 'secreto123' });
    await getFirestore(app).doc(`users/${user.uid}`).set({
      uid: user.uid, name: 'Empleada', email: 'emp@test.mx', role: 'employee', pushToken: null,
    });

    const claims = await waitForClaim(user.uid, c => c.role === 'employee');
    expect(claims.role).toBe('employee');
    // El claim legado debe quedar en false, no ausente: storage.rules lo lee.
    expect(claims.admin).toBe(false);
  });

  it('escribe ambos claims para un admin, por compatibilidad con storage.rules', async () => {
    const user = await getAuth(app).createUser({ email: 'due@test.mx', password: 'secreto123' });
    await getFirestore(app).doc(`users/${user.uid}`).set({
      uid: user.uid, name: 'Dueña', email: 'due@test.mx', role: 'admin', pushToken: null,
    });

    const claims = await waitForClaim(user.uid, c => c.role === 'admin');
    expect(claims.role).toBe('admin');
    expect(claims.admin).toBe(true);
  });

  it('degrada el claim cuando el rol baja a customer', async () => {
    const user = await getAuth(app).createUser({ email: 'ex@test.mx', password: 'secreto123' });
    const ref = getFirestore(app).doc(`users/${user.uid}`);
    await ref.set({ uid: user.uid, name: 'Ex', email: 'ex@test.mx', role: 'employee', pushToken: null });
    await waitForClaim(user.uid, c => c.role === 'employee');

    await ref.update({ role: 'customer' });
    const claims = await waitForClaim(user.uid, c => c.role === 'customer');
    expect(claims.role).toBe('customer');
    expect(claims.admin).toBe(false);
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/functions/syncRoleClaim.test.ts`
Expected: FAIL — el claim nunca llega, porque `syncRoleClaim` todavía no existe.

- [ ] **Step 3: Crear `functions/src/syncRoleClaim.ts`**

```ts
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
```

- [ ] **Step 4: Eliminar la función vieja y actualizar los exports**

```bash
git rm functions/src/syncAdminClaim.ts
```

En `functions/src/index.ts`, sustituir la línea `export { syncAdminClaim } from './syncAdminClaim';` por:

```ts
export { syncRoleClaim } from './syncRoleClaim';
```

- [ ] **Step 5: Compilar y reiniciar los emuladores**

```bash
npm --prefix functions run build
```

Los emuladores no recogen funciones nuevas en caliente: detener `npm run emulators` con Ctrl-C y volver a arrancarlo.

- [ ] **Step 6: Correr el test para verificar que pasa**

Run: `npx vitest run tests/functions/syncRoleClaim.test.ts`
Expected: **3 passed**.

- [ ] **Step 7: Escribir el script de backfill**

Crear `scripts/backfillRoleClaims.ts`. Corre una sola vez contra producción, en el paso 2 del despliegue.

```ts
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
```

- [ ] **Step 8: Verificar el script contra el emulador**

Instalar el ejecutor: `npm i -D tsx`

Sembrar un usuario sin claim y correr el script apuntado al emulador:

```bash
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
npx tsx scripts/backfillRoleClaims.ts --dry-run
```

Expected: lista los usuarios que sembraron los tests anteriores y termina con `Modo dry-run: no se escribió nada.` sin lanzar excepción.

- [ ] **Step 9: Commit**

```bash
git add functions/src/syncRoleClaim.ts functions/src/index.ts scripts/backfillRoleClaims.ts tests/functions/syncRoleClaim.test.ts package.json package-lock.json
git rm --cached functions/src/syncAdminClaim.ts 2>/dev/null || true
git commit -m "feat: syncRoleClaim propaga el rol al token y script de backfill de claims"
```

---

## Task 4: Reglas de Firestore para `orders`

El corazón del RLS. Los tests se escriben **antes** de tocar las reglas y deben fallar por el motivo correcto: hoy un empleado no tiene ningún acceso (no existe el rol) y un admin puede escribir directo.

**Files:**
- Modify: `firestore.rules`
- Test: `tests/rules/orders.test.ts`

**Interfaces:**
- Consumes: helpers de `tests/helpers/emulator.ts` (Tarea 1).
- Produces: las funciones de reglas `signedIn()`, `isAdmin()`, `isEmployee()`, `isStaff()`, `activeStatuses()`, disponibles para la Tarea 5.

- [ ] **Step 1: Escribir los tests que fallan**

Crear `tests/rules/orders.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, doc, addDoc, deleteDoc, getDoc, getDocs,
  orderBy, query, setDoc, updateDoc, where,
} from 'firebase/firestore';
import { makeTestEnv, asAdmin, asCustomer, asEmployee, asGuest, seed } from '../helpers/emulator';

const ACTIVE = ['pending_payment', 'paid', 'preparing', 'ready'];

/**
 * Escenario compartido. Incluye a propósito un pedido `completed` y uno
 * `cancelled`: sin ellos, una consulta sin filtro pasaría por accidente y el
 * test más importante de esta suite no probaría nada.
 */
async function seedOrders(env: RulesTestEnvironment): Promise<void> {
  await seed(env, async (db) => {
    const base = { userId: 'cli1', userName: 'Cliente', items: [], subtotal: 100, createdAt: new Date() };
    await db.doc('orders/o-pending').set({ ...base, status: 'pending_payment' });
    await db.doc('orders/o-paid').set({ ...base, status: 'paid' });
    await db.doc('orders/o-preparing').set({ ...base, status: 'preparing' });
    await db.doc('orders/o-ready').set({ ...base, status: 'ready' });
    await db.doc('orders/o-completed').set({ ...base, status: 'completed' });
    await db.doc('orders/o-cancelled').set({ ...base, status: 'cancelled' });
    await db.doc('orders/o-ajeno').set({ ...base, userId: 'cli2', status: 'paid' });
    await db.doc('orders/o-paid/events/e1').set({
      at: new Date(), by: 'emp1', byName: 'Empleada', from: 'paid', to: 'preparing',
    });
  });
}

describe('reglas de orders', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => { env = await makeTestEnv(); });
  afterAll(async () => { await env.cleanup(); });
  beforeEach(async () => { await env.clearFirestore(); await seedOrders(env); });

  describe('lectura del empleado', () => {
    it('lee un pedido activo', async () => {
      const db = asEmployee(env).firestore();
      await assertSucceeds(getDoc(doc(db, 'orders/o-paid')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-preparing')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-ready')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-pending')));
    });

    it('NO lee un pedido completado ni uno cancelado', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'orders/o-completed')));
      await assertFails(getDoc(doc(db, 'orders/o-cancelled')));
    });

    it('consulta los pedidos activos con el filtro de la app', async () => {
      const db = asEmployee(env).firestore();
      await assertSucceeds(getDocs(query(
        collection(db, 'orders'),
        where('status', 'in', ACTIVE),
        orderBy('createdAt', 'desc'),
      )));
    });

    // Criterio 1 del spec.
    it('NO puede consultar los completados', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDocs(query(collection(db, 'orders'), where('status', '==', 'completed'))));
    });

    // El caso que hace que el RLS sea real: no hay consulta que evada el filtro.
    it('NO puede consultar la colección entera sin filtro', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDocs(collection(db, 'orders')));
    });

    it('NO puede colar completados ampliando el filtro `in`', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDocs(query(
        collection(db, 'orders'),
        where('status', 'in', [...ACTIVE, 'completed']),
      )));
    });
  });

  describe('lectura del cliente', () => {
    it('lee sus propios pedidos en cualquier estado', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertSucceeds(getDoc(doc(db, 'orders/o-paid')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-completed')));
      await assertSucceeds(getDoc(doc(db, 'orders/o-cancelled')));
    });

    // Criterio 6 del spec.
    it('NO lee el pedido de otro cliente', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(getDoc(doc(db, 'orders/o-ajeno')));
    });

    it('consulta filtrando por su propio userId', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertSucceeds(getDocs(query(
        collection(db, 'orders'),
        where('userId', '==', 'cli1'),
        orderBy('createdAt', 'desc'),
      )));
    });

    it('NO puede consultar por el userId de otro', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(getDocs(query(collection(db, 'orders'), where('userId', '==', 'cli2'))));
    });
  });

  describe('lectura de la dueña y del invitado', () => {
    it('la dueña lee todo, activo o histórico', async () => {
      const db = asAdmin(env).firestore();
      await assertSucceeds(getDoc(doc(db, 'orders/o-completed')));
      await assertSucceeds(getDocs(collection(db, 'orders')));
    });

    it('un invitado no lee nada', async () => {
      const db = asGuest(env).firestore();
      await assertFails(getDoc(doc(db, 'orders/o-paid')));
      await assertFails(getDocs(collection(db, 'orders')));
    });
  });

  describe('escritura directa: cerrada para todos', () => {
    // Criterio 2 del spec.
    it('el empleado no puede actualizar un pedido', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(updateDoc(doc(db, 'orders/o-paid'), { status: 'preparing' }));
    });

    it('la dueña tampoco puede actualizar directo: todo pasa por callable', async () => {
      const db = asAdmin(env).firestore();
      await assertFails(updateDoc(doc(db, 'orders/o-paid'), { status: 'preparing' }));
    });

    it('nadie puede alterar el subtotal', async () => {
      await assertFails(updateDoc(doc(asEmployee(env).firestore(), 'orders/o-paid'), { subtotal: 1 }));
      await assertFails(updateDoc(doc(asAdmin(env).firestore(), 'orders/o-paid'), { subtotal: 1 }));
    });

    it('un cliente no puede crear un pedido', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(addDoc(collection(db, 'orders'), { userId: 'cli1', status: 'paid', subtotal: 0 }));
      await assertFails(setDoc(doc(db, 'orders/inventado'), { userId: 'cli1', status: 'paid', subtotal: 0 }));
    });

    it('nadie puede borrar un pedido', async () => {
      await assertFails(deleteDoc(doc(asAdmin(env).firestore(), 'orders/o-paid')));
      await assertFails(deleteDoc(doc(asEmployee(env).firestore(), 'orders/o-paid')));
    });
  });

  describe('auditoría', () => {
    // Criterio 5 del spec.
    it('el empleado NO lee los eventos de auditoría', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'orders/o-paid/events/e1')));
      await assertFails(getDocs(collection(db, 'orders/o-paid/events')));
    });

    it('el cliente NO lee los eventos ni de sus propios pedidos', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(getDocs(collection(db, 'orders/o-paid/events')));
    });

    it('la dueña sí los lee', async () => {
      await assertSucceeds(getDocs(collection(asAdmin(env).firestore(), 'orders/o-paid/events')));
    });

    it('nadie puede escribir un evento de auditoría', async () => {
      await assertFails(addDoc(collection(asAdmin(env).firestore(), 'orders/o-paid/events'), { by: 'x' }));
      await assertFails(addDoc(collection(asEmployee(env).firestore(), 'orders/o-paid/events'), { by: 'x' }));
    });
  });
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `npx vitest run tests/rules/orders.test.ts`
Expected: FAIL. Fallan concretamente los casos de lectura del empleado (aún no existe el rol) y los de escritura directa de la dueña (hoy `allow update: if isAdmin()` lo permite). Los de cliente e invitado ya deberían pasar: esas reglas no cambian y sirven de red de seguridad contra regresiones.

- [ ] **Step 3: Reescribir `firestore.rules`**

Reemplazar el contenido completo del archivo:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function signedIn() {
      return request.auth != null;
    }

    // El rol se resuelve desde el custom claim: cero lecturas por evaluación.
    // Durante la migración se acepta también el claim legado `admin`, que
    // syncRoleClaim sigue escribiendo. Se retira en el paso 6 del despliegue.
    function isAdmin() {
      return signedIn() &&
        (request.auth.token.role == 'admin' || request.auth.token.admin == true);
    }

    function isEmployee() {
      return signedIn() && request.auth.token.role == 'employee';
    }

    function isStaff() {
      return isAdmin() || isEmployee();
    }

    // Debe coincidir con ACTIVE_STATUSES en functions/src/lib/orderStatus.ts.
    function activeStatuses() {
      return ['pending_payment', 'paid', 'preparing', 'ready'];
    }

    match /users/{userId} {
      // La dueña necesita listar usuarios para gestionar empleados.
      allow read: if (signedIn() && request.auth.uid == userId) || isAdmin();
      // Un usuario crea su propio documento, siempre como 'customer'.
      allow create: if signedIn() && request.auth.uid == userId
        && request.resource.data.role == 'customer';
      // Puede editar su perfil, nunca su rol. El rol solo cambia por callable.
      allow update: if signedIn() && request.auth.uid == userId
        && !request.resource.data.diff(resource.data).affectedKeys().hasAny(['role', 'createdAt']);
      allow delete: if false;
    }

    match /menu/{itemId} {
      // Público para que los invitados vean el menú antes de entrar.
      allow read: if true;
      allow write: if isAdmin();
    }

    match /orders/{orderId} {
      allow read: if isAdmin()
                || (isEmployee() && resource.data.status in activeStatuses())
                || (signedIn() && resource.data.userId == request.auth.uid);
      // Toda mutación pasa por Cloud Functions callable, que valida la
      // transición y deja rastro de auditoría en la misma transacción.
      allow write: if false;

      // Las reglas no cascadean a subcolecciones: esto es obligatorio.
      match /events/{eventId} {
        allow read:  if isAdmin();
        allow write: if false;
      }
    }

    // El comodín recursivo cubre también stats/daily-{fecha}/markers/*.
    // Sin él ese camino quedaría sin regla por omisión, no por decisión.
    match /stats/{doc=**} {
      allow read:  if isAdmin();
      allow write: if false;
    }

    match /settings/{document} {
      allow read: if true;
      allow write: if isAdmin();
    }

    // Config solo-admin (serial de Clip, estado de Stripe). A diferencia de
    // settings/*, NO es de lectura pública.
    match /config/{document} {
      allow read, write: if isAdmin();
    }
  }
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `npx vitest run tests/rules/orders.test.ts`
Expected: **22 passed**.

Los emuladores recargan `firestore.rules` en caliente, pero `makeTestEnv` lee el archivo al arrancar la suite: basta con volver a correr Vitest.

- [ ] **Step 5: Verificar que la app del cliente no se rompió**

Run: `npx vitest run tests/rules/`
Expected: smoke y orders en verde. El menú sigue siendo público y solo-admin.

- [ ] **Step 6: Commit**

```bash
git add firestore.rules tests/rules/orders.test.ts
git commit -m "feat: RLS de pedidos por rol y cierre de la escritura directa"
```

---

## Task 5: Reglas de `stats`, `users`, `config` y Storage

Completa la matriz de permisos. `firestore.rules` ya quedó escrito en la Tarea 4; aquí se prueba lo que falta y se actualiza `storage.rules`.

**Files:**
- Modify: `storage.rules`
- Test: `tests/rules/stats-users-config.test.ts`
- Test: `tests/rules/storage.test.ts`

**Interfaces:**
- Consumes: reglas y helpers de las Tareas 1 y 4.
- Produces: cobertura completa de la matriz de permisos de la sección 3 del spec.

- [ ] **Step 1: Escribir el test que falla para Firestore**

Crear `tests/rules/stats-users-config.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { makeTestEnv, asAdmin, asCustomer, asEmployee, asGuest, seed } from '../helpers/emulator';

describe('reglas de stats, users, settings y config', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => { env = await makeTestEnv(); });
  afterAll(async () => { await env.cleanup(); });

  beforeEach(async () => {
    await env.clearFirestore();
    await seed(env, async (db) => {
      await db.doc('stats/daily-2026-07-30').set({ date: '2026-07-30', totalOrders: 3, totalRevenue: 450 });
      await db.doc('stats/daily-2026-07-30/markers/evt-1').set({ at: new Date() });
      await db.doc('users/cli1').set({ uid: 'cli1', name: 'Cliente', email: 'c@t.mx', role: 'customer' });
      await db.doc('users/emp1').set({ uid: 'emp1', name: 'Empleada', email: 'e@t.mx', role: 'employee' });
      await db.doc('users/owner').set({ uid: 'owner', name: 'Dueña', email: 'd@t.mx', role: 'admin' });
      await db.doc('settings/stand').set({ mode: 'manual', isOpen: true });
      await db.doc('config/clip').set({ serialNumberPos: 'ABC123' });
      await db.doc('config/stripe').set({ mode: 'test', last4: '4242' });
    });
  });

  describe('stats: las cifras de venta', () => {
    // Criterio 3 del spec.
    it('el empleado NO lee el agregado diario', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'stats/daily-2026-07-30')));
      await assertFails(getDocs(collection(db, 'stats')));
    });

    it('el empleado NO lee los marcadores de idempotencia', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'stats/daily-2026-07-30/markers/evt-1')));
    });

    it('el cliente y el invitado tampoco', async () => {
      await assertFails(getDoc(doc(asCustomer(env, 'cli1').firestore(), 'stats/daily-2026-07-30')));
      await assertFails(getDoc(doc(asGuest(env).firestore(), 'stats/daily-2026-07-30')));
    });

    it('la dueña sí lee el agregado', async () => {
      await assertSucceeds(getDoc(doc(asAdmin(env).firestore(), 'stats/daily-2026-07-30')));
      await assertSucceeds(getDocs(collection(asAdmin(env).firestore(), 'stats')));
    });

    it('nadie escribe stats desde el cliente, ni la dueña', async () => {
      await assertFails(setDoc(doc(asAdmin(env).firestore(), 'stats/daily-2026-07-30'), { totalRevenue: 0 }));
      await assertFails(setDoc(doc(asEmployee(env).firestore(), 'stats/daily-2026-07-30'), { totalRevenue: 0 }));
    });
  });

  describe('users', () => {
    // Criterio 7 del spec: el ascenso a admin es la escalada más obvia.
    it('un cliente NO puede ascenderse a admin', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertFails(updateDoc(doc(db, 'users/cli1'), { role: 'admin' }));
    });

    it('un empleado NO puede ascenderse a admin', async () => {
      const db = asEmployee(env, 'emp1').firestore();
      await assertFails(updateDoc(doc(db, 'users/emp1'), { role: 'admin' }));
    });

    it('un usuario sí puede cambiar su nombre', async () => {
      const db = asCustomer(env, 'cli1').firestore();
      await assertSucceeds(updateDoc(doc(db, 'users/cli1'), { name: 'Nuevo nombre' }));
    });

    it('un usuario NO lee el documento de otro', async () => {
      await assertFails(getDoc(doc(asCustomer(env, 'cli1').firestore(), 'users/emp1')));
      await assertFails(getDoc(doc(asEmployee(env, 'emp1').firestore(), 'users/cli1')));
    });

    it('la dueña lista los empleados para gestionarlos', async () => {
      const db = asAdmin(env).firestore();
      await assertSucceeds(getDocs(query(collection(db, 'users'), where('role', '==', 'employee'))));
    });

    it('nadie puede autocrearse como empleado', async () => {
      const db = asCustomer(env, 'nuevo').firestore();
      await assertFails(setDoc(doc(db, 'users/nuevo'), { uid: 'nuevo', name: 'X', email: 'x@t.mx', role: 'employee' }));
      await assertSucceeds(setDoc(doc(db, 'users/nuevo'), { uid: 'nuevo', name: 'X', email: 'x@t.mx', role: 'customer' }));
    });
  });

  describe('settings y config', () => {
    it('settings es de lectura pública y escritura solo de la dueña', async () => {
      await assertSucceeds(getDoc(doc(asGuest(env).firestore(), 'settings/stand')));
      await assertFails(updateDoc(doc(asEmployee(env).firestore(), 'settings/stand'), { isOpen: false }));
      await assertSucceeds(updateDoc(doc(asAdmin(env).firestore(), 'settings/stand'), { isOpen: false }));
    });

    // Criterio 4 del spec.
    it('el empleado NO lee config: ahí vive el serial de Clip y el estado de Stripe', async () => {
      const db = asEmployee(env).firestore();
      await assertFails(getDoc(doc(db, 'config/clip')));
      await assertFails(getDoc(doc(db, 'config/stripe')));
    });

    it('la dueña sí lee y escribe config', async () => {
      const db = asAdmin(env).firestore();
      await assertSucceeds(getDoc(doc(db, 'config/clip')));
      await assertSucceeds(updateDoc(doc(db, 'config/clip'), { serialNumberPos: 'XYZ789' }));
    });
  });
});
```

- [ ] **Step 2: Correr el test**

Run: `npx vitest run tests/rules/stats-users-config.test.ts`
Expected: **PASS en su totalidad.** Las reglas ya se escribieron en la Tarea 4; esta suite es la que demuestra que esa escritura cubrió la matriz completa y no solo `orders`. Si algo falla, el error está en `firestore.rules`, no en el test.

- [ ] **Step 3: Escribir el test que falla para Storage**

Crear `tests/rules/storage.test.ts`:

```ts
import { afterAll, beforeAll, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { getBytes, ref, uploadBytes } from 'firebase/storage';
import { makeTestEnv, asAdmin, asCustomer, asEmployee, asGuest } from '../helpers/emulator';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

describe('reglas de Storage', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    env = await makeTestEnv();
    await env.withSecurityRulesDisabled(async (ctx) => {
      await uploadBytes(ref(ctx.storage(), 'menu/existente.png'), PNG);
    });
  });
  afterAll(async () => { await env.cleanup(); });

  it('las imágenes del menú son de lectura pública', async () => {
    await assertSucceeds(getBytes(ref(asGuest(env).storage(), 'menu/existente.png')));
  });

  it('la dueña puede subir imágenes con el claim de rol nuevo', async () => {
    await assertSucceeds(uploadBytes(ref(asAdmin(env).storage(), 'menu/nueva.png'), PNG));
    await assertSucceeds(uploadBytes(ref(asAdmin(env).storage(), 'banners/nuevo.png'), PNG));
    await assertSucceeds(uploadBytes(ref(asAdmin(env).storage(), 'home/nuevo.png'), PNG));
  });

  it('el empleado NO puede subir imágenes', async () => {
    await assertFails(uploadBytes(ref(asEmployee(env).storage(), 'menu/pirata.png'), PNG));
    await assertFails(uploadBytes(ref(asEmployee(env).storage(), 'home/pirata.png'), PNG));
  });

  it('el cliente y el invitado tampoco', async () => {
    await assertFails(uploadBytes(ref(asCustomer(env, 'cli1').storage(), 'menu/pirata.png'), PNG));
    await assertFails(uploadBytes(ref(asGuest(env).storage(), 'menu/pirata.png'), PNG));
  });

  it('el claim legado sigue funcionando durante la migración', async () => {
    const legacy = env.authenticatedContext('viejo-admin', { admin: true });
    await assertSucceeds(uploadBytes(ref(legacy.storage(), 'menu/legado.png'), PNG));
  });
});
```

- [ ] **Step 4: Correr el test para verificar que falla**

Run: `npx vitest run tests/rules/storage.test.ts`
Expected: FAIL en «la dueña puede subir imágenes con el claim de rol nuevo». `storage.rules` todavía solo mira `token.admin`, y `asAdmin` emite `{ role: 'admin' }` sin `admin: true`.

- [ ] **Step 5: Actualizar `storage.rules`**

Reemplazar la función `isAdmin()`:

```
    // Durante la migración se aceptan los dos claims. El legado `admin` se
    // retira en el paso 6 del despliegue, junto con el de firestore.rules.
    function isAdmin() {
      return request.auth != null &&
        (request.auth.token.role == 'admin' || request.auth.token.admin == true);
    }
```

El resto del archivo no cambia.

- [ ] **Step 6: Correr el test para verificar que pasa**

Run: `npx vitest run tests/rules/storage.test.ts`
Expected: **5 passed**.

- [ ] **Step 7: Correr la suite de reglas completa**

Run: `npx vitest run tests/rules/`
Expected: todo en verde. Esto cubre los criterios 1 a 8 del spec.

- [ ] **Step 8: Commit**

```bash
git add storage.rules tests/rules/
git commit -m "test: cobertura completa de la matriz de permisos en Firestore y Storage"
```

---

## Task 6: `requireRole` y `advanceOrderStatus`

La primera mutación por callable. Incluye el arnés de pruebas de callables, que reutilizan las Tareas 7, 8 y 9.

Propiedad de diseño que conviene notar: **estos tests no esperan a la propagación del claim.** `requireRole` lee el rol de Firestore, no del token, así que el actor queda listo en cuanto se escribe su documento. Esa es exactamente la razón por la que las mutaciones no dependen de claims.

**Files:**
- Create: `functions/src/lib/roles.ts`
- Create: `functions/src/lib/audit.ts`
- Create: `functions/src/advanceOrderStatus.ts`
- Modify: `functions/src/index.ts`
- Create: `tests/helpers/callable.ts`
- Test: `tests/functions/advanceOrderStatus.test.ts`

**Interfaces:**
- Consumes: `isLegalTransition`, `isOrderStatus`, `CLIENT_FORBIDDEN_TARGETS` (Tarea 2).
- Produces:
  - `requireRole(uid: string | undefined, allowed: UserRole[]): Promise<Actor>` donde `Actor = { uid: string; role: UserRole; name: string }` (`functions/src/lib/roles.ts`)
  - `auditEventData(actor: Actor, from: OrderStatus, to: OrderStatus, reason?: string): Record<string, unknown>` (`functions/src/lib/audit.ts`)
  - Callable `advanceOrderStatus({ orderId, from, to })` → `{ ok: true; status: OrderStatus; alreadyApplied: boolean }`
  - `createActor(...)`, `TestActor` (`tests/helpers/callable.ts`)

- [ ] **Step 1: Crear el arnés de callables**

Crear `tests/helpers/callable.ts`:

```ts
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword, connectAuthEmulator } from 'firebase/auth';
import { getFunctions, httpsCallable, connectFunctionsEmulator } from 'firebase/functions';
import { initializeApp as initAdmin, getApps as getAdminApps } from 'firebase-admin/app';
import { getAuth as adminAuth } from 'firebase-admin/auth';
import { getFirestore as adminDb } from 'firebase-admin/firestore';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';

export const PROJECT_ID = 'gramos-app-test';
const PASSWORD = 'secreto123';

export type TestRole = 'customer' | 'employee' | 'admin';

/** App de admin compartida, para sembrar datos saltándose las reglas. */
export function admin() {
  const existing = getAdminApps().find(a => a.name === 'test-admin');
  return existing ?? initAdmin({ projectId: PROJECT_ID }, 'test-admin');
}

export const db = () => adminDb(admin());

export interface TestActor {
  uid: string;
  /** Invoca una callable como este usuario. Lanza FunctionsError si falla. */
  call<T = any>(name: string, data?: unknown): Promise<T>;
  dispose(): Promise<void>;
}

/**
 * Crea una cuenta de Auth, escribe su documento en users/{uid} con el rol
 * pedido e inicia sesión con el SDK cliente contra el emulador.
 */
export async function createActor(opts: {
  email: string;
  role: TestRole;
  name?: string;
}): Promise<TestActor> {
  const name = opts.name ?? opts.email.split('@')[0];
  const user = await adminAuth(admin()).createUser({ email: opts.email, password: PASSWORD });

  await db().doc(`users/${user.uid}`).set({
    uid: user.uid, name, email: opts.email, role: opts.role, pushToken: null,
    createdAt: new Date(),
  });

  const app: FirebaseApp = initializeApp(
    { projectId: PROJECT_ID, apiKey: 'fake-api-key' },
    `client-${user.uid}`,
  );
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  await signInWithEmailAndPassword(auth, opts.email, PASSWORD);

  const functions = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);

  return {
    uid: user.uid,
    async call<T>(fnName: string, data?: unknown): Promise<T> {
      const res = await httpsCallable(functions, fnName)(data);
      return res.data as T;
    },
    dispose: async () => { await deleteApp(app); },
  };
}

/** Invoca una callable sin sesión iniciada. */
export async function callAnonymously(fnName: string, data?: unknown): Promise<unknown> {
  const app = initializeApp({ projectId: PROJECT_ID, apiKey: 'fake-api-key' }, `anon-${Math.random()}`);
  const functions = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  try {
    const res = await httpsCallable(functions, fnName)(data);
    return res.data;
  } finally {
    await deleteApp(app);
  }
}

/** Borra usuarios y pedidos entre tests. */
export async function resetEmulatorData(): Promise<void> {
  const auth = adminAuth(admin());
  const { users } = await auth.listUsers(1000);
  if (users.length) await auth.deleteUsers(users.map(u => u.uid));

  for (const col of ['users', 'orders', 'stats', 'menu']) {
    const snap = await db().collection(col).get();
    await Promise.all(snap.docs.map(async (d) => {
      const subs = await d.ref.listCollections();
      for (const sub of subs) {
        const subSnap = await sub.get();
        await Promise.all(subSnap.docs.map(s => s.ref.delete()));
      }
      await d.ref.delete();
    }));
  }
}

/** Extrae el código de error de una FunctionsError, p. ej. 'permission-denied'. */
export function errorCode(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  return code.replace(/^functions\//, '');
}
```

- [ ] **Step 2: Escribir el test que falla**

Crear `tests/functions/advanceOrderStatus.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createActor, callAnonymously, db, errorCode, resetEmulatorData, type TestActor } from '../helpers/callable';

const BASE_ORDER = {
  userId: 'cli-x', userName: 'Cliente', items: [], subtotal: 100,
  paymentStatus: 'paid', paymentMethod: 'cash', notes: null, createdAt: new Date(),
};

async function makeOrder(id: string, status: string): Promise<void> {
  await db().doc(`orders/${id}`).set({ ...BASE_ORDER, status, updatedAt: new Date() });
}

describe('advanceOrderStatus', () => {
  let employee: TestActor;
  let owner: TestActor;
  let customer: TestActor;

  beforeAll(async () => {
    await resetEmulatorData();
    employee = await createActor({ email: 'emp@test.mx', role: 'employee', name: 'Empleada' });
    owner    = await createActor({ email: 'due@test.mx', role: 'admin',    name: 'Dueña' });
    customer = await createActor({ email: 'cli@test.mx', role: 'customer', name: 'Cliente' });
  });

  afterAll(async () => {
    await Promise.all([employee.dispose(), owner.dispose(), customer.dispose()]);
  });

  beforeEach(async () => {
    const snap = await db().collection('orders').get();
    await Promise.all(snap.docs.map(d => d.ref.delete()));
  });

  it('el empleado avanza paid → preparing', async () => {
    await makeOrder('o1', 'paid');
    const res = await employee.call('advanceOrderStatus', { orderId: 'o1', from: 'paid', to: 'preparing' });
    expect(res).toMatchObject({ ok: true, status: 'preparing', alreadyApplied: false });

    const after = await db().doc('orders/o1').get();
    expect(after.data()?.status).toBe('preparing');
  });

  it('deja un evento de auditoría firmado con el uid y el nombre', async () => {
    await makeOrder('o2', 'preparing');
    await employee.call('advanceOrderStatus', { orderId: 'o2', from: 'preparing', to: 'ready' });

    const events = await db().collection('orders/o2/events').get();
    expect(events.size).toBe(1);
    const evt = events.docs[0].data();
    expect(evt.by).toBe(employee.uid);
    expect(evt.byName).toBe('Empleada');
    expect(evt.from).toBe('preparing');
    expect(evt.to).toBe('ready');
    expect(evt.expiresAt).toBeDefined();
  });

  // Criterio 9 del spec.
  it('rechaza saltarse estados', async () => {
    await makeOrder('o3', 'paid');
    await expect(employee.call('advanceOrderStatus', { orderId: 'o3', from: 'paid', to: 'completed' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
    expect((await db().doc('orders/o3').get()).data()?.status).toBe('paid');
  });

  it('rechaza avanzar desde un estado terminal', async () => {
    await makeOrder('o4', 'cancelled');
    await expect(employee.call('advanceOrderStatus', { orderId: 'o4', from: 'cancelled', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
  });

  // Criterio 10 del spec: el más importante de esta suite.
  it('NUNCA permite poner paid desde el cliente, ni siendo la dueña', async () => {
    await makeOrder('o5', 'pending_payment');
    for (const actor of [employee, owner]) {
      await expect(actor.call('advanceOrderStatus', { orderId: 'o5', from: 'pending_payment', to: 'paid' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
    }
    expect((await db().doc('orders/o5').get()).data()?.status).toBe('pending_payment');
  });

  // Criterio 12 del spec.
  it('es idempotente: repetir la misma llamada no aplica el cambio dos veces', async () => {
    await makeOrder('o6', 'paid');
    const first  = await employee.call('advanceOrderStatus', { orderId: 'o6', from: 'paid', to: 'preparing' });
    const second = await employee.call('advanceOrderStatus', { orderId: 'o6', from: 'paid', to: 'preparing' });

    expect(first).toMatchObject({ alreadyApplied: false });
    expect(second).toMatchObject({ ok: true, status: 'preparing', alreadyApplied: true });

    const events = await db().collection('orders/o6/events').get();
    expect(events.size).toBe(1); // el segundo intento no dejó rastro
  });

  // Criterio 11 del spec.
  it('con dos llamadas concurrentes distintas, exactamente una gana', async () => {
    await makeOrder('o7', 'preparing');
    const results = await Promise.allSettled([
      employee.call('advanceOrderStatus', { orderId: 'o7', from: 'preparing', to: 'ready' }),
      owner.call('advanceOrderStatus',    { orderId: 'o7', from: 'preparing', to: 'cancelled' }),
    ]);

    const ok = results.filter(r => r.status === 'fulfilled');
    const ko = results.filter(r => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(ko).toHaveLength(1);
    expect(errorCode((ko[0] as PromiseRejectedResult).reason)).toBe('failed-precondition');
  });

  it('rechaza cuando el estado esperado no coincide con el real', async () => {
    await makeOrder('o8', 'ready');
    await expect(employee.call('advanceOrderStatus', { orderId: 'o8', from: 'paid', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'failed-precondition');
  });

  it('rechaza un pedido inexistente', async () => {
    await expect(employee.call('advanceOrderStatus', { orderId: 'fantasma', from: 'paid', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'not-found');
  });

  it('rechaza a un cliente y a un anónimo', async () => {
    await makeOrder('o9', 'paid');
    await expect(customer.call('advanceOrderStatus', { orderId: 'o9', from: 'paid', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
    await expect(callAnonymously('advanceOrderStatus', { orderId: 'o9', from: 'paid', to: 'preparing' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'unauthenticated');
  });

  it('rechaza argumentos con forma inválida', async () => {
    await makeOrder('o10', 'paid');
    for (const bad of [
      {},
      { orderId: 'o10' },
      { orderId: 'o10', from: 'paid' },
      { orderId: 'o10', from: 'paid', to: 'entregado' },
      { orderId: 42, from: 'paid', to: 'preparing' },
    ]) {
      await expect(employee.call('advanceOrderStatus', bad))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
    }
  });
});
```

- [ ] **Step 3: Correr el test para verificar que falla**

Run: `npx vitest run tests/functions/advanceOrderStatus.test.ts`
Expected: FAIL — `not-found` en la función `advanceOrderStatus`, que aún no existe.

- [ ] **Step 4: Crear `functions/src/lib/roles.ts`**

```ts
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
```

- [ ] **Step 5: Crear `functions/src/lib/audit.ts`**

```ts
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { Actor } from './roles';
import type { OrderStatus } from './types';

/** Retención de la auditoría: 18 meses, aplicada por política TTL de Firestore. */
const AUDIT_RETENTION_DAYS = 18 * 30;

export function auditEventData(
  actor: Actor,
  from: OrderStatus,
  to: OrderStatus,
  reason?: string,
): Record<string, unknown> {
  const expiresAt = Timestamp.fromMillis(
    Date.now() + AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  return {
    at: FieldValue.serverTimestamp(),
    by: actor.uid,
    byName: actor.name,
    from,
    to,
    ...(reason ? { reason } : {}),
    expiresAt,
  };
}
```

- [ ] **Step 6: Crear `functions/src/advanceOrderStatus.ts`**

```ts
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireRole } from './lib/roles';
import { auditEventData } from './lib/audit';
import { isLegalTransition, isOrderStatus, CLIENT_FORBIDDEN_TARGETS } from './lib/orderStatus';
import type { OrderStatus } from './lib/types';

interface Input {
  orderId?: unknown;
  from?: unknown;
  to?: unknown;
}

/**
 * Única vía para avanzar el estado de un pedido.
 *
 * minInstances: 1 porque está en el camino crítico de un cliente esperando
 * en el mostrador; un arranque en frío de 1-3 s ahí se nota.
 */
export const advanceOrderStatus = onCall({ minInstances: 1 }, async (request) => {
  const actor = await requireRole(request.auth?.uid, ['employee', 'admin']);

  const { orderId, from, to } = (request.data ?? {}) as Input;

  if (typeof orderId !== 'string' || !orderId) {
    throw new HttpsError('invalid-argument', 'Falta el identificador del pedido');
  }
  if (!isOrderStatus(from) || !isOrderStatus(to)) {
    throw new HttpsError('invalid-argument', 'Estado de pedido inválido');
  }
  // El estado de pago solo lo escriben los webhooks de pago.
  if (CLIENT_FORBIDDEN_TARGETS.includes(to)) {
    throw new HttpsError('permission-denied', 'El estado de pago no se establece desde la app');
  }
  if (!isLegalTransition(from, to)) {
    throw new HttpsError('invalid-argument', `Transición inválida: ${from} → ${to}`);
  }

  const db = admin.firestore();
  const orderRef = db.doc(`orders/${orderId}`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw new HttpsError('not-found', 'El pedido no existe');

    const current = snap.data()?.status as OrderStatus;

    // Alguien ya lo dejó donde queríamos: no-op real, no error.
    if (current === to) {
      return { ok: true as const, status: to, alreadyApplied: true };
    }
    if (current !== from) {
      throw new HttpsError('failed-precondition', `El pedido ya está en "${current}"`);
    }

    tx.update(orderRef, { status: to, updatedAt: FieldValue.serverTimestamp() });
    tx.set(orderRef.collection('events').doc(), auditEventData(actor, from, to));

    return { ok: true as const, status: to, alreadyApplied: false };
  });
});
```

- [ ] **Step 7: Exportar la función**

En `functions/src/index.ts`, añadir:

```ts
export { advanceOrderStatus } from './advanceOrderStatus';
```

- [ ] **Step 8: Compilar, reiniciar emuladores y correr el test**

```bash
npm --prefix functions run build
```

Reiniciar `npm run emulators`, luego:

Run: `npx vitest run tests/functions/advanceOrderStatus.test.ts`
Expected: **12 passed**.

- [ ] **Step 9: Commit**

```bash
git add functions/src/lib/roles.ts functions/src/lib/audit.ts functions/src/advanceOrderStatus.ts functions/src/index.ts tests/helpers/callable.ts tests/functions/advanceOrderStatus.test.ts
git commit -m "feat: advanceOrderStatus con máquina de estados, concurrencia optimista y auditoría"
```

---

## Task 7: `cancelOrder`

**Files:**
- Create: `functions/src/cancelOrder.ts`
- Modify: `functions/src/index.ts`
- Test: `tests/functions/cancelOrder.test.ts`

**Interfaces:**
- Consumes: `requireRole`, `auditEventData`, `isLegalTransition` (Tareas 2 y 6); `createActor`, `db`, `errorCode`, `resetEmulatorData` (Tarea 6).
- Produces: callable `cancelOrder({ orderId, reason })` → `{ ok: true; status: 'cancelled'; alreadyApplied: boolean }`.

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/functions/cancelOrder.test.ts`:

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createActor, db, errorCode, resetEmulatorData, type TestActor } from '../helpers/callable';

const BASE_ORDER = {
  userId: 'cli-x', userName: 'Cliente', items: [], subtotal: 100,
  paymentStatus: 'paid', paymentMethod: 'cash', notes: null, createdAt: new Date(),
};

async function makeOrder(id: string, status: string): Promise<void> {
  await db().doc(`orders/${id}`).set({ ...BASE_ORDER, status, updatedAt: new Date() });
}

describe('cancelOrder', () => {
  let employee: TestActor;
  let customer: TestActor;

  beforeAll(async () => {
    await resetEmulatorData();
    employee = await createActor({ email: 'emp2@test.mx', role: 'employee', name: 'Empleada' });
    customer = await createActor({ email: 'cli2@test.mx', role: 'customer', name: 'Cliente' });
  });

  afterAll(async () => { await Promise.all([employee.dispose(), customer.dispose()]); });

  beforeEach(async () => {
    const snap = await db().collection('orders').get();
    await Promise.all(snap.docs.map(d => d.ref.delete()));
  });

  it('el empleado cancela un pedido en preparación', async () => {
    await makeOrder('c1', 'preparing');
    const res = await employee.call('cancelOrder', { orderId: 'c1', reason: 'El cliente se fue' });
    expect(res).toMatchObject({ ok: true, status: 'cancelled' });
    expect((await db().doc('orders/c1').get()).data()?.status).toBe('cancelled');
  });

  it('guarda el motivo en la auditoría', async () => {
    await makeOrder('c2', 'paid');
    await employee.call('cancelOrder', { orderId: 'c2', reason: 'Se acabó el insumo' });

    const events = await db().collection('orders/c2/events').get();
    expect(events.size).toBe(1);
    const evt = events.docs[0].data();
    expect(evt.reason).toBe('Se acabó el insumo');
    expect(evt.to).toBe('cancelled');
    expect(evt.by).toBe(employee.uid);
  });

  // Criterio 13 del spec.
  it('exige un motivo', async () => {
    await makeOrder('c3', 'paid');
    for (const bad of [
      { orderId: 'c3' },
      { orderId: 'c3', reason: '' },
      { orderId: 'c3', reason: '   ' },
      { orderId: 'c3', reason: 'x'.repeat(201) },
      { orderId: 'c3', reason: 42 },
    ]) {
      await expect(employee.call('cancelOrder', bad))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
    }
    expect((await db().doc('orders/c3').get()).data()?.status).toBe('paid');
  });

  it('no cancela un pedido ya completado', async () => {
    await makeOrder('c4', 'completed');
    await expect(employee.call('cancelOrder', { orderId: 'c4', reason: 'tarde' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'failed-precondition');
  });

  it('cancelar dos veces es idempotente', async () => {
    await makeOrder('c5', 'paid');
    await employee.call('cancelOrder', { orderId: 'c5', reason: 'primera' });
    const second = await employee.call('cancelOrder', { orderId: 'c5', reason: 'segunda' });

    expect(second).toMatchObject({ alreadyApplied: true });
    const events = await db().collection('orders/c5/events').get();
    expect(events.size).toBe(1);
  });

  it('un cliente no puede cancelar', async () => {
    await makeOrder('c6', 'paid');
    await expect(customer.call('cancelOrder', { orderId: 'c6', reason: 'ya no quiero' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/functions/cancelOrder.test.ts`
Expected: FAIL — la función no existe.

- [ ] **Step 3: Crear `functions/src/cancelOrder.ts`**

```ts
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { requireRole } from './lib/roles';
import { auditEventData } from './lib/audit';
import { isLegalTransition } from './lib/orderStatus';
import type { OrderStatus } from './lib/types';

const MAX_REASON = 200;

/**
 * Cancela un pedido. El motivo es obligatorio: una cancelación sin explicación
 * es exactamente el hueco que la auditoría existe para cerrar.
 * Los reembolsos NO ocurren aquí; son solo de la dueña y viven fuera de O1.
 */
export const cancelOrder = onCall(async (request) => {
  const actor = await requireRole(request.auth?.uid, ['employee', 'admin']);

  const { orderId, reason } = (request.data ?? {}) as { orderId?: unknown; reason?: unknown };

  if (typeof orderId !== 'string' || !orderId) {
    throw new HttpsError('invalid-argument', 'Falta el identificador del pedido');
  }
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new HttpsError('invalid-argument', 'Debes indicar el motivo de la cancelación');
  }
  const cleanReason = reason.trim();
  if (cleanReason.length > MAX_REASON) {
    throw new HttpsError('invalid-argument', 'El motivo es demasiado largo');
  }

  const db = admin.firestore();
  const orderRef = db.doc(`orders/${orderId}`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw new HttpsError('not-found', 'El pedido no existe');

    const current = snap.data()?.status as OrderStatus;

    if (current === 'cancelled') {
      return { ok: true as const, status: 'cancelled' as const, alreadyApplied: true };
    }
    if (!isLegalTransition(current, 'cancelled')) {
      throw new HttpsError('failed-precondition', `No se puede cancelar un pedido en "${current}"`);
    }

    tx.update(orderRef, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
    tx.set(orderRef.collection('events').doc(), auditEventData(actor, current, 'cancelled', cleanReason));

    return { ok: true as const, status: 'cancelled' as const, alreadyApplied: false };
  });
});
```

- [ ] **Step 4: Exportar la función**

En `functions/src/index.ts`, añadir:

```ts
export { cancelOrder } from './cancelOrder';
```

- [ ] **Step 5: Compilar, reiniciar emuladores y correr el test**

```bash
npm --prefix functions run build
```

Reiniciar emuladores, luego:

Run: `npx vitest run tests/functions/cancelOrder.test.ts`
Expected: **6 passed**.

- [ ] **Step 6: Commit**

```bash
git add functions/src/cancelOrder.ts functions/src/index.ts tests/functions/cancelOrder.test.ts
git commit -m "feat: cancelOrder con motivo obligatorio y auditoría"
```
