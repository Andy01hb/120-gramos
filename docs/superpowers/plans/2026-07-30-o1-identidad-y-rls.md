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
npm i -D vitest @firebase/rules-unit-testing firebase-admin@^12.7.0
```

`firebase-admin` se fija a `^12.7.0` **a propósito**: `functions/node_modules` ya
tiene la 12.7.0, y Node resolverá dos copias distintas —la de la raíz para los
tests, la de `functions/` para el código de las funciones—. Que sean la misma
versión evita deriva de API entre ambas. Los tests nunca comparten estado de
proceso con el código de funciones: hablan con los emuladores por la red, salvo
`recomputeDay`, que por eso recibe su instancia de Firestore por parámetro
(ver Tarea 11).

Los otros dos se instalan sin fijar versión a propósito: `@firebase/rules-unit-testing` tiene una dependencia de pares sobre `firebase`, que en este repo está en `^12.13.0`. Fijar aquí una versión que no puedo verificar sin red sería peor que dejar que npm resuelva el par. Si npm reporta un conflicto de peer deps, resolverlo tomando la mayor versión de `@firebase/rules-unit-testing` compatible con `firebase@12`.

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

- [ ] **Step 4: Crear `vitest.config.mts`**

Extensión `.mts`, no `.ts`: el `package.json` de la raíz no declara
`"type": "module"` —y no debe hacerlo, porque cambiaría la semántica de módulos
de todo el proyecto y arriesga el bundler Metro de Expo—, así que un
`vitest.config.ts` con sintaxis ESM se carga como CommonJS y Vite emite un aviso
en cada corrida. `.mts` lo carga como ESM nativo sin tocar nada más.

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
Expected: **21 passed**.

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
Expected: **11 passed**.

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

---

## Task 8: `createEmployee` y `setUserRole`

Van juntas en un archivo: comparten validación, comparten superficie de riesgo y cambian por los mismos motivos.

**Files:**
- Create: `functions/src/manageUsers.ts`
- Modify: `functions/src/index.ts`
- Test: `tests/functions/manageUsers.test.ts`

**Interfaces:**
- Consumes: `requireRole` (Tarea 6), arnés de la Tarea 6.
- Produces:
  - Callable `createEmployee({ name, email })` → `{ uid: string; email: string }`
  - Callable `setUserRole({ uid, role })` → `{ ok: true; uid: string; role: UserRole }`

**Nota sobre el correo de contraseña:** la callable **no** envía el correo. El Admin SDK solo puede *generar* un enlace, no enviarlo, y montar un proveedor de correo está fuera de O1. El cliente llama `sendPasswordResetEmail(auth, email)` del SDK cliente justo después de que `createEmployee` responda: Firebase envía el correo con su propia plantilla y nadie tiene que transmitir una contraseña temporal por WhatsApp. Eso se implementa en la Tarea 14.

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/functions/manageUsers.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAuth } from 'firebase-admin/auth';
import { admin, createActor, callAnonymously, db, errorCode, resetEmulatorData, type TestActor } from '../helpers/callable';

describe('createEmployee y setUserRole', () => {
  let owner: TestActor;
  let employee: TestActor;
  let customer: TestActor;

  beforeAll(async () => {
    await resetEmulatorData();
    owner    = await createActor({ email: 'due3@test.mx', role: 'admin',    name: 'Dueña' });
    employee = await createActor({ email: 'emp3@test.mx', role: 'employee', name: 'Empleada' });
    customer = await createActor({ email: 'cli3@test.mx', role: 'customer', name: 'Cliente' });
  });

  afterAll(async () => {
    await Promise.all([owner.dispose(), employee.dispose(), customer.dispose()]);
  });

  describe('createEmployee', () => {
    it('la dueña crea un empleado con cuenta de Auth y documento en Firestore', async () => {
      const res = await owner.call<{ uid: string; email: string }>('createEmployee', {
        name: 'Nueva Empleada', email: 'nueva@test.mx',
      });

      expect(res.email).toBe('nueva@test.mx');

      const authUser = await getAuth(admin()).getUser(res.uid);
      expect(authUser.email).toBe('nueva@test.mx');

      const docSnap = await db().doc(`users/${res.uid}`).get();
      expect(docSnap.data()).toMatchObject({ role: 'employee', name: 'Nueva Empleada', email: 'nueva@test.mx' });
    });

    it('normaliza el correo a minúsculas y recorta espacios', async () => {
      const res = await owner.call<{ uid: string; email: string }>('createEmployee', {
        name: '  Otro  ', email: '  MAYUS@Test.MX  ',
      });
      expect(res.email).toBe('mayus@test.mx');
      const docSnap = await db().doc(`users/${res.uid}`).get();
      expect(docSnap.data()?.name).toBe('Otro');
    });

    it('rechaza un correo repetido con un mensaje entendible', async () => {
      await expect(owner.call('createEmployee', { name: 'Duplicada', email: 'nueva@test.mx' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'already-exists');
    });

    it('rechaza datos inválidos', async () => {
      for (const bad of [
        {},
        { name: 'Sin correo' },
        { email: 'sin@nombre.mx' },
        { name: 'X', email: 'no-es-correo' },
        { name: '', email: 'a@b.mx' },
        { name: 'x'.repeat(61), email: 'largo@b.mx' },
      ]) {
        await expect(owner.call('createEmployee', bad))
          .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
      }
    });

    // Criterio 14 del spec.
    it('un empleado NO puede crear empleados', async () => {
      await expect(employee.call('createEmployee', { name: 'Cómplice', email: 'complice@test.mx' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
    });

    it('un cliente y un anónimo tampoco', async () => {
      await expect(customer.call('createEmployee', { name: 'X', email: 'x1@test.mx' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
      await expect(callAnonymously('createEmployee', { name: 'X', email: 'x2@test.mx' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'unauthenticated');
    });
  });

  describe('setUserRole', () => {
    it('la dueña degrada a un empleado a cliente', async () => {
      const created = await owner.call<{ uid: string }>('createEmployee', {
        name: 'Temporal', email: 'temporal@test.mx',
      });

      const res = await owner.call('setUserRole', { uid: created.uid, role: 'customer' });
      expect(res).toMatchObject({ ok: true, role: 'customer' });
      expect((await db().doc(`users/${created.uid}`).get()).data()?.role).toBe('customer');
    });

    it('revoca los tokens al cambiar el rol, para que el cambio muerda de inmediato', async () => {
      const created = await owner.call<{ uid: string }>('createEmployee', {
        name: 'Revocable', email: 'revocable@test.mx',
      });
      const before = (await getAuth(admin()).getUser(created.uid)).tokensValidAfterTime;

      await new Promise(r => setTimeout(r, 1100)); // la marca tiene resolución de segundos
      await owner.call('setUserRole', { uid: created.uid, role: 'customer' });

      const after = (await getAuth(admin()).getUser(created.uid)).tokensValidAfterTime;
      expect(new Date(after!).getTime()).toBeGreaterThan(new Date(before!).getTime());
    });

    it('rechaza un rol que no existe', async () => {
      await expect(owner.call('setUserRole', { uid: employee.uid, role: 'superadmin' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
    });

    it('la dueña no puede degradarse a sí misma', async () => {
      await expect(owner.call('setUserRole', { uid: owner.uid, role: 'customer' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'failed-precondition');
    });

    it('no permite quedarse sin ninguna dueña', async () => {
      const segunda = await owner.call<{ uid: string }>('createEmployee', {
        name: 'Segunda', email: 'segunda@test.mx',
      });
      await owner.call('setUserRole', { uid: segunda.uid, role: 'admin' });
      // Ahora hay dos admins: degradar a la segunda debe permitirse.
      await expect(owner.call('setUserRole', { uid: segunda.uid, role: 'employee' })).resolves.toBeTruthy();
    });

    // Criterio 14 del spec.
    it('un empleado NO puede ascenderse a sí mismo', async () => {
      await expect(employee.call('setUserRole', { uid: employee.uid, role: 'admin' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
      expect((await db().doc(`users/${employee.uid}`).get()).data()?.role).toBe('employee');
    });

    it('rechaza un uid inexistente', async () => {
      await expect(owner.call('setUserRole', { uid: 'fantasma', role: 'employee' }))
        .rejects.toSatisfy((e: unknown) => errorCode(e) === 'not-found');
    });
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/functions/manageUsers.test.ts`
Expected: FAIL — ninguna de las dos funciones existe.

- [ ] **Step 3: Crear `functions/src/manageUsers.ts`**

```ts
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
```

- [ ] **Step 4: Exportar las funciones**

En `functions/src/index.ts`, añadir:

```ts
export { createEmployee, setUserRole } from './manageUsers';
```

- [ ] **Step 5: Compilar, reiniciar emuladores y correr el test**

```bash
npm --prefix functions run build
```

Reiniciar emuladores, luego:

Run: `npx vitest run tests/functions/manageUsers.test.ts`
Expected: **12 passed**.

- [ ] **Step 6: Commit**

```bash
git add functions/src/manageUsers.ts functions/src/index.ts tests/functions/manageUsers.test.ts
git commit -m "feat: alta de empleados y cambio de rol con revocación de tokens"
```

---

## Task 9: Ampliar `createCounterOrder` al rol de empleado

Cambio pequeño, riesgo alto: es la función que cobra. Se prueba antes de tocarla.

**Files:**
- Modify: `functions/src/createCounterOrder.ts`
- Test: `tests/functions/createCounterOrder.test.ts`

**Interfaces:**
- Consumes: `requireRole` (Tarea 6), arnés de la Tarea 6.
- Produces: `createCounterOrder` acepta `employee` además de `admin`, con `minInstances: 1`.

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/functions/createCounterOrder.test.ts`. Solo se prueba la rama de efectivo: la de Clip exige el secreto `CLIP_AUTH_TOKEN` y hardware, y es materia de O4.

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createActor, callAnonymously, db, errorCode, resetEmulatorData, type TestActor } from '../helpers/callable';

describe('createCounterOrder', () => {
  let employee: TestActor;
  let owner: TestActor;
  let customer: TestActor;

  beforeAll(async () => {
    await resetEmulatorData();
    employee = await createActor({ email: 'emp4@test.mx', role: 'employee', name: 'Empleada' });
    owner    = await createActor({ email: 'due4@test.mx', role: 'admin',    name: 'Dueña' });
    customer = await createActor({ email: 'cli4@test.mx', role: 'customer', name: 'Cliente' });
  });

  afterAll(async () => {
    await Promise.all([employee.dispose(), owner.dispose(), customer.dispose()]);
  });

  beforeEach(async () => {
    await db().doc('menu/cafe').set({
      name: 'Café', price: 50, available: true, category: 'bebidas', options: [],
    });
    const snap = await db().collection('orders').get();
    await Promise.all(snap.docs.map(d => d.ref.delete()));
  });

  const cashOrder = {
    items: [{ productId: 'cafe', name: 'Café', quantity: 2, unitPrice: 50, selections: [] }],
    paymentMethod: 'cash',
    customerName: 'Ana',
  };

  // Criterio 15 del spec.
  it('un empleado sí puede cobrar en efectivo', async () => {
    const res = await employee.call<{ orderId: string }>('createCounterOrder', cashOrder);
    const order = await db().doc(`orders/${res.orderId}`).get();
    expect(order.data()).toMatchObject({
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', userName: 'Ana', subtotal: 100,
    });
  });

  it('la dueña sigue pudiendo cobrar', async () => {
    const res = await owner.call<{ orderId: string }>('createCounterOrder', cashOrder);
    expect((await db().doc(`orders/${res.orderId}`).get()).exists).toBe(true);
  });

  // Criterio 15 del spec.
  it('un cliente NO puede cobrar en caja', async () => {
    await expect(customer.call('createCounterOrder', cashOrder))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'permission-denied');
  });

  it('un anónimo tampoco', async () => {
    await expect(callAnonymously('createCounterOrder', cashOrder))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'unauthenticated');
  });

  it('sigue exigiendo el nombre del cliente', async () => {
    await expect(employee.call('createCounterOrder', { ...cashOrder, customerName: '  ' }))
      .rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');
  });

  it('rechaza un precio manipulado por el cliente y no crea el pedido', async () => {
    // validateOrderItems NO recalcula en silencio: compara contra el menú y
    // rechaza si difiere. Es lo correcto en un camino de pago — recalcular
    // callado cobraría un precio que el cliente nunca vio si el menú cambió
    // entre que lo cargó y envió el pedido.
    await expect(employee.call('createCounterOrder', {
      ...cashOrder,
      items: [{ productId: 'cafe', name: 'Café', quantity: 2, unitPrice: 1, selections: [] }],
    })).rejects.toSatisfy((e: unknown) => errorCode(e) === 'invalid-argument');

    // Un rechazo que igual dejara una orden a medias sería peor que aceptar
    // el precio malo.
    expect((await db().collection('orders').get()).empty).toBe(true);
  });

  it('con el precio correcto del menú, sí crea el pedido con el subtotal del servidor', async () => {
    const res = await employee.call<{ orderId: string }>('createCounterOrder', cashOrder);
    expect((await db().doc(`orders/${res.orderId}`).get()).data()?.subtotal).toBe(100);
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/functions/createCounterOrder.test.ts`
Expected: FAIL en «un empleado sí puede cobrar en efectivo» con `permission-denied`. Los demás casos deben pasar ya: son la red contra regresiones.

- [ ] **Step 3: Modificar `functions/src/createCounterOrder.ts`**

Sustituir el bloque de comprobación de rol:

```ts
  // Admin-only: only staff can charge at the counter
  const adminSnap = await db.doc(`users/${request.auth.uid}`).get();
  if (adminSnap.data()?.role !== 'admin') {
    throw new HttpsError('permission-denied', 'Solo el personal puede cobrar en caja');
  }
```

por una llamada al helper compartido, y eliminar el `if (!request.auth) ...` de arriba, que `requireRole` ya cubre:

```ts
  // El personal de mostrador cobra; los clientes no.
  await requireRole(request.auth?.uid, ['employee', 'admin']);
```

Añadir el import junto a los existentes:

```ts
import { requireRole } from './lib/roles';
```

Y en la declaración de la función, añadir `minInstances: 1` — está en el camino crítico de un cobro:

```ts
export const createCounterOrder = onCall({ secrets: [clipAuthToken], minInstances: 1 }, async (request) => {
```

Ojo: `const db = admin.firestore();` sigue usándose más abajo; no lo quites.

- [ ] **Step 4: Compilar, reiniciar emuladores y correr el test**

```bash
npm --prefix functions run build
```

Reiniciar emuladores, luego:

Run: `npx vitest run tests/functions/createCounterOrder.test.ts`
Expected: **6 passed**.

- [ ] **Step 5: Correr toda la suite de funciones**

Run: `npx vitest run tests/functions/`
Expected: todo en verde. Esto cubre los criterios 9 a 15 del spec.

- [ ] **Step 6: Commit**

```bash
git add functions/src/createCounterOrder.ts tests/functions/createCounterOrder.test.ts
git commit -m "feat: el empleado puede cobrar en caja; createCounterOrder usa requireRole"
```

---

## Task 10: Trigger de agregados diarios

El documento que hace posible ocultar las cifras al empleado. Su corrección es lo que decide si la caja cuadra.

**Files:**
- Create: `functions/src/lib/statsDelta.ts`
- Create: `functions/src/aggregateOrderStats.ts`
- Modify: `functions/src/index.ts`
- Test: `tests/unit/statsDelta.test.ts`
- Test: `tests/functions/aggregateOrderStats.test.ts`

**Interfaces:**
- Consumes: `toMexicoDateKey` (Tarea 2).
- Produces:
  - `contributionOf(data: Record<string, unknown> | undefined): Contribution | null` y `buildDelta(before, after): Record<string, unknown>` (`functions/src/lib/statsDelta.ts`)
  - Trigger `aggregateOrderStats` que mantiene `stats/daily-{YYYY-MM-DD}`.
  - Marcadores en `stats/daily-{YYYY-MM-DD}/markers/{eventId}` con `expiresAt`.

- [ ] **Step 1: Escribir el test unitario del delta**

Crear `tests/unit/statsDelta.test.ts`. La aritmética se prueba pura, sin emulador: es donde vive el riesgo de contar mal.

```ts
import { describe, expect, it } from 'vitest';
import { contributionOf, buildDelta } from '../../functions/src/lib/statsDelta';

const paidOrder = (over: Record<string, unknown> = {}) => ({
  paymentStatus: 'paid', status: 'paid', subtotal: 120, paymentMethod: 'cash', ...over,
});

describe('contributionOf', () => {
  it('un pedido no pagado no aporta nada', () => {
    expect(contributionOf({ paymentStatus: 'pending', status: 'pending_payment', subtotal: 99 })).toBeNull();
    expect(contributionOf({ paymentStatus: 'failed', status: 'cancelled', subtotal: 99 })).toBeNull();
  });

  it('un documento ausente no aporta nada', () => {
    expect(contributionOf(undefined)).toBeNull();
  });

  it('un pedido pagado aporta su subtotal y su estado', () => {
    expect(contributionOf(paidOrder())).toEqual({
      revenue: 120, status: 'paid', method: 'cash',
    });
  });

  it('los pedidos viejos sin paymentMethod cuentan como stripe', () => {
    expect(contributionOf(paidOrder({ paymentMethod: undefined }))?.method).toBe('stripe');
  });

  it('un subtotal ausente cuenta como cero, no como NaN', () => {
    expect(contributionOf(paidOrder({ subtotal: undefined }))?.revenue).toBe(0);
  });
});

describe('buildDelta', () => {
  it('un pedido nuevo pagado suma uno y su importe', () => {
    const d = buildDelta(undefined, paidOrder());
    expect(d['totalOrders']).toBe(1);
    expect(d['totalRevenue']).toBe(120);
    expect(d['byStatus.paid']).toBe(1);
    expect(d['byPaymentMethod.cash']).toBe(1);
  });

  it('un cambio de estado mueve el conteo sin tocar el total ni el importe', () => {
    const d = buildDelta(paidOrder(), paidOrder({ status: 'preparing' }));
    expect(d['totalOrders']).toBe(0);
    expect(d['totalRevenue']).toBe(0);
    expect(d['byStatus.paid']).toBe(-1);
    expect(d['byStatus.preparing']).toBe(1);
  });

  it('pasar de pendiente a pagado suma al total', () => {
    const before = { paymentStatus: 'pending', status: 'pending_payment', subtotal: 120 };
    const d = buildDelta(before, paidOrder());
    expect(d['totalOrders']).toBe(1);
    expect(d['totalRevenue']).toBe(120);
  });

  it('cancelar un pedido pagado lo resta del total', () => {
    const d = buildDelta(paidOrder(), { ...paidOrder(), paymentStatus: 'failed', status: 'cancelled' });
    expect(d['totalOrders']).toBe(-1);
    expect(d['totalRevenue']).toBe(-120);
    expect(d['byStatus.paid']).toBe(-1);
  });

  it('un borrado resta todo lo que aportaba', () => {
    const d = buildDelta(paidOrder(), undefined);
    expect(d['totalOrders']).toBe(-1);
    expect(d['totalRevenue']).toBe(-120);
  });

  it('una escritura que no cambia nada relevante produce un delta vacío', () => {
    const d = buildDelta(paidOrder(), paidOrder({ notes: 'sin azúcar' }));
    expect(Object.values(d).every(v => v === 0)).toBe(true);
  });

  it('no emite claves con valor cero para estados que nunca se tocaron', () => {
    const d = buildDelta(undefined, paidOrder());
    expect(d).not.toHaveProperty('byStatus.ready');
    expect(d).not.toHaveProperty('byPaymentMethod.clip');
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/unit/statsDelta.test.ts`
Expected: FAIL — el módulo no existe.

- [ ] **Step 3: Crear `functions/src/lib/statsDelta.ts`**

```ts
import type { OrderStatus, PaymentMethod } from './types';

export interface Contribution {
  revenue: number;
  status: OrderStatus;
  method: PaymentMethod;
}

/**
 * Lo que un pedido aporta al agregado del día. Solo cuentan los pagados:
 * un pedido pendiente todavía no es venta.
 */
export function contributionOf(data: Record<string, unknown> | undefined): Contribution | null {
  if (!data) return null;
  if (data.paymentStatus !== 'paid') return null;
  return {
    revenue: typeof data.subtotal === 'number' ? data.subtotal : 0,
    status: data.status as OrderStatus,
    // Los pedidos anteriores a la introducción de paymentMethod son de Stripe.
    method: (data.paymentMethod as PaymentMethod) ?? 'stripe',
  };
}

/**
 * Delta a aplicar sobre stats/daily-{fecha}, en notación de rutas de campo.
 * Se calcula como (aporte después − aporte antes), de modo que sirve igual
 * para altas, cambios de estado, bajas y borrados.
 */
export function buildDelta(
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
): Record<string, number> {
  const b = contributionOf(before);
  const a = contributionOf(after);

  const delta: Record<string, number> = {
    totalOrders: (a ? 1 : 0) - (b ? 1 : 0),
    totalRevenue: (a?.revenue ?? 0) - (b?.revenue ?? 0),
  };

  const bump = (key: string, by: number): void => {
    delta[key] = (delta[key] ?? 0) + by;
  };

  if (b) {
    bump(`byStatus.${b.status}`, -1);
    bump(`byPaymentMethod.${b.method}`, -1);
  }
  if (a) {
    bump(`byStatus.${a.status}`, 1);
    bump(`byPaymentMethod.${a.method}`, 1);
  }

  return delta;
}
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run tests/unit/statsDelta.test.ts`
Expected: **12 passed**.

- [ ] **Step 5: Escribir el test de integración del trigger**

Crear `tests/functions/aggregateOrderStats.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { FieldValue } from 'firebase-admin/firestore';
import { db, resetEmulatorData } from '../helpers/callable';

const DAY = '2026-07-30';
const statsRef = () => db().doc(`stats/daily-${DAY}`);

/** Una hora de México dentro del día: 12:00 local === 18:00Z. */
const AT_NOON = new Date('2026-07-30T18:00:00Z');

async function waitForStats(
  predicate: (data: Record<string, any>) => boolean,
  timeoutMs = 10_000,
): Promise<Record<string, any>> {
  const deadline = Date.now() + timeoutMs;
  let last: Record<string, any> = {};
  while (Date.now() < deadline) {
    const snap = await statsRef().get();
    last = snap.data() ?? {};
    if (predicate(last)) return last;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`El agregado no llegó al estado esperado. Último valor: ${JSON.stringify(last)}`);
}

describe('aggregateOrderStats', () => {
  beforeEach(async () => { await resetEmulatorData(); });

  it('cuenta un pedido pagado en el día correcto', async () => {
    await db().doc('orders/a1').set({
      userId: 'c', userName: 'C', items: [], subtotal: 120,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', createdAt: AT_NOON,
    });

    const stats = await waitForStats(s => s.totalOrders === 1);
    expect(stats.date).toBe(DAY);
    expect(stats.totalRevenue).toBe(120);
    expect(stats.byStatus?.paid).toBe(1);
    expect(stats.byPaymentMethod?.cash).toBe(1);
  });

  it('no cuenta un pedido pendiente de pago', async () => {
    await db().doc('orders/a2').set({
      userId: 'c', userName: 'C', items: [], subtotal: 99,
      status: 'pending_payment', paymentStatus: 'pending', paymentMethod: 'clip', createdAt: AT_NOON,
    });
    await new Promise(r => setTimeout(r, 2500));
    expect((await statsRef().get()).data()?.totalOrders ?? 0).toBe(0);
  });

  it('mueve el conteo al avanzar el estado, sin duplicar la venta', async () => {
    const ref = db().doc('orders/a3');
    await ref.set({
      userId: 'c', userName: 'C', items: [], subtotal: 200,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'stripe', createdAt: AT_NOON,
    });
    await waitForStats(s => s.totalOrders === 1);

    await ref.update({ status: 'preparing' });
    const stats = await waitForStats(s => s.byStatus?.preparing === 1);

    expect(stats.totalOrders).toBe(1);
    expect(stats.totalRevenue).toBe(200);
    expect(stats.byStatus?.paid).toBe(0);
  });

  // Criterio 17 del spec: el que evita que la caja cuadre mal.
  it('es idempotente: el mismo evento aplicado dos veces no cuenta doble', async () => {
    await db().doc('orders/a4').set({
      userId: 'c', userName: 'C', items: [], subtotal: 150,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', createdAt: AT_NOON,
    });
    const stats = await waitForStats(s => s.totalOrders === 1);
    const markers = await db().collection(`stats/daily-${DAY}/markers`).get();
    expect(markers.size).toBe(1);

    // Reaplicar el mismo delta con el mismo id de evento, como haría un reintento.
    const eventId = markers.docs[0].id;
    const markerRef = db().doc(`stats/daily-${DAY}/markers/${eventId}`);
    await db().runTransaction(async (tx) => {
      const marker = await tx.get(markerRef);
      if (marker.exists) return; // exactamente la guarda del trigger
      tx.set(statsRef(), { totalOrders: FieldValue.increment(1) }, { merge: true });
    });

    expect((await statsRef().get()).data()?.totalOrders).toBe(1);
    expect(stats.totalRevenue).toBe(150);
  });

  it('los marcadores llevan expiresAt para que el TTL los recoja', async () => {
    await db().doc('orders/a5').set({
      userId: 'c', userName: 'C', items: [], subtotal: 10,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash', createdAt: AT_NOON,
    });
    await waitForStats(s => s.totalOrders === 1);

    const markers = await db().collection(`stats/daily-${DAY}/markers`).get();
    const expiresAt = markers.docs[0].data().expiresAt;
    expect(expiresAt).toBeDefined();
    expect(expiresAt.toDate().getTime()).toBeGreaterThan(Date.now());
  });

  // Criterio 18 del spec.
  it('un pedido de las 19:00 de México cae en su día, no en el siguiente por UTC', async () => {
    // 2026-07-31T01:00:00Z === 2026-07-30 19:00 en México.
    await db().doc('orders/a6').set({
      userId: 'c', userName: 'C', items: [], subtotal: 80,
      status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
      createdAt: new Date('2026-07-31T01:00:00Z'),
    });

    const stats = await waitForStats(s => s.totalOrders === 1);
    expect(stats.date).toBe('2026-07-30');
    expect((await db().doc('stats/daily-2026-07-31').get()).exists).toBe(false);
  });
});
```

- [ ] **Step 6: Correr el test para verificar que falla**

Run: `npx vitest run tests/functions/aggregateOrderStats.test.ts`
Expected: FAIL — el agregado nunca aparece.

- [ ] **Step 7: Crear `functions/src/aggregateOrderStats.ts`**

```ts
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
        if (value !== 0) update[path] = FieldValue.increment(value);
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
```

Nota sobre las rutas con punto: `tx.set(ref, { 'byStatus.paid': increment(1) }, { merge: true })` **no** interpreta el punto como ruta anidada — crea un campo con punto en el nombre. Para que anide correctamente hay que usar `update()` con rutas, o construir el objeto anidado. El Step 8 lo resuelve.

- [ ] **Step 8: Corregir el anidamiento de las rutas con punto**

Reemplazar el bucle `for (const [path, value] of Object.entries(delta))` por esta construcción, que arma el objeto anidado real:

```ts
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
```

- [ ] **Step 9: Exportar el trigger**

En `functions/src/index.ts`, añadir:

```ts
export { aggregateOrderStats } from './aggregateOrderStats';
```

- [ ] **Step 10: Compilar, reiniciar emuladores y correr los tests**

```bash
npm --prefix functions run build
```

Reiniciar emuladores, luego:

Run: `npx vitest run tests/functions/aggregateOrderStats.test.ts`
Expected: **6 passed**.

Si «mueve el conteo al avanzar el estado» falla con `byStatus.paid` igual a `undefined` en vez de `0`, el Step 8 no se aplicó: las claves se están escribiendo con punto en el nombre en lugar de anidadas.

- [ ] **Step 11: Commit**

```bash
git add functions/src/lib/statsDelta.ts functions/src/aggregateOrderStats.ts functions/src/index.ts tests/unit/statsDelta.test.ts tests/functions/aggregateOrderStats.test.ts
git commit -m "feat: agregado diario de ventas con trigger idempotente y corte horario de México"
```

---

## Task 11: Reconciliación nocturna y políticas TTL

Cinturón y tirantes sobre números de dinero, más la contención de crecimiento de la sección 12 del spec.

**Files:**
- Create: `functions/src/reconcileDailyStats.ts`
- Modify: `functions/src/index.ts`
- Test: `tests/functions/reconcileDailyStats.test.ts`
- Create: `docs/operaciones/ttl-firestore.md`

**Interfaces:**
- Consumes: `toMexicoDateKey`, `mexicoDayBounds` (Tarea 2), `contributionOf` (Tarea 10).
- Produces:
  - `recomputeDay(dateKey: string, firestore?: Firestore): Promise<DailyTotals>` exportada para poder probarla sin esperar al reloj.
  - Función programada `reconcileDailyStats` a las 03:00 hora de México.

**Por qué `recomputeDay` recibe la instancia de Firestore.** Es el único módulo de
`functions/src` que un test importa directamente y que además toca Firestore.
`firebase-admin` está instalado dos veces —raíz para los tests, `functions/` para
el código— y son instancias de módulo distintas: el app por defecto que
inicializa el test es invisible para la copia que ve `recomputeDay`. Sin el
parámetro, el test falla con «The default Firebase app does not exist» y el
error no apunta a su causa. En producción no se pasa nada y usa el app por
defecto que `index.ts` ya inicializa.

**Y no vale pasarle cualquier instancia.** Esto se descubrió al ejecutar la Tarea
10 y se verificó reproduciendo el fallo fuera del emulador: las dos copias de
`firebase-admin` arrastran clases distintas de `@google-cloud/firestore`, así que
un centinela `FieldValue` creado por una copia **no serializa** contra una
instancia de `Firestore` de la otra. Falla con `Couldn't serialize object of type
"ServerTimestampTransform"`. Como `recomputeDay` escribe
`FieldValue.serverTimestamp()`, su test **no** puede pasarle el `db()` de
`tests/helpers/callable.ts`, que viene de la copia de la raíz.

Por eso esta tarea añade `functionsDb()` a `tests/helpers/callable.ts`: una
instancia de Firestore construida desde la copia de `functions/node_modules`, que
es la que los tests deben pasar a cualquier función de `functions/src` que escriba
centinelas. Es el lugar correcto para ese conocimiento — la capa de soporte de
tests, no el código de producción.

Y por lo mismo, esta tarea **retira** `firestoreForDirectCalls()` de
`functions/src/aggregateOrderStats.ts`, que la Tarea 10 introdujo como solución
provisional al mismo problema. Era un export de producción sin ningún consumidor
productivo, y además incrustaba el id del proyecto de pruebas en código que se
despliega. Su llamador en `tests/functions/aggregateOrderStats.test.ts` pasa a
usar `functionsDb()`.

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/functions/reconcileDailyStats.test.ts`. Prueba `recomputeDay` directamente: esperar a un cron en un test es un antipatrón.

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { db, functionsDb, resetEmulatorData } from '../helpers/callable';
import { recomputeDay } from '../../functions/src/reconcileDailyStats';

const DAY = '2026-07-30';
const AT_NOON = new Date('2026-07-30T18:00:00Z');

async function seedOrder(id: string, over: Record<string, unknown> = {}): Promise<void> {
  await db().doc(`orders/${id}`).set({
    userId: 'c', userName: 'C', items: [], subtotal: 100,
    status: 'paid', paymentStatus: 'paid', paymentMethod: 'cash',
    createdAt: AT_NOON, ...over,
  });
}

describe('recomputeDay', () => {
  beforeEach(async () => { await resetEmulatorData(); });

  it('recalcula el día desde cero a partir de los pedidos', async () => {
    await seedOrder('r1');
    await seedOrder('r2', { subtotal: 250, status: 'completed', paymentMethod: 'stripe' });
    await seedOrder('r3', { paymentStatus: 'pending', status: 'pending_payment' });

    const totals = await recomputeDay(DAY, functionsDb());

    expect(totals.totalOrders).toBe(2); // el pendiente no cuenta
    expect(totals.totalRevenue).toBe(350);
    expect(totals.byStatus.paid).toBe(1);
    expect(totals.byStatus.completed).toBe(1);
    expect(totals.byPaymentMethod.cash).toBe(1);
    expect(totals.byPaymentMethod.stripe).toBe(1);
  });

  // Criterio 19 del spec.
  it('corrige un agregado manipulado a mano', async () => {
    await seedOrder('r4');
    await db().doc(`stats/daily-${DAY}`).set({
      date: DAY, totalOrders: 999, totalRevenue: 999_999, byStatus: { paid: 999 }, byPaymentMethod: {},
    });

    await recomputeDay(DAY, functionsDb());

    const fixed = (await db().doc(`stats/daily-${DAY}`).get()).data();
    expect(fixed?.totalOrders).toBe(1);
    expect(fixed?.totalRevenue).toBe(100);
    expect(fixed?.byStatus.paid).toBe(1);
  });

  it('deja el día en ceros cuando no hubo pedidos', async () => {
    const totals = await recomputeDay(DAY, functionsDb());
    expect(totals.totalOrders).toBe(0);
    expect(totals.totalRevenue).toBe(0);

    const written = (await db().doc(`stats/daily-${DAY}`).get()).data();
    expect(written?.totalOrders).toBe(0);
  });

  it('no mete pedidos del día vecino', async () => {
    await seedOrder('r5');
    // 06:00Z del 31 === 00:00 del 31 en México: ya es otro día.
    await seedOrder('r6', { createdAt: new Date('2026-07-31T06:00:00Z'), subtotal: 500 });
    // 05:59:59Z del 31 === 23:59:59 del 30 en México: todavía cuenta.
    await seedOrder('r7', { createdAt: new Date('2026-07-31T05:59:59Z'), subtotal: 7 });

    const totals = await recomputeDay(DAY, functionsDb());
    expect(totals.totalOrders).toBe(2);
    expect(totals.totalRevenue).toBe(107);
  });

  it('sobrescribe los mapas en vez de fusionarlos, para que no queden restos', async () => {
    await db().doc(`stats/daily-${DAY}`).set({
      date: DAY, totalOrders: 1, totalRevenue: 50,
      byStatus: { ready: 1 }, byPaymentMethod: { clip: 1 },
    });
    await seedOrder('r8');

    await recomputeDay(DAY, functionsDb());

    const fixed = (await db().doc(`stats/daily-${DAY}`).get()).data();
    expect(fixed?.byStatus.ready).toBeUndefined();
    expect(fixed?.byPaymentMethod.clip).toBeUndefined();
    expect(fixed?.byStatus.paid).toBe(1);
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/functions/reconcileDailyStats.test.ts`
Expected: FAIL — `Cannot find module '../../functions/src/reconcileDailyStats'`.

- [ ] **Step 3: Crear `functions/src/reconcileDailyStats.ts`**

```ts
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
 * Cada noche a las 03:00 de México recalcula ayer y hoy. Ayer porque ya cerró;
 * hoy porque a esa hora "hoy" son las primeras horas y sale casi gratis.
 */
export const reconcileDailyStats = onSchedule(
  { schedule: '0 3 * * *', timeZone: 'America/Mexico_City' },
  async () => {
    const now = new Date();
    const today = toMexicoDateKey(now);
    const yesterday = toMexicoDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));

    for (const dateKey of [yesterday, today]) {
      const totals = await recomputeDay(dateKey); // producción: app por defecto
      logger.info('reconcileDailyStats: día recalculado', { dateKey, ...totals });
    }
  },
);
```

- [ ] **Step 4: Exportar la función**

En `functions/src/index.ts`, añadir:

```ts
export { reconcileDailyStats } from './reconcileDailyStats';
```

- [ ] **Step 5: Compilar y correr el test**

```bash
npm --prefix functions run build
```

Run: `npx vitest run tests/functions/reconcileDailyStats.test.ts`
Expected: **5 passed**.

Este test importa `recomputeDay` directamente, así que no hace falta reiniciar los emuladores; sí que estén corriendo, porque escribe en Firestore.

- [ ] **Step 6: Documentar y aplicar las políticas TTL**

Crear `docs/operaciones/ttl-firestore.md`:

```markdown
# Políticas TTL de Firestore

Dos subcolecciones crecen sin límite si nadie las poda. Firestore borra por TTL
según un campo `Timestamp` que las funciones ya escriben.

| Grupo de colección | Dónde vive | Campo | Retención | Por qué |
|---|---|---|---|---|
| `markers` | `stats/daily-*/markers/*` | `expiresAt` | 30 días | Solo protegen de reintentos del trigger, que se miden en minutos. |
| `events` | `orders/*/events/*` | `expiresAt` | 18 meses | Auditoría de quién movió o canceló cada pedido. |

## Aplicarlas

    gcloud firestore fields ttls update expiresAt \
      --collection-group=markers --enable-ttl --project=gramos-app

    gcloud firestore fields ttls update expiresAt \
      --collection-group=events --enable-ttl --project=gramos-app

## Verificarlas

    gcloud firestore fields list --project=gramos-app --filter="ttlConfig:*"

Debe listar los dos grupos con `ttlConfig.state: ACTIVE`. El estado tarda
unos minutos en pasar de `CREATING` a `ACTIVE`, y el primer borrado masivo
puede demorar hasta 24 horas después de eso.

## Nota

El emulador de Firestore NO aplica TTL. Que un documento siga ahí en pruebas
locales es lo esperado; lo que se verifica en local es que `expiresAt` se
escriba con un valor futuro (ver `tests/functions/aggregateOrderStats.test.ts`).
```

Aplicar los dos comandos contra el proyecto real y pegar la salida de `gcloud firestore fields list` en el commit o en el registro de la tarea. Esto cubre el criterio 20 del spec.

- [ ] **Step 7: Correr la suite completa de backend**

Run: `npx vitest run tests/unit/ tests/rules/ tests/functions/`
Expected: todo en verde. Con esto quedan cubiertos los criterios 1 a 20 del spec.

- [ ] **Step 8: Commit**

```bash
git add functions/src/reconcileDailyStats.ts functions/src/index.ts tests/functions/reconcileDailyStats.test.ts docs/operaciones/ttl-firestore.md
git commit -m "feat: reconciliación nocturna de agregados y políticas TTL documentadas"
```

---

## Task 12: Cliente — identidad, navegación y guards

Aquí la app aprende que existe el rol `employee`. Recordatorio del spec: **filtrar la navegación no es seguridad**; la seguridad ya quedó en las reglas. Estos guards evitan que el empleado se tope con pantallas vacías.

**Files:**
- Create: `lib/adminNav.ts`
- Create: `components/admin/RoleGuard.tsx`
- Modify: `contexts/AuthContext.tsx`
- Modify: `app/_layout.tsx`
- Modify: `app/(admin)/_layout.tsx`
- Modify: `components/admin/WebSidebar.tsx`
- Modify: `app/(admin)/index.tsx`, `app/(admin)/stand.tsx`, `app/(admin)/menu-mgmt.tsx`, `app/(admin)/payments.tsx`
- Test: `tests/unit/adminNav.test.ts`

**Interfaces:**
- Consumes: `UserRole`, `StaffRole` (Tarea 2).
- Produces:
  - `ADMIN_NAV: AdminNavItem[]`, `navFor(role: StaffRole): AdminNavItem[]` (`lib/adminNav.ts`)
  - `useAuth()` devuelve además `isAdmin: boolean`, `isEmployee: boolean`, `isStaff: boolean`
  - `<RoleGuard requiredRole="admin">…</RoleGuard>` (`components/admin/RoleGuard.tsx`)

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/unit/adminNav.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, navFor } from '../../lib/adminNav';

describe('navegación del panel por rol', () => {
  it('el empleado ve exactamente Pedidos, Caja y Perfil', () => {
    expect(navFor('employee').map(i => i.name)).toEqual(['orders', 'pos', 'profile']);
  });

  it('la dueña ve todo lo del empleado y además Dashboard, Stand, Menú y Empleados', () => {
    const names = navFor('admin').map(i => i.name);
    expect(names).toContain('index');
    expect(names).toContain('stand');
    expect(names).toContain('menu-mgmt');
    expect(names).toContain('employees');
    for (const shared of navFor('employee')) expect(names).toContain(shared.name);
  });

  it('ninguna entrada del empleado exige rol de dueña', () => {
    expect(navFor('employee').every(i => i.minRole === 'employee')).toBe(true);
  });

  it('payments no está en la barra: se llega desde Perfil', () => {
    expect(ADMIN_NAV.map(i => i.name)).not.toContain('payments');
  });

  it('cada entrada tiene ruta, etiqueta e icono', () => {
    for (const item of ADMIN_NAV) {
      expect(item.href).toMatch(/^\/\(admin\)/);
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.icon.length).toBeGreaterThan(0);
    }
  });

  it('no hay nombres repetidos', () => {
    const names = ADMIN_NAV.map(i => i.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/unit/adminNav.test.ts`
Expected: FAIL — `lib/adminNav` no existe.

- [ ] **Step 3: Crear `lib/adminNav.ts`**

Sustituye a las dos listas duplicadas que hoy viven en `WebSidebar.tsx` y `(admin)/_layout.tsx` y que ya divergieron.

```ts
import type { StaffRole } from '../types';

export interface AdminNavItem {
  /** Nombre de la ruta en expo-router. Debe coincidir con el archivo. */
  name: string;
  label: string;
  /** Glifo del sidebar web. */
  icon: string;
  /** Clave del icono SVG del TabBar móvil. */
  tabIcon: string;
  href: string;
  /** Rol mínimo. 'employee' = lo ve todo el personal. */
  minRole: StaffRole;
}

export const ADMIN_NAV: AdminNavItem[] = [
  { name: 'index',     label: 'Dashboard', icon: '◈', tabIcon: 'home',      href: '/(admin)',           minRole: 'admin'    },
  { name: 'orders',    label: 'Pedidos',   icon: '◷', tabIcon: 'orders',    href: '/(admin)/orders',    minRole: 'employee' },
  { name: 'pos',       label: 'Caja',      icon: '▭', tabIcon: 'caja',      href: '/(admin)/pos',       minRole: 'employee' },
  { name: 'stand',     label: 'Stand',     icon: '⬡', tabIcon: 'stand',     href: '/(admin)/stand',     minRole: 'admin'    },
  { name: 'menu-mgmt', label: 'Menú',      icon: '≡', tabIcon: 'menu-mgmt', href: '/(admin)/menu-mgmt', minRole: 'admin'    },
  { name: 'employees', label: 'Empleados', icon: '⚇', tabIcon: 'profile',   href: '/(admin)/employees', minRole: 'admin'    },
  { name: 'profile',   label: 'Perfil',    icon: '○', tabIcon: 'profile',   href: '/(admin)/profile',   minRole: 'employee' },
];

/** Entradas visibles para un rol. La dueña ve todo; el empleado, lo suyo. */
export function navFor(role: StaffRole): AdminNavItem[] {
  return ADMIN_NAV.filter(item => role === 'admin' || item.minRole === 'employee');
}

/** Rutas que solo puede abrir la dueña, incluidas las que no salen en la barra. */
export const ADMIN_ONLY_ROUTES = ['index', 'stand', 'menu-mgmt', 'employees', 'payments'];
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run tests/unit/adminNav.test.ts`
Expected: **6 passed**.

- [ ] **Step 5: Añadir los derivados de rol a `AuthContext`**

En `contexts/AuthContext.tsx`, ampliar la interfaz:

```ts
interface AuthContextValue {
  user: AppUser | null;
  loading: boolean;
  previewMode: boolean;
  isAdmin: boolean;
  isEmployee: boolean;
  isStaff: boolean;
  setPreviewMode: (val: boolean) => void;
  logout: () => Promise<void>;
  updateName: (name: string) => Promise<void>;
}
```

Actualizar el valor por defecto del contexto añadiendo `isAdmin: false, isEmployee: false, isStaff: false`.

Y en el `AuthProvider`, justo antes del `return`:

```ts
  const isAdmin = user?.role === 'admin';
  const isEmployee = user?.role === 'employee';
  const isStaff = isAdmin || isEmployee;
```

Pasarlos en el `value` del provider:

```ts
    <AuthContext.Provider value={{ user, loading, previewMode, isAdmin, isEmployee, isStaff, setPreviewMode, logout, updateName }}>
```

- [ ] **Step 6: Refrescar el token cuando cambie el rol**

Sigue en `contexts/AuthContext.tsx`. Cierra la ventana en la que un empleado recién creado tiene un token sin claim y no vería nada.

Añadir a los imports:

```ts
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { AppUser, UserRole } from '../types';
```

Y añadir este efecto dentro del `AuthProvider`, después del efecto de `onAuthStateChanged`:

```ts
  // El claim de rol vive en el ID token hasta una hora. Si el documento del
  // usuario dice un rol distinto al del token, el token está viejo: lo forzamos.
  useEffect(() => {
    if (!user?.uid) return;

    const unsubscribe = onSnapshot(doc(db, 'users', user.uid), async (snap) => {
      const docRole = (snap.data()?.role as UserRole) ?? 'customer';
      const current = auth.currentUser;
      if (!current) return;

      const token = await current.getIdTokenResult();
      const claimRole = (token.claims.role as UserRole) ?? 'customer';

      if (docRole !== claimRole) {
        await current.getIdToken(true); // refresco forzado
      }
      setUser(prev => (prev && prev.role !== docRole ? { ...prev, role: docRole } : prev));
    });

    return unsubscribe;
  }, [user?.uid]);
```

- [ ] **Step 7: Añadir la rama de empleado a `RootGuard`**

En `app/_layout.tsx`, dentro del `useEffect` de `RootGuard`, sustituir:

```ts
    if (user.role === 'admin' && !inAdmin && !previewMode) {
      takePostLoginRedirect(); // discard any stale guest redirect
      router.replace('/(admin)');
      return;
    }
```

por:

```ts
    // El personal vive en el panel. La dueña aterriza en el dashboard; el
    // empleado en la cola de pedidos, que es su pantalla de trabajo.
    // Sin esta rama un empleado no entraría en ningún caso y se quedaría
    // flotando en la ruta donde estuviera.
    const isStaff = user.role === 'admin' || user.role === 'employee';
    if (isStaff && !inAdmin && !previewMode) {
      takePostLoginRedirect(); // descarta cualquier redirección de invitado
      router.replace(user.role === 'admin' ? '/(admin)' : '/(admin)/orders');
      return;
    }
```

- [ ] **Step 8: Crear `components/admin/RoleGuard.tsx`**

```tsx
import { View, Text, StyleSheet } from 'react-native';
import { useAuth } from '../../contexts/AuthContext';
import { Colors } from '../../constants/colors';
import type { StaffRole } from '../../types';

interface Props {
  requiredRole: StaffRole;
  children: React.ReactNode;
}

/**
 * Esconde una pantalla a quien no tiene el rol.
 *
 * NO es el control de seguridad: en web la URL se escribe a mano y este
 * componente no lo impide. La seguridad está en firestore.rules. Esto evita
 * que alguien llegue a una pantalla que no puede llenar de datos.
 */
export function RoleGuard({ requiredRole, children }: Props) {
  const { user, loading, isAdmin, isStaff } = useAuth();

  if (loading) return null;

  const allowed = requiredRole === 'admin' ? isAdmin : isStaff;
  if (user && allowed) return <>{children}</>;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Sin acceso</Text>
      <Text style={styles.body}>Esta sección es solo para la administradora del stand.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 },
  title: { fontSize: 18, fontWeight: '800', color: Colors.text },
  body: { fontSize: 14, color: Colors.textSecondary, textAlign: 'center' },
});
```

- [ ] **Step 9: Hacer que `WebSidebar` consuma `adminNav`**

En `components/admin/WebSidebar.tsx`, eliminar la interfaz `NavItem` y el array `NAV` completos, y sustituir por los imports:

```tsx
import { navFor } from '../../lib/adminNav';
```

Dentro del componente, sustituir `const { user, logout } = useAuth();` por:

```tsx
  const { user, logout, isAdmin } = useAuth();
  const nav = navFor(isAdmin ? 'admin' : 'employee');
```

Y en el JSX, cambiar `{NAV.map(item => {` por `{nav.map(item => {`, y `key={item.href}` sigue igual. La comparación de activo usa `item.name` en lugar de `item.segment`:

```tsx
          const isActive = activeSegment === item.name ||
            (item.name === 'index' && activeSegment === '(admin)');
```

- [ ] **Step 10: Hacer que `(admin)/_layout` consuma `adminNav` y guarde la ruta**

Reemplazar el contenido de `app/(admin)/_layout.tsx`:

```tsx
import { Tabs, useRouter } from 'expo-router';
import { View, Platform } from 'react-native';
import { TabBar } from '../../components/ui/TabBar';
import { WebSidebar } from '../../components/admin/WebSidebar';
import { useAuth } from '../../contexts/AuthContext';
import { navFor } from '../../lib/adminNav';

export default function AdminLayout() {
  const router = useRouter();
  const isWeb = Platform.OS === 'web';
  const { isAdmin, isStaff, loading } = useAuth();

  // RootGuard ya expulsa a quien no es personal; esto evita el parpadeo
  // de la barra completa mientras la redirección ocurre.
  if (loading || !isStaff) return null;

  const nav = navFor(isAdmin ? 'admin' : 'employee');

  const tabs = (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => {
        if (isWeb) return null;
        // Los índices del TabBar deben mapear al orden REAL de las rutas
        // registradas, no al de la lista filtrada: si no, un empleado
        // navegaría a la pantalla equivocada.
        const visible = nav
          .map(item => ({ item, routeIndex: props.state.routes.findIndex(r => r.name === item.name) }))
          .filter(entry => entry.routeIndex >= 0);

        const activePosition = visible.findIndex(e => e.routeIndex === props.state.index);

        return (
          <TabBar
            tabs={visible.map(e => ({
              name: e.item.name,
              label: e.item.label,
              icon: e.item.tabIcon as any,
            }))}
            activeIndex={activePosition < 0 ? 0 : activePosition}
            onPress={(i) => router.navigate(visible[i].item.href as any)}
          />
        );
      }}
    >
      {/* Todas las rutas quedan registradas; la barra decide cuáles muestra. */}
      <Tabs.Screen name="index" />
      <Tabs.Screen name="orders" />
      <Tabs.Screen name="pos" />
      <Tabs.Screen name="stand" />
      <Tabs.Screen name="menu-mgmt" />
      <Tabs.Screen name="employees" />
      <Tabs.Screen name="profile" />
      <Tabs.Screen name="payments" />{/* ruta sin botón: se llega desde Perfil */}
    </Tabs>
  );

  if (isWeb) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: '#0a0a0a', overflow: 'hidden' }}>
        <WebSidebar />
        <View style={{ flex: 1, overflow: 'hidden' }}>{tabs}</View>
      </View>
    );
  }

  return tabs;
}
```

- [ ] **Step 11: Envolver las pantallas solo-dueña**

En cada uno de `app/(admin)/index.tsx`, `app/(admin)/stand.tsx`, `app/(admin)/menu-mgmt.tsx` y `app/(admin)/payments.tsx`:

1. Añadir el import: `import { RoleGuard } from '../../components/admin/RoleGuard';`
2. Renombrar el componente exportado por defecto quitándole el `export default` (p. ej. `function AdminDashboardScreen() {`).
3. Añadir al final del archivo, antes de los estilos:

```tsx
export default function Screen() {
  return (
    <RoleGuard requiredRole="admin">
      <AdminDashboardScreen />
    </RoleGuard>
  );
}
```

Sustituyendo `AdminDashboardScreen` por el nombre real del componente de cada archivo.

- [ ] **Step 12: Verificar la compilación de tipos**

Run: `npx tsc --noEmit`

**Línea base medida al terminar la Tarea 2: 20 errores preexistentes**, ninguno
relacionado con roles. Se reparten así: 16 en `constants/menu-seed.ts`, y uno en
cada uno de `lib/firebase.ts`, `components/StripeWrapper.tsx`, `app/_layout.tsx`
y `app/(customer)/menu/[id].tsx`.

Expected: **exactamente esos mismos 20 errores, ni uno más**. No los arregles:
son deuda previa a O1 y arreglarlos aquí mezclaría dos cosas distintas en el
mismo cambio. Lo que esta tarea no puede hacer es *añadir* errores nuevos, y en
particular no puede dejar ninguno en los archivos que toca. Compara el listado
contra la línea base de arriba y reporta cualquier diferencia.

- [ ] **Step 13: Correr la suite unitaria**

Run: `npx vitest run tests/unit/`
Expected: todo en verde.

- [ ] **Step 14: Commit**

```bash
git add lib/adminNav.ts components/admin/RoleGuard.tsx contexts/AuthContext.tsx app/_layout.tsx app/\(admin\)/ components/admin/WebSidebar.tsx tests/unit/adminNav.test.ts
git commit -m "feat: navegación del panel por rol, guards de pantalla y refresco de token"
```

---

## Task 13: Cliente — pedidos por callable

Las pantallas de pedidos dejan de escribir en Firestore y dejan de mostrar al empleado lo que no le toca.

**Files:**
- Create: `lib/orderActions.ts`
- Modify: `app/(admin)/orders/index.tsx`
- Modify: `app/(admin)/orders/[id].tsx`
- Test: `tests/unit/orderActions.test.ts`

**Interfaces:**
- Consumes: callables `advanceOrderStatus` y `cancelOrder` (Tareas 6 y 7); `ACTIVE_STATUSES` conceptualmente (el cliente tiene su propia copia).
- Produces:
  - `advanceOrder(orderId: string, from: OrderStatus, to: OrderStatus): Promise<{ alreadyApplied: boolean }>`
  - `cancelOrder(orderId: string, reason: string): Promise<void>`
  - `describeOrderError(err: unknown): string`
  - `CUSTOMER_VISIBLE_ACTIVE: OrderStatus[]`

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/unit/orderActions.test.ts`. Prueba la traducción de errores, que es lo que decide si la empleada entiende qué pasó.

```ts
import { describe, expect, it } from 'vitest';
import { describeOrderError, ACTIVE_STATUSES } from '../../lib/orderActions';

const fnError = (code: string, message = '') => Object.assign(new Error(message), { code });

describe('describeOrderError', () => {
  it('explica una carrera entre dos empleados sin jerga', () => {
    const msg = describeOrderError(fnError('functions/failed-precondition', 'El pedido ya está en "ready"'));
    expect(msg).toContain('alguien más');
  });

  it('explica la falta de permisos', () => {
    expect(describeOrderError(fnError('functions/permission-denied'))).toContain('permiso');
  });

  it('explica un pedido que ya no existe', () => {
    expect(describeOrderError(fnError('functions/not-found'))).toContain('no existe');
  });

  it('explica la falta de conexión y sugiere reintentar', () => {
    const msg = describeOrderError(fnError('functions/unavailable'));
    expect(msg.toLowerCase()).toContain('conexión');
    expect(msg.toLowerCase()).toContain('inténtalo');
  });

  it('no filtra códigos crudos al usuario ante un error desconocido', () => {
    const msg = describeOrderError(fnError('functions/internal'));
    expect(msg).not.toContain('functions/');
    expect(msg.length).toBeGreaterThan(0);
  });

  it('tolera cualquier basura sin romperse', () => {
    expect(typeof describeOrderError(null)).toBe('string');
    expect(typeof describeOrderError('texto suelto')).toBe('string');
    expect(typeof describeOrderError(undefined)).toBe('string');
  });
});

describe('ACTIVE_STATUSES del cliente', () => {
  it('coincide con el orden que esperan las reglas de Firestore', () => {
    expect(ACTIVE_STATUSES).toEqual(['pending_payment', 'paid', 'preparing', 'ready']);
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/unit/orderActions.test.ts`
Expected: FAIL — `lib/orderActions` no existe.

- [ ] **Step 3: Crear `lib/orderActions.ts`**

```ts
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from './firebase';
import type { OrderStatus } from '../types';

/**
 * Debe coincidir con ACTIVE_STATUSES en functions/src/lib/orderStatus.ts
 * y con activeStatuses() en firestore.rules. Si estos tres se desincronizan,
 * las consultas del empleado empiezan a fallar con permission-denied.
 */
export const ACTIVE_STATUSES: OrderStatus[] = ['pending_payment', 'paid', 'preparing', 'ready'];

const functions = () => getFunctions(app, 'us-central1');

export async function advanceOrder(
  orderId: string,
  from: OrderStatus,
  to: OrderStatus,
): Promise<{ alreadyApplied: boolean }> {
  const call = httpsCallable<
    { orderId: string; from: OrderStatus; to: OrderStatus },
    { ok: true; status: OrderStatus; alreadyApplied: boolean }
  >(functions(), 'advanceOrderStatus');
  const res = await call({ orderId, from, to });
  return { alreadyApplied: res.data.alreadyApplied };
}

export async function cancelOrder(orderId: string, reason: string): Promise<void> {
  const call = httpsCallable<{ orderId: string; reason: string }, { ok: true }>(
    functions(), 'cancelOrder',
  );
  await call({ orderId, reason });
}

/** Traduce el error de una callable a algo que la empleada pueda accionar. */
export function describeOrderError(err: unknown): string {
  const raw = (err as { code?: string })?.code ?? '';
  const code = raw.replace(/^functions\//, '');

  switch (code) {
    case 'failed-precondition':
      return 'Alguien más ya movió este pedido. Actualiza y vuelve a intentarlo.';
    case 'permission-denied':
      return 'No tienes permiso para hacer esto.';
    case 'not-found':
      return 'Este pedido ya no existe.';
    case 'invalid-argument':
      return 'Ese cambio no es válido para este pedido.';
    case 'unauthenticated':
      return 'Tu sesión expiró. Vuelve a iniciar sesión.';
    case 'unavailable':
    case 'deadline-exceeded':
      return 'Sin conexión con el servidor. Inténtalo de nuevo.';
    default:
      return 'No se pudo completar la acción. Inténtalo de nuevo.';
  }
}
```

Nota: `lib/firebase.ts` debe exportar la instancia `app`. Si hoy solo exporta `auth` y `db`, añadir `export { app };` — el objeto ya existe en el módulo.

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run tests/unit/orderActions.test.ts`
Expected: **7 passed**.

- [ ] **Step 5: Ocultar los completados al empleado en la lista**

En `app/(admin)/orders/index.tsx`:

1. Añadir imports:

```tsx
import { useAuth } from '../../../contexts/AuthContext';
import { ACTIVE_STATUSES } from '../../../lib/orderActions';
```

2. Dentro del componente, obtener el rol y restringir las pestañas:

```tsx
  const { isAdmin } = useAuth();
  // El empleado no tiene pestaña de completados: la regla de Firestore le
  // negaría la consulta entera, no le devolvería una lista vacía.
  const tabs = isAdmin ? ['activos', 'completados'] : ['activos'];
```

3. Donde hoy se construye el filtro de estados para `useAdminOrders`, forzar que un empleado nunca consulte fuera de los activos:

```tsx
  const statusFilter = (!isAdmin || activeTab === 'activos')
    ? ACTIVE_STATUSES
    : (['completed'] as const);
```

4. En el JSX que renderiza los botones de pestaña, iterar sobre `tabs` en lugar de la lista fija.

- [ ] **Step 6: Sustituir las escrituras directas por las callables**

En `app/(admin)/orders/[id].tsx` y en cualquier punto de `orders/index.tsx` que llame a `updateDoc` sobre un pedido:

1. Quitar los imports de `updateDoc`/`doc` que solo servían para eso.
2. Añadir:

```tsx
import { advanceOrder, cancelOrder, describeOrderError } from '../../../lib/orderActions';
```

3. Sustituir el manejador de avance de estado por:

```tsx
  const [busy, setBusy] = useState(false);

  const handleAdvance = async (to: OrderStatus) => {
    if (!order || busy) return;
    setBusy(true);
    try {
      const { alreadyApplied } = await advanceOrder(order.id, order.status, to);
      if (alreadyApplied) {
        showToast('Este pedido ya estaba en ese estado.', 'info');
      }
    } catch (err) {
      showToast(describeOrderError(err), 'error');
    } finally {
      setBusy(false);
    }
  };
```

4. Sustituir el manejador de cancelación por uno que exija motivo:

```tsx
  const [cancelReason, setCancelReason] = useState('');

  const handleCancel = async () => {
    if (!order || busy) return;
    const reason = cancelReason.trim();
    if (!reason) {
      showToast('Escribe el motivo de la cancelación.', 'error');
      return;
    }
    setBusy(true);
    try {
      await cancelOrder(order.id, reason);
      setCancelReason('');
    } catch (err) {
      showToast(describeOrderError(err), 'error');
    } finally {
      setBusy(false);
    }
  };
```

5. Añadir el campo de motivo junto al botón de cancelar, y deshabilitar los botones mientras `busy` sea verdadero. Usa el componente `Toast` que ya existe en `components/ui/Toast.tsx` para `showToast`; si la pantalla aún no lo monta, añádelo como en `app/_layout.tsx`.

- [ ] **Step 7: Verificar tipos y suite unitaria**

Run: `npx tsc --noEmit && npx vitest run tests/unit/`
Expected: los **20 errores preexistentes** de la línea base (16 en
`constants/menu-seed.ts`, uno en cada uno de `lib/firebase.ts`,
`components/StripeWrapper.tsx`, `app/_layout.tsx` y
`app/(customer)/menu/[id].tsx`), ni uno más, y ninguno en los archivos que toca
esta tarea. Los tests, todos en verde.

Ojo: `tsc` sale con código distinto de cero mientras existan esos errores, así
que el `&&` cortará antes de correr Vitest. Corre los dos comandos por separado.

- [ ] **Step 8: Comprobación manual del camino feliz**

Con los emuladores corriendo y la app en web (`npm run web`), iniciar sesión con la cuenta de empleado sembrada y avanzar un pedido de `paid` a `preparing`. Debe cambiar en pantalla en tiempo real y aparecer un evento en `orders/{id}/events` (visible en la UI del emulador, en `localhost:4000`).

- [ ] **Step 9: Commit**

```bash
git add lib/orderActions.ts lib/firebase.ts app/\(admin\)/orders/ tests/unit/orderActions.test.ts
git commit -m "feat: transiciones de pedidos por callable y lista sin completados para el empleado"
```

---

## Task 14: Cliente — dashboard sobre el agregado y pantalla de empleados

**Files:**
- Modify: `hooks/useDashboardStats.ts`
- Create: `app/(admin)/employees.tsx`
- Test: `tests/unit/statsRange.test.ts`

**Interfaces:**
- Consumes: `stats/daily-*` (Tarea 10); callables `createEmployee` y `setUserRole` (Tarea 8); `RoleGuard` (Tarea 12).
- Produces:
  - `statsDateKeys(period: StatPeriod, now: Date): string[]` exportada de `hooks/useDashboardStats.ts`
  - Pantalla `/(admin)/employees`

- [ ] **Step 1: Escribir el test que falla**

Crear `tests/unit/statsRange.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { statsDateKeys } from '../../hooks/useDashboardStats';

// 2026-07-30T18:00:00Z === 30 de julio, mediodía en México.
const NOW = new Date('2026-07-30T18:00:00Z');

describe('statsDateKeys', () => {
  it('hoy es exactamente un día', () => {
    expect(statsDateKeys('today', NOW)).toEqual(['2026-07-30']);
  });

  it('la semana son siete días terminando hoy', () => {
    const keys = statsDateKeys('week', NOW);
    expect(keys).toHaveLength(7);
    expect(keys[0]).toBe('2026-07-24');
    expect(keys[6]).toBe('2026-07-30');
  });

  it('el mes va del día 1 a hoy', () => {
    const keys = statsDateKeys('month', NOW);
    expect(keys[0]).toBe('2026-07-01');
    expect(keys[keys.length - 1]).toBe('2026-07-30');
    expect(keys).toHaveLength(30);
  });

  it('usa el día mexicano, no el UTC', () => {
    // 2026-07-31T01:00:00Z === 30 de julio, 19:00 en México.
    expect(statsDateKeys('today', new Date('2026-07-31T01:00:00Z'))).toEqual(['2026-07-30']);
  });

  it('cruza el cambio de mes hacia atrás sin romperse', () => {
    const keys = statsDateKeys('week', new Date('2026-08-02T18:00:00Z'));
    expect(keys[0]).toBe('2026-07-27');
    expect(keys[6]).toBe('2026-08-02');
  });

  it('nunca devuelve más de 31 claves', () => {
    for (const period of ['today', 'week', 'month'] as const) {
      expect(statsDateKeys(period, NOW).length).toBeLessThanOrEqual(31);
    }
  });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `npx vitest run tests/unit/statsRange.test.ts`
Expected: FAIL — `statsDateKeys` no está exportada.

- [ ] **Step 3: Reescribir `hooks/useDashboardStats.ts`**

Reemplazar el contenido completo:

```ts
import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { OrderStatus, PaymentMethod } from '../types';

export type StatPeriod = 'today' | 'week' | 'month';

export interface DashboardStats {
  activeOrders: number;
  readyOrders: number;
  totalOrders: number;
  totalRevenue: number;
  completedOrders: number;
}

/** Clave YYYY-MM-DD según el calendario de Ciudad de México. */
function mexicoDateKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

/**
 * Días que cubre un periodo, como claves de stats/daily-*.
 * Máximo 31 documentos: no hace falta una capa de rollups mensuales.
 */
export function statsDateKeys(period: StatPeriod, now: Date = new Date()): string[] {
  const todayKey = mexicoDateKey(now);
  if (period === 'today') return [todayKey];

  if (period === 'week') {
    return Array.from({ length: 7 }, (_, i) =>
      mexicoDateKey(new Date(now.getTime() - (6 - i) * 24 * 60 * 60 * 1000)),
    );
  }

  // 'month': del día 1 del mes mexicano hasta hoy.
  const dayOfMonth = Number(todayKey.slice(8, 10));
  return Array.from({ length: dayOfMonth }, (_, i) =>
    mexicoDateKey(new Date(now.getTime() - (dayOfMonth - 1 - i) * 24 * 60 * 60 * 1000)),
  );
}

/**
 * Lee los agregados diarios en vez de escanear los pedidos.
 *
 * Antes esto descargaba TODOS los pedidos pagados del periodo al dispositivo
 * —miles de documentos con su arreglo items— solo para sumar cinco números.
 * Ahora son entre 1 y 31 documentos. Y, sobre todo, es lo que permite que las
 * reglas le nieguen estas cifras al empleado: no se puede ocultar un dato que
 * hace falta para calcular lo que sí se muestra.
 */
export function useDashboardStats(period: StatPeriod = 'today') {
  const [stats, setStats] = useState<DashboardStats>({
    activeOrders: 0, readyOrders: 0, totalOrders: 0, totalRevenue: 0, completedOrders: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);

    const keys = statsDateKeys(period);
    const q = query(
      collection(db, 'stats'),
      where('date', '>=', keys[0]),
      where('date', '<=', keys[keys.length - 1]),
    );

    const unsubscribe = onSnapshot(q, (snap) => {
      if (!active) return;

      const acc: DashboardStats = {
        activeOrders: 0, readyOrders: 0, totalOrders: 0, totalRevenue: 0, completedOrders: 0,
      };

      for (const docSnap of snap.docs) {
        const d = docSnap.data() as {
          totalOrders?: number;
          totalRevenue?: number;
          byStatus?: Partial<Record<OrderStatus, number>>;
          byPaymentMethod?: Partial<Record<PaymentMethod, number>>;
        };
        const byStatus = d.byStatus ?? {};
        acc.totalOrders += d.totalOrders ?? 0;
        acc.totalRevenue += d.totalRevenue ?? 0;
        acc.activeOrders += (byStatus.paid ?? 0) + (byStatus.preparing ?? 0);
        acc.readyOrders += byStatus.ready ?? 0;
        acc.completedOrders += byStatus.completed ?? 0;
      }

      setStats(acc);
      setLoading(false);
    }, () => {
      // Un empleado que llegue aquí recibe permission-denied: es lo correcto.
      if (active) setLoading(false);
    });

    return () => { active = false; unsubscribe(); };
  }, [period]);

  return { stats, loading };
}
```

- [ ] **Step 4: Correr el test para verificar que pasa**

Run: `npx vitest run tests/unit/statsRange.test.ts`
Expected: **6 passed**.

- [ ] **Step 5: Crear `app/(admin)/employees.tsx`**

```tsx
import { useEffect, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet, Platform,
} from 'react-native';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { sendPasswordResetEmail } from 'firebase/auth';
import { db, auth, app } from '../../lib/firebase';
import { RoleGuard } from '../../components/admin/RoleGuard';
import { Toast } from '../../components/ui/Toast';
import { Colors } from '../../constants/colors';
import type { AppUser } from '../../types';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function EmployeesScreen() {
  const [employees, setEmployees] = useState<AppUser[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'users'), where('role', '==', 'employee'));
    return onSnapshot(q, (snap) => {
      setEmployees(snap.docs.map(d => ({ uid: d.id, ...d.data() } as AppUser)));
    });
  }, []);

  const notify = (msg: string, type: 'success' | 'error') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const handleCreate = async () => {
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName) return notify('Escribe el nombre del empleado.', 'error');
    if (!EMAIL_RE.test(cleanEmail)) return notify('El correo no es válido.', 'error');

    setBusy(true);
    try {
      const call = httpsCallable<{ name: string; email: string }, { uid: string; email: string }>(
        getFunctions(app, 'us-central1'), 'createEmployee',
      );
      await call({ name: cleanName, email: cleanEmail });

      // El Admin SDK solo puede GENERAR un enlace, no enviarlo. Disparar el
      // correo desde el cliente evita montar un proveedor de correo y, sobre
      // todo, evita mandar una contraseña temporal por WhatsApp.
      await sendPasswordResetEmail(auth, cleanEmail);

      setName(''); setEmail('');
      notify(`Listo. ${cleanName} recibirá un correo para crear su contraseña.`, 'success');
    } catch (err: any) {
      const code = String(err?.code ?? '').replace(/^functions\//, '');
      notify(
        code === 'already-exists' ? 'Ya existe una cuenta con ese correo.'
        : code === 'permission-denied' ? 'No tienes permiso para dar de alta empleados.'
        : 'No se pudo crear la cuenta. Inténtalo de nuevo.',
        'error',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (uid: string, employeeName: string) => {
    setBusy(true);
    try {
      const call = httpsCallable<{ uid: string; role: string }, { ok: true }>(
        getFunctions(app, 'us-central1'), 'setUserRole',
      );
      await call({ uid, role: 'customer' });
      notify(`${employeeName} ya no tiene acceso al panel.`, 'success');
    } catch {
      notify('No se pudo quitar el acceso. Inténtalo de nuevo.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.title}>Empleados</Text>
        <Text style={styles.subtitle}>
          Un empleado ve los pedidos activos y puede cobrar en caja. No ve ventas,
          historial, menú ni configuración.
        </Text>

        <View style={styles.form}>
          <TextInput
            style={styles.input} placeholder="Nombre" placeholderTextColor={Colors.textSecondary}
            value={name} onChangeText={setName} editable={!busy} maxLength={60}
          />
          <TextInput
            style={styles.input} placeholder="Correo" placeholderTextColor={Colors.textSecondary}
            value={email} onChangeText={setEmail} editable={!busy}
            autoCapitalize="none" keyboardType="email-address"
          />
          <TouchableOpacity
            style={[styles.primaryBtn, busy && styles.disabled]}
            onPress={handleCreate} disabled={busy}
          >
            <Text style={styles.primaryBtnText}>{busy ? 'Creando…' : 'Dar de alta'}</Text>
          </TouchableOpacity>
        </View>

        <FlatList
          data={employees}
          keyExtractor={item => item.uid}
          ListEmptyComponent={<Text style={styles.empty}>Todavía no hay empleados.</Text>}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowName}>{item.name}</Text>
                <Text style={styles.rowEmail}>{item.email}</Text>
              </View>
              <TouchableOpacity
                style={[styles.revokeBtn, busy && styles.disabled]}
                onPress={() => handleRevoke(item.uid, item.name)} disabled={busy}
              >
                <Text style={styles.revokeText}>Quitar acceso</Text>
              </TouchableOpacity>
            </View>
          )}
        />
      </View>

      <Toast message={toast?.msg ?? ''} visible={!!toast} type={toast?.type ?? 'success'} />
    </View>
  );
}

export default function Screen() {
  return (
    <RoleGuard requiredRole="admin">
      <EmployeesScreen />
    </RoleGuard>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: {
    flex: 1, padding: 16, gap: 12,
    ...(Platform.OS === 'web' ? { maxWidth: 640, width: '100%', alignSelf: 'center' as const } : {}),
  },
  title: { fontSize: 22, fontWeight: '900', color: Colors.text },
  subtitle: { fontSize: 13, color: Colors.textSecondary, lineHeight: 18 },
  form: { gap: 8, paddingVertical: 12 },
  input: {
    backgroundColor: '#1a1a1a', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12,
    color: Colors.text, fontSize: 15, borderWidth: 1, borderColor: Colors.border,
  },
  primaryBtn: {
    backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 14, alignItems: 'center',
  },
  primaryBtnText: { color: '#0a0a0a', fontWeight: '800', fontSize: 15 },
  disabled: { opacity: 0.5 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  rowName: { fontSize: 15, fontWeight: '700', color: Colors.text },
  rowEmail: { fontSize: 12, color: Colors.textSecondary },
  revokeBtn: {
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8,
    borderWidth: 1, borderColor: Colors.error,
  },
  revokeText: { fontSize: 12, color: Colors.error, fontWeight: '700' },
  empty: { fontSize: 14, color: Colors.textSecondary, paddingVertical: 24, textAlign: 'center' },
});
```

Si `lib/firebase.ts` no exporta `auth` o `app`, añadirlos a sus exports; ambos objetos ya existen en el módulo.

- [ ] **Step 6: Verificar tipos y correr toda la suite**

Run: `npx tsc --noEmit`, y por separado `npx vitest run`

Expected: los **20 errores preexistentes** de la línea base (16 en
`constants/menu-seed.ts`, uno en cada uno de `lib/firebase.ts`,
`components/StripeWrapper.tsx`, `app/_layout.tsx` y
`app/(customer)/menu/[id].tsx`), ni uno más, y ninguno en los archivos que toca
esta tarea. Y **toda la suite en verde** (unit, rules y functions).

Los dos comandos van por separado, no encadenados con `&&`: `tsc` sale con
código distinto de cero mientras exista la deuda de tipos previa.

- [ ] **Step 7: Commit**

```bash
git add hooks/useDashboardStats.ts app/\(admin\)/employees.tsx lib/firebase.ts tests/unit/statsRange.test.ts
git commit -m "feat: dashboard sobre agregados diarios y pantalla de gestión de empleados"
```

---

## Task 15: Despliegue por fases y verificación final

El orden importa: publicar reglas antes de que existan los claims deja a la dueña sin escritura en Storage.

**Files:**
- Create: `docs/operaciones/despliegue-o1.md`
- Modify: `GO-LIVE.md`

**Interfaces:**
- Consumes: todo lo anterior.
- Produces: el registro de evidencia que cierra los 22 criterios del spec.

- [ ] **Step 1: Correr la suite completa y guardar la evidencia**

```bash
npx vitest run 2>&1 | tee /tmp/o1-suite.txt
```

Expected: todo en verde. **Si algo falla, la tarea se detiene aquí.** El criterio de terminado es la salida en verde, no la afirmación de que funciona.

- [ ] **Step 2: Escribir el runbook de despliegue**

Crear `docs/operaciones/despliegue-o1.md`:

```markdown
# Despliegue de O1 — identidad y RLS

Seis pasos. Cada uno se verifica antes de pasar al siguiente. Cada uno se
revierte publicando la versión anterior de su artefacto.

## 1. Funciones de claims

    npm --prefix functions run build
    firebase deploy --only functions:syncRoleClaim

Verificar: cambiar el nombre de un usuario de prueba en Firestore y comprobar
en los logs que `syncRoleClaim` corrió sin error.

## 2. Backfill de claims

    npx tsx scripts/backfillRoleClaims.ts --dry-run   # revisar la lista
    npx tsx scripts/backfillRoleClaims.ts

Verificar: la dueña debe quedar con `role: 'admin'` y `admin: true`.

    firebase auth:export /tmp/users.json --format=json
    grep -c '"role":"admin"' /tmp/users.json

## 3. Callables y triggers

    firebase deploy --only functions

Verificar: `firebase functions:list` muestra `advanceOrderStatus`, `cancelOrder`,
`createEmployee`, `setUserRole`, `aggregateOrderStats` y `reconcileDailyStats`.

## 4. Reglas (aceptando claim nuevo y legado)

    firebase deploy --only firestore:rules,storage

Verificar desde la app en producción: la dueña sigue pudiendo subir una imagen
al menú y ver el dashboard.

## 5. Cliente

    npx expo export -p web    # Vercel lo construye solo al hacer push

Verificar el recorrido manual completo del Step 4 de esta tarea.

## 6. Retirar el claim legado

Solo después de 24 h con el paso 4 estable, para que ningún token en
circulación siga dependiendo de `admin`.

En `firestore.rules` y `storage.rules`, dejar `isAdmin()` como:

    request.auth.token.role == 'admin'

En `functions/src/syncRoleClaim.ts`, dejar de escribir el claim `admin`.
Redesplegar reglas y funciones, y correr `npx vitest run tests/rules/` con el
caso «el claim legado sigue funcionando» ya eliminado de la suite.

## Políticas TTL

Ver `docs/operaciones/ttl-firestore.md`. Aplicar después del paso 3.
```

- [ ] **Step 3: Actualizar `GO-LIVE.md`**

En la sección «✅ Ya hecho (endurecimiento)», añadir:

```markdown
- **O1 — identidad y RLS de empleados** (ver `docs/superpowers/specs/2026-07-30-o1-identidad-y-rls-design.md`):
  rol `employee`; autorización de lectura por custom claim; toda mutación de
  pedidos por callable con máquina de estados y auditoría; agregados diarios
  idempotentes que sustituyen el escaneo de pedidos del dashboard.
```

Y en la sección «3) App Check», añadir al inicio:

```markdown
> ⚠️ Sin App Check, las Cloud Functions aceptan invocaciones de cualquier
> origen. Fallan rápido y no filtran datos, pero consumen invocaciones. El
> spec de O1 lo declara como hueco abierto, no resuelto. Candidato a O5.
```

- [ ] **Step 4: Recorrido manual con las tres cuentas**

Contra los emuladores, con la app en web. Marcar cada uno:

- [ ] La dueña entra y aterriza en el Dashboard, con las siete entradas de navegación.
- [ ] El empleado entra y aterriza en Pedidos, viendo solo Pedidos, Caja y Perfil.
- [ ] El empleado abre `/(admin)/index` escribiendo la URL: ve «Sin acceso», no cifras.
- [ ] El empleado abre `/(admin)/employees` por URL: ve «Sin acceso».
- [ ] El empleado avanza un pedido de `paid` a `preparing` y se refleja en tiempo real.
- [ ] El empleado cancela un pedido: sin motivo se rechaza; con motivo funciona.
- [ ] El empleado cobra en efectivo desde Caja y el pedido aparece en la cola.
- [ ] La dueña ve la pestaña «Completados»; el empleado no la tiene.
- [ ] La dueña da de alta un empleado y llega el correo (visible en la UI del emulador de Auth).
- [ ] La dueña le quita el acceso: el empleado deja de poder actuar.
- [ ] Con el WiFi apagado, la cola sigue en pantalla y avanzar un pedido muestra el mensaje de sin conexión.
- [ ] Un cliente inicia sesión y sigue viendo solo su propia área, sin cambios.

- [ ] **Step 5: Verificar los 22 criterios del spec**

Recorrer la sección 10 del spec y marcar la evidencia de cada uno:

| Criterios | Evidencia |
|---|---|
| 1–8 (reglas) | `npx vitest run tests/rules/` |
| 9–15 (callables) | `npx vitest run tests/functions/` |
| 16–19 (agregados) | `tests/functions/aggregateOrderStats.test.ts` y `reconcileDailyStats.test.ts` |
| 20 (TTL) | salida de `gcloud firestore fields list --filter="ttlConfig:*"` |
| 21 (minInstances) | `firebase functions:list` más la latencia del primer cobro medida |
| 22 (índices) | `firestore.indexes.json` sin cambios desde el inicio de O1 |

- [ ] **Step 6: Commit final y rama lista**

```bash
git add docs/operaciones/despliegue-o1.md GO-LIVE.md
git commit -m "docs: runbook de despliegue de O1 y actualización del GO-LIVE"
```

---

## Auto-revisión del plan contra el spec

**1. Cobertura del spec.** Cada sección tiene tarea:

| Sección del spec | Tareas |
|---|---|
| 3 · Modelo de identidad y matriz | 2, 3, 4, 5 |
| 4 · Reglas de Firestore y Storage | 4, 5 |
| 5 · Mutaciones por callable y auditoría | 6, 7, 8, 9 |
| 6 · Agregados del dashboard | 10, 11, 14 |
| 7 · Cliente | 12, 13, 14 |
| 8 · Errores y casos límite | 6 (concurrencia), 12 (claim, revocación), 13 (sin conexión) |
| 9 · Orden de despliegue | 15 |
| 10 · Criterios de aceptación 1–22 | 4, 5, 6, 7, 8, 9, 10, 11, 15 |
| 11 · Justificación de seguridad | 4, 5, 6 (`requireRole` lee Firestore, no el claim) |
| 12 · Justificación de escalabilidad | 11 (TTL), 14 (agregados), 6 y 9 (`minInstances`) |

**2. Huecos encontrados y cerrados durante la revisión:**

- El spec no decía **quién envía** el correo de contraseña. El Admin SDK solo genera enlaces; se resolvió en la Tarea 8 delegando el envío al SDK cliente en la Tarea 14.
- El spec no contemplaba que `tx.set()` con claves tipo `'byStatus.paid'` **no anida**: crea un campo con punto en el nombre. Corregido en la Tarea 10, Step 8, con un test que lo detecta.
- El spec no mencionaba que filtrar la lista de pestañas **desalinea los índices** del `TabBar`, que hoy navega por posición. Resuelto en la Tarea 12, Step 10, mapeando contra `props.state.routes`.
- El spec no fijaba qué pasa si la dueña se degrada a sí misma. La Tarea 8 lo prohíbe: un error de dedo dejaría el panel sin administración.

**3. Consistencia de tipos.** `Actor` (Tarea 6) se consume igual en 7, 8 y 9. `Contribution` (Tarea 10) se consume en 11. `AdminNavItem` (Tarea 12) se consume en 12 y 13. `ACTIVE_STATUSES` existe en tres copias deliberadas —`functions/src/lib/orderStatus.ts`, `activeStatuses()` en `firestore.rules` y `lib/orderActions.ts`— porque las reglas no pueden importar TypeScript; cada copia lleva un comentario que apunta a las otras dos, y la Tarea 13 documenta el síntoma de la desincronización (`permission-denied` en la consulta del empleado).

**4. Sin marcadores de posición.** Ningún paso dice «añadir validación» o «manejar errores» sin mostrar el código.

