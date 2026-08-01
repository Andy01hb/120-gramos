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
