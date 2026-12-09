import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  Button,
  Card,
  colors,
  gradients,
  radius,
  shadows,
  spacing,
  typography,
} from '@/design-system';
import { useAuthStore } from '@/features/auth/store';
import { BiometricSettingsCard } from '@/features/auth/biometric/BiometricSettingsCard';
import { useAppTheme } from '@/features/theme/ThemeProvider';
import { ThemeSelector } from '@/features/theme/ThemeSelector';
import {
  disableAssignmentPush,
  enableAssignmentPush,
  isPushOptedIn,
  syncAssignmentPushRegistration,
} from '@/features/push/pushRegistration';
import { getPendingOperations } from '@/features/inspections/draftStore';
import {
  buildHomeChip,
  countByStatus,
  type HomeChipModel,
} from '@/features/inspections/syncStatusUi';
import {
  listInspections,
  type Inspection,
  type InspectionPriority,
} from '@/features/inspections/mockRepository';

// Home is a tab route.

const PRIORITY_LABEL: Record<InspectionPriority, string> = {
  HIGH: 'Alta',
  MEDIUM: 'Média',
  LOW: 'Baixa',
};

const PRIORITY_COLOR: Record<InspectionPriority, string> = {
  HIGH: colors.danger,
  MEDIUM: '#B7791F',
  LOW: colors.green,
};

const CLOSED_STATUSES = new Set(['SUBMITTED', 'APPROVED', 'CANCELED', 'REJECTED']);

function scheduledTimestamp(inspection: Inspection): number | null {
  if (!inspection.scheduledFor) return null;
  const timestamp = new Date(inspection.scheduledFor).getTime();
  return Number.isNaN(timestamp) ? null : timestamp;
}

function isOpen(inspection: Inspection): boolean {
  return !CLOSED_STATUSES.has(inspection.status);
}

function dashboardStats(inspections: Inspection[]) {
  const now = Date.now();
  const pending = inspections.filter(
    (inspection) =>
      inspection.status === 'ASSIGNED' ||
      inspection.status === 'IN_PROGRESS' ||
      inspection.status === 'PENDING_SYNC',
  ).length;
  const submitted = inspections.filter(
    (inspection) => inspection.status === 'SUBMITTED' || inspection.status === 'APPROVED',
  ).length;
  const overdue = inspections.filter((inspection) => {
    const scheduledFor = scheduledTimestamp(inspection);
    return isOpen(inspection) && scheduledFor !== null && scheduledFor < now;
  }).length;

  return [
    {
      key: 'pending',
      label: 'Pendentes',
      value: pending,
      icon: 'clipboard-outline' as const,
      color: colors.navy,
    },
    {
      key: 'submitted',
      label: 'Enviadas',
      value: submitted,
      icon: 'checkmark-circle-outline' as const,
      color: colors.green,
    },
    {
      key: 'overdue',
      label: 'Em atraso',
      value: overdue,
      icon: 'alert-circle-outline' as const,
      color: colors.danger,
    },
  ];
}

function upcomingInspections(inspections: Inspection[]): Inspection[] {
  const now = Date.now();
  return inspections
    .filter((inspection) => {
      const scheduledFor = scheduledTimestamp(inspection);
      return isOpen(inspection) && scheduledFor !== null && scheduledFor >= now;
    })
    .sort((left, right) => scheduledTimestamp(left)! - scheduledTimestamp(right)!)
    .slice(0, 3);
}

export default function HomeScreen() {
  const signOut = useAuthStore((state) => state.signOut);
  const { colors: themeColors } = useAppTheme();
  const text = themeColors.text;
  const muted = themeColors.textMuted;
  const icon = themeColors.primary;
  const [syncChip, setSyncChip] = useState<HomeChipModel | null>(null);
  const syncChipColor =
    syncChip?.tone === 'danger'
      ? themeColors.danger
      : syncChip?.tone === 'warning'
        ? themeColors.warning
        : themeColors.primary;
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [inspectionsLoading, setInspectionsLoading] = useState(true);
  const [inspectionsError, setInspectionsError] = useState(false);
  const stats = useMemo(() => dashboardStats(inspections), [inspections]);
  const upcoming = useMemo(() => upcomingInspections(inspections), [inspections]);

  const loadInspections = useCallback(() => {
    setInspectionsLoading(true);
    setInspectionsError(false);
    void listInspections()
      .then(setInspections)
      .catch(() => setInspectionsError(true))
      .finally(() => setInspectionsLoading(false));
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadInspections();
      void getPendingOperations()
        .then((operations) => setSyncChip(buildHomeChip(countByStatus(operations))))
        .catch(() => setSyncChip(null));
      void isPushOptedIn()
        .then(setPushEnabled)
        .catch(() => setPushEnabled(false));
      void syncAssignmentPushRegistration().catch(() => undefined);
    }, [loadInspections]),
  );

  const togglePush = async () => {
    setPushLoading(true);
    setPushMessage(null);
    try {
      if (pushEnabled) {
        await disableAssignmentPush();
        setPushEnabled(false);
        setPushMessage('Alertas de novas atribuições desativados.');
      } else {
        await enableAssignmentPush();
        setPushEnabled(true);
        setPushMessage('Alertas de novas atribuições ativados neste aparelho.');
      }
    } catch (error) {
      setPushMessage(
        error instanceof Error ? error.message : 'Não foi possível atualizar os alertas.',
      );
    } finally {
      setPushLoading(false);
    }
  };

  const openSync = (autoSync: boolean) => {
    router.push({
      pathname: '/(protected)/(tabs)/synchronization',
      params: autoSync ? { sync: '1' } : undefined,
    });
  };

  return (
    <View style={[styles.container, { backgroundColor: themeColors.background }]}>
      <LinearGradient
        colors={gradients.brand}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.header}
      >
        <View style={styles.headerTopRow}>
          <View>
            <Text style={styles.greeting}>Olá, técnico!</Text>
            <Text style={styles.subtitle}>Aqui está o resumo do seu dia</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sair da conta"
            onPress={() => void signOut()}
            style={styles.logoutButton}
          >
            <Ionicons name="log-out-outline" size={22} color={colors.textOnDark} />
          </Pressable>
        </View>
      </LinearGradient>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {inspectionsLoading ? (
          <Card style={styles.dataStateCard}>
            <Text style={[styles.dataStateText, { color: muted }]}>
              Carregando resumo das inspeções...
            </Text>
          </Card>
        ) : inspectionsError ? (
          <Card style={styles.dataStateCard}>
            <Text style={[styles.dataStateText, { color: text }]}>
              Não foi possível carregar as inspeções.
            </Text>
            <Button label="Tentar novamente" variant="secondary" onPress={loadInspections} />
          </Card>
        ) : (
          <View style={styles.statsRow}>
            {stats.map((stat) => {
              const statColor = stat.key === 'pending' ? icon : stat.color;
              return (
                <Card key={stat.key} style={styles.statCard}>
                  <View style={[styles.statIcon, { backgroundColor: `${statColor}1A` }]}>
                    <Ionicons name={stat.icon} size={20} color={statColor} />
                  </View>
                  <Text style={[styles.statValue, { color: text }]}>{stat.value}</Text>
                  <Text style={[styles.statLabel, { color: muted }]}>{stat.label}</Text>
                </Card>
              );
            })}
          </View>
        )}

        {syncChip ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={syncChip.accessibilityLabel}
            onPress={() => openSync(syncChip.actionLabel === 'Sincronizar')}
          >
            <Card style={[styles.syncChip, { borderColor: syncChipColor }]}>
              <View style={styles.syncChipBody}>
                <Ionicons
                  name={
                    syncChip.tone === 'danger'
                      ? 'alert-circle'
                      : syncChip.tone === 'warning'
                        ? 'warning-outline'
                        : 'cloud-upload-outline'
                  }
                  size={20}
                  color={syncChipColor}
                />
                <View style={styles.syncChipText}>
                  <Text style={[styles.syncChipTitle, { color: syncChipColor }]}>
                    {syncChip.title}
                  </Text>
                  {syncChip.subtitle ? (
                    <Text style={[styles.syncChipSubtitle, { color: muted }]}>
                      {syncChip.subtitle}
                    </Text>
                  ) : null}
                </View>
              </View>
              <Button
                label={syncChip.actionLabel}
                variant="secondary"
                onPress={() => openSync(syncChip.actionLabel === 'Sincronizar')}
              />
            </Card>
          </Pressable>
        ) : null}

        <Card style={styles.pushCard}>
          <View style={styles.pushHeader}>
            <Ionicons name="notifications-outline" size={22} color={icon} />
            <View style={styles.pushText}>
              <Text style={[styles.pushTitle, { color: text }]}>Novas atribuições</Text>
              <Text style={[styles.pushDescription, { color: muted }]}>
                Receba um aviso quando uma inspeção for atribuída a você.
              </Text>
            </View>
          </View>
          <Button
            label={pushEnabled ? 'Desativar alertas' : 'Ativar alertas'}
            variant="secondary"
            onPress={() => void togglePush()}
            loading={pushLoading}
          />
          {pushMessage ? (
            <Text style={[styles.pushMessage, { color: muted }]}>{pushMessage}</Text>
          ) : null}
        </Card>

        <Card style={styles.themeCard}>
          <View style={styles.pushHeader}>
            <Ionicons name="contrast-outline" size={22} color={icon} />
            <View style={styles.pushText}>
              <Text style={[styles.pushTitle, { color: text }]}>Aparência</Text>
              <Text style={[styles.pushDescription, { color: muted }]}>
                Escolha o tema claro, escuro ou acompanhe o aparelho.
              </Text>
            </View>
          </View>
          <ThemeSelector />
        </Card>

        <BiometricSettingsCard />

        {!inspectionsLoading && !inspectionsError ? (
          <>
            <Text style={[styles.sectionTitle, { color: text }]}>Próximas inspeções</Text>
            {upcoming.length === 0 ? (
              <Card style={styles.dataStateCard}>
                <Text style={[styles.dataStateText, { color: muted }]}>
                  Nenhuma próxima inspeção encontrada.
                </Text>
              </Card>
            ) : (
              <View style={styles.list}>
                {upcoming.map((inspection) => (
                  <Card key={inspection.id} style={styles.inspectionCard}>
                    <View
                      style={[
                        styles.priorityStripe,
                        { backgroundColor: PRIORITY_COLOR[inspection.priority] },
                      ]}
                    />
                    <View style={styles.inspectionBody}>
                      <View style={styles.inspectionHeader}>
                        <Text style={[styles.inspectionClient, { color: text }]}>
                          {inspection.client}
                        </Text>
                        <View
                          style={[
                            styles.priorityBadge,
                            { backgroundColor: `${PRIORITY_COLOR[inspection.priority]}1A` },
                          ]}
                        >
                          <Text
                            style={[
                              styles.priorityText,
                              { color: PRIORITY_COLOR[inspection.priority] },
                            ]}
                          >
                            {PRIORITY_LABEL[inspection.priority]}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.inspectionEquipment, { color: muted }]}>
                        {inspection.equipment}
                      </Text>
                      <View style={styles.inspectionFooter}>
                        <Ionicons name="time-outline" size={14} color={muted} />
                        <Text style={[styles.inspectionTime, { color: muted }]}>
                          {inspection.scheduledAt}
                        </Text>
                      </View>
                    </View>
                  </Card>
                ))}
              </View>
            )}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  containerDark: { backgroundColor: '#0D1626' },
  header: {
    paddingTop: spacing.xl,
    paddingBottom: spacing.lg,
    paddingHorizontal: spacing.lg,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    gap: spacing.xs,
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  logoutButton: {
    padding: spacing.sm,
  },
  greeting: {
    ...typography.title,
    color: colors.textOnDark,
  },
  subtitle: {
    ...typography.body,
    color: colors.textOnDark,
    opacity: 0.85,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.lg,
  },
  dataStateCard: {
    gap: spacing.sm,
    alignItems: 'center',
  },
  dataStateText: {
    ...typography.body,
    textAlign: 'center',
  },
  statsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  syncChip: {
    gap: spacing.sm,
    borderWidth: 1,
  },
  syncChipBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  syncChipText: {
    flex: 1,
    gap: 2,
  },
  syncChipTitle: {
    ...typography.subtitle,
  },
  syncChipSubtitle: {
    ...typography.caption,
    color: colors.textMuted,
  },
  pushCard: { gap: spacing.sm },
  themeCard: { gap: spacing.md },
  pushHeader: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  pushText: { flex: 1, gap: 2 },
  pushTitle: { ...typography.subtitle, color: colors.text },
  pushDescription: { ...typography.caption, color: colors.textMuted, lineHeight: 18 },
  pushMessage: { ...typography.caption, color: colors.textMuted, lineHeight: 18 },
  statCard: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
  },
  statIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statValue: {
    ...typography.title,
    fontSize: 20,
    color: colors.navy,
  },
  statLabel: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: 'center',
  },
  sectionTitle: {
    ...typography.subtitle,
    color: colors.text,
  },
  list: {
    gap: spacing.sm,
  },
  inspectionCard: {
    flexDirection: 'row',
    padding: 0,
    overflow: 'hidden',
    ...shadows.card,
  },
  priorityStripe: {
    width: 4,
  },
  inspectionBody: {
    flex: 1,
    gap: spacing.xs,
    padding: spacing.md,
  },
  inspectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  inspectionClient: {
    ...typography.subtitle,
    color: colors.text,
    flexShrink: 1,
  },
  priorityBadge: {
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs / 2,
  },
  priorityText: {
    ...typography.caption,
    fontWeight: '700',
  },
  inspectionEquipment: {
    ...typography.body,
    color: colors.textMuted,
  },
  inspectionFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  inspectionTime: {
    ...typography.caption,
    color: colors.textMuted,
  },
});
