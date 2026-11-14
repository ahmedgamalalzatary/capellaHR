import { api } from '@/lib/api/client';

export type DeviceAssignmentType = 'employee' | 'branch';
export type DeviceStatus = 'active' | 'revoked';

export interface Device {
  id: number;
  assignmentType: DeviceAssignmentType;
  assignmentId: number;
  /** The employee's or branch's name, sent by the API with each device. */
  assignmentName?: string | null;
  status: DeviceStatus;
  browser: string;
  platform: string;
  pairedAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface DeviceHistoryEvent {
  event: 'paired' | 'verified' | 'revoked';
  createdAt: string;
}

export type DeviceOrderBy = 'assignment' | 'type' | 'status' | 'paired' | 'lastUsed';

export interface ListDevicesParams {
  assignmentType?: DeviceAssignmentType;
  branchId?: number;
  dateFrom?: string;
  dateTo?: string;
  orderBy?: DeviceOrderBy;
  orderDir?: 'asc' | 'desc';
  assignmentId?: number;
  status?: DeviceStatus;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface PairingRequest {
  id: number;
  /** Single-use secret; shown once and never retrievable again. */
  pairingToken: string;
}

export function listDevices(params: ListDevicesParams = {}) {
  const query = new URLSearchParams();
  if (params.assignmentType) query.set('assignmentType', params.assignmentType);
  if (params.assignmentId !== undefined) query.set('assignmentId', String(params.assignmentId));
  if (params.status) query.set('status', params.status);
  if (params.search) query.set('search', params.search);
  if (params.branchId !== undefined) query.set('branchId', String(params.branchId));
  if (params.dateFrom) query.set('dateFrom', params.dateFrom);
  if (params.dateTo) query.set('dateTo', params.dateTo);
  if (params.orderBy) query.set('orderBy', params.orderBy);
  if (params.orderDir) query.set('orderDir', params.orderDir);
  if (params.page !== undefined) query.set('page', String(params.page));
  if (params.pageSize !== undefined) query.set('pageSize', String(params.pageSize));
  const suffix = query.size > 0 ? `?${query.toString()}` : '';
  return api.getPage<Device>(`/devices${suffix}`);
}

export function getDeviceHistory(id: number) {
  return api.get<DeviceHistoryEvent[]>(`/devices/${id}/history`);
}

export function createPairing(input: { assignmentType: DeviceAssignmentType; assignmentId: number }) {
  return api.post<PairingRequest>('/devices/pairings', input);
}

export interface CompletePairingInput {
  installationMarker: string;
  browser: string;
  platform: string;
}

/** Public: consumes the one-time link and binds it to this browser installation. */
export function completeDevicePairing(token: string, input: CompletePairingInput) {
  return api.post<Device>(`/devices/pairings/${token}/complete`, input);
}

export function cancelPairing(id: number) {
  return api.delete<void>(`/devices/pairings/${id}`);
}

/** Permanent: a revoked device must pair from scratch to be used again. */
export function revokeDevice(id: number) {
  return api.delete<void>(`/devices/${id}`);
}
