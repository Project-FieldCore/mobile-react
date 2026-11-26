import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiRequest } from '@/infrastructure/api/client';
import { getSession } from '@/infrastructure/storage/session';
import { getOrCreateDeviceId } from '@/infrastructure/storage/deviceId';
import { completeAssignedInspection, fetchInspection, registerNonConformity, startAssignedInspection, uploadItemEvidence } from './executionApi';
import { sendOutboxOperation } from './runOutboxSync';
import { updateInspectionDraftBaseVersion, type PendingOperation } from './draftStore';

vi.mock('@/infrastructure/api/client', () => ({ apiRequest: vi.fn() }));
vi.mock('@/infrastructure/storage/session', () => ({ getSession: vi.fn() }));
vi.mock('@/infrastructure/storage/deviceId', () => ({ getOrCreateDeviceId: vi.fn() }));
vi.mock('./executionApi', () => ({
  completeAssignedInspection: vi.fn(),
  fetchInspection: vi.fn(),
  registerNonConformity: vi.fn(),
  startAssignedInspection: vi.fn(),
  uploadItemEvidence: vi.fn(),
}));
vi.mock('./draftStore', () => ({
  getPendingOperations: vi.fn().mockResolvedValue([]),
  replaceSyncOperationPayload: vi.fn().mockResolvedValue(undefined),
  rekeySyncOperation: vi.fn(),
  removeDeliveredInspectionOperations: vi.fn().mockResolvedValue(undefined),
  removeSyncOperation: vi.fn(),
  setEvidenceUploadStatus: vi.fn().mockResolvedValue(undefined),
  updateInspectionDraftBaseVersion: vi.fn().mockResolvedValue(undefined),
  updateSyncOperation: vi.fn(),
}));

const mockedApiRequest = apiRequest as unknown as ReturnType<typeof vi.fn>;
const mockedGetSession = getSession as unknown as ReturnType<typeof vi.fn>;
const mockedDeviceId = getOrCreateDeviceId as unknown as ReturnType<typeof vi.fn>;
const mockedStart = startAssignedInspection as unknown as ReturnType<typeof vi.fn>;
const mockedUploadEvidence = uploadItemEvidence as unknown as ReturnType<typeof vi.fn>;
const mockedRegisterNonConformity = registerNonConformity as unknown as ReturnType<typeof vi.fn>;
const mockedFetchInspection = fetchInspection as unknown as ReturnType<typeof vi.fn>;
const mockedComplete = completeAssignedInspection as unknown as ReturnType<typeof vi.fn>;
const mockedUpdateDraftVersion = updateInspectionDraftBaseVersion as unknown as ReturnType<typeof vi.fn>;

const answerOperation = (): PendingOperation => ({
  id: '11111111-1111-4111-8111-111111111111',
  inspectionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  createdAt: '2026-01-01T10:00:00Z',
  status: 'PENDING',
  attempts: 0,
  operationType: 'ANSWERS',
  payload: JSON.stringify({
    entityId: '22222222-2222-4222-8222-222222222222',
    inspectionItemId: '33333333-3333-4333-8333-333333333333',
    baseVersion: 0,
    valueText: 'alpha',
  }),
});

describe('runOutboxSync / sendOutboxOperation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetSession.mockResolvedValue({ accessToken: 'token', refreshToken: 'refresh', expiresAt: Date.now() + 60_000 });
    mockedDeviceId.mockResolvedValue('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
  });

  it('confirma LOCATION local porque as coordenadas seguem junto com START ou COMPLETE', async () => {
    await expect(sendOutboxOperation({
      ...answerOperation(),
      operationType: 'LOCATION',
    })).resolves.toEqual({ kind: 'applied' });
    expect(mockedApiRequest).not.toHaveBeenCalled();
  });

  it('reenvia o início, a foto e a não conformidade na fila offline', async () => {
    mockedStart.mockResolvedValue({ version: 3 });
    mockedUploadEvidence.mockResolvedValue(undefined);
    mockedRegisterNonConformity.mockResolvedValue(undefined);

    await expect(sendOutboxOperation({
      ...answerOperation(),
      operationType: 'START',
      payload: JSON.stringify({
        startedAtDevice: '2026-01-01T10:00:00.000Z',
        location: { latitude: -23.5, longitude: -47.4 },
      }),
    })).resolves.toEqual({ kind: 'applied' });
    await expect(sendOutboxOperation({
      ...answerOperation(),
      operationType: 'EVIDENCE',
      payload: JSON.stringify({ uri: 'file:///evidence.jpg', itemId: 'item-1' }),
    })).resolves.toEqual({ kind: 'applied' });
    await expect(sendOutboxOperation({
      ...answerOperation(),
      operationType: 'NON_CONFORMITY',
      payload: JSON.stringify({ itemId: 'item-1', severity: 'HIGH', description: 'Vazamento identificado' }),
    })).resolves.toEqual({ kind: 'applied' });

    expect(mockedStart).toHaveBeenCalledWith(answerOperation().inspectionId, '2026-01-01T10:00:00.000Z', { latitude: -23.5, longitude: -47.4 });
    expect(mockedUpdateDraftVersion).toHaveBeenCalledWith(answerOperation().inspectionId, 3);
    expect(mockedUploadEvidence).toHaveBeenCalledWith(
      answerOperation().inspectionId,
      'item-1',
      'file:///evidence.jpg',
      answerOperation().id,
    );
    expect(mockedRegisterNonConformity).toHaveBeenCalledWith(answerOperation().inspectionId, 'item-1', 'HIGH', 'Vazamento identificado');
  });

  it('busca a versão atual antes de concluir uma inspeção salva offline', async () => {
    mockedFetchInspection.mockResolvedValue({ version: 7, status: 'IN_PROGRESS' });
    mockedComplete.mockResolvedValue(undefined);
    const completedAtDevice = '2026-01-01T10:05:00.000Z';

    await expect(sendOutboxOperation({
      ...answerOperation(),
      operationType: 'COMPLETE',
      payload: JSON.stringify({
        version: 1,
        completedAtDevice,
        location: { latitude: -23.5, longitude: -47.4 },
        answers: [{ itemId: 'item-1', valueText: 'Conforme', conformity: 'CONFORMING' }],
      }),
    })).resolves.toEqual({ kind: 'applied' });

    expect(mockedComplete).toHaveBeenCalledWith(
      answerOperation().inspectionId,
      7,
      [{ itemId: 'item-1', valueText: 'Conforme', conformity: 'CONFORMING' }],
      { latitude: -23.5, longitude: -47.4 },
      undefined,
      completedAtDevice,
    );
  });

  it('trata conclusão já aceita pelo servidor como sucesso idempotente', async () => {
    mockedFetchInspection.mockResolvedValue({ version: 8, status: 'SUBMITTED' });

    await expect(sendOutboxOperation({
      ...answerOperation(),
      operationType: 'COMPLETE',
      payload: JSON.stringify({
        version: 7,
        completedAtDevice: '2026-01-01T10:05:00.000Z',
        answers: [],
      }),
    })).resolves.toEqual({ kind: 'applied' });

    expect(mockedComplete).not.toHaveBeenCalled();
  });

  it('envia ANSWERS para POST /mobile/sync/push e confirma APPLIED', async () => {
    mockedApiRequest.mockResolvedValueOnce({
      serverTime: '2026-01-01T10:00:01Z',
      results: [{
        operationId: '11111111-1111-4111-8111-111111111111',
        status: 'APPLIED',
        entityVersion: 1,
      }],
    });

    await expect(sendOutboxOperation(answerOperation())).resolves.toEqual({ kind: 'applied' });
    expect(mockedUpdateDraftVersion).toHaveBeenCalledWith(answerOperation().inspectionId, 1);

    expect(mockedApiRequest).toHaveBeenCalledWith('/mobile/sync/push', expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({
        deviceId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        operations: [expect.objectContaining({
          operationId: '11111111-1111-4111-8111-111111111111',
          entityType: 'INSPECTION_RESPONSE',
          operationType: 'UPSERT',
          baseVersion: 0,
          payload: expect.objectContaining({
            inspectionItemId: '33333333-3333-4333-8333-333333333333',
            valueText: 'alpha',
          }),
        })],
      }),
    }));
  });

  it('preserva CONFLICT local a partir do recibo HTTP 200', async () => {
    mockedApiRequest.mockResolvedValueOnce({
      serverTime: '2026-01-01T10:00:01Z',
      results: [{
        operationId: '11111111-1111-4111-8111-111111111111',
        status: 'CONFLICT',
        entityVersion: 4,
        server: { valueText: 'server' },
      }],
    });

    const outcome = await sendOutboxOperation(answerOperation());
    expect(outcome.kind).toBe('conflict');
    if (outcome.kind === 'conflict') {
      expect(outcome.message).toContain('4');
    }
  });
});
