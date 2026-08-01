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
