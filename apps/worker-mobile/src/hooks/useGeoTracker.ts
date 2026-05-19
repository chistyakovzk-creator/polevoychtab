import { useEffect, useRef } from "react";
import * as Location from "expo-location";
import { sendGeoPing } from "../api";

const INTERVAL_MS = 5 * 60 * 1000;

export function useGeoTracker(
  sessionId: string | null | undefined,
  workerId: string,
  enabled: boolean
) {
  const lastSent = useRef(0);

  useEffect(() => {
    if (!enabled || !sessionId) return;

    let cancelled = false;

    async function tick() {
      if (cancelled) return;
      const now = Date.now();
      if (now - lastSent.current < INTERVAL_MS - 5000) return;

      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== "granted") return;
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced
        });
        await sendGeoPing(sessionId!, workerId, pos.coords.latitude, pos.coords.longitude);
        lastSent.current = Date.now();
      } catch {
        /* сеть или GPS — повторим на следующем тике */
      }
    }

    tick();
    const id = setInterval(tick, INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [sessionId, workerId, enabled]);
}
