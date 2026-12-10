import { dataSource } from '@/config/dataSource';
import { apiRequest, apiUpload } from '@/infrastructure/api/client';
import { getSession } from '@/infrastructure/storage/session';
import { normalizeEvidenceImage } from './evidenceImage';
import type {
  ChecklistSection,
  Inspection,
  InspectionPriority,
  InspectionReview,
  InspectionStatus,
} from './mockRepository';

type ApiReview = {
  decision: 'APPROVED' | 'REJECTED';
  motivo: string | null;
  reviewerId: string;
  reviewerName?: string | null;
  reviewedAt: string;
};

type ApiAssigned = {
  id: string;
  clientName: string;
  siteName: string;
  equipmentName?: string | null;
  title: string;
  instructions?: string | null;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: string;
  scheduledFor: string;
  startedAt?: string | null;
  version: number;
  review?: ApiReview | null;
};

type ApiItem = {
  id: string;
  title: string;
  description?: string | null;
  responseType: string;
  required: boolean;
  rulesJson?: string | null;
  optionsJson?: string | null;
};

type ApiSection = { title: string; order: number; items: ApiItem[] };

const PRIORITY: Record<ApiAssigned['priority'], InspectionPriority> = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'HIGH',
};

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function mapAssignedStatus(status: string): InspectionStatus {
  switch (status) {
    case 'ASSIGNED':
    case 'IN_PROGRESS':
    case 'SUBMITTED':
    case 'PENDING_SYNC':
    case 'CANCELED':
    case 'APPROVED':
    case 'REJECTED':
      return status;
    case 'UNDER_REVIEW':
      return 'SUBMITTED';
    default:
      return 'ASSIGNED';
  }
}

function mapReview(review?: ApiReview | null): InspectionReview | null | undefined {
  if (review == null) return review;
  return {
    decision: review.decision,
    motivo: review.motivo ?? null,
    reviewerId: review.reviewerId,
    reviewerName: review.reviewerName ?? null,
    reviewedAt: review.reviewedAt,
  };
}

export function toMobileInspection(api: ApiAssigned): Inspection {
  return {
    id: api.id,
    client: api.clientName,
    site: api.siteName,
    equipment: api.equipmentName || api.title,
    scheduledAt: formatWhen(api.scheduledFor),
    scheduledFor: api.scheduledFor,
    priority: PRIORITY[api.priority] ?? 'MEDIUM',
    status: mapAssignedStatus(api.status),
    instructions: api.instructions ?? '',
    startedAt: api.startedAt ?? undefined,
    version: api.version,
    review: mapReview(api.review),
  };
}

function itemType(responseType: string): ChecklistSection['items'][number]['type'] {
  switch (responseType) {
    case 'NUMBER': return 'number';
    case 'BOOLEAN': return 'boolean';
    case 'CONFORMITY': return 'conformity';
    case 'SINGLE_CHOICE': return 'choice';
    case 'DATE': return 'date';
    case 'TEXT_LONG': return 'long';
    default: return 'text';
  }
}

function toSections(sections: ApiSection[]): ChecklistSection[] {
  return sections.map((section) => ({
    id: `${section.order}-${section.title}`,
    title: section.title,
    items: section.items.map((item) => ({
      id: item.id,
      label: item.title,
      type: itemType(item.responseType),
      required: item.required,
      options: item.optionsJson ? (JSON.parse(item.optionsJson) as string[]) : undefined,
      observationRequired: item.rulesJson?.includes('"observationRequiredOnFailure":true') ?? false,
      evidenceRequired: item.rulesJson?.includes('"evidenceRequiredOnFailure":true') ?? false,
    })),
  }));
}

async function session() {
  return getSession();
}

export function usesExecutionApi(): boolean {
  return dataSource === 'api';
}

export async function fetchAssignedInspections(): Promise<Inspection[]> {
  const rows = await apiRequest<ApiAssigned[]>('/inspections/my', { session: await session() });
  return rows.map(toMobileInspection);
}

export async function fetchInspection(id: string): Promise<Inspection | null> {
  const row = await apiRequest<ApiAssigned>(`/inspections/my/${id}`, { session: await session() });
  return toMobileInspection(row);
}

export async function fetchChecklist(id: string): Promise<ChecklistSection[]> {
  const sections = await apiRequest<ApiSection[]>(`/inspections/my/${id}/checklist`, { session: await session() });
  return toSections(sections);
}

export async function confirmInspectionEquipment(id: string, qrCode: string): Promise<Inspection> {
  const row = await apiRequest<ApiAssigned>(`/inspections/my/${id}/confirm-equipment`, {
    method: 'POST',
    session: await session(),
    body: { qrCode },
  });
  return toMobileInspection(row);
}

export async function startAssignedInspection(
  id: string,
  startedAtDevice: string,
  location?: { latitude: number; longitude: number },
  /** Id estável da operação da outbox; o servidor repete a resposta em reenvios (X-Operation-Id). */
  operationId?: string,
): Promise<Inspection> {
  const row = await apiRequest<ApiAssigned>(`/inspections/my/${id}/start`, {
    method: 'POST',
    session: await session(),
    headers: operationId ? { 'X-Operation-Id': operationId } : undefined,
    body: { startedAtDevice, latitude: location?.latitude, longitude: location?.longitude },
  });
  return toMobileInspection(row);
}

export async function uploadItemEvidence(inspectionId: string, itemId: string, uri: string): Promise<void> {
  // Compacta antes do multipart: o Spring rejeita ~1 MB no limiar do form, mesmo
  // com domínio até 5 MB. Sem normalize, fotos da câmera travam em "Usar esta foto".
  const normalizedUri = await normalizeEvidenceImage(uri);
  const rawName = normalizedUri.split('/').pop()?.split('?')[0] || 'evidencia.jpg';
  const name = /\.jpe?g$/i.test(rawName) ? rawName : `${rawName.replace(/\.[^.]+$/, '') || 'evidencia'}.jpg`;
  await apiUpload(
    `/inspections/my/${inspectionId}/items/${itemId}/evidence`,
    { uri: normalizedUri, name, type: 'image/jpeg' },
    await session(),
    undefined,
  );
}

export async function registerNonConformity(inspectionId: string, itemId: string, severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', description: string): Promise<void> {
  await apiRequest(`/inspections/my/${inspectionId}/non-conformities`, {
    method: 'POST',
    session: await session(),
    body: { itemId, severity, description },
  });
}

export async function saveItemObservation(id: string, itemId: string, observation: string): Promise<void> {
  await apiRequest(`/inspections/my/${id}/items/${itemId}/observation`, {
    method: 'PUT',
    session: await session(),
    body: { observation },
  });
}

export async function completeAssignedInspection(
  id: string,
  version: number,
  answers: { itemId: string; valueText?: string; conformity?: string; observation?: string }[],
  location?: { latitude: number; longitude: number },
  signature?: { contentType: 'image/png'; dataBase64: string },
  /** Instante real da conclusão no aparelho (relevante quando o envio é adiado pela outbox). */
  completedAtDevice: string = new Date().toISOString(),
  /** Id estável da operação da outbox (X-Operation-Id): reenvio nunca conclui duas vezes. */
  operationId?: string,
): Promise<void> {
  await apiRequest(`/inspections/my/${id}/complete`, {
    method: 'POST',
    session: await session(),
    headers: operationId ? { 'X-Operation-Id': operationId } : undefined,
    body: {
      version,
      completedAtDevice,
      latitude: location?.latitude,
      longitude: location?.longitude,
      answers,
      signature,
    },
  });
}
