import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useWorker } from "../../src/context/WorkerContext";
import { theme } from "../../src/theme";

function StatBox({ label, value }: { label: string; value: string | number }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

export default function ProfileScreen() {
  const { profile, loading, refreshProfile } = useWorker();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refreshProfile().catch(() => {});
    setRefreshing(false);
  }, [refreshProfile]);

  if (loading && !profile) {
    return (
      <SafeAreaView style={styles.safe}>
        <ActivityIndicator color={theme.brand} style={{ marginTop: 80 }} />
      </SafeAreaView>
    );
  }

  const user = profile?.user;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <Text style={styles.title}>Профиль</Text>
        <View style={styles.hero}>
          {user?.avatarUrl ? (
            <Image source={{ uri: user.avatarUrl }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarPlaceholder]} />
          )}
          <View style={styles.heroText}>
            <Text style={styles.name}>{user?.fullName || "—"}</Text>
            <Text style={styles.city}>{user?.city}</Text>
            <Text style={styles.rating}>Рейтинг {user?.rating?.toFixed(1) ?? "—"}</Text>
          </View>
        </View>

        <View style={styles.grid}>
          <StatBox label="Выполнено" value={profile?.completedTasks ?? 0} />
          <StatBox label="На проверке" value={profile?.pendingReports ?? 0} />
          <StatBox label="Одобрено" value={profile?.approvedReports ?? 0} />
          <StatBox label="Отклонено" value={profile?.rejectedReports ?? 0} />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Заработок</Text>
          <Text style={styles.earnings}>{profile?.earnings ?? 0} ₽</Text>
          <Text style={styles.cardMeta}>
            Единиц подтверждено: {profile?.totalApprovedUnits ?? 0} · Качество {profile?.approvalRate ?? 0}%
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Контакты</Text>
          <Text style={styles.row}>Телефон: {user?.phone || "—"}</Text>
          <Text style={styles.row}>Telegram: {user?.telegram || "—"}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 24, fontWeight: "800", color: theme.text, marginBottom: 16 },
  hero: {
    flexDirection: "row",
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 16,
    alignItems: "center",
    marginBottom: 16
  },
  avatar: { width: 72, height: 72, borderRadius: 36 },
  avatarPlaceholder: { backgroundColor: theme.brandSoft },
  heroText: { marginLeft: 16, flex: 1 },
  name: { fontSize: 20, fontWeight: "800", color: theme.text },
  city: { fontSize: 14, color: theme.textSecondary, marginTop: 4 },
  rating: { fontSize: 13, color: theme.brand, fontWeight: "700", marginTop: 6 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 },
  stat: {
    width: "47%",
    backgroundColor: theme.card,
    borderRadius: theme.radiusSm,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.border
  },
  statValue: { fontSize: 22, fontWeight: "800", color: theme.text },
  statLabel: { fontSize: 12, color: theme.muted, marginTop: 4 },
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 16,
    marginBottom: 12
  },
  cardTitle: { fontSize: 13, fontWeight: "700", color: theme.muted, textTransform: "uppercase" },
  earnings: { fontSize: 28, fontWeight: "800", color: theme.brand, marginTop: 6 },
  cardMeta: { fontSize: 13, color: theme.textSecondary, marginTop: 6 },
  row: { fontSize: 15, color: theme.text, marginTop: 8 }
});
