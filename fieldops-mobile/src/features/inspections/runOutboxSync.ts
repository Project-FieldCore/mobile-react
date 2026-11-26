import {
  getPendingOperations,
  recordConflictOperation,
  rekeySyncOperation,
  removeDeliveredInspectionOperations,
  removeSyncOperation,
  replaceSyncOperationPayload,
  setEvidenceUploadStatus,
  updateInspectionDraftBaseVersion,
  updateSyncOperation,
  type PendingOperation,
} from './draftStore';
import { processPendingOperations, type BatchSyncResult, type SendOutcome } from './batchSync';
import { pushMobileSyncOperations } from './syncPushApi';
import { mapSyncReceipt, toMobileSyncOperation, type AnswerSyncPayload } from './syncPushMapper';
import { createUuid, isUuid } from './uuid';
import { completeAssignedInspection, fetchInspection, registerNonConformity, startAssignedInspection, uploadItemEvidence } from './executionApi';

const PUSHABLE_TYPES = new Set(['ANSWERS']);

type LocationPayload = { latitude: number; longitude: number } | undefined;
type StartPayload = { startedAtDevice: string; location?: LocationPayload };
type EvidencePayload = { uri: string; itemId?: string };
type NonConformityPayload = { itemId: string; severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; description: string };
type CompletePayload = { version: number; completedAtDevice: string; location?: LocationPayload; answers: { itemId: string; valueText?: string; conformity?: string; observation?: string }[]; signature?: { contentType: 'image/png'; dataBase64: string } };

function payload<T>(operation: PendingOperation): T { return JSON.parse(operation.payload ?? '{}') as T; }

async function ensureUuidOperationId(operation: PendingOperation): Promise<PendingOperation> {
  if (isUuid(operation.id)) return operation;
  const rekeyed = await rekeySyncOperation(operation.id, createUuid());
  return rekeyed ?? operation;
}

async function bumpSiblingAnswerVersions(inspectionId: string, nextBaseVersion: number, exceptId: string): Promise<void> {
  const operations = await getPendingOperations();
  await Promise.all(operations.map(async (operation) => {
    if (operation.id === exceptId) return;
    if (operation.inspectionId !== inspectionId || operation.operationType !== 'ANSWERS') return;
    if (operation.status !== 'PENDING' && operation.status !== 'FAILED') return;
    let payload: AnswerSyncPayload;
    try {
      payload = JSON.parse(operation.payload ?? '{}') as AnswerSyncPayload;
    } catch {
      return;
    }
    if (payload.baseVersion === nextBaseVersion) return;
    await replaceSyncOperationPayload(operation.id, { ...payload, baseVersion: nextBaseVersion });
  }));
}

export async function sendOutboxOperation(operation: PendingOperation): Promise<SendOutcome> {
  if (operation.operationType === 'START') {
    const data = payload<StartPayload>(operation);
    const started = await startAssignedInspection(operation.inspectionId, data.startedAtDevice, data.location);
    if (typeof started.version === 'number') {
      await bumpSiblingAnswerVersions(operation.inspectionId, started.version, operation.id);
      await updateInspectionDraftBaseVersion(operation.inspectionId, started.version);
    }
    return { kind: 'applied' };
  }
  if (operation.operationType === 'LOCATION') {
    // Coordinates travel in the queued START and COMPLETE payloads.
    return { kind: 'applied' };
  }
  if (operation.operationType === 'EVIDENCE') {
    const data = payload<EvidencePayload>(operation);
    if (!data.uri || !data.itemId) return { kind: 'failed', message: 'A evidência não está vinculada a um item do checklist.' };
    await uploadItemEvidence(operation.inspectionId, data.itemId, data.uri, operation.id);
    await setEvidenceUploadStatus(operation.inspectionId, data.uri, 'UPLOADED');
    return { kind: 'applied' };
  }
  if (operation.operationType === 'NON_CONFORMITY') {
    const data = payload<NonConformityPayload>(operation);
    await registerNonConformity(operation.inspectionId, data.itemId, data.severity, data.description);
    return { kind: 'applied' };
  }
  if (operation.operationType === 'COMPLETE') {
    const data = payload<CompletePayload>(operation);
    const current = await fetchInspection(operation.inspectionId);
    if (current?.status === 'SUBMITTED' || current?.status === 'APPROVED') {
      await removeDeliveredInspectionOperations(operation.inspectionId);
      return { kind: 'applied' };
    }
    if (current?.status !== 'IN_PROGRESS') {
      return { kind: 'failed', message: 'A inspeção não está mais em andamento no servidor.' };
    }
    await completeAssignedInspection(operation.inspectionId, current?.version ?? data.version, data.answers, data.location, data.signature, data.completedAtDevice);
    await removeDeliveredInspectionOperations(operation.inspectionId);
    return { kind: 'applied' };
  }
  if (!PUSHABLE_TYPES.has(operation.operationType ?? '')) {
    // LOCATION / EVIDENCE / COMPLETE: o push só aplica INSPECTION_RESPONSE.
    // Permanecem na outbox para endpoints dedicados / PBIs seguintes.
    return { kind: 'skipped' };
  }

  const withUuid = await ensureUuidOperationId(operation);
  const mobileOperation = toMobileSyncOperation(withUuid);
  if (!mobileOperation) {
    return { kind: 'failed', message: 'A operação de resposta está incompleta para o sync push.' };
  }

  const response = await pushMobileSyncOperations([mobileOperation]);
  const receipt = response.results.find((item) => item.operationId === mobileOperation.operationId) ?? response.results[0];
  if (!receipt) {
    return { kind: 'failed', message: 'O servidor não retornou recibo para a operação.' };
  }

  const outcome = mapSyncReceipt(receipt);
  if (outcome.kind === 'applied' && typeof receipt.entityVersion === 'number') {
    await bumpSiblingAnswerVersions(withUuid.inspectionId, receipt.entityVersion, withUuid.id);
    await updateInspectionDraftBaseVersion(withUuid.inspectionId, receipt.entityVersion);
  }
  return outcome;
}

export async function runOutboxSync(): Promise<BatchSyncResult> {
  return processPendingOperations(
    {
      getPendingOperations,
      updateSyncOperation,
      removeSyncOperation,
      recordConflictOperation,
    },
    sendOutboxOperation,
  );
}
