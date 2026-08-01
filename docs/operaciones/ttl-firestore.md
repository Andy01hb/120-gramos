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

## Estado

**Documentadas, no aplicadas.** Los dos comandos de `gcloud` de arriba tocan
el proyecto real de producción (`gramos-app`) y requieren credenciales con
permisos sobre él; no se ejecutaron desde esta tarea de implementación de
código. Un humano con acceso al proyecto debe correrlos y pegar aquí (o en el
registro de la tarea) la salida de `gcloud firestore fields list` una vez que
el estado pase a `ACTIVE`, para dejar cerrado el criterio 20 del spec.

## Nota

El emulador de Firestore NO aplica TTL. Que un documento siga ahí en pruebas
locales es lo esperado; lo que se verifica en local es que `expiresAt` se
escriba con un valor futuro (ver `tests/functions/aggregateOrderStats.test.ts`).
