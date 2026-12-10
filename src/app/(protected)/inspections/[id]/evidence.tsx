import { CameraView, useCameraPermissions } from 'expo-camera';
import * as FileSystem from 'expo-file-system/legacy';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, colors, spacing, typography } from '@/design-system';
import { addInspectionEvidence, removeEvidenceOperations, setEvidenceUploadStatus } from '@/features/inspections/draftStore';
import { uploadItemEvidence, usesExecutionApi } from '@/features/inspections/executionApi';

export default function EvidenceScreen() {
  const { id, itemId } = useLocalSearchParams<{ id: string; itemId?: string }>();
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const savedLocally = useRef(false);
  const localDestination = useRef<string | null>(null);

  const capture = async () => {
    if (!cameraRef.current) return;
    setIsCapturing(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.65 });
      if (photo?.uri) setPhotoUri(photo.uri);
    } finally {
      setIsCapturing(false);
    }
  };

  const retake = () => {
    if (isSaving) return;
    setUploadError(null);
    setPhotoUri(null);
    // Nova captura: permite gravar outro arquivo local sem reutilizar o URI anterior.
    // Evidência PENDING da tentativa anterior permanece para sync (sem duplicar no retry).
    savedLocally.current = false;
    localDestination.current = null;
  };

  const savePhoto = async () => {
    if (!photoUri || isSaving) return;
    setIsSaving(true);
    setUploadError(null);
    try {
      let destination = localDestination.current;
      if (!destination) {
        const extension = photoUri.split('.').pop()?.split('?')[0] || 'jpg';
        destination = `${FileSystem.documentDirectory}fieldops-evidence-${id}-${Date.now()}.${extension}`;
        await FileSystem.copyAsync({ from: photoUri, to: destination });
        localDestination.current = destination;
      }

      if (!savedLocally.current) {
        await addInspectionEvidence(id, {
          uri: destination,
          capturedAt: new Date().toISOString(),
          itemId,
          uploadStatus: usesExecutionApi() && itemId ? 'PENDING' : undefined,
        });
        savedLocally.current = true;
      }

      if (usesExecutionApi() && itemId) {
        try {
          await uploadItemEvidence(id, itemId, destination);
          await setEvidenceUploadStatus(id, destination, 'UPLOADED');
          await removeEvidenceOperations(id, destination);
        } catch (error) {
          await setEvidenceUploadStatus(id, destination, 'PENDING');
          setUploadError(
            error instanceof Error
              ? `${error.message} A foto ficou neste aparelho e será enviada quando a conexão voltar.`
              : 'A foto ficou neste aparelho e será enviada quando a conexão voltar.',
          );
          return;
        }
      }
      router.back();
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : 'Não foi possível preparar a foto. Tente novamente.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (!permission) {
    return (
      <View style={styles.center}>
        <Text style={styles.text}>Preparando câmera...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Anexe uma evidência fotográfica</Text>
        <Text style={styles.text}>
          A foto ajuda a documentar a condição do equipamento e ficará vinculada à inspeção.
        </Text>
        <Button label="Permitir uso da câmera" onPress={() => void requestPermission()} />
        <Button label="Voltar" variant="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  if (photoUri) {
    return (
      <View style={styles.preview}>
        <Image source={{ uri: photoUri }} style={styles.image} />
        <ScrollView
          style={styles.previewBottomScroll}
          contentContainerStyle={styles.previewBottom}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.title}>Evidência capturada</Text>
          <Text style={styles.text}>
            {itemId
              ? 'A foto fica neste item do checklist.'
              : 'A foto foi salva no dispositivo e será enviada junto com a inspeção quando houver sincronização.'}
          </Text>
          {uploadError ? <Text style={styles.error}>{uploadError}</Text> : null}
          <Button
            label="Usar esta foto"
            loading={isSaving}
            disabled={isSaving}
            onPress={() => void savePhoto()}
          />
          <Button
            label="Tirar outra foto"
            variant="secondary"
            disabled={isSaving}
            onPress={retake}
          />
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.cameraContainer}>
      <CameraView ref={cameraRef} style={styles.camera} facing="back" />
      <View style={styles.cameraBottom}>
        <Text style={styles.cameraText}>Fotografe o equipamento ou a não conformidade identificada.</Text>
        <Button label="Capturar foto" loading={isCapturing} onPress={() => void capture()} />
        <Button label="Cancelar" variant="light" onPress={() => router.back()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cameraContainer: { flex: 1, backgroundColor: colors.navy },
  camera: { flex: 1 },
  cameraBottom: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.navy },
  cameraText: { ...typography.body, color: colors.textOnDark, lineHeight: 21, textAlign: 'center' },
  center: {
    flex: 1,
    padding: spacing.lg,
    gap: spacing.md,
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  preview: { flex: 1, backgroundColor: colors.navy },
  image: { flex: 1, width: '100%' },
  previewBottomScroll: { maxHeight: '42%', backgroundColor: colors.background },
  previewBottom: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.background },
  title: { ...typography.title, color: colors.text },
  text: { ...typography.body, color: colors.textMuted, lineHeight: 21 },
  error: { ...typography.caption, color: colors.danger },
});
