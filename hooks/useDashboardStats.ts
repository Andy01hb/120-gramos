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
