import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import * as api from "../../src/api";
import { useWorker } from "../../src/context/WorkerContext";
import { useGeoTracker } from "../../src/hooks/useGeoTracker";
import { taskTypeLabels, theme } from "../../src/theme";
import type { GeoPing } from "../../src/types";

export default function WorkScreen() {
  const router = useRouter();
  const {
    workerId,
    profile,
    activeShift,
    activeSession,
    setActiveShift,
    setActiveSession,
    refreshProfile
  } = useWorker();
  const [busy, setBusy] = useState(false);
  const [geoHistory, setGeoHistory] = useState<GeoPing[]>([]);

  const sessionActive = activeSession?.status === "active";

  useGeoTracker(activeSession?.id, workerId, sessionActive);

  const loadGeo = useCallback(async () => {
    if (!activeSession?.id) return;
    try {
      const items = await api.fetchGeoHistory(activeSession.id, workerId);
      setGeoHistory(items);
    } catch {
      setGeoHistory([]);
    }
  }, [activeSession?.id, workerId]);

  useEffect(() => {
    loadGeo();
    if (!sessionActive) return;
    const t = setInterval(loadGeo, 30_000);
    return () => clearInterval(t);
  }, [loadGeo, sessionActive]);

  const handleStart = async () => {
    const shiftId = profile?.activeClaim?.shiftId || activeShift?.id;
    if (!shiftId) {
      Alert.alert("Нет задания", "Сначала возьмите задание на главном экране.");
      return;
    }
    setBusy(true);
    try {
      const session = await api.startSession(shiftId, workerId);
      const shift = await api.fetchShiftById(shiftId);
      setActiveSession(session);
      setActiveShift(shift);
      await refreshProfile();
      Alert.alert("Смена начата", "Геопозиция отправляется каждые 5 минут.");
    } catch (e) {
      Alert.alert("Ошибка", e instanceof Error ? e.message : "Не удалось начать смену");
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    if (!activeSession?.id) return;
    setBusy(true);
    try {
      await api.stopSession(activeSession.id, workerId);
      setActiveSession(null);
      await refreshProfile();
      Alert.alert("Смена завершена", "Спасибо за работу!");
    } catch (e) {
      Alert.alert("Ошибка", e instanceof Error ? e.message : "Не удалось завершить");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Исполнение задания</Text>
        <Text style={styles.sub}>
          Начните смену — приложение будет отправлять координаты каждые 5 минут. Фото только с камеры.
        </Text>

        {activeShift ? (
          <View style={styles.card}>
            <Text style={styles.badge}>{taskTypeLabels[activeShift.taskType]}</Text>
            <Text style={styles.shiftTitle}>{activeShift.title}</Text>
            <Text style={styles.meta}>{activeShift.zoneLabel}</Text>
            {sessionActive ? (
              <View style={styles.statusLive}>
                <View style={styles.liveDot} />
                <Text style={styles.liveText}>Смена активна</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.empty}>Возьмите задание на главном экране</Text>
          </View>
        )}

        {!sessionActive ? (
          <Pressable
            style={[styles.primaryBtn, busy && styles.disabled]}
            onPress={handleStart}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>Начать смену</Text>
            )}
          </Pressable>
        ) : (
          <>
            <Pressable
              style={styles.secondaryBtn}
              onPress={() => activeShift && router.push(`/shift/${activeShift.id}`)}
            >
              <Text style={styles.secondaryBtnText}>Фотоотчёт на точке</Text>
            </Pressable>
            <Pressable
              style={[styles.dangerBtn, busy && styles.disabled]}
              onPress={handleStop}
              disabled={busy}
            >
              <Text style={styles.dangerBtnText}>Завершить смену</Text>
            </Pressable>
          </>
        )}

        {sessionActive && (
          <View style={styles.geoBlock}>
            <Text style={styles.geoTitle}>Последние геоточки</Text>
            {geoHistory.length === 0 ? (
              <Text style={styles.geoEmpty}>Первая точка появится в течение 5 минут</Text>
            ) : (
              geoHistory.slice(-5).map((ping) => (
                <Text key={ping.id} style={styles.geoRow}>
                  {new Date(ping.recordedAtISO).toLocaleTimeString("ru-RU")} — {ping.lat.toFixed(5)},{" "}
                  {ping.lng.toFixed(5)}
                </Text>
              ))
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: "800", color: theme.text },
  sub: { fontSize: 14, color: theme.textSecondary, marginTop: 6, marginBottom: 16 },
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: theme.border
  },
  badge: { fontSize: 12, fontWeight: "700", color: theme.brand },
  shiftTitle: { fontSize: 18, fontWeight: "700", marginTop: 6, color: theme.text },
  meta: { fontSize: 13, color: theme.textSecondary, marginTop: 4 },
  statusLive: { flexDirection: "row", alignItems: "center", marginTop: 12 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.success, marginRight: 8 },
  liveText: { fontWeight: "700", color: theme.success },
  empty: { color: theme.muted, textAlign: "center" },
  primaryBtn: {
    backgroundColor: theme.brand,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center"
  },
  primaryBtnText: { color: "#fff", fontWeight: "800", fontSize: 16 },
  secondaryBtn: {
    backgroundColor: theme.accent,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    marginBottom: 12
  },
  secondaryBtnText: { fontWeight: "800", fontSize: 16, color: theme.accentText },
  dangerBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: theme.danger
  },
  dangerBtnText: { color: theme.danger, fontWeight: "700" },
  disabled: { opacity: 0.6 },
  geoBlock: { marginTop: 24, backgroundColor: theme.card, borderRadius: theme.radiusSm, padding: 14 },
  geoTitle: { fontWeight: "700", marginBottom: 8, color: theme.text },
  geoEmpty: { color: theme.muted, fontSize: 13 },
  geoRow: { fontSize: 12, color: theme.textSecondary, marginBottom: 4, fontFamily: "Menlo" }
});
