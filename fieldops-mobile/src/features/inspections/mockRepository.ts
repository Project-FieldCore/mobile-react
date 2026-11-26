/**
 * Fixtures de domínio Sprint-3 (lista/fluxo de inspeção).
 * NÃO são mocks de cadastro OpenAPI — ver `infrastructure/api/contractMocks.ts`.
 */
import { captureDeviceLocation } from './deviceLocation';
import { enqueueChange, enqueueInspectionForSync, getInspectionDraft, getPendingOperations, removeDeliveredInspectionOperations, saveInspectionLocation } from './draftStore';
import { completeAssignedInspection, fetchAssignedInspections, fetchChecklist, fetchInspection, isConnectivityFailure, startAssignedInspection, usesExecutionApi } from './executionApi';
import { ApiError } from '@/infrastructure/api/client';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

export type InspectionStatus =
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'PENDING_SYNC'
  | 'CANCELED'
  | 'APPROVED'
  | 'REJECTED';
export type InspectionPriority = 'HIGH' | 'MEDIUM' | 'LOW';

/** Formal review decision from sync pull / `/inspections/my` (PBI-0062). */
export type InspectionReviewDecision = 'APPROVED' | 'REJECTED';

export type InspectionReview = {
  decision: InspectionReviewDecision;
  motivo: string | null;
  reviewerId: string;
  reviewerName?: string | null;
  reviewedAt: string;
};

export type ChecklistItem = {
  id: string;
  label: string;
  type: 'text' | 'long' | 'number' | 'boolean' | 'conformity' | 'choice' | 'date';
  required?: boolean;
  options?: string[];
  observationRequired?: boolean;
  evidenceRequired?: boolean;
};

export type ChecklistSection = {
  id: string;
  title: string;
  items: ChecklistItem[];
};

export type Inspection = {
  id: string;
  client: string;
  site: string;
  equipment: string;
  scheduledAt: string;
  scheduledFor?: string;
  priority: InspectionPriority;
  status: InspectionStatus;
  instructions: string;
  startedAt?: string;
  version?: number;
  review?: InspectionReview | null;
};

const inspections: Inspection[] = [
  { id: 'insp-001', client: 'Usina Vale do Sol', site: 'Unidade Central', equipment: 'Transformador TR-04', scheduledAt: 'Hoje, 14:30', priority: 'HIGH', status: 'ASSIGNED', instructions: 'Verifique conexões, ruídos anormais e a temperatura do equipamento.' },
  { id: 'insp-002', client: 'Distribuidora Norte', site: 'Centro de Distribuição', equipment: 'Painel elétrico PE-12', scheduledAt: 'Hoje, 16:00', priority: 'MEDIUM', status: 'IN_PROGRESS', instructions: 'Siga o procedimento de bloqueio e etiquetagem antes de iniciar.' },
  { id: 'insp-003', client: 'Terminal Logístico Sul', site: 'Galpão 3', equipment: 'Gerador GE-07', scheduledAt: 'Amanhã, 09:00', priority: 'LOW', status: 'ASSIGNED', instructions: 'Inspecione nível de óleo, bateria e painel de controle.' },
  { id: 'insp-004', client: 'Indústria Horizonte', site: 'Linha de Produção B', equipment: 'Esteira ET-02', scheduledAt: 'Amanhã, 13:00', priority: 'HIGH', status: 'SUBMITTED', instructions: 'Aguarde a análise da supervisão.' },
];

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDatabase() {
  if (!databasePromise) {
    databasePromise = SQLite.openDatabaseAsync('fieldops.db').then(async (database) => {
      await database.execAsync('CREATE TABLE IF NOT EXISTS cached_inspections (id TEXT PRIMARY KEY NOT NULL, content TEXT NOT NULL)');
      return database;
    });
  }
  return databasePromise;
}

async function getCachedInspections(): Promise<Inspection[]> {
  if (Platform.OS === 'web') return inspections;
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ content: string }>('SELECT content FROM cached_inspections');
  if (rows.length) return rows.map((row) => JSON.parse(row.content) as Inspection);
  await Promise.all(inspections.map((inspection) => database.runAsync('INSERT INTO cached_inspections (id, content) VALUES (?, ?)', inspection.id, JSON.stringify(inspection))));
  return inspections;
}

const webDownloadKey = 'fieldops.downloaded-inspections';
const webChecklistKey = 'fieldops.downloaded-checklists';

function readWebJson<T>(key: string): T | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T; } catch { return undefined; }
}

async function downloadedDatabase() {
  const database = await getDatabase();
  await database.execAsync(`CREATE TABLE IF NOT EXISTS downloaded_inspections (id TEXT PRIMARY KEY NOT NULL, content TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS downloaded_checklists (inspection_id TEXT PRIMARY KEY NOT NULL, content TEXT NOT NULL);`);
  return database;
}

export async function saveDownloadedInspection(inspection: Inspection): Promise<void> {
  if (Platform.OS === 'web') {
    const current = readWebJson<Record<string, Inspection>>(webDownloadKey) ?? {};
    current[inspection.id] = inspection;
    localStorage.setItem(webDownloadKey, JSON.stringify(current));
    return;
  }
  const database = await downloadedDatabase();
  await database.runAsync('INSERT OR REPLACE INTO downloaded_inspections (id, content) VALUES (?, ?)', inspection.id, JSON.stringify(inspection));
}

export async function readDownloadedInspections(): Promise<Inspection[]> {
  if (Platform.OS === 'web') return Object.values(readWebJson<Record<string, Inspection>>(webDownloadKey) ?? {});
  const database = await downloadedDatabase();
  const rows = await database.getAllAsync<{ content: string }>('SELECT content FROM downloaded_inspections');
  return rows.map((row) => JSON.parse(row.content) as Inspection);
}

export async function deleteDownloadedInspection(id: string): Promise<void> {
  if (Platform.OS === 'web') {
    const inspectionsById = readWebJson<Record<string, Inspection>>(webDownloadKey) ?? {};
    delete inspectionsById[id];
    localStorage.setItem(webDownloadKey, JSON.stringify(inspectionsById));
    const checklists = readWebJson<Record<string, ChecklistSection[]>>(webChecklistKey) ?? {};
    delete checklists[id];
    localStorage.setItem(webChecklistKey, JSON.stringify(checklists));
    return;
  }
  const database = await downloadedDatabase();
  await database.runAsync('DELETE FROM downloaded_inspections WHERE id = ?', id);
  await database.runAsync('DELETE FROM downloaded_checklists WHERE inspection_id = ?', id);
}

export async function saveDownloadedChecklist(id: string, checklist: ChecklistSection[]): Promise<void> {
  if (Platform.OS === 'web') {
    const current = readWebJson<Record<string, ChecklistSection[]>>(webChecklistKey) ?? {};
    current[id] = checklist;
    localStorage.setItem(webChecklistKey, JSON.stringify(current));
    return;
  }
  const database = await downloadedDatabase();
  await database.runAsync('INSERT OR REPLACE INTO downloaded_checklists (inspection_id, content) VALUES (?, ?)', id, JSON.stringify(checklist));
}

export async function readDownloadedChecklist(id: string): Promise<ChecklistSection[] | null> {
  if (Platform.OS === 'web') return readWebJson<Record<string, ChecklistSection[]>>(webChecklistKey)?.[id] ?? null;
  const database = await downloadedDatabase();
  const row = await database.getFirstAsync<{ content: string }>('SELECT content FROM downloaded_checklists WHERE inspection_id = ?', id);
  return row ? JSON.parse(row.content) as ChecklistSection[] : null;
}

async function persistInspection(inspection: Inspection): Promise<void> {
  if (Platform.OS === 'web') return;
  const database = await getDatabase();
  await database.runAsync('INSERT OR REPLACE INTO cached_inspections (id, content) VALUES (?, ?)', inspection.id, JSON.stringify(inspection));
}

// This fixture has the same shape as an inspection snapshot. Once the API is
// available, this repository will replace it with the downloaded snapshot.
const defaultChecklist: ChecklistSection[] = [
  {
    id: 'initial-check',
    title: 'Verificação inicial',
    items: [
      { id: 'equipment', label: 'Identificação do equipamento', type: 'text', required: true },
      { id: 'temperature', label: 'Temperatura medida (°C)', type: 'number', required: true },
      { id: 'energized', label: 'O equipamento está energizado?', type: 'boolean', required: true },
    ],
  },
  {
    id: 'operating-conditions',
    title: 'Condições operacionais',
    items: [
      { id: 'visual', label: 'Condição visual geral', type: 'conformity', required: true },
      { id: 'risk', label: 'Nível de risco observado', type: 'choice', required: true, options: ['Baixo', 'Médio', 'Alto'] },
      { id: 'date', label: 'Data da verificação', type: 'date', required: true },
      { id: 'notes', label: 'Observações', type: 'text' },
    ],
  },
];

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Fixtures + pull downloads: downloaded rows win by id (REJECTED after sync). */
async function mergeCachedWithDownloaded(): Promise<Inspection[]> {
  const cached = await getCachedInspections();
  const downloaded = await readDownloadedInspections();
  if (!downloaded.length) return cached;
  const byId = new Map(cached.map((item) => [item.id, item]));
  for (const item of downloaded) byId.set(item.id, item);
  return [...byId.values()];
}

export async function listInspections(): Promise<Inspection[]> {
  if (usesExecutionApi()) {
    try {
      const downloaded = await fetchAssignedInspections();
      await Promise.all(downloaded.map((inspection) => saveDownloadedInspection(inspection)));
      return downloaded;
    } catch (error) {
      const cached = await readDownloadedInspections();
      if (cached.length) return cached;
      throw error;
    }
  }
  await wait(350);
  return mergeCachedWithDownloaded();
}

export async function getInspection(id: string): Promise<Inspection | null> {
  if (usesExecutionApi()) {
    try {
      const inspection = await fetchInspection(id);
      if (inspection) await saveDownloadedInspection(inspection);
      return inspection;
    } catch (error) {
      const cached = (await readDownloadedInspections()).find((inspection) => inspection.id === id) ?? null;
      if (cached) return cached;
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }
  await wait(200);
  const merged = await mergeCachedWithDownloaded();
  return merged.find((inspection) => inspection.id === id) ?? null;
}

export async function getInspectionChecklist(id: string): Promise<ChecklistSection[] | null> {
  if (usesExecutionApi()) {
    try {
      const checklist = await fetchChecklist(id);
      await saveDownloadedChecklist(id, checklist);
      return checklist;
    } catch (error) {
      const cached = await readDownloadedChecklist(id);
      if (cached) return cached;
      throw error;
    }
  }
  const inspection = await getInspection(id);
  return inspection ? defaultChecklist : null;
}

/** Registra o horário de início e muda a inspeção para em andamento. */
export async function startInspection(id: string): Promise<void> {
  const startedAt = new Date().toISOString();
  const location = await captureDeviceLocation();
  if (location) await saveInspectionLocation(id, location);
  if (usesExecutionApi()) {
    try {
      const current = await fetchInspection(id);
      if (current && current.status !== 'IN_PROGRESS') await startAssignedInspection(id, startedAt, location);
    } catch (error) {
      if (!isConnectivityFailure(error)) throw error;
      const cached = (await readDownloadedInspections()).find((inspection) => inspection.id === id);
      if (!cached) throw new Error('Não foi possível abrir a inspeção sem uma cópia baixada.');
      cached.status = 'IN_PROGRESS';
      cached.startedAt = startedAt;
      await saveDownloadedInspection(cached);
      await enqueueChange(id, 'START', { startedAtDevice: startedAt, location });
    }
    return;
  }
  const inspection = inspections.find((item) => item.id === id);
  if (!inspection || inspection.status !== 'ASSIGNED') return;
  inspection.status = 'IN_PROGRESS';
  inspection.startedAt = startedAt;
  await persistInspection(inspection);
}

export async function completeInspection(id: string, signature?: { contentType: 'image/png'; dataBase64: string }): Promise<{ coordinatesSent: boolean }> {
  if (usesExecutionApi()) {
    const draft = getInspectionDraft(id);
    const checklist = await getInspectionChecklist(id);
    if (!checklist) throw new Error('O checklist não está disponível neste aparelho. Sincronize antes de ficar offline.');
    const answers = checklist.flatMap((section) => section.items).map((item) => ({
      itemId: item.id,
      valueText: draft?.answers[item.id],
      conformity: draft?.answers[item.id] === 'Não conforme' ? 'NON_CONFORMING' : draft?.answers[item.id] === 'Conforme' ? 'CONFORMING' : draft?.answers[item.id] === 'Não aplicável' ? 'NOT_APPLICABLE' : undefined,
      observation: draft?.nonConformityDescription,
    }));
    for (const item of checklist.flatMap((section) => section.items)) {
      if (item.observationRequired && draft?.answers[item.id] === 'Não conforme' && !draft.nonConformityDescription?.trim()) {
        throw new Error(`${item.label} exige uma observação.`);
      }
    }
    const location = await captureDeviceLocation();
    if (location) await saveInspectionLocation(id, location);
    try {
      const current = await fetchInspection(id);
      if (current?.status === 'SUBMITTED' || current?.status === 'APPROVED') {
        await removeDeliveredInspectionOperations(id);
        return { coordinatesSent: Boolean(location) };
      }
      if (current?.status !== 'IN_PROGRESS') {
        throw new Error('Esta inspeção não está mais em andamento. Atualize a lista antes de tentar novamente.');
      }
      const unsentAttachments = (await getPendingOperations()).filter((operation) => (
        operation.inspectionId === id &&
        (operation.operationType === 'EVIDENCE' || operation.operationType === 'NON_CONFORMITY')
      ));
      if (unsentAttachments.length) {
        throw new Error('Ainda há uma foto ou não conformidade aguardando envio. Aguarde a sincronização e tente concluir novamente.');
      }
      await completeAssignedInspection(id, current?.version ?? 0, answers, location, signature);
      await removeDeliveredInspectionOperations(id);
    } catch (error) {
      // A sincronização em segundo plano pode ter atualizado as respostas entre
      // a leitura acima e a conclusão. Nesse caso, recarrega a versão e tenta
      // uma única vez, sem transformar uma conclusão já aceita em duplicidade.
      if (error instanceof ApiError && error.status === 409 && error.code === 'VERSION_CONFLICT') {
        const refreshed = await fetchInspection(id);
        if (refreshed?.status === 'SUBMITTED' || refreshed?.status === 'APPROVED') {
          await removeDeliveredInspectionOperations(id);
          return { coordinatesSent: Boolean(location) };
        }
        if (refreshed?.status !== 'IN_PROGRESS') {
          throw new Error('Esta inspeção não está mais em andamento. Atualize a lista antes de tentar novamente.');
        }
        await completeAssignedInspection(id, refreshed?.version ?? 0, answers, location, signature);
        await removeDeliveredInspectionOperations(id);
        return { coordinatesSent: Boolean(location) };
      }
      if (error instanceof ApiError && error.status === 409 && error.code === 'INSPECTION_NOT_IN_PROGRESS') {
        const refreshed = await fetchInspection(id);
        if (refreshed?.status === 'SUBMITTED' || refreshed?.status === 'APPROVED') {
          await removeDeliveredInspectionOperations(id);
          return { coordinatesSent: Boolean(location) };
        }
        throw new Error('A inspeção não está em andamento no servidor. Volte à lista e sincronize antes de tentar novamente.');
      }
      if (!isConnectivityFailure(error)) throw error;
      const cached = (await readDownloadedInspections()).find((inspection) => inspection.id === id);
      if (!cached) throw new Error('Não foi possível concluir sem uma inspeção baixada neste aparelho.');
      cached.status = 'PENDING_SYNC';
      await saveDownloadedInspection(cached);
      await enqueueChange(id, 'COMPLETE', {
        version: cached.version ?? 0,
        completedAtDevice: new Date().toISOString(),
        location,
        answers,
        signature,
      });
    }
    return { coordinatesSent: Boolean(location) };
  }
  const inspection = inspections.find((item) => item.id === id);
  const location = await captureDeviceLocation();
  if (location) await saveInspectionLocation(id, location);
  if (inspection) {
    inspection.status = 'PENDING_SYNC';
    await persistInspection(inspection);
    await enqueueInspectionForSync(id);
  }
  return { coordinatesSent: Boolean(location) };
}

export function getPendingSyncCount(): number {
  return inspections.filter((item) => item.status === 'PENDING_SYNC').length;
}

export async function synchronizePendingInspections(): Promise<number> {
  await wait(900);
  const pending = inspections.filter((item) => item.status === 'PENDING_SYNC');
  pending.forEach((item) => { item.status = 'SUBMITTED'; });
  return pending.length;
}
