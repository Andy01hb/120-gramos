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
