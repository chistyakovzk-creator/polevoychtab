import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { CalendarStrip } from "../../src/components/CalendarStrip";
import { ShiftCard } from "../../src/components/ShiftCard";
import { useWorker } from "../../src/context/WorkerContext";
import * as api from "../../src/api";
import type { Shift } from "../../src/types";
import { theme } from "../../src/theme";

export default function HomeScreen() {
  const router = useRouter();
  const { workerId, profile, refreshProfile } = useWorker();
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [claimingId, setClaimingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const items = await api.fetchShiftsForDay(workerId, selectedDate);
      setShifts(items);
    } catch (e) {
      Alert.alert("Ошибка", e instanceof Error ? e.message : "Не удалось загрузить задания");
    } finally {
      setLoading(false);
    }
  }, [workerId, selectedDate]);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    await Promise.all([load(), refreshProfile()]);
  }, [load, refreshProfile]);

  const handleClaim = async (shift: Shift) => {
    setClaimingId(shift.id);
    try {
      await api.claimShift(shift.id, workerId);
      await load();
      await refreshProfile();
      Alert.alert("Готово", "Задание взято. Перейдите на вкладку «Смена» и нажмите «Начать смену».");
    } catch (e) {
      Alert.alert("Не удалось", e instanceof Error ? e.message : "Ошибка");
    } finally {
      setClaimingId(null);
    }
  };

  const name = profile?.user.fullName?.split(" ")[0] || "Исполнитель";

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <Text style={styles.greet}>Привет, {name}</Text>
        <Text style={styles.sub}>Задания от администратора на выбранный день</Text>
      </View>
      <CalendarStrip selected={selectedDate} onSelect={setSelectedDate} />
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={onRefresh} />}
      >
        {loading && shifts.length === 0 ? (
          <ActivityIndicator color={theme.brand} style={{ marginTop: 40 }} />
        ) : shifts.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>Нет заданий</Text>
            <Text style={styles.emptyText}>На этот день администратор пока ничего не опубликовал.</Text>
          </View>
        ) : (
          shifts.map((shift) => (
            <ShiftCard
              key={shift.id}
              shift={shift}
              claiming={claimingId === shift.id}
              onPress={() => router.push(`/shift/${shift.id}`)}
              onClaim={shift.claimedByMe ? undefined : () => handleClaim(shift)}
            />
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  greet: { fontSize: 26, fontWeight: "800", color: theme.text },
  sub: { fontSize: 14, color: theme.textSecondary, marginTop: 4 },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 16, paddingBottom: 24 },
  empty: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 24,
    alignItems: "center",
    marginTop: 20
  },
  emptyTitle: { fontSize: 18, fontWeight: "700", color: theme.text },
  emptyText: { fontSize: 14, color: theme.textSecondary, textAlign: "center", marginTop: 8 }
});
