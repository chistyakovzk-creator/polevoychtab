export type TaskType =
  | "picket"
  | "apm_distribution"
  | "mailbox_distribution"
  | "small_tasks"
  | "poster_pasting"
  | "contacts_collection";

export interface ShiftPoint {
  id: string;
  shiftId: string;
  address: string;
  lat: number;
  lng: number;
  plannedUnits: number;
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
  status: string;
  points: ShiftPoint[];
  claimedByMe?: boolean;
  claimId?: string;
  slotsLeft?: number;
}

export interface User {
  id: string;
  fullName: string;
  role: string;
  rating: number;
  blocked: boolean;
  avatarUrl: string;
  city: string;
  phone: string;
  telegram: string;
}

export interface WorkerProfile {
  user: User;
  completedTasks: number;
  pendingReports: number;
  approvedReports: number;
  rejectedReports: number;
  totalApprovedUnits: number;
  earnings: number;
  approvalRate: number;
  activeClaim?: { id: string; shiftId: string };
  activeSession?: { id: string; shiftId: string; startedAtISO: string };
}

export interface ShiftSession {
  id: string;
  shiftId: string;
  workerId: string;
  status: string;
  startedAtISO: string;
  endedAtISO?: string;
}

export interface SupportMessage {
  id: string;
  threadOwnerId: string;
  authorId: string;
  body: string;
  createdAtISO: string;
}

export interface GeoPing {
  id: string;
  lat: number;
  lng: number;
  recordedAtISO: string;
}
