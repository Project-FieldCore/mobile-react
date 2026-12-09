import { setLastSyncAt } from './syncCursorStore';
import { runOutboxSync } from './runOutboxSync';
import { refreshSettledInspections } from './mockRepository';
import { runSyncPull, type SyncPullResult } from './runSyncPull';
import { retryFailedOperations } from './draftStore';
import type { BatchSyncResult } from './batchSync';

export type MobileSyncRunResult = {
  push: BatchSyncResult;
  pull: SyncPullResult;
};

let activeSync: Promise<MobileSyncRunResult> | null = null;

/**
 * Ordem: push → pull.
 * Respostas locais sobem antes de baixar mudanças do servidor.
 * Depois do pull, inspeções enviadas/decididas sem dados completos (o pull incremental
 * não traz cliente/local/checklist) são atualizadas pelo detalhe do servidor.
 * `lastPullCursor` no body do push continua ignorado pelo servidor.
 */
async function executeMobileSync(): Promise<MobileSyncRunResult> {
  // Falhas de rede são temporárias: uma nova sincronização deve tentar
  // reenviá-las sem exigir uma ação extra do técnico.
  await retryFailedOperations();
  const push = await runOutboxSync();
  const pull = await runSyncPull();
  await refreshSettledInspections().catch(() => 0);
  await setLastSyncAt(new Date().toISOString());
  return { push, pull };
}

/**
 * Compartilha uma sincronização em andamento entre o timer, a tela e as
 * ações do usuário. Assim a mesma outbox nunca é enviada em paralelo.
 */
export function runMobileSync(): Promise<MobileSyncRunResult> {
  if (activeSync) return activeSync;
  activeSync = executeMobileSync().finally(() => {
    activeSync = null;
  });
  return activeSync;
}
