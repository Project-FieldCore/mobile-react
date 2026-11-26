import { Stack } from 'expo-router';

import { RouteGuard } from '@/features/auth/RouteGuard';
import { useThemeColors } from '@/features/theme/ThemeProvider';

export default function PublicLayout() {
  const colors = useThemeColors();
  return (
    <RouteGuard requiresAuthentication={false}>
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="welcome" />
      <Stack.Screen name="login" />
      <Stack.Screen name="forgot-password" />
      <Stack.Screen name="verify-code" />
      <Stack.Screen name="reset-password" />
    </Stack>
    </RouteGuard>
  );
}
