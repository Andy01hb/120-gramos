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
