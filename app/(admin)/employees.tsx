import { useEffect, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet, Platform,
} from 'react-native';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  createEmployeeAccount, sendEmployeeSetupEmail, revokeEmployeeAccess,
  describeCreateAccountError, describeSetupEmailFailed, describeRevokeError,
} from '../../lib/employeeActions';
import { RoleGuard } from '../../components/admin/RoleGuard';
import { Toast } from '../../components/ui/Toast';
import { Colors } from '../../constants/colors';
import type { AppUser } from '../../types';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function EmployeesScreen() {
  const [employees, setEmployees] = useState<AppUser[]>([]);
  const [listError, setListError] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'users'), where('role', '==', 'employee'));
    return onSnapshot(q, (snap) => {
      setListError(false);
      setEmployees(snap.docs.map(d => ({ uid: d.id, ...d.data() } as AppUser)));
    }, () => {
      // Deja la pantalla utilizable: el alta y el formulario siguen
      // funcionando aunque la lista no se pueda leer.
      setListError(true);
    });
  }, []);

  const notify = (msg: string, type: 'success' | 'error') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const handleCreate = async () => {
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName) return notify('Escribe el nombre del empleado.', 'error');
    if (!EMAIL_RE.test(cleanEmail)) return notify('El correo no es válido.', 'error');

    setBusy(true);

    // Fase 1: el alta en sí. Si falla aquí, la cuenta NO existe y el mensaje
    // de error de esta fase es correcto tal cual.
    try {
      await createEmployeeAccount(cleanName, cleanEmail);
    } catch (err) {
      notify(describeCreateAccountError(err), 'error');
      setBusy(false);
      return;
    }

    // La cuenta ya existe: el alta se completó. Limpiamos el formulario
    // aunque el correo (fase 2) todavía pueda fallar — dejarlo lleno
    // invitaría a reintentar el alta y chocar con un already-exists.
    setName(''); setEmail('');

    // Fase 2: el correo de contraseña. El Admin SDK solo puede GENERAR un
    // enlace, no enviarlo; dispararlo desde el cliente evita montar un
    // proveedor de correo y, sobre todo, evita mandar una contraseña
    // temporal por WhatsApp. Si esta fase falla, la cuenta sigue existiendo:
    // el mensaje no puede sonar a que el alta falló.
    try {
      await sendEmployeeSetupEmail(cleanEmail);
      notify(`Listo. ${cleanName} recibirá un correo para crear su contraseña.`, 'success');
    } catch {
      notify(describeSetupEmailFailed(cleanName), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async (targetEmail: string, employeeName: string) => {
    setBusy(true);
    try {
      await sendEmployeeSetupEmail(targetEmail);
      notify(`Se reenvió el correo a ${employeeName}.`, 'success');
    } catch {
      notify('No se pudo reenviar el correo. Inténtalo de nuevo.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (uid: string, employeeName: string) => {
    setBusy(true);
    try {
      await revokeEmployeeAccess(uid);
      notify(`${employeeName} ya no tiene acceso al panel.`, 'success');
    } catch (err) {
      notify(describeRevokeError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.title}>Empleados</Text>
        <Text style={styles.subtitle}>
          Un empleado ve los pedidos activos y puede cobrar en caja. No ve ventas,
          historial, menú ni configuración.
        </Text>

        <View style={styles.form}>
          <TextInput
            style={styles.input} placeholder="Nombre" placeholderTextColor={Colors.textSecondary}
            value={name} onChangeText={setName} editable={!busy} maxLength={60}
          />
          <TextInput
            style={styles.input} placeholder="Correo" placeholderTextColor={Colors.textSecondary}
            value={email} onChangeText={setEmail} editable={!busy}
            autoCapitalize="none" keyboardType="email-address"
          />
          <TouchableOpacity
            style={[styles.primaryBtn, busy && styles.disabled]}
            onPress={handleCreate} disabled={busy}
          >
            <Text style={styles.primaryBtnText}>{busy ? 'Creando…' : 'Dar de alta'}</Text>
          </TouchableOpacity>
        </View>

        {listError && (
          <Text style={styles.errorNotice}>
            No se pudo cargar la lista de empleados. El alta de arriba sigue funcionando.
          </Text>
        )}

        <FlatList
          data={employees}
          keyExtractor={item => item.uid}
          ListEmptyComponent={
            listError ? null : <Text style={styles.empty}>Todavía no hay empleados.</Text>
          }
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowName}>{item.name}</Text>
                <Text style={styles.rowEmail}>{item.email}</Text>
              </View>
              <TouchableOpacity
                style={[styles.resendBtn, busy && styles.disabled]}
                onPress={() => handleResend(item.email, item.name)} disabled={busy}
              >
                <Text style={styles.resendText}>Reenviar correo</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.revokeBtn, busy && styles.disabled]}
                onPress={() => handleRevoke(item.uid, item.name)} disabled={busy}
              >
                <Text style={styles.revokeText}>Quitar acceso</Text>
              </TouchableOpacity>
            </View>
          )}
        />
      </View>

      <Toast message={toast?.msg ?? ''} visible={!!toast} type={toast?.type ?? 'success'} />
    </View>
  );
}

export default function Screen() {
  return (
    <RoleGuard requiredRole="admin">
      <EmployeesScreen />
    </RoleGuard>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: {
    flex: 1, padding: 16, gap: 12,
    ...(Platform.OS === 'web' ? { maxWidth: 640, width: '100%', alignSelf: 'center' as const } : {}),
  },
  title: { fontSize: 22, fontWeight: '900', color: Colors.text },
  subtitle: { fontSize: 13, color: Colors.textSecondary, lineHeight: 18 },
  form: { gap: 8, paddingVertical: 12 },
  input: {
    backgroundColor: '#1a1a1a', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12,
    color: Colors.text, fontSize: 15, borderWidth: 1, borderColor: Colors.border,
  },
  primaryBtn: {
    backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 14, alignItems: 'center',
  },
  primaryBtnText: { color: '#0a0a0a', fontWeight: '800', fontSize: 15 },
  disabled: { opacity: 0.5 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14,
    borderBottomWidth: 1, borderBottomColor: Colors.border,
  },
  rowName: { fontSize: 15, fontWeight: '700', color: Colors.text },
  rowEmail: { fontSize: 12, color: Colors.textSecondary },
  resendBtn: {
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8,
    borderWidth: 1, borderColor: Colors.border,
  },
  resendText: { fontSize: 12, color: Colors.text, fontWeight: '700' },
  revokeBtn: {
    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8,
    borderWidth: 1, borderColor: Colors.error,
  },
  revokeText: { fontSize: 12, color: Colors.error, fontWeight: '700' },
  empty: { fontSize: 14, color: Colors.textSecondary, paddingVertical: 24, textAlign: 'center' },
  errorNotice: {
    fontSize: 13, color: Colors.error, paddingVertical: 8,
  },
});
