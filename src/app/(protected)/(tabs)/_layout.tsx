import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';

import { useAppTheme } from '@/features/theme/ThemeProvider';

function tabIcon(focusedName: keyof typeof Ionicons.glyphMap, outlineName: keyof typeof Ionicons.glyphMap) {
  return ({ color, focused }: { color: string; focused: boolean }) => (
    <Ionicons name={focused ? focusedName : outlineName} size={22} color={color} />
  );
}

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
      <Tabs.Screen name="home" options={{ title: 'Início', tabBarIcon: tabIcon('home', 'home-outline') }} />
      <Tabs.Screen
        name="inspections/index"
        options={{ title: 'Inspeções', tabBarIcon: tabIcon('clipboard', 'clipboard-outline') }}
      />
      <Tabs.Screen
        name="synchronization/index"
        options={{ title: 'Sincronização', tabBarIcon: tabIcon('cloud-upload', 'cloud-upload-outline') }}
      />
    </Tabs>
  );
}
