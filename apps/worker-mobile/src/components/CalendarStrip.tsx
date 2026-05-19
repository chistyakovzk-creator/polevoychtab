import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { theme } from "../theme";

function addDays(base: Date, days: number) {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

function isSameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

const WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

type Props = {
  selected: Date;
  onSelect: (date: Date) => void;
};

export function CalendarStrip({ selected, onSelect }: Props) {
  const today = new Date();
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 3));

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {days.map((day) => {
        const active = isSameDay(day, selected);
        const isToday = isSameDay(day, today);
        return (
          <Pressable
            key={day.toISOString()}
            onPress={() => onSelect(day)}
            style={[styles.chip, active && styles.chipActive]}
          >
            <Text style={[styles.weekday, active && styles.textActive]}>{WEEKDAYS[day.getDay()]}</Text>
            <Text style={[styles.dayNum, active && styles.textActive]}>{day.getDate()}</Text>
            {isToday ? <View style={[styles.dot, active && styles.dotActive]} /> : <View style={styles.dotPlaceholder} />}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, gap: 8, paddingVertical: 4 },
  chip: {
    width: 52,
    paddingVertical: 10,
    borderRadius: 14,
    alignItems: "center",
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border
  },
  chipActive: {
    backgroundColor: theme.brand,
    borderColor: theme.brand
  },
  weekday: { fontSize: 11, color: theme.muted, fontWeight: "600" },
  dayNum: { fontSize: 18, fontWeight: "800", color: theme.text, marginTop: 2 },
  textActive: { color: "#fff" },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: theme.accent,
    marginTop: 4
  },
  dotActive: { backgroundColor: "#fff" },
  dotPlaceholder: { width: 5, height: 5, marginTop: 4 }
});
