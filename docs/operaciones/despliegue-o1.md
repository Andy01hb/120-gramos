# Despliegue de O1 — identidad y RLS

Seis pasos contra el proyecto real `gramos-app`. Cada uno se verifica antes de
pasar al siguiente. Ningún paso se salta ni se reordena: el orden es la parte
que hace seguro el despliegue, no un detalle de conveniencia.

## Por qué el orden no es negociable

`storage.rules` autoriza hoy por el claim legado `admin == true`. La versión
nueva de las reglas (Firestore y Storage) exige el claim `role`. Si las reglas
se publican **antes** de que exista el claim `role` en el token de la dueña,
ella pierde de inmediato la escritura en Storage —no puede subir imágenes al
menú— porque su token vigente no lleva ese claim y nadie se lo ha puesto
todavía. Por eso:

1. Primero se despliega la función que **propaga** el claim (`syncRoleClaim`),
   que escribe `role` y `admin` a la vez mientras dura la migración.
2. Después el **backfill** asigna `role` a todas las cuentas que ya existen
   (la función solo reacciona a escrituras nuevas en `users/{uid}`, no revisa
   el pasado).
3. Solo entonces las **reglas** pueden exigir `role` sin dejar a nadie fuera,
   y aun así aceptan el claim legado como red de seguridad durante la
   transición.
4. El claim legado se retira en un **segundo despliegue de reglas**, separado
   por al menos 24 horas, para darle tiempo a que caduquen los tokens que
   circulaban antes del backfill (un ID token vive hasta una hora, pero no
   hay garantía de que todos los clientes lo refresquen de inmediato).

Invertir el orden —reglas antes que claims, o retirar el claim legado antes de
que el backfill haya corrido sobre todos— dejaría cuentas legítimas sin acceso
de escritura. No es un riesgo teórico: es exactamente el escenario que este
documento existe para evitar.

---

## 1. Función de propagación de claims

    npm --prefix functions run build
    firebase deploy --only functions:syncRoleClaim

**Verificar:** cambiar el campo `role` de un usuario de prueba en la consola
de Firestore (`users/{uid}`) y confirmar en `firebase functions:log
--only syncRoleClaim` que la ejecución terminó sin error y con el mensaje
`syncRoleClaim: actualizado`. Confirmar además, con el Admin SDK o
`firebase auth:export`, que ese usuario ahora tiene `customClaims.role` igual
al valor escrito.

**Revertir:** `firebase deploy --only functions:syncRoleClaim` con el commit
anterior de `functions/src/syncRoleClaim.ts` (o `firebase functions:delete
syncRoleClaim` si la función es completamente nueva y se prefiere quitarla).
Como este paso solo añade una función y no toca reglas ni claims existentes,
revertirlo no tiene efecto sobre usuarios ya migrados: simplemente deja de
propagar cambios futuros.

## 2. Backfill de claims

    npx tsx scripts/backfillRoleClaims.ts --dry-run   # revisar la lista, no escribe nada
    npx tsx scripts/backfillRoleClaims.ts

Requiere `GOOGLE_APPLICATION_CREDENTIALS` apuntando a una cuenta de servicio
con permisos sobre `gramos-app` (ver cabecera del script). El script es
idempotente: correrlo dos veces no duplica trabajo, solo actualiza a quien
todavía no coincida.

**Verificar:** la dueña debe quedar con `role: 'admin'` y `admin: true`.

    firebase auth:export /tmp/users.json --format=json
    grep -c '"role":"admin"' /tmp/users.json

El conteo debe coincidir con el número de cuentas que en Firestore tienen
`users/{uid}.role == 'admin'`. Repetir el mismo `grep` con `"role":"employee"`
para los empleados activos.

**Revertir:** no hay una operación inversa automática — el script solo añade
claims, no borra cuentas ni datos de Firestore. Si un claim quedó mal escrito
para un usuario puntual, se corrige con
`firebase auth:import` o llamando `admin.auth().setCustomUserClaims(uid, …)`
manualmente para ese uid. No se revierte "el backfill" como bloque: se corrige
usuario por usuario si hace falta.

## 3. Callables y triggers

    firebase deploy --only functions

**Verificar:** `firebase functions:list` debe mostrar `advanceOrderStatus`,
`cancelOrder`, `createEmployee`, `setUserRole`, `aggregateOrderStats` y
`reconcileDailyStats`, además de las funciones que ya existían
(`createPaymentIntent`, `stripeWebhook`, `notifyOrderReady`,
`createCounterOrder`, `clipWebhook`, `syncRoleClaim`). Confirmar en la columna
de configuración que `advanceOrderStatus` y `createCounterOrder` tienen
`minInstances: 1` (ya está fijado en el código, ver
`functions/src/advanceOrderStatus.ts` y `functions/src/createCounterOrder.ts`;
este paso solo lo pone en producción).

**Revertir:** `firebase deploy --only functions` desde el commit anterior.
Como en este punto las reglas todavía no exigen las callables nuevas (siguen
en el paso 4), revertir este despliegue no dejaría a nadie sin acceso: el
cliente en producción todavía no las está llamando porque el paso 5 (cliente)
va después.

## 4. Reglas (aceptando claim nuevo y legado)

    firebase deploy --only firestore:rules,storage

Estas reglas resuelven `isAdmin()` como
`role() == 'admin' || request.auth.token.admin == true` — aceptan ambas
fuentes a propósito, porque en este momento pueden coexistir cuentas cuyo
token todavía no se refrescó tras el backfill del paso 2.

**Verificar desde la app en producción:** la dueña sigue pudiendo subir una
imagen al menú (ejercita Storage) y ver el dashboard (ejercita Firestore
`stats/*`). Si cualquiera de las dos falla, el despliegue de este paso se
revierte de inmediato, antes de continuar.

**Revertir:** publicar la versión anterior de `firestore.rules` y
`storage.rules` con `firebase deploy --only firestore:rules,storage` apuntando
al commit previo. Firebase conserva el historial de reglas desplegadas
también desde la consola (Firestore → Reglas → pestaña Historial), que
permite restaurar una versión anterior sin pasar por git si hace falta
velocidad.

## 5. Cliente

    npx expo export -p web    # Vercel lo construye solo al hacer push a la rama de producción

**Verificar:** el recorrido manual completo de la lista de comprobación de
más abajo («Recorrido manual — Step 4»), contra la app ya desplegada.

**Revertir:** revertir el commit/push que disparó el build de Vercel, o usar
"Redeploy" sobre el despliegue anterior desde el panel de Vercel. El cliente
no escribe estado que dependa de su propia versión, así que un rollback aquí
es seguro en cualquier momento.

## 6. Retirar el claim legado

Solo después de **24 horas** con el paso 4 estable, para que ningún token en
circulación siga dependiendo de `admin`. Antes de este paso, confirmar con
`firebase auth:export` que ninguna cuenta activa carece del claim `role`.

En `firestore.rules` y `storage.rules`, dejar `isAdmin()` como:

    request.auth.token.role == 'admin'

En `functions/src/syncRoleClaim.ts`, dejar de escribir el claim `admin`.
Redesplegar reglas y funciones:

    npm --prefix functions run build
    firebase deploy --only functions:syncRoleClaim
    firebase deploy --only firestore:rules,storage

Y correr `npx vitest run tests/rules/` con el caso «el claim legado sigue
funcionando durante la migración» (en `tests/rules/storage.test.ts`) ya
eliminado de la suite — ese test deja de tener sentido una vez que las reglas
dejan de aceptar `admin`, y dejarlo en pie con las reglas nuevas haría que
falle a propósito, sin decir por qué.

**Verificar:** repetir el recorrido de la dueña (subir imagen, ver dashboard)
y confirmar que un empleado con un token viejo forzado a refrescar (`getIdToken(true)`)
ya no lleva el claim `admin` y sigue funcionando solo por `role`.

**Revertir:** publicar de nuevo la versión de reglas y de `syncRoleClaim.ts`
del paso 4 (la que acepta ambos claims), y esperar otras 24 horas antes de
reintentar el retiro. Revertir este paso es barato porque no borra el claim
`role` de nadie, solo vuelve a escribir `admin` también.

---

## Políticas TTL

Ver `docs/operaciones/ttl-firestore.md`. Se aplican después del paso 3 (una
vez que `aggregateOrderStats` y las callables auditadas ya están escribiendo
`expiresAt` en los marcadores de idempotencia y en los eventos de auditoría).
Documentadas, no aplicadas — requieren `gcloud` con credenciales sobre el
proyecto real y no se ejecutan desde una tarea de implementación de código.
Un humano con acceso corre los dos comandos de ese documento y pega ahí la
salida de verificación.

---

## Recorrido manual — Step 4 del brief de la Tarea 15

**Estado: NO ejecutado.** Ninguna tarea del plan de O1 logró montar la app con
sesión real contra los emuladores: el cliente lee sus credenciales de Firebase
desde `.env` apuntando al proyecto real (`gramos-app`), no hay una variante de
configuración que la apunte a los emuladores en este repo, y no hay
credenciales de administrador disponibles en este entorno para operar el
proyecto real de forma seria. Simular las pantallas sin ejecutarlas
produciría una descripción inventada, que es exactamente lo que este
documento no debe contener.

Lo que sigue es la lista de comprobación que un humano con la app corriendo
(contra emuladores o, si no queda alternativa, contra un proyecto de prueba
real) debe ejecutar y marcar antes de dar por cerrado el criterio de UI de la
sección 10 del spec. Incluye el ítem pendiente de tareas anteriores: verificar
en vivo la ruta `employees` y la ausencia del `console.warn` de expo-router
(hoy solo verificado indirectamente, por la presencia de la ruta en el objeto
de rutas del build).

- [ ] La dueña entra y aterriza en el Dashboard, con las siete entradas de
      navegación.
- [ ] El empleado entra y aterriza en Pedidos, viendo solo Pedidos, Caja y
      Perfil.
- [ ] El empleado abre `/(admin)/index` escribiendo la URL: ve «Sin acceso»,
      no cifras.
- [ ] El empleado abre `/(admin)/employees` por URL: ve «Sin acceso».
- [ ] La dueña abre `/(admin)/employees` (menú «Empleados» o URL directa): la
      pantalla carga sin el `console.warn` de expo-router en la consola del
      navegador, y la lista de empleados se ve correctamente. *(Pendiente
      arrastrado de tareas anteriores — solo verificado hasta ahora de forma
      indirecta.)*
- [ ] El empleado avanza un pedido de `paid` a `preparing` y se refleja en
      tiempo real.
- [ ] El empleado cancela un pedido: sin motivo se rechaza; con motivo
      funciona.
- [ ] El empleado cobra en efectivo desde Caja y el pedido aparece en la
      cola.
- [ ] La dueña ve la pestaña «Completados»; el empleado no la tiene.
- [ ] La dueña da de alta un empleado y llega el correo (visible en la UI del
      emulador de Auth o en la bandeja real si se corre contra un proyecto de
      prueba).
- [ ] La dueña le quita el acceso: el empleado deja de poder actuar.
- [ ] Con el WiFi apagado, la cola sigue en pantalla y avanzar un pedido
      muestra el mensaje de sin conexión.
- [ ] Un cliente inicia sesión y sigue viendo solo su propia área, sin
      cambios.

Motivo documentado, no maquillado: revisar esta lista requiere una sesión de
navegador con las tres cuentas y una app apuntando a un backend controlado.
Ese entorno no existe en este repo ni en esta tarea de implementación de
código; construirlo (variante de `.env` para emuladores, seed de las tres
cuentas, credenciales de servicio) es trabajo de infraestructura de pruebas
que ninguna de las 15 tareas de este plan tenía asignado como entregable.

---

## Los 22 criterios de aceptación (sección 10 del spec)

Evidencia corrida el 2026-07-31 contra el commit `453f369` de esta rama.
Suites completas: `npx vitest run tests/unit/` (58 tests) y
`npx firebase emulators:exec --only auth,firestore,functions,storage --project
gramos-app-test "npx vitest run tests/rules/ tests/functions/"` (102 tests:
52 en `tests/rules/` —de los cuales 9 provienen de un doble bucle en
`storage.test.ts` que genera un caso nombrado por cada combinación de ruta
solo-admin y actor sin permiso— y 50 en `tests/functions/`; el total de 102
coincide exactamente con la salida de Vitest).

### Reglas (1–8)

| # | Criterio | Evidencia puntual |
|---|---|---|
| 1 | Empleado consulta `orders` con `status == 'completed'` → denegado | `tests/rules/orders.test.ts`: `'NO puede consultar los completados'`, `'NO lee un pedido completado ni uno cancelado'`, `'NO puede colar completados ampliando el filtro \`in\`'` |
| 2 | Empleado escribe directo en `orders/{id}` → denegado | `tests/rules/orders.test.ts`: `'el empleado no puede actualizar un pedido'`, `'nadie puede alterar el subtotal'`, `'nadie puede borrar un pedido'` |
| 3 | Empleado lee `stats/daily-*` → denegado | `tests/rules/stats-users-config.test.ts`: `'el empleado NO lee el agregado diario'`, `'el empleado NO lee los marcadores de idempotencia'` |
| 4 | Empleado lee `config/*` → denegado | `tests/rules/stats-users-config.test.ts`: `'el empleado NO lee config: ahí vive el serial de Clip y el estado de Stripe'` |
| 5 | Empleado lee `orders/{id}/events/*` → denegado | `tests/rules/orders.test.ts`: `'el empleado NO lee los eventos de auditoría'` |
| 6 | Cliente lee el pedido de otro usuario → denegado | `tests/rules/orders.test.ts`: `'NO lee el pedido de otro cliente'`, `'NO puede consultar por el userId de otro'` |
| 7 | Usuario actualiza su propio documento cambiando `role` a `'admin'` → denegado | `tests/rules/stats-users-config.test.ts`: `'un cliente NO puede ascenderse a admin'`, `'un empleado NO puede ascenderse a admin'`, `'nadie puede autocrearse como empleado'` |
| 8 | Empleado consulta pedidos activos → permitido, exactamente los activos | `tests/rules/orders.test.ts`: `'lee un pedido activo'`, `'consulta los pedidos activos con el filtro de la app'` |

### Callables (9–15)

| # | Criterio | Evidencia puntual |
|---|---|---|
| 9 | Cada transición ilegal de la máquina de estados → rechazada | `tests/functions/advanceOrderStatus.test.ts`: `'rechaza saltarse estados'`, `'rechaza avanzar desde un estado terminal'` |
| 10 | `advanceOrderStatus` con `to: 'paid'` → rechazada para cualquier rol | `tests/functions/advanceOrderStatus.test.ts`: `'NUNCA permite poner paid desde el cliente, ni siendo la dueña'` |
| 11 | Dos llamadas concurrentes sobre el mismo pedido → exactamente una tiene éxito | `tests/functions/advanceOrderStatus.test.ts`: `'con dos llamadas concurrentes distintas, exactamente una gana'` |
| 12 | La misma llamada repetida → sin efecto doble | `tests/functions/advanceOrderStatus.test.ts`: `'es idempotente: repetir la misma llamada no aplica el cambio dos veces'`; `tests/functions/cancelOrder.test.ts`: `'cancelar dos veces es idempotente'` |
| 13 | `cancelOrder` sin motivo → rechazada | `tests/functions/cancelOrder.test.ts`: `'exige un motivo'` |
| 14 | `createEmployee` / `setUserRole` invocadas por un empleado → `permission-denied` | `tests/functions/manageUsers.test.ts`: `'un empleado NO puede crear empleados'`, `'un empleado NO puede ascenderse a sí mismo'` |
| 15 | `createCounterOrder` invocada por un cliente → `permission-denied`; por un empleado → éxito | `tests/functions/createCounterOrder.test.ts`: `'un empleado sí puede cobrar en efectivo'`, `'un cliente NO puede cobrar en caja'` |

### Agregados (16–19)

| # | Criterio | Evidencia puntual |
|---|---|---|
| 16 | Generados N pedidos, el documento de stats coincide con un recálculo independiente | `tests/functions/reconcileDailyStats.test.ts`: `'el documento que dejó el trigger incremental coincide con un recálculo independiente'` — siembra pedidos, deja asentar el trigger `aggregateOrderStats`, lee el documento `stats/daily-*` que ese camino produjo, y lo compara contra `recomputeDay()` sobre los mismos pedidos: son los dos caminos de conteo, comparados entre sí |
| 17 | El mismo evento disparado dos veces no cuenta doble | `tests/functions/aggregateOrderStats.test.ts`: `'es idempotente: el mismo evento aplicado dos veces no cuenta doble'` |
| 18 | Un pedido creado a las 19:00 hora de México cae en el día correcto | `tests/functions/aggregateOrderStats.test.ts`: `'un pedido de las 19:00 de México cae en su día, no en el siguiente por UTC'`; unidad de cálculo cubierta también en `tests/unit/mexicoDate.test.ts` |
| 19 | La función de reconciliación corrige un documento de stats manipulado a mano | `tests/functions/reconcileDailyStats.test.ts`: `'corrige un agregado manipulado a mano'` |

### Contención de crecimiento y latencia (20–22)

| # | Criterio | Evidencia | Estado |
|---|---|---|---|
| 20 | Política TTL activa sobre `expiresAt` en marcadores (30 días) y eventos de auditoría (18 meses), verificada contra el proyecto | Los marcadores escriben `expiresAt` con valor futuro: `tests/functions/aggregateOrderStats.test.ts`: `'los marcadores llevan expiresAt para que el TTL los recoja'`. La activación de la política TTL en sí (`gcloud firestore fields ttls update`) está documentada en `docs/operaciones/ttl-firestore.md` pero **no ejecutada** | **Pendiente por diseño — exige producción.** El emulador no aplica TTL; solo un humano con `gcloud` y credenciales sobre `gramos-app` puede activarla y confirmar `ttlConfig.state: ACTIVE` |
| 21 | `minInstances: 1` configurado en `advanceOrderStatus` y `createCounterOrder`, con la latencia del primer cobro del día medida y registrada | La configuración en código está hecha y verificable por lectura directa: `functions/src/advanceOrderStatus.ts` línea 21 (`onCall({ minInstances: 1 }, …)`) y `functions/src/createCounterOrder.ts` línea 25 (`onCall({ secrets: [clipAuthToken], minInstances: 1 }, …)`) | **Parcial.** El código está listo; falta el despliegue a producción y la medición real de la latencia del primer cobro, que **no puede simularse** sin el proyecto real desplegado |
| 22 | Ninguna consulta de O1 requiere un índice que no exista ya en `firestore.indexes.json` | `git diff main...HEAD -- firestore.indexes.json` no produce salida: el archivo no cambió desde el inicio de O1 (verificado en esta tarea) | **Cubierto** |

### Resumen

- **19 de 22** criterios quedan demostrados con evidencia automatizada señalable
  (tests concretos o diff de git), ejecutada y registrada en esta tarea.
- **1 de 22** (criterio 21) queda parcialmente cubierto: el código ya trae
  `minInstances: 1`, pero la medición de latencia exige el despliegue real.
- **1 de 22** (criterio 20) queda pendiente por diseño: activar TTL requiere
  `gcloud` contra el proyecto real, fuera del alcance de una tarea de
  implementación de código.
- El criterio de UI (recorrido manual) no forma parte de la numeración 1–22
  pero está descrito en la sección de este documento; **no se ejecutó**, ver
  arriba el motivo.
