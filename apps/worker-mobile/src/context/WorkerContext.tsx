import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { DEMO_WORKER_ID } from "../config";
import * as api from "../api";
import type { Shift, ShiftSession, WorkerProfile } from "../types";

type WorkerContextValue = {
  workerId: string;
  profile: WorkerProfile | null;
  activeShift: Shift | null;
  activeSession: ShiftSession | null;
  refreshProfile: () => Promise<void>;
  setActiveShift: (shift: Shift | null) => void;
  setActiveSession: (session: ShiftSession | null) => void;
  loading: boolean;
};

const WorkerContext = createContext<WorkerContextValue | null>(null);

export function WorkerProvider({ children }: { children: React.ReactNode }) {
  const workerId = DEMO_WORKER_ID;
  const [profile, setProfile] = useState<WorkerProfile | null>(null);
  const [activeShift, setActiveShift] = useState<Shift | null>(null);
  const [activeSession, setActiveSession] = useState<ShiftSession | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshProfile = useCallback(async () => {
    const data = await api.fetchProfile(workerId);
    setProfile(data);
    if (data.activeSession) {
      setActiveSession(data.activeSession as ShiftSession);
      try {
        const shift = await api.fetchShiftById(data.activeSession.shiftId);
        setActiveShift(shift);
      } catch {
        setActiveShift(null);
      }
    } else {
      setActiveSession(null);
    }
  }, [workerId]);

  useEffect(() => {
    refreshProfile()
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [refreshProfile]);

  const value = useMemo(
    () => ({
      workerId,
      profile,
      activeShift,
      activeSession,
      refreshProfile,
      setActiveShift,
      setActiveSession,
      loading
    }),
    [workerId, profile, activeShift, activeSession, refreshProfile, loading]
  );

  return <WorkerContext.Provider value={value}>{children}</WorkerContext.Provider>;
}

export function useWorker() {
  const ctx = useContext(WorkerContext);
  if (!ctx) throw new Error("useWorker вне WorkerProvider");
  return ctx;
}
