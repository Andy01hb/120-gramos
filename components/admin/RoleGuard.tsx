import { View, Text, StyleSheet } from 'react-native';
import { useAuth } from '../../contexts/AuthContext';
import { Colors } from '../../constants/colors';
import type { StaffRole } from '../../types';

interface Props {
  requiredRole: StaffRole;
  children: React.ReactNode;
}

/**
 * Esconde una pantalla a quien no tiene el rol.
 *
 * NO es el control de seguridad: en web la URL se escribe a mano y este
 * componente no lo impide. La seguridad está en firestore.rules. Esto evita
 * que alguien llegue a una pantalla que no puede llenar de datos.
 */
export function RoleGuard({ requiredRole, children }: Props) {
  const { user, loading, isAdmin, isStaff } = useAuth();

  if (loading) return null;

  const allowed = requiredRole === 'admin' ? isAdmin : isStaff;
  if (user && allowed) return <>{children}</>;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Sin acceso</Text>
      <Text style={styles.body}>Esta sección es solo para la administradora del stand.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 },
  title: { fontSize: 18, fontWeight: '800', color: Colors.text },
  body: { fontSize: 14, color: Colors.textSecondary, textAlign: 'center' },
});
