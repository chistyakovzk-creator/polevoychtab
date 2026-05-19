import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Shift } from "../types";
import { taskTypeLabels, theme } from "../theme";

type Props = {
  shift: Shift;
  onPress: () => void;
  onClaim?: () => void;
  claiming?: boolean;
};

export function ShiftCard({ shift, onPress, onClaim, claiming }: Props) {
  const payLabel =
    shift.payModel === "fixed"
      ? `${shift.payValue} ₽`
      : `${shift.payValue} ₽ / ед.`;

  return (
    <Pressable style={styles.card} onPress={onPress}>
      <View style={styles.top}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{taskTypeLabels[shift.taskType] || shift.taskType}</Text>
        </View>
        <Text style={styles.pay}>{payLabel}</Text>
      </View>
      <Text style={styles.title}>{shift.title}</Text>
      <Text style={styles.meta}>{shift.zoneLabel}</Text>
      <Text style={styles.meta}>
        {new Date(shift.dateISO).toLocaleString("ru-RU", {
          day: "numeric",
          month: "long",
          hour: "2-digit",
          minute: "2-digit"
        })}
      </Text>
      <View style={styles.footer}>
        <Text style={styles.slots}>Мест: {shift.slotsLeft ?? shift.maxWorkers}</Text>
        {shift.claimedByMe ? (
          <Text style={styles.taken}>Вы взяли задание</Text>
        ) : onClaim ? (
          <Pressable
            style={styles.claimBtn}
            onPress={(e) => {
              e.stopPropagation?.();
              onClaim();
            }}
            disabled={claiming}
          >
            <Text style={styles.claimText}>{claiming ? "…" : "Взять"}</Text>
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.card,
    borderRadius: theme.radius,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: theme.border,
    ...theme.shadow
  },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  badge: {
    backgroundColor: theme.brandSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8
  },
  badgeText: { color: theme.brandDark, fontWeight: "700", fontSize: 12 },
  pay: { fontSize: 16, fontWeight: "800", color: theme.text },
  title: { fontSize: 17, fontWeight: "700", color: theme.text, marginTop: 10 },
  meta: { fontSize: 13, color: theme.textSecondary, marginTop: 4 },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 14
  },
  slots: { fontSize: 13, color: theme.muted },
  taken: { fontSize: 13, fontWeight: "700", color: theme.brand },
  claimBtn: {
    backgroundColor: theme.accent,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10
  },
  claimText: { fontWeight: "800", color: theme.accentText, fontSize: 14 }
});
