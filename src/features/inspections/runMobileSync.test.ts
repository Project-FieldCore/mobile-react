import { beforeEach, describe, expect, it, vi } from 'vitest';

import { runOutboxSync } from './runOutboxSync';
import { runSyncPull } from './runSyncPull';
import { setLastSyncAt } from './syncCursorStore';
import { retryFailedOperations } from './draftStore';
import { runMobileSync } from './runMobileSync';

vi.mock('./runOutboxSync', () => ({ runOutboxSync: vi.fn() }));
vi.mock('./mockRepository', () => ({ refreshSettledInspections: vi.fn().mockResolvedValue(0) }));
vi.mock('./runSyncPull', () => ({ runSyncPull: vi.fn() }));
vi.mock('./syncCursorStore', () => ({ setLastSyncAt: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./draftStore', () => ({ retryFailedOperations: vi.fn().mockResolvedValue(undefined) }));

const mockedPush = runOutboxSync as unknown as ReturnType<typeof vi.fn>;
const mockedPull = runSyncPull as unknown as ReturnType<typeof vi.fn>;
const mockedSetSyncAt = setLastSyncAt as unknown as ReturnType<typeof vi.fn>;
const mockedRetryFailed = retryFailedOperations as unknown as ReturnType<typeof vi.fn>;

describe('runMobileSync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reativa falhas de rede e executa push antes do pull', async () => {
    const order: string[] = [];
    mockedPush.mockImplementation(async () => {
      order.push('push');
      return { sent: 1, failed: 0, blocked: 0, conflicts: 0, skipped: 0 };
    });
    mockedPull.mockImplementation(async () => {
      order.push('pull');
      return {
        pages: 1,
        changes: 0,
        hasMoreStopped: false,
        serverTime: '2026-01-01T00:00:00Z',
        applied: { upsertedInspections: 0, upsertedResponses: 0, deletedInspections: 0 },
      };
    });

    await runMobileSync();

    expect(mockedRetryFailed).toHaveBeenCalledOnce();
    expect(order).toEqual(['push', 'pull']);
    expect(mockedSetSyncAt).toHaveBeenCalled();
  });

  it('compartilha uma única execução entre chamadas concorrentes', async () => {
    let releasePush!: (value: { sent: number; failed: number; blocked: number; conflicts: number; skipped: number }) => void;
    let markPushStarted!: () => void;
    const pushStarted = new Promise<void>((resolve) => { markPushStarted = resolve; });
    const pushResult = new Promise<{ sent: number; failed: number; blocked: number; conflicts: number; skipped: number }>((resolve) => {
      releasePush = resolve;
    });
    mockedPush.mockImplementation(() => {
      markPushStarted();
      return pushResult;
    });
    mockedPull.mockResolvedValue({
      pages: 1,
      changes: 0,
      hasMoreStopped: false,
      serverTime: '2026-01-01T00:00:00Z',
      applied: { upsertedInspections: 0, upsertedResponses: 0, deletedInspections: 0 },
    });

    const first = runMobileSync();
    await pushStarted;
    const second = runMobileSync();

    expect(mockedPush).toHaveBeenCalledOnce();
    releasePush({ sent: 1, failed: 0, blocked: 0, conflicts: 0, skipped: 0 });
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(secondResult).toBe(firstResult);
    expect(mockedRetryFailed).toHaveBeenCalledOnce();
    expect(mockedPush).toHaveBeenCalledOnce();
    expect(mockedPull).toHaveBeenCalledOnce();
    expect(mockedSetSyncAt).toHaveBeenCalledOnce();
  });
});
