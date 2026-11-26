import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

/**
 * Mantém margem para o limite multipart padrão do servidor (1 MB).
 * O domínio aceita até 5 MB, mas a requisição pode ser recusada antes de
 * chegar ao controller quando o multipart ultrapassa o limite do Spring.
 */
export const MAX_EVIDENCE_UPLOAD_BYTES = 850 * 1024;

const compressionProfiles = [
  { width: 1280, compress: 0.65 },
  { width: 1024, compress: 0.5 },
  { width: 800, compress: 0.4 },
  { width: 640, compress: 0.3 },
] as const;

function isJpegUri(uri: string): boolean {
  return /\.jpe?g(?:$|\?)/i.test(uri);
}

export async function normalizeEvidenceImage(uri: string): Promise<string> {
  const source = await FileSystem.getInfoAsync(uri);
  if (!source.exists) throw new Error('A foto não está mais disponível neste aparelho.');

  if (!source.isDirectory && source.size <= MAX_EVIDENCE_UPLOAD_BYTES && isJpegUri(uri)) {
    return uri;
  }

  let lastUri = uri;
  for (const profile of compressionProfiles) {
    const normalized = await manipulateAsync(
      uri,
      [{ resize: { width: profile.width } }],
      { compress: profile.compress, format: SaveFormat.JPEG },
    );
    lastUri = normalized.uri;
    const info = await FileSystem.getInfoAsync(normalized.uri);
    if (info.exists && !info.isDirectory && info.size <= MAX_EVIDENCE_UPLOAD_BYTES) {
      return normalized.uri;
    }
  }

  const finalInfo = await FileSystem.getInfoAsync(lastUri);
  if (!finalInfo.exists || finalInfo.isDirectory || finalInfo.size > MAX_EVIDENCE_UPLOAD_BYTES) {
    throw new Error('A foto ficou grande demais para envio. Tire outra foto e tente novamente.');
  }
  return lastUri;
}
