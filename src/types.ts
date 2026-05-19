export type UserRole = "admin" | "worker" | "moderator" | "operator";

export type TaskType =
  | "picket"
  | "apm_distribution"
  | "mailbox_distribution"
  | "small_tasks"
  | "poster_pasting"
  | "contacts_collection";

export type ShiftStatus = "draft" | "published" | "in_progress" | "finished";

export type VerificationStatus = "pending" | "approved" | "rejected";

export interface User {
  id: string;
  fullName: string;
  role: UserRole;
  rating: number;
  blocked: boolean;
  avatarUrl: string;
  passportPhotoUrl: string;
  city: string;
  address: string;
  phone: string;
  vkUrl: string;
  telegram: string;
}

export interface ShiftPoint {
  id: string;
  shiftId: string;
  address: string;
  lat: number;
  lng: number;
  plannedUnits: number;
}

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface Shift {
  id: string;
  title: string;
  taskType: TaskType;
  payModel: "per_unit" | "fixed";
  payValue: number;
  maxWorkers: number;
  plannedUnits: number;
  zoneLabel: string;
  dateISO: string;
  status: ShiftStatus;
  settings: Record<string, string | number | boolean>;
  areaPolygon: GeoPoint[];
  /** Несколько контуров расклейки (по одному на исполнителя); если пусто — используется только areaPolygon */
  areaPolygons?: GeoPoint[][];
  points: ShiftPoint[];
}

export interface ReportPhoto {
  id: string;
  reportId: string;
  hash: string;
  url: string;
  createdAtISO: string;
}

export interface SupportChatMessage {
  id: string;
  /** Исполнитель, к которому относится диалог (все сообщения треда имеют этот id) */
  threadOwnerId: string;
  authorId: string;
  body: string;
  createdAtISO: string;
}

export interface WorkReport {
  id: string;
  shiftId: string;
  workerId: string;
  pointId: string;
  claimedUnits: number;
  approvedUnits: number;
  lat: number;
  lng: number;
  status: VerificationStatus;
  moderatorComment?: string;
  suspicious: boolean;
  createdAtISO: string;
  photos: ReportPhoto[];
}

export type ShiftClaimStatus = "active" | "cancelled" | "completed";

export interface ShiftClaim {
  id: string;
  shiftId: string;
  workerId: string;
  status: ShiftClaimStatus;
  claimedAtISO: string;
}

export type ShiftSessionStatus = "active" | "ended";

export interface ShiftSession {
  id: string;
  shiftId: string;
  workerId: string;
  claimId: string;
  status: ShiftSessionStatus;
  startedAtISO: string;
  endedAtISO?: string;
}

export interface GeoPing {
  id: string;
  sessionId: string;
  workerId: string;
  lat: number;
  lng: number;
  recordedAtISO: string;
}

export interface WorkerProfileStats {
  user: User;
  completedTasks: number;
  pendingReports: number;
  approvedReports: number;
  rejectedReports: number;
  totalApprovedUnits: number;
  earnings: number;
  approvalRate: number;
  activeClaim?: ShiftClaim;
  activeSession?: ShiftSession;
}
