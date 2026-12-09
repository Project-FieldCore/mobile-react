import { describe, expect, it, vi } from 'vitest';

import { orderPendingOperations, processPendingOperations } from './batchSync';
import type { PendingOperation } from './draftStore';

const operation = (id: string, inspectionId: string, operationType: string, createdAt: string): PendingOperation => ({
  id,
  inspectionId,
  operationType,
  createdAt,
  status: 'PENDING',
  attempts: 0,
});

function storageMocks(operations: PendingOperation[]) {
  return {
    getPendingOperations: vi.fn().mockResolvedValue(operations),
    updateSyncOperation: vi.fn().mockResolvedValue(undefined),
    removeSyncOperation: vi.fn().mockResolvedValue(undefined),
    recordConflictOperation: vi.fn().mockResolvedValue(undefined),
  };
}

describe('batchSync', () => {
  it('envia alterações de uma inspeção respeitando suas dependências', () => {
    const ordered = orderPendingOperations([
      operation('complete', 'A', 'COMPLETE', '2026-01-01T10:02:00Z'),
      operation('evidence', 'A', 'EVIDENCE', '2026-01-01T10:01:00Z'),
      operation('answers', 'A', 'ANSWERS', '2026-01-01T10:03:00Z'),
    ]);

    expect(ordered.map((item) => item.id)).toEqual(['evidence', 'answers', 'complete']);
  });

  it('preserva pendências dependentes após uma falha parcial e processa outra inspeção', async () => {
    const operations = [
      operation('a-answers', 'A', 'ANSWERS', '2026-01-01T10:00:00Z'),
      operation('a-complete', 'A', 'COMPLETE', '2026-01-01T10:01:00Z'),
      operation('b-answers', 'B', 'ANSWERS', '2026-01-01T10:02:00Z'),
    ];
    const storage = storageMocks(operations);
    const sender = vi.fn(async (item: PendingOperation) => {
      if (item.id === 'a-answers') throw new Error('Sem conexão');
    });

    const result = await processPendingOperations(storage, sender);

    expect(result).toEqual({ sent: 1, failed: 1, blocked: 1, conflicts: 0, skipped: 0 });
    expect(sender).toHaveBeenCalledWith(expect.objectContaining({ id: 'a-answers' }));
    expect(sender).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'a-complete' }));
    expect(sender).toHaveBeenCalledWith(expect.objectContaining({ id: 'b-answers' }));
    expect(storage.removeSyncOperation).toHaveBeenCalledWith('b-answers');
    expect(storage.updateSyncOperation).toHaveBeenCalledWith('a-answers', 'FAILED', 'Sem conexão');
  });

  it('persiste snapshot de CONFLICT sem remover e bloqueia a cadeia', async () => {
    const operations = [
      operation('a-answers', 'A', 'ANSWERS', '2026-01-01T10:00:00Z'),
      operation('a-complete', 'A', 'COMPLETE', '2026-01-01T10:01:00Z'),
    ];
    const storage = storageMocks(operations);
    const server = { valueText: 'server', valueBoolean: true };

    const result = await processPendingOperations(storage, async () => ({
      kind: 'conflict',
      message: 'Conflito',
      entityVersion: 4,
      server,
    }));

    expect(result).toEqual({ sent: 0, failed: 0, blocked: 1, conflicts: 1, skipped: 0 });
    expect(storage.removeSyncOperation).not.toHaveBeenCalled();
    expect(storage.recordConflictOperation).toHaveBeenCalledWith('a-answers', 'Conflito', 4, server);
  });

  it('mantém operações skipped na fila sem bloquear outras inspeções', async () => {
    const operations = [
      operation('a-location', 'A', 'LOCATION', '2026-01-01T10:00:00Z'),
      operation('b-answers', 'B', 'ANSWERS', '2026-01-01T10:01:00Z'),
    ];
    const storage = storageMocks(operations);
    const sender = vi.fn(async (item: PendingOperation) => (
      item.operationType === 'LOCATION' ? { kind: 'skipped' as const } : { kind: 'applied' as const }
    ));

    const result = await processPendingOperations(storage, sender);

    expect(result).toEqual({ sent: 1, failed: 0, blocked: 0, conflicts: 0, skipped: 1 });
    expect(storage.removeSyncOperation).toHaveBeenCalledWith('b-answers');
    expect(storage.removeSyncOperation).not.toHaveBeenCalledWith('a-location');
    expect(storage.updateSyncOperation).toHaveBeenCalledWith('a-location', 'PENDING', undefined, false);
  });

  it('usa o payload persistido mais recente ao enviar respostas seguintes da mesma inspeção', async () => {
    let persisted = [
      {
        ...operation('first-answer', 'A', 'ANSWERS', '2026-01-01T10:00:00Z'),
        payload: JSON.stringify({ inspectionItemId: 'item-1', baseVersion: 3, valueText: 'primeira' }),
      },
      {
        ...operation('second-answer', 'A', 'ANSWERS', '2026-01-01T10:01:00Z'),
        payload: JSON.stringify({ inspectionItemId: 'item-2', baseVersion: 3, valueText: 'segunda' }),
      },
    ];
    const storage = {
      getPendingOperations: vi.fn(async () => persisted.map((item) => ({ ...item }))),
      updateSyncOperation: vi.fn(async (id: string, status: PendingOperation['status']) => {
        persisted = persisted.map((item) => (item.id === id ? { ...item, status } : item));
      }),
      removeSyncOperation: vi.fn(async (id: string) => {
        persisted = persisted.filter((item) => item.id !== id);
      }),
      recordConflictOperation: vi.fn().mockResolvedValue(undefined),
    };
    const sender = vi.fn(async (item: PendingOperation) => {
      if (item.id === 'first-answer') {
        persisted = persisted.map((candidate) => {
          if (candidate.id !== 'second-answer') return candidate;
          const current = JSON.parse(candidate.payload ?? '{}') as Record<string, unknown>;
          return { ...candidate, payload: JSON.stringify({ ...current, baseVersion: 4 }) };
        });
      }
      return { kind: 'applied' as const };
    });

    const result = await processPendingOperations(storage, sender);

    expect(result).toEqual({ sent: 2, failed: 0, blocked: 0, conflicts: 0, skipped: 0 });
    expect(sender).toHaveBeenCalledTimes(2);
    const secondSent = sender.mock.calls[1]?.[0];
    expect(secondSent?.id).toBe('second-answer');
    expect(JSON.parse(secondSent?.payload ?? '{}')).toEqual(expect.objectContaining({ baseVersion: 4 }));
  });
});
