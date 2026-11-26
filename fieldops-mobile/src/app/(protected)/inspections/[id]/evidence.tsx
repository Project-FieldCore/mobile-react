import { CameraView, useCameraPermissions } from 'expo-camera';
import * as FileSystem from 'expo-file-system/legacy';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, colors, spacing, typography } from '@/design-system';
import { addInspectionEvidence, getPendingOperations, setEvidenceUploadStatus } from '@/features/inspections/draftStore';
import { normalizeEvidenceImage } from '@/features/inspections/evidenceImage';
import { usesExecutionApi } from '@/features/inspections/executionApi';
import { getInspectionChecklist, type ChecklistItem } from '@/features/inspections/mockRepository';
import { runMobileSync } from '@/features/inspections/runMobileSync';
import { useThemeColors } from '@/features/theme/ThemeProvider';

export default function EvidenceScreen() {
  const themeColors = useThemeColors();
  const { id, itemId } = useLocalSearchParams<{ id: string; itemId?: string }>();
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [deliveryNoticeVisible, setDeliveryNoticeVisible] = useState(false);
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(!itemId);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const savedPhotoUri = useRef<string | null>(null);

  useEffect(() => {
    if (itemId) return;
    void getInspectionChecklist(id)
      .then((checklist) => setItems(checklist?.flatMap((section) => section.items) ?? []))
      .catch(() => setItemsError('Não foi possível carregar os itens. Sincronize a inspeção antes de adicionar uma foto.'))
      .finally(() => setLoadingItems(false));
  }, [id, itemId]);

  const capture = async () => {
    if (!cameraRef.current) return;
    setIsCapturing(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.6 });
      if (photo?.uri) {
        setPhotoUri(await normalizeEvidenceImage(photo.uri));
      }
    } finally {
      setIsCapturing(false);
    }
  };

  if (!itemId) {
    if (loadingItems) return <View style={[styles.center, { backgroundColor: themeColors.background }]}><Text style={[styles.text, { color: themeColors.textMuted }]}>Carregando itens do checklist...</Text></View>;
    return <View style={[styles.center, { backgroundColor: themeColors.background }]}><Text style={[styles.title, { color: themeColors.text }]}>Vincular evidência ao checklist</Text><Text style={[styles.text, { color: themeColors.textMuted }]}>Escolha o item que esta foto comprova. Assim ela será enviada corretamente mesmo se você ficar offline.</Text>{itemsError ? <Text style={styles.error}>{itemsError}</Text> : null}{items.map((item) => <Button key={item.id} label={item.label} variant="secondary" onPress={() => router.replace({ pathname: '/inspections/[id]/evidence', params: { id, itemId: item.id } })} />)}<Button label="Voltar" variant="light" onPress={() => router.back()} /></View>;
  }
  if (!permission) return <View style={[styles.center, { backgroundColor: themeColors.background }]}><Text style={[styles.text, { color: themeColors.textMuted }]}>Preparando câmera...</Text></View>;
  if (!permission.granted) return <View style={[styles.center, { backgroundColor: themeColors.background }]}><Text style={[styles.title, { color: themeColors.text }]}>Anexe uma evidência fotográfica</Text><Text style={[styles.text, { color: themeColors.textMuted }]}>A foto ajuda a documentar a condição do equipamento e ficará vinculada à inspeção.</Text><Button label="Permitir uso da câmera" onPress={() => void requestPermission()} /><Button label="Voltar" variant="secondary" onPress={() => router.back()} /></View>;

  const savePhoto = async () => {
    if (!photoUri || isSaving) return;
    setIsSaving(true);
    try {
      const capturedAt = new Date().toISOString();
      let destination = savedPhotoUri.current;
      if (!destination) {
        destination = `${FileSystem.documentDirectory}fieldops-evidence-${id}-${Date.now()}.jpg`;
        await FileSystem.copyAsync({ from: photoUri, to: destination });
        savedPhotoUri.current = destination;
      }
      if (!(await getPendingOperations()).some((operation) => {
        if (operation.inspectionId !== id || operation.operationType !== 'EVIDENCE') return false;
        try { return (JSON.parse(operation.payload ?? '{}') as { uri?: string }).uri === destination; } catch { return false; }
      })) {
      await addInspectionEvidence(id, { uri: destination, capturedAt, itemId, uploadStatus: usesExecutionApi() && itemId ? 'PENDING' : undefined });
      }
      if (usesExecutionApi() && itemId) {
        try { await runMobileSync(); } catch { /* a foto permanece na fila */ }
        let pending = await findEvidenceOperation(id, destination);
        // Se a foto entrou enquanto outra sincronização terminava, execute
        // mais uma rodada para não esperar o próximo intervalo automático.
        if (pending?.status === 'PENDING') {
          try { await runMobileSync(); } catch { /* a foto permanece na fila */ }
          pending = await findEvidenceOperation(id, destination);
        }
        if (!pending) {
          await setEvidenceUploadStatus(id, destination, 'UPLOADED');
          router.back();
          return;
        }
        await setEvidenceUploadStatus(id, destination, 'PENDING');
        setDeliveryNoticeVisible(true);
        return;
      }
      router.back();
    } finally {
      setIsSaving(false);
    }
  };
  if (photoUri) return <View style={styles.preview}><Image source={{ uri: photoUri }} style={styles.image} /><View style={[styles.previewBottom, { backgroundColor: themeColors.background }]}><Text style={[styles.title, { color: themeColors.text }]}>Evidência capturada</Text><Text style={[styles.text, { color: themeColors.textMuted }]}>A foto será vinculada a este item do checklist.</Text><Button label={isSaving ? 'Salvando foto…' : 'Usar esta foto'} loading={isSaving} disabled={isSaving} onPress={() => void savePhoto()} /><Button label="Tirar outra foto" variant="secondary" disabled={isSaving} onPress={() => setPhotoUri(null)} /></View><Modal visible={deliveryNoticeVisible} transparent animationType="fade" onRequestClose={() => setDeliveryNoticeVisible(false)}><View style={[styles.modalOverlay, { backgroundColor: themeColors.overlay }]}><View style={[styles.modalCard, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}><Text style={[styles.modalTitle, { color: themeColors.text }]}>Foto salva no aparelho</Text><Text style={[styles.modalText, { color: themeColors.textMuted }]}>A foto ainda não foi enviada, mas está segura. O aplicativo continuará tentando automaticamente e você pode seguir com a inspeção.</Text><Pressable accessibilityRole="button" style={[styles.modalButton, { backgroundColor: themeColors.navy }]} onPress={() => { setDeliveryNoticeVisible(false); router.back(); }}><Text style={styles.modalButtonText}>Entendi</Text></Pressable></View></View></Modal></View>;

  return <View style={styles.cameraContainer}><CameraView ref={cameraRef} style={styles.camera} facing="back" /><View style={styles.cameraBottom}><Text style={styles.cameraText}>Fotografe o equipamento ou a não conformidade identificada.</Text><Button label="Capturar foto" loading={isCapturing} onPress={() => void capture()} /><Button label="Cancelar" variant="light" onPress={() => router.back()} /></View></View>;
}

async function findEvidenceOperation(inspectionId: string, uri: string) {
  return (await getPendingOperations()).find((operation) => {
    if (operation.inspectionId !== inspectionId || operation.operationType !== 'EVIDENCE') return false;
    try { return (JSON.parse(operation.payload ?? '{}') as { uri?: string }).uri === uri; } catch { return false; }
  });
}

const styles = StyleSheet.create({ cameraContainer: { flex: 1, backgroundColor: colors.navy }, camera: { flex: 1 }, cameraBottom: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.navy }, cameraText: { ...typography.body, color: colors.textOnDark, lineHeight: 21, textAlign: 'center' }, center: { flex: 1, padding: spacing.lg, gap: spacing.md, justifyContent: 'center', backgroundColor: colors.background }, preview: { flex: 1, backgroundColor: colors.navy }, image: { flex: 1, width: '100%' }, previewBottom: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.background }, title: { ...typography.title, color: colors.text }, text: { ...typography.body, color: colors.textMuted, lineHeight: 21 }, error: { ...typography.caption, color: colors.danger }, modalOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, backgroundColor: 'rgba(8, 20, 40, 0.58)' }, modalCard: { width: '100%', maxWidth: 420, gap: spacing.md, borderRadius: 18, padding: spacing.lg, backgroundColor: colors.background }, modalTitle: { ...typography.title, color: colors.text }, modalText: { ...typography.body, color: colors.textMuted, lineHeight: 22 }, modalButton: { alignItems: 'center', borderRadius: 999, paddingVertical: spacing.md, backgroundColor: colors.navy }, modalButtonText: { ...typography.body, color: colors.textOnDark, fontWeight: '700' } });
