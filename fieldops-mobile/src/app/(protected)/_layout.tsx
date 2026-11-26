import { Stack } from 'expo-router';

import { RouteGuard } from '@/features/auth/RouteGuard';
import { useThemeColors } from '@/features/theme/ThemeProvider';

export default function ProtectedLayout() {
  const colors = useThemeColors();
  return (
    <RouteGuard requiresAuthentication>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="inspections/[id]" />
        <Stack.Screen
          name="synchronization/conflict/[operationId]"
          options={{ presentation: 'modal', headerShown: false }}
        />
      </Stack>
    </RouteGuard>
  );
}
