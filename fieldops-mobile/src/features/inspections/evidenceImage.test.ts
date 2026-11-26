import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync } from 'expo-image-manipulator';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_EVIDENCE_UPLOAD_BYTES, normalizeEvidenceImage } from './evidenceImage';

vi.mock('expo-file-system/legacy', () => ({ getInfoAsync: vi.fn() }));
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  manipulateAsync: vi.fn(),
}));

const mockedGetInfo = FileSystem.getInfoAsync as unknown as ReturnType<typeof vi.fn>;
const mockedManipulate = manipulateAsync as unknown as ReturnType<typeof vi.fn>;

const fileInfo = (uri: string, size: number) => ({
  exists: true,
  uri,
  size,
  isDirectory: false,
  modificationTime: 1,
});

describe('normalizeEvidenceImage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('mantém um JPEG que já está abaixo do limite seguro', async () => {
    mockedGetInfo.mockResolvedValue(fileInfo('file:///foto.jpg', 200_000));

    await expect(normalizeEvidenceImage('file:///foto.jpg')).resolves.toBe('file:///foto.jpg');
    expect(mockedManipulate).not.toHaveBeenCalled();
  });

  it('reduz progressivamente até a foto ficar abaixo do limite', async () => {
    mockedGetInfo
      .mockResolvedValueOnce(fileInfo('file:///original.jpg', 4_000_000))
      .mockResolvedValueOnce(fileInfo('file:///1280.jpg', MAX_EVIDENCE_UPLOAD_BYTES + 1))
      .mockResolvedValueOnce(fileInfo('file:///1024.jpg', 600_000));
    mockedManipulate
      .mockResolvedValueOnce({ uri: 'file:///1280.jpg' })
      .mockResolvedValueOnce({ uri: 'file:///1024.jpg' });

    await expect(normalizeEvidenceImage('file:///original.jpg')).resolves.toBe('file:///1024.jpg');
    expect(mockedManipulate).toHaveBeenCalledTimes(2);
    expect(mockedManipulate).toHaveBeenLastCalledWith(
      'file:///original.jpg',
      [{ resize: { width: 1024 } }],
      expect.objectContaining({ compress: 0.5, format: 'jpeg' }),
    );
  });
});
