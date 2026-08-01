# O1 — Modelo de identidad y autorización (RLS de empleados)

**Fecha:** 2026-07-30
**Estado:** aprobado, pendiente de plan de implementación
**Alcance:** solo O1. O2 (pagos delegados con OAuth), O3 (responsive del panel web) y O4 (Clip end-to-end) tienen sus propios specs.

---

## 1. Contexto y problema

120 Gramos es **single-tenant**: un negocio, un local, varios empleados. No hay aislamiento por inquilino que modelar.

Estado actual del sistema:

- `UserRole` es `'customer' | 'admin'`. No existe el concepto de empleado.
- `firestore.rules` concede a cualquier admin lectura de **todos** los pedidos y `allow update: if isAdmin()` sobre el documento completo.
- `isAdmin()` en `firestore.rules` hace `get(/databases/$(database)/documents/users/$(uid))` en cada evaluación: una lectura facturada por regla.
- `storage.rules` ya autoriza por custom claim (`request.auth.token.admin == true`). Las dos capas usan fuentes de verdad distintas.
- `useDashboardStats` descarga al cliente **todos** los pedidos pagados del periodo para calcular cinco números.
- `RootGuard` (`app/_layout.tsx`) ramifica solo sobre `'admin'` y `'customer'`.
- La navegación del panel está declarada dos veces: el array `NAV` de `components/admin/WebSidebar.tsx` y los `tabItems` de `app/(admin)/_layout.tsx`. Ya divergen (`payments` existe como ruta sin botón).

**Objetivo:** que un empleado pueda operar la cola de pedidos y la caja sin acceso al historial, a las cifras de venta, al menú ni a la configuración; que esa frontera sea inviolable desde el cliente; y que cada acción sobre un pedido quede firmada.

## 2. Decisiones

**Enfoque elegido: custom claims para lectura + Cloud Functions callable para toda mutación.**

Alternativas descartadas:

- *Reglas que leen el documento del usuario.* Revocación instantánea y cambio mínimo, pero mantiene una lectura extra por evaluación, no sirve en `storage.rules` (motivo por el que ya existe `syncAdminClaim`) y deja las transiciones de estado en manos del cliente.
- *Panel sin acceso directo a Firestore.* Máximo control, pero pierde `onSnapshot` y con él la cola de pedidos en tiempo real, que es el núcleo operativo del stand.

Decisiones de negocio confirmadas con el usuario:

- El empleado **sí** cobra en caja.
- El empleado **sí** cancela pedidos, con motivo obligatorio y firma de su uid.
- El empleado **no** reembolsa. Los reembolsos son de la dueña.
- La frontera del RLS es **por tipo de dato**, no por pedido: todos los empleados ven todos los pedidos activos, para poder cubrirse entre sí.

Se conserva el nombre de rol `admin` para la dueña en vez de renombrar a `owner`: el renombre tocaría decenas de archivos por una ganancia puramente semántica.

## 3. Modelo de identidad

```ts
export type UserRole = 'customer' | 'employee' | 'admin';
```

El claim del ID token pasa de `{ admin: true }` a `{ role: 'employee' | 'admin' }`. Los clientes no llevan claim (es el rol por defecto y no otorga nada).

`functions/src/syncAdminClaim.ts` se convierte en `syncRoleClaim.ts`: el trigger `onDocumentWritten('users/{uid}')` propaga `role` al claim. Durante la migración escribe **ambos** claims (`role` y el legado `admin`) para no romper `storage.rules` antes de tiempo.

### Matriz de permisos

| Recurso | customer | employee | admin |
|---|---|---|---|
| `menu/*` leer | ✅ (público) | ✅ | ✅ |
| `menu/*` escribir | ❌ | ❌ | ✅ |
| Pedidos propios | ✅ | — | ✅ |
| Pedidos activos (`pending_payment`, `paid`, `preparing`, `ready`) | ❌ | ✅ | ✅ |
| Pedidos `completed` / `cancelled` | solo propios | ❌ | ✅ |
| Avanzar estado de pedido | ❌ | ✅ | ✅ |
| Cancelar pedido | ❌ | ✅ (auditado) | ✅ |
| Cobrar en caja (POS) | ❌ | ✅ | ✅ |
| Reembolsar | ❌ | ❌ | ✅ |
| `stats/*` (dashboard, ventas) | ❌ | ❌ | ✅ |
| `settings/*` leer | ✅ (público) | ✅ | ✅ |
| `settings/*` escribir | ❌ | ❌ | ✅ |
| `config/*` (serial Clip, Stripe) leer | ❌ | ✅ (necesita el serial de Clip para cobrar) | ✅ |
| `config/*` (serial Clip, Stripe) escribir | ❌ | ❌ | ✅ |
| `orders/{id}/events/*` (auditoría) | ❌ | ❌ | ✅ |
| Alta de usuarios y cambio de roles | ❌ | ❌ | ✅ |
| Storage `menu/`, `banners/`, `home/` escribir | ❌ | ❌ | ✅ |

## 4. Reglas de seguridad

### Firestore

```
function signedIn()   { return request.auth != null; }
function role()       { return request.auth.token.role; }
// Durante la migración se acepta también el claim legado.
function isAdmin()    { return signedIn() && (role() == 'admin' || request.auth.token.admin == true); }
function isEmployee() { return signedIn() && role() == 'employee'; }
function isStaff()    { return isAdmin() || isEmployee(); }

match /orders/{orderId} {
  allow read: if isAdmin()
            || (isEmployee() && resource.data.status in
                  ['pending_payment','paid','preparing','ready'])
            || (signedIn() && resource.data.userId == request.auth.uid);
  allow write: if false;   // toda mutación pasa por callable

  match /events/{eventId} {
    allow read:  if isAdmin();
    allow write: if false;
  }
}

// El comodín recursivo cubre también los marcadores de idempotencia
// en stats/daily-{fecha}/events/*. Las reglas de Firestore no cascadean
// a subcolecciones sin él, y dejar ese camino sin regla es una omisión
// implícita en vez de una decisión explícita.
match /stats/{doc=**} {
  allow read:  if isAdmin();
  allow write: if false;
}

match /users/{userId} {
  allow read: if (signedIn() && request.auth.uid == userId) || isAdmin();
  allow create: if signedIn() && request.auth.uid == userId
    && request.resource.data.role == 'customer';
  allow update: if signedIn() && request.auth.uid == userId
    && !request.resource.data.diff(resource.data).affectedKeys().hasAny(['role','createdAt']);
}
```

`menu/*` y `settings/*` conservan su forma actual, con `isAdmin()` ahora resuelto por claim. `config/*` cambia de solo-admin a lectura de personal / escritura de dueña (`allow read: if isStaff(); allow write: if isAdmin();`): el empleado necesita leer el serial de la terminal Clip para cobrar en caja, pero no puede cambiarlo.

**Por qué esto es un RLS real y no un filtro cosmético:** en Firestore las reglas de `list` se evalúan por documento devuelto; si un solo resultado no pasa, la consulta entera se rechaza. Un empleado que consulte `status == 'completed'` no obtiene una lista filtrada, obtiene `permission-denied`. No existe una consulta que el cliente pueda construir para ver lo que la regla le niega. `useAdminOrders` ya consulta por `status`, así que funciona sin cambios para el empleado.

`allow write: if false` sobre `orders` cierra el agujero actual: hoy el panel puede escribir cualquier campo de cualquier pedido desde la consola del navegador, incluido `subtotal`, y saltarse la secuencia de estados.

### Storage

`isAdmin()` pasa a `request.auth.token.role == 'admin' || request.auth.token.admin == true` durante la migración, y queda solo con `role` en el segundo despliegue.

## 5. Mutaciones por callable

Todas revalidan el rol leyendo `users/{uid}` con el Admin SDK — fuente autoritativa, sin latencia de claim — y escriben la entrada de auditoría en la misma transacción que la mutación.

| Función | Quién | Qué hace |
|---|---|---|
| `advanceOrderStatus({ orderId, from, to })` | staff | Avanza el estado si la transición es legal y `from` coincide con el estado real. |
| `cancelOrder({ orderId, reason })` | staff | Cancela con motivo obligatorio (1–200 caracteres). |
| `createEmployee({ name, email })` | admin | Crea la cuenta con el Admin SDK, escribe `users/{uid}` con `role: 'employee'` en la misma operación y dispara el correo de establecer contraseña. |
| `setUserRole({ uid, role })` | admin | Cambia el rol y llama `revokeRefreshTokens(uid)`. |
| `createCounterOrder` *(existente)* | staff | Su chequeo pasa de `role === 'admin'` a `admin \| employee`. |

### Máquina de estados

```
pending_payment → paid | cancelled
paid            → preparing | cancelled
preparing       → ready | cancelled
ready           → completed | cancelled
completed       → (terminal)
cancelled       → (terminal)
```

`to === 'paid'` se **rechaza siempre** desde el cliente. El estado de pago solo lo escriben `stripeWebhook`, `clipWebhook` y la rama de efectivo de `createCounterOrder`. Un empleado no puede declarar pagado un pedido que nadie pagó.

El parámetro `from` implementa control de concurrencia optimista dentro de la transacción: si el estado real no coincide, la llamada falla con `failed-precondition`. Esto resuelve dos empleados actuando sobre el mismo pedido y hace la función idempotente ante doble tap.

`createEmployee` no genera contraseñas temporales que haya que transmitir por un canal inseguro; usa el flujo de establecimiento de contraseña de Firebase Auth.

### Auditoría

Subcolección `orders/{orderId}/events/{eventId}`:

```ts
interface OrderEvent {
  at: Timestamp;
  by: string;        // uid
  byName: string;    // nombre al momento del evento
  from: OrderStatus;
  to: OrderStatus;
  reason?: string;   // obligatorio en cancelaciones
}
```

Se elige subcolección sobre un log global porque queda co-localizada con el pedido, se elimina con él y no requiere índices adicionales.

## 6. Agregados del dashboard

Documento por día: `stats/daily-{YYYY-MM-DD}`, mantenido por un trigger `onDocumentWritten('orders/{orderId}')`.

```ts
interface DailyStats {
  date: string;              // YYYY-MM-DD en America/Mexico_City
  totalOrders: number;
  totalRevenue: number;
  byStatus: Record<OrderStatus, number>;
  byPaymentMethod: Record<PaymentMethod, number>;
  updatedAt: Timestamp;
}
```

`paymentMethod` es opcional en el modelo actual: los pedidos anteriores a su introducción no lo llevan. El trigger los contabiliza como `'stripe'`, que es la interpretación que ya documenta `types/index.ts`.

**Idempotencia.** Los triggers de Firestore son *at-least-once*: un `FieldValue.increment` ingenuo cuenta doble al reintentarse. El trigger escribe un marcador `stats/daily-{fecha}/events/{eventId}` dentro de la misma transacción que el incremento; si el marcador ya existe, no aplica nada. O pasan los dos o ninguno.

**Reconciliación.** Una función programada nocturna recalcula el día desde cero y corrige cualquier deriva. Son números de dinero; la redundancia se justifica.

**Zona horaria.** El corte del día se ancla explícitamente a `America/Mexico_City`. El trigger corre en UTC, donde las 18:00 hora de México ya pertenecen al día siguiente; sin esto las ventas de la tarde se partirían entre dos días.

**Alternativa descartada:** recalcular el agregado del día en cada escritura. Es O(n) por pedido —en el pedido 500 del día se leen 500 documentos— y el costo crece de forma cuadrática sin aviso.

`useDashboardStats` pasa a leer 1 documento para "hoy" y 7 o 31 para semana y mes. No se añaden rollups mensuales: 31 lecturas no justifican otra capa de agregación.

## 7. Cliente

- `AuthContext` expone `isAdmin`, `isEmployee` e `isStaff` derivados de `user.role`.
- `RootGuard` gana la rama de empleado, que aterriza en `/(admin)/orders`. Sin ella el empleado no entra en ninguna rama y se queda flotando en la ruta en la que esté.
- Nuevo módulo `lib/adminNav.ts` con la declaración única de la navegación (ruta, etiqueta, icono, rol mínimo). `WebSidebar` y los `tabItems` de `(admin)/_layout` lo consumen. Elimina la duplicación que ya divergió.
- El empleado ve **Pedidos, Caja, Perfil**. La dueña ve además Dashboard, Stand, Menú y Pagos.
- Guard de ruta en `(admin)/_layout` que expulsa a quien no sea staff, más comprobación de rol al montar en las pantallas solo-dueña (`index`, `stand`, `menu-mgmt`, `payments`).
- Las pantallas de pedidos ocultan al empleado la pestaña de completados y las columnas de totales acumulados.

Filtrar la navegación **no es seguridad**: en web la URL se escribe a mano. Los guards son experiencia de usuario; la seguridad vive en las reglas. Quien burle un guard verá una pantalla que no puede llenar de datos.

## 8. Errores y casos límite

| Caso | Manejo |
|---|---|
| Claim aún no propagado tras crear al empleado | `AuthContext` escucha `users/{uid}` con `onSnapshot`; si el `role` del documento no coincide con el del token, fuerza `getIdToken(true)`. |
| Empleado dado de baja | `setUserRole` revoca los refresh tokens; la siguiente petición falla con `auth/user-token-expired` y el cliente cierra sesión. |
| Sin conexión en el stand | Las lecturas siguen desde la caché de Firestore y la cola permanece visible. Las mutaciones fallan con error visible y botón de reintentar; **no** se encolan para reenvío automático, porque reintentar a ciegas un avance de estado o un cobro es peor que fallar. |
| Dos empleados sobre el mismo pedido | Resuelto por el `from` esperado: uno gana, el otro recibe `failed-precondition`. |
| Doble tap en avanzar estado | Misma protección; la segunda llamada es no-op. |
| Pedido cancelado mientras se prepara | `cancelled` es terminal; cualquier avance posterior falla con `failed-precondition`. |
| Migración de usuarios existentes | Script de backfill que asigna el claim `role` a todos los usuarios antes de retirar el claim legado de las reglas. Los clientes no se ven afectados. |

## 9. Orden de despliegue

La secuencia importa: publicar las reglas nuevas antes de que los claims existan deja a la dueña sin acceso de escritura a Storage.

1. Desplegar `syncRoleClaim` escribiendo **ambos** claims (`role` y `admin`).
2. Correr el backfill sobre todos los usuarios existentes y verificar los claims resultantes.
3. Desplegar las callables nuevas y los triggers de stats.
4. Desplegar reglas de Firestore y Storage que aceptan claim nuevo **y** legado.
5. Desplegar el cliente.
6. Segundo despliegue de reglas retirando el claim legado, una vez verificado que ningún token en circulación depende de él.

Reversión: cada paso es independiente y las reglas de los pasos 4 y 6 se revierten publicando la versión anterior.

## 10. Criterios de aceptación

El objetivo no se da por terminado hasta que estas suites pasen y su salida quede registrada.

**Reglas** — `@firebase/rules-unit-testing` contra el emulador de Firestore, con un caso por celda de la matriz de la sección 3, en ambos sentidos (permitido y denegado). Casos adversarios obligatorios:

1. Empleado consulta `orders` con `status == 'completed'` → denegado.
2. Empleado escribe directo en `orders/{id}` → denegado.
3. Empleado lee `stats/daily-*` → denegado.
4. Empleado lee `config/*` → permitido (necesita el serial de Clip); empleado escribe `config/*` → denegado.
5. Empleado lee `orders/{id}/events/*` → denegado.
6. Cliente lee el pedido de otro usuario → denegado.
7. Usuario actualiza su propio documento cambiando `role` a `'admin'` → denegado.
8. Empleado consulta pedidos activos → permitido, y devuelve exactamente los activos.

**Callables** — contra el emulador de Functions:

9. Cada transición ilegal de la máquina de estados → rechazada.
10. `advanceOrderStatus` con `to: 'paid'` → rechazada para cualquier rol.
11. Dos llamadas concurrentes sobre el mismo pedido → exactamente una tiene éxito.
12. La misma llamada repetida → sin efecto doble.
13. `cancelOrder` sin motivo → rechazada.
14. `createEmployee` / `setUserRole` invocadas por un empleado → `permission-denied`.
15. `createCounterOrder` invocada por un cliente → `permission-denied`; por un empleado → éxito.

**Agregados:**

16. Generados N pedidos, el documento de stats coincide con un recálculo independiente.
17. El mismo evento disparado dos veces no cuenta doble.
18. Un pedido creado a las 19:00 hora de México cae en el día correcto, no en el siguiente.
19. La función de reconciliación corrige un documento de stats manipulado a mano.

**Contención de crecimiento y latencia** (derivados de la sección 12):

20. Política TTL activa sobre `expiresAt` en los marcadores de idempotencia (30 días) y en los eventos de auditoría (18 meses), verificada contra el proyecto.
21. `minInstances: 1` configurado en `advanceOrderStatus` y `createCounterOrder`, con la latencia del primer cobro del día medida y registrada.
22. Ninguna consulta de O1 requiere un índice que no exista ya en `firestore.indexes.json`.

**UI** — recorrido manual con las tres cuentas contra la lista de comprobaciones escrita antes de ejecutarla: navegación visible por rol, aterrizaje correcto tras login, acceso por URL directa a una pantalla solo-dueña, y comportamiento sin conexión.

## 11. Justificación de seguridad

Una afirmación de seguridad sin modelo de amenaza no es una afirmación, es una opinión. Este es el modelo.

### Adversarios dentro del modelo

**A1 — Empleado con credenciales válidas y consola del navegador abierta.** Es el adversario principal y el que motiva todo O1. Tiene un token legítimo, puede escribir cualquier consulta a Firestore, invocar cualquier callable con cualquier argumento y leer el bundle de JavaScript completo. Los guards de navegación no lo detienen y el spec no pretende que lo hagan.

*Control:* la regla de `orders` se evalúa por documento devuelto, así que ninguna consulta que construya le devuelve pedidos fuera de los cuatro estados activos. `allow write: if false` le quita toda escritura directa. `stats/*` le está negado por regla; `config/*` le concede lectura (necesita el serial de Clip para cobrar) pero no escritura. Los pedidos de mostrador que él mismo cobra llevan `userId: null` y `createdBy: <su uid>` — `createdBy` no participa en ninguna condición de lectura, así que procesar una venta no lo vuelve "dueño" de ella ante la regla. Las callables revalidan su rol contra Firestore, no contra el claim.

*Riesgo residual:* ve `subtotal` de los pedidos activos. Es inevitable —lo necesita para cobrar— y es información del momento, no acumulada. La frontera que se defiende es el histórico y los agregados, no el precio del café que está sirviendo.

**A2 — Cliente autenticado que intenta leer pedidos ajenos o ascenderse a admin.** Cuenta de auto-registro, trivial de obtener.

*Control:* la regla de `orders` solo le concede documentos con `resource.data.userId == request.auth.uid`. La regla de `users` prohíbe que `role` aparezca en `affectedKeys()` de una actualización propia. El rol solo cambia por callable admin-only, que corre con el Admin SDK y por tanto no pasa por las reglas.

*Riesgo residual:* ninguno identificado en esta superficie. Los criterios 6 y 7 de la sección 10 lo prueban en ambos sentidos.

**A3 — Ex-empleado con un token todavía vivo.** El caso que la arquitectura de claims introduce y que hay que mirar de frente: un claim vive en el token hasta una hora.

*Control:* `setUserRole` llama `revokeRefreshTokens`, y toda mutación pasa por callable que lee el rol autoritativo de Firestore en ese instante. Por eso **no puede actuar**: ni avanzar pedidos, ni cobrar, ni cancelar.

*Riesgo residual, explícito:* durante esa ventana **puede seguir leyendo** los pedidos activos, porque las lecturas sí se resuelven contra el claim. Es una decisión consciente: pagar esa ventana de lectura a cambio de eliminar una lectura facturada por evaluación de regla. Si algún día resulta inaceptable, el remedio conocido es mover la lectura de `orders` a callable, sacrificando el tiempo real.

**A4 — Tercero sin cuenta que invoca las Cloud Functions directamente.** Las URLs de las callables son deducibles y `clipWebhook` es un endpoint HTTP público.

*Control actual:* toda callable exige `request.auth` y aborta antes de tocar Firestore. `clipWebhook` nunca confía en su payload: re-consulta a Clip.

*Hueco declarado:* **App Check no está implementado.** Lo verifiqué: no hay rastro de `app-check` en el cliente ni en `package.json`. Sin él, cualquiera puede inundar de invocaciones las funciones. Fallan rápido y no filtran datos, pero cuestan invocaciones y pueden degradar el servicio. **Este spec no puede afirmar que esa superficie esté cerrada.** App Check está en `GO-LIVE.md` como pendiente y es candidato natural a un O5; lo dejo nombrado como riesgo aceptado a sabiendas, no resuelto por omisión.

### Fuera del modelo de amenaza

Dueña maliciosa, compromiso de la consola de Firebase, y acceso físico a un dispositivo con sesión abierta. Ninguno se defiende aquí, y decirlo es parte de la justificación.

### Por qué la frontera es estructural y no configurable

El argumento de fondo: **un dato solo se puede ocultar si no hace falta para calcular lo que sí se muestra.** Hoy las cifras de venta se derivan en el cliente de los mismos documentos que el empleado necesita leer para trabajar; mientras eso sea así, ninguna regla puede ocultárselas. El documento agregado de la sección 6 no es principalmente una optimización: es lo que hace que la frontera de seguridad sea *expresable*. Sin él, O1 no es implementable con reglas.

## 12. Justificación de escalabilidad

Modelo con **300 pedidos/día en pico, 3 empleados y 1 dueña**. Es una suposición explícita; si tu volumen real difiere mucho, las conclusiones cualitativas se mantienen pero los números hay que rehacerlos.

### Dashboard: el cambio de orden de magnitud

`useDashboardStats` con periodo mensual consulta hoy todos los pedidos pagados del mes: ~9,000 documentos por carga. Con la dueña abriendo el dashboard 20 veces al día son ~180,000 lecturas diarias. Después: 1 documento para "hoy", 31 para el mes, ~620 lecturas diarias. Tres órdenes de magnitud.

Seré honesto con la parte del dinero: a este volumen el costo en pesos es de centavos en cualquiera de los tramos de precio de Firestore. **El argumento no es el costo.** Es que hoy esos 9,000 documentos —con su arreglo `items` dentro— viajan por la red hasta el teléfono de la dueña en cada carga: del orden de 10–18 MB sobre datos móviles, con el `onSnapshot` manteniéndolo vivo. Eso es latencia y plan de datos, y crece linealmente con el negocio hasta volverse inusable mucho antes de volverse caro.

### Lecturas por evaluación de regla

Cada `get()` dentro de `firestore.rules` es una lectura facturada, y Firestore impone un tope duro de 10 accesos a documentos por petición de documento único y 20 por consulta. El `isAdmin()` actual gasta uno de esos accesos en cada evaluación. Resolver el rol por claim lo baja a cero y libera todo ese presupuesto para reglas futuras. Es el tipo de límite que no molesta hasta que una regla nueva lo cruza y rompe consultas en producción sin aviso.

### Índices

Verifiqué `firestore.indexes.json`: el índice `(status ASC, createdAt DESC)` ya existe y es exactamente el que usa la consulta de pedidos activos del empleado, con `where('status','in',[...]) + orderBy('createdAt','desc')`. **O1 no requiere ningún índice nuevo.** El `in` con cuatro estados se resuelve como cuatro consultas indexadas en paralelo, coste proporcional a los resultados, no a la colección.

### Listeners en tiempo real

Cuatro dispositivos con un `onSnapshot` sobre pedidos activos. Los activos son decenas, no miles, porque los pedidos salen del conjunto al completarse. El costo del listener es proporcional al conjunto vivo, no al histórico: esta consulta no se degrada con la antigüedad del negocio. Es la propiedad que hay que preservar y por eso el filtro por estado no es negociable.

### Crecimiento sin límite: dos fugas que hay que tapar

Encontradas al escribir esta sección, ambas ausentes del diseño original:

1. **Marcadores de idempotencia.** Un documento por evento de trigger, ~1,200 al día, ~438,000 al año, que no se lee nunca después de su escritura. Necesitan una política **TTL de Firestore sobre un campo `expiresAt` a 30 días** — muy por encima de cualquier ventana de reintento, que se mide en minutos.
2. **Eventos de auditoría.** ~4 por pedido, sin límite superior. Viven en subcolección, así que no pesan sobre ninguna consulta de pedidos, pero el almacenamiento sí crece. Retención propuesta: **18 meses**, también por TTL.

### Arranques en frío

`advanceOrderStatus` y `createCounterOrder` están en el camino crítico de un cliente esperando en el mostrador. Un arranque en frío de una función de segunda generación con el SDK de Firebase ronda 1–3 segundos, que en una fila es perceptible y en un cobro es peor. Propongo `minInstances: 1` en esas dos, y dejar el resto a cero. Tiene un costo mensual fijo pequeño y es el único gasto deliberado que introduce O1.

## 13. Fuera de alcance

- Pagos delegados con onboarding OAuth (O2).
- Responsive del panel web (O3). La navegación se refactoriza aquí, pero sin cambiar breakpoints ni layout.
- Clip end-to-end (O4).
- Turnos como entidad, asignación de pedidos por estación y PIN en dispositivo compartido: descartados explícitamente en el brainstorming.
