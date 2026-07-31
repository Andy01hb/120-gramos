import { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, TextInput, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../../lib/firebase';
import { advanceOrder, cancelOrder, describeOrderError } from '../../../lib/orderActions';
import { Toast } from '../../../components/ui/Toast';
import { Colors } from '../../../constants/colors';
import type { Order, OrderStatus } from '../../../types';

type ToastState = { message: string; type: 'error' | 'success' | 'info' } | null;

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  paid: 'preparing',
  preparing: 'ready',
  ready: 'completed',
};

const NEXT_LABEL: Partial<Record<OrderStatus, string>> = {
  paid: 'Iniciar preparación',
  preparing: 'Marcar como listo',
  ready: 'Marcar como entregado',
};

const STATUS_COLOR: Record<OrderStatus, string> = {
  pending_payment: Colors.textSecondary,
  paid: Colors.primary,
  preparing: '#FF9800',
  ready: Colors.success,
  completed: Colors.textSecondary,
  cancelled: Colors.error,
};

// Older orders without paymentMethod are app/web (Stripe).
function payBadge(order: Order): { label: string; color: string } {
  switch (order.paymentMethod) {
    case 'clip': return { label: '💳 Pago en caja (Clip)', color: '#5B8DEF' };
    case 'cash': return { label: '💵 Pago en efectivo', color: Colors.success };
    default:     return { label: '📱 Pago en la app', color: Colors.primary };
  }
}

export default function AdminOrderDetailScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const router = useRouter();
  const [order, setOrder] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [toast, setToast] = useState<ToastState>(null);

  useEffect(() => {
    if (!id) return;
    return onSnapshot(doc(db, 'orders', id), snap => {
      if (snap.exists()) setOrder({ id: snap.id, ...snap.data() } as Order);
    });
  }, [id]);

  function showToast(message: string, type: 'error' | 'success' | 'info' = 'info') {
    setToast({ message, type });
    setTimeout(() => setToast(null), 2500);
  }

  async function handleAdvance() {
    if (!order || busy) return;
    const next = NEXT_STATUS[order.status];
    if (!next) return;
    setBusy(true);
    try {
      const { alreadyApplied } = await advanceOrder(order.id, order.status, next);
      if (alreadyApplied) showToast('Este pedido ya estaba en ese estado.', 'info');
      if (next === 'completed') router.back();
    } catch (err) {
      showToast(describeOrderError(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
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
      router.back();
    } catch (err) {
      showToast(describeOrderError(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!order) return null;
  const actionLabel = NEXT_LABEL[order.status];
  const canCancel = ['paid', 'preparing'].includes(order.status);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <Text style={styles.title}>#{order.id.slice(-4).toUpperCase()}</Text>
          <View style={[styles.statusPill, { backgroundColor: STATUS_COLOR[order.status] + '22' }]}>
            <Text style={[styles.statusText, { color: STATUS_COLOR[order.status] }]}>{order.status.toUpperCase()}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Cliente</Text>
          <Text style={styles.clientName}>{order.userName}</Text>
          <View style={[styles.payPill, { borderColor: payBadge(order).color }]}>
            <Text style={[styles.payPillText, { color: payBadge(order).color }]}>{payBadge(order).label}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Productos</Text>
          {order.items.map((item, i) => (
            <View key={item.productId ?? i} style={styles.itemRow}>
              <View style={styles.itemInfo}>
                <Text style={styles.itemName}>{item.quantity}× {item.name}</Text>
                {item.selections?.map(s => (
                  <Text key={s.optionId} style={styles.itemSub}>{s.question}: {s.answer}{s.extraPrice > 0 ? ` +$${s.extraPrice}` : ''}</Text>
                ))}
              </View>
              <Text style={styles.itemPrice}>${item.unitPrice * item.quantity}</Text>
            </View>
          ))}
          <View style={styles.divider} />
          <View style={styles.itemRow}>
            <Text style={styles.totalLabel}>Total cobrado</Text>
            <Text style={styles.totalValue}>${order.subtotal} MXN</Text>
          </View>
        </View>

        {order.notes && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Notas del cliente</Text>
            <Text style={styles.notes}>{order.notes}</Text>
          </View>
        )}

        {actionLabel && (
          <TouchableOpacity
            style={[styles.actionBtn, order.status === 'preparing' && styles.actionReady]}
            onPress={handleAdvance}
            disabled={busy}
          >
            <Text style={styles.actionText}>{busy ? 'Actualizando...' : actionLabel}</Text>
          </TouchableOpacity>
        )}

        {canCancel && (
          <View style={styles.cancelCard}>
            <Text style={styles.cardTitle}>Cancelar pedido</Text>
            <TextInput
              style={styles.reasonInput}
              placeholder="Motivo de la cancelación"
              placeholderTextColor={Colors.textSecondary}
              value={cancelReason}
              onChangeText={setCancelReason}
              editable={!busy}
              multiline
            />
            <TouchableOpacity
              style={[styles.cancelBtn, busy && styles.cancelBtnDisabled]}
              onPress={handleCancel}
              disabled={busy}
            >
              <Text style={styles.cancelText}>{busy ? 'Cancelando...' : 'Cancelar pedido'}</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      <Toast message={toast?.message ?? ''} visible={!!toast} type={toast?.type ?? 'info'} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  scroll: { padding: 16, gap: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 28, fontWeight: '900', color: Colors.primary },
  statusPill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 20 },
  statusText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.5 },
  card: { backgroundColor: Colors.surface, borderRadius: 14, padding: 14, gap: 10 },
  cardTitle: { fontSize: 11, fontWeight: '800', color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 },
  clientName: { fontSize: 18, fontWeight: '700', color: Colors.text },
  payPill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1 },
  payPillText: { fontSize: 12, fontWeight: '800', letterSpacing: 0.2 },
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  itemInfo: { flex: 1, gap: 2 },
  itemName: { fontSize: 14, fontWeight: '700', color: Colors.text },
  itemSub: { fontSize: 12, color: Colors.textSecondary },
  itemPrice: { fontSize: 14, fontWeight: '700', color: Colors.text },
  divider: { height: 1, backgroundColor: Colors.border },
  totalLabel: { fontSize: 15, fontWeight: '700', color: Colors.text },
  totalValue: { fontSize: 20, fontWeight: '900', color: Colors.primary },
  notes: { fontSize: 14, color: Colors.text, fontStyle: 'italic' },
  actionBtn: { backgroundColor: Colors.primary, borderRadius: 14, padding: 16, alignItems: 'center' },
  actionReady: { backgroundColor: Colors.success },
  actionText: { fontSize: 16, fontWeight: '900', color: '#000' },
  cancelCard: { backgroundColor: Colors.surface, borderRadius: 14, padding: 14, gap: 10, borderWidth: 1.5, borderColor: Colors.error },
  reasonInput: {
    borderWidth: 1, borderColor: Colors.border, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 10, color: Colors.text, fontSize: 14, minHeight: 44,
  },
  cancelBtn: { borderRadius: 14, padding: 14, alignItems: 'center', borderWidth: 1.5, borderColor: Colors.error },
  cancelBtnDisabled: { opacity: 0.5 },
  cancelText: { fontSize: 15, fontWeight: '700', color: Colors.error },
});
