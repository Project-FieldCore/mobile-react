import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, Vibration, View } from 'react-native';

import { Button, colors, spacing, typography } from '@/design-system';
import { getInspection } from '@/features/inspections/mockRepository';
import { confirmInspectionEquipment, usesExecutionApi } from '@/features/inspections/executionApi';
import { saveEquipmentIdentification } from '@/features/inspections/draftStore';
import { ApiError } from '@/infrastructure/api/client';
import { useThemeColors } from '@/features/theme/ThemeProvider';

const SCAN_COOLDOWN_MS = 1600;

type ScanPhase = 'idle' | 'validating' | 'confirmed' | 'error';

export default function ScannerScreen() {
  const themeColors = useThemeColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [permission, requestPermission] = useCameraPermissions();
  const [confirmedCode, setConfirmedCode] = useState<string | null>(null);
  const [phase, setPhase] = useState<ScanPhase>('idle');
  const [manualCode, setManualCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const cooldownRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);

  const unlockAfterCooldown = () => {
    if (cooldownRef.current) clearTimeout(cooldownRef.current);
    cooldownRef.current = setTimeout(() => {
      inFlight.current = false;
      setPhase('idle');
    }, SCAN_COOLDOWN_MS);
  };

  const beginDetect = (source: 'camera' | 'manual') => {
    if (inFlight.current || confirmedCode) return false;
    inFlight.current = true;
    if (cooldownRef.current) clearTimeout(cooldownRef.current);
    setPhase('validating');
    setMessage('QR detectado. Validando…');
    if (source === 'camera') {
      try {
        Vibration.vibrate(40);
      } catch {
        // Plataformas sem vibração: ignore.
      }
    }
    return true;
  };

  const validate = async (code: string, source: 'camera' | 'manual' = 'camera') => {
    const trimmed = code.trim();
    if (!trimmed) return;
    if (!beginDetect(source)) return;

    if (usesExecutionApi()) {
      try {
        await confirmInspectionEquipment(id, trimmed);
        await saveEquipmentIdentification(id, trimmed);
        setConfirmedCode(trimmed);
        setPhase('confirmed');
        setMessage('Equipamento confirmado para esta inspeção.');
      } catch (error) {
        setConfirmedCode(null);
        setPhase('error');
        if (error instanceof ApiError && error.code === 'EQUIPMENT_MISMATCH') {
          setMessage('O código lido não corresponde ao equipamento previsto. Confira antes de prosseguir.');
        } else if (error instanceof Error) {
          setMessage(error.message);
        } else {
          setMessage('Não foi possível confirmar o equipamento.');
        }
        unlockAfterCooldown();
      }
      return;
    }

    const inspection = await getInspection(id);
    const matches = trimmed.toLowerCase() === inspection?.equipment.toLowerCase();
    if (matches) {
      await saveEquipmentIdentification(id, trimmed);
      setConfirmedCode(trimmed);
      setPhase('confirmed');
      setMessage('Equipamento confirmado para esta inspeção.');
      return;
    }
    setConfirmedCode(null);
    setPhase('error');
    setMessage('O código lido não corresponde ao equipamento previsto. Confira antes de prosseguir.');
    unlockAfterCooldown();
  };

  const retryScan = () => {
    if (cooldownRef.current) clearTimeout(cooldownRef.current);
    inFlight.current = false;
    setPhase('idle');
    setMessage(null);
  };

  if (!permission) {
    return (
      <View style={[styles.center, { backgroundColor: themeColors.background }]}>
        <Text style={[styles.text, { color: themeColors.textMuted }]}>Verificando permissão da câmera...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={[styles.center, { backgroundColor: themeColors.background }]}>
        <Text style={[styles.title, { color: themeColors.text }]}>Use a câmera para ler o QR Code</Text>
        <Text style={[styles.text, { color: themeColors.textMuted }]}>
          Use o leitor deste aplicativo (não a câmera do sistema). Se a câmera não ler, cole o código no
          campo abaixo.
        </Text>
        <Button label="Permitir uso da câmera" onPress={() => void requestPermission()} />
        <ManualEntry value={manualCode} onChange={setManualCode} onSubmit={() => void validate(manualCode, 'manual')} />
        <Button label="Voltar" variant="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const cameraListening = phase === 'idle' && !confirmedCode;
  const overlayHelp =
    phase === 'validating'
      ? 'QR detectado. Validando…'
      : phase === 'confirmed'
        ? 'Equipamento confirmado'
        : phase === 'error'
          ? 'Não confirmado — tente de novo'
          : 'Posicione o QR Code dentro da moldura';
  const frameColor =
    phase === 'confirmed' || phase === 'validating'
      ? colors.greenLight
      : phase === 'error'
        ? colors.danger
        : colors.greenLight;

  return (
    <View style={styles.container}>
      <CameraView
        style={styles.camera}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={cameraListening ? ({ data }) => void validate(data, 'camera') : undefined}
      />
      <View style={styles.overlay}>
        <View style={[styles.frame, { borderColor: frameColor }]} />
        <Text style={styles.help}>{overlayHelp}</Text>
      </View>
      <View style={[styles.bottom, { backgroundColor: themeColors.background }]}>
        <Text style={[styles.hint, { color: themeColors.textMuted }]}>
          Se a câmera não ler, cole o código no campo abaixo.
        </Text>
        {message ? <Text style={[styles.message, { color: themeColors.text }]}>{message}</Text> : null}
        {confirmedCode ? <Button label="Confirmar e voltar" onPress={() => router.back()} /> : null}
        {phase === 'error' ? (
          <Button label="Tentar novamente" variant="secondary" onPress={retryScan} />
        ) : null}
        <ManualEntry
          value={manualCode}
          onChange={setManualCode}
          onSubmit={() => void validate(manualCode, 'manual')}
          disabled={phase === 'validating'}
        />
        <Button label="Cancelar" variant="secondary" onPress={() => router.back()} disabled={phase === 'validating'} />
      </View>
    </View>
  );
}

function ManualEntry({
  value,
  onChange,
  onSubmit,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
}) {
  const themeColors = useThemeColors();
  return (
    <View style={styles.manual}>
      <Text style={[styles.manualLabel, { color: themeColors.textMuted }]}>Identificação manual</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="fieldops://equipment/..."
        placeholderTextColor={themeColors.textMuted}
        style={[
          styles.input,
          { color: themeColors.text, backgroundColor: themeColors.surface, borderColor: themeColors.border },
        ]}
      />
      <Button
        label="Validar identificação"
        variant="secondary"
        onPress={onSubmit}
        disabled={disabled || !value.trim()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.navy },
  camera: { flex: 1 },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 160,
  },
  frame: { width: 230, height: 230, borderWidth: 3, borderColor: colors.greenLight, borderRadius: 20 },
  help: { ...typography.body, color: colors.textOnDark, marginTop: spacing.md, textAlign: 'center' },
  bottom: { backgroundColor: colors.background, padding: spacing.lg, gap: spacing.sm },
  center: {
    flex: 1,
    padding: spacing.lg,
    gap: spacing.md,
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  title: { ...typography.title, color: colors.text },
  text: { ...typography.body, color: colors.textMuted, lineHeight: 21 },
  hint: { ...typography.caption, textAlign: 'center', lineHeight: 18 },
  message: { ...typography.body, color: colors.text, textAlign: 'center' },
  manual: { gap: spacing.xs },
  manualLabel: { ...typography.caption, color: colors.textMuted },
  input: {
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    color: colors.text,
    backgroundColor: colors.surface,
  },
});
