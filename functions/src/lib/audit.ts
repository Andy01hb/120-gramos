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
