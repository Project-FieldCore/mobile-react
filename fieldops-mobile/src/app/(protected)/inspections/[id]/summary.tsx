import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, Card, colors, spacing, typography } from '@/design-system';
import { clearInspectionDraft, getInspectionDraft } from '@/features/inspections/draftStore';
import { completeInspection } from '@/features/inspections/mockRepository';
import { runMobileSync } from '@/features/inspections/runMobileSync';
import { SignaturePad, type SignaturePadHandle } from '@/features/inspections/SignaturePad';
import { useThemeColors } from '@/features/theme/ThemeProvider';

export default function SummaryScreen() {
  const themeColors = useThemeColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [completed, setCompleted] = useState(false);
  const [completing, setCompleting] = useState(false);
  const completingRef = useRef(false);
  const signatureRef = useRef<SignaturePadHandle>(null);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const draft = getInspectionDraft(id);
  const confirm = async () => {
    if (completingRef.current) return;
    if (!signatureRef.current?.hasSignature()) {
      setCompleteError('A assinatura é obrigatória para concluir a inspeção.');
      return;
    }
    completingRef.current = true;
    setCompleting(true);
    try {
      setCompleteError(null);
      // Drena respostas e evidências antes da conclusão. Se estiver offline,
      // completeInspection salva a conclusão na fila local logo abaixo.
      try { await runMobileSync(); } catch { /* continua pelo fluxo offline */ }
      const result = await completeInspection(id, await signatureRef.current.capture());
      if (!result.coordinatesSent) setLocationNote('A localização não foi permitida. A conclusão segue sem as coordenadas.');
      clearInspectionDraft(id);
      setCompleted(true);
    } catch (error) {
      setCompleteError(error instanceof Error ? error.message : 'Não foi possível concluir a inspeção.');
    } finally {
      completingRef.current = false;
      setCompleting(false);
    }
  };
  if (completed) return <View style={[styles.center, { backgroundColor: themeColors.background }]}><Text style={[styles.title, { color: themeColors.text }]}>Inspeção concluída</Text><Text style={[styles.description, { color: themeColors.textMuted }]}>Salva no dispositivo e aguardando sincronização.</Text>{locationNote ? <Text style={[styles.description, { color: themeColors.textMuted }]}>{locationNote}</Text> : null}<Button label="Voltar para inspeções" onPress={() => router.replace('/inspections')} /></View>;
  return <ScrollView contentContainerStyle={[styles.content, { backgroundColor: themeColors.background }]}><Text style={[styles.title, { color: themeColors.text }]}>Resumo da inspeção</Text><Text style={[styles.description, { color: themeColors.textMuted }]}>Revise o preenchimento antes de concluir.</Text><Card style={styles.card}><Text style={[styles.label, { color: themeColors.text }]}>Checklist</Text><Text style={[styles.value, { color: themeColors.textMuted }]}>Todos os itens obrigatórios foram respondidos.</Text></Card>{draft?.nonConformityDescription ? <Card style={[styles.alertCard, { backgroundColor: themeColors.dangerSurface }]}><Text style={styles.alertLabel}>Não conformidade registrada</Text><Text style={[styles.value, { color: themeColors.textMuted }]}>{draft.nonConformityDescription}</Text></Card> : null}<Card style={styles.card}><Text style={[styles.label, { color: themeColors.text }]}>Sincronização</Text><Text style={[styles.value, { color: themeColors.textMuted }]}>A conclusão será salva localmente e enviada quando a sincronização estiver disponível.</Text></Card><Card style={styles.card}><SignaturePad ref={signatureRef} /></Card>{completing ? <Text style={[styles.description, { color: themeColors.textMuted }]}>Enviando conclusão…</Text> : null}{completeError ? <Text style={styles.alertLabel}>{completeError}</Text> : null}<Button label={completing ? 'Concluindo…' : 'Confirmar conclusão'} onPress={() => void confirm()} loading={completing} disabled={completing} /><Button label="Voltar ao checklist" variant="secondary" onPress={() => router.back()} disabled={completing} /></ScrollView>;
}
const styles = StyleSheet.create({ content: { flexGrow: 1, padding: spacing.lg, gap: spacing.md, backgroundColor: colors.background }, center: { flex: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.md, backgroundColor: colors.background }, title: { ...typography.title, color: colors.text }, description: { ...typography.body, color: colors.textMuted }, card: { gap: spacing.xs }, alertCard: { gap: spacing.xs, borderLeftWidth: 4, borderLeftColor: colors.danger }, label: { ...typography.subtitle, color: colors.text }, alertLabel: { ...typography.subtitle, color: colors.danger }, value: { ...typography.body, color: colors.textMuted, lineHeight: 21 } });
