import { Tabs } from 'expo-router';

import { useAppTheme } from '@/features/theme/ThemeProvider';

export default function TabLayout() {
  const { colors } = useAppTheme();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="home" options={{ title: 'Início' }} />
      <Tabs.Screen name="inspections/index" options={{ title: 'Inspeções' }} />
      <Tabs.Screen name="synchronization/index" options={{ title: 'Sincronização' }} />
    </Tabs>
  );
}
