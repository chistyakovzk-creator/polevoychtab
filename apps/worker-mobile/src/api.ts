import { API_URL } from "./config";
import type { GeoPing, Shift, ShiftSession, SupportMessage, WorkerProfile } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {})
    }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof payload.error === "string"
        ? payload.error
        : payload.error?.message || "Ошибка запроса";
    throw new Error(message);
  }
  return payload as T;
}

export function fetchShiftsForDay(workerId: string, date: Date) {
  const iso = date.toISOString().slice(0, 10);
  return request<Shift[]>(`/api/mobile/shifts?workerId=${encodeURIComponent(workerId)}&date=${iso}`);
}

export function claimShift(shiftId: string, workerId: string) {
  return request<{ id: string }>(`/api/mobile/shifts/${shiftId}/claim`, {
    method: "POST",
    body: JSON.stringify({ workerId })
  });
}

export function startSession(shiftId: string, workerId: string) {
  return request<ShiftSession>(`/api/mobile/shifts/${shiftId}/sessions/start`, {
    method: "POST",
    body: JSON.stringify({ workerId })
  });
}

export function stopSession(sessionId: string, workerId: string) {
  return request<ShiftSession>(`/api/mobile/sessions/${sessionId}/stop`, {
    method: "POST",
    body: JSON.stringify({ workerId })
  });
}

export function sendGeoPing(sessionId: string, workerId: string, lat: number, lng: number) {
  return request<GeoPing>(`/api/mobile/sessions/${sessionId}/geo`, {
    method: "POST",
    body: JSON.stringify({ workerId, lat, lng })
  });
}

export function fetchGeoHistory(sessionId: string, workerId: string) {
  return request<GeoPing[]>(
    `/api/mobile/sessions/${sessionId}/geo?workerId=${encodeURIComponent(workerId)}`
  );
}

export function fetchProfile(workerId: string) {
  return request<WorkerProfile>(`/api/mobile/workers/${encodeURIComponent(workerId)}/profile`);
}

export function submitMobileReport(body: {
  shiftId: string;
  workerId: string;
  pointId: string;
  claimedUnits: number;
  lat: number;
  lng: number;
  capturedAtISO: string;
  cameraOnly: true;
  photoHashes: [string, string];
  photoDataUrls: [string, string];
}) {
  return request(`/api/mobile/reports`, {
    method: "POST",
    body: JSON.stringify(body)
  });
}

export function fetchSupportMessages(viewerUserId: string) {
  return request<SupportMessage[]>(
    `/api/support/messages?viewerUserId=${encodeURIComponent(viewerUserId)}`
  );
}

export function postSupportMessage(viewerUserId: string, body: string) {
  return request<SupportMessage>(`/api/support/messages`, {
    method: "POST",
    body: JSON.stringify({ viewerUserId, body })
  });
}

export function fetchShiftById(shiftId: string) {
  return request<Shift[]>(`/api/shifts`).then((items) => {
    const shift = items.find((item) => item.id === shiftId);
    if (!shift) throw new Error("Задание не найдено");
    return shift;
  });
}
