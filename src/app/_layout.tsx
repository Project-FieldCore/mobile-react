import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import * as Notifications from 'expo-notifications';
import { AppState } from 'react-native';

import { useAuthStore } from '@/features/auth/store';
import { runMobileSync } from '@/features/inspections/runMobileSync';
import { ThemeProvider, useAppTheme } from '@/features/theme/ThemeProvider';

export default function RootLayout() {
  return <ThemeProvider><RootNavigator /></ThemeProvider>;
}

function RootNavigator() {
  const { colors } = useAppTheme();
  const hydrate = useAuthStore((state) => state.hydrate);
  const authStatus = useAuthStore((state) => state.status);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(() => {
      router.navigate('/(protected)/(tabs)/inspections');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated') return;

    let syncing = false;
    const synchronizeInBackground = () => {
      if (syncing) return;
      syncing = true;
      void runMobileSync()
        // A fila conserva a operação e a tela de sincronização mostra o erro.
        // Não interrompemos o uso do app por uma oscilação de rede.
        .catch(() => undefined)
        .finally(() => { syncing = false; });
    };

    synchronizeInBackground();
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') synchronizeInBackground();
    });
    const interval = setInterval(synchronizeInBackground, 30_000);
    return () => {
      appStateSubscription.remove();
      clearInterval(interval);
    };
  }, [authStatus]);

  return (
    <>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Screen name="(public)" />
        <Stack.Screen name="(protected)" />
      </Stack>
      <ThemedStatusBar />
    </>
  );
}

function ThemedStatusBar() {
  const { theme } = useAppTheme();
  return <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />;
}
