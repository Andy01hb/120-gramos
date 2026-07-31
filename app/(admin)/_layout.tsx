import { Tabs, useRouter } from 'expo-router';
import { View, Platform } from 'react-native';
import { TabBar } from '../../components/ui/TabBar';
import { WebSidebar } from '../../components/admin/WebSidebar';
import { useAuth } from '../../contexts/AuthContext';
import { navFor } from '../../lib/adminNav';

export default function AdminLayout() {
  const router = useRouter();
  const isWeb = Platform.OS === 'web';
  const { isAdmin, isStaff, loading } = useAuth();

  // RootGuard ya expulsa a quien no es personal; esto evita el parpadeo
  // de la barra completa mientras la redirección ocurre.
  if (loading || !isStaff) return null;

  const nav = navFor(isAdmin ? 'admin' : 'employee');

  const tabs = (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => {
        if (isWeb) return null;
        // Los índices del TabBar deben mapear al orden REAL de las rutas
        // registradas, no al de la lista filtrada: si no, un empleado
        // navegaría a la pantalla equivocada.
        const visible = nav
          .map(item => ({ item, routeIndex: props.state.routes.findIndex(r => r.name === item.name) }))
          .filter(entry => entry.routeIndex >= 0);

        const activePosition = visible.findIndex(e => e.routeIndex === props.state.index);

        return (
          <TabBar
            tabs={visible.map(e => ({
              name: e.item.name,
              label: e.item.label,
              icon: e.item.tabIcon as any,
            }))}
            activeIndex={activePosition < 0 ? 0 : activePosition}
            onPress={(i) => router.navigate(visible[i].item.href as any)}
          />
        );
      }}
    >
      {/* Todas las rutas quedan registradas; la barra decide cuáles muestra. */}
      <Tabs.Screen name="index" />
      <Tabs.Screen name="orders" />
      <Tabs.Screen name="pos" />
      <Tabs.Screen name="stand" />
      <Tabs.Screen name="menu-mgmt" />
      <Tabs.Screen name="employees" />
      <Tabs.Screen name="profile" />
      <Tabs.Screen name="payments" />{/* ruta sin botón: se llega desde Perfil */}
    </Tabs>
  );

  if (isWeb) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: '#0a0a0a', overflow: 'hidden' }}>
        <WebSidebar />
        <View style={{ flex: 1, overflow: 'hidden' }}>{tabs}</View>
      </View>
    );
  }

  return tabs;
}
