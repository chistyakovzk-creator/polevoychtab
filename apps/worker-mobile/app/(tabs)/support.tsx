import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as api from "../../src/api";
import { useWorker } from "../../src/context/WorkerContext";
import type { SupportMessage } from "../../src/types";
import { theme } from "../../src/theme";

export default function SupportScreen() {
  const { workerId } = useWorker();
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const listRef = useRef<FlatList>(null);

  const load = useCallback(async () => {
    try {
      const items = await api.fetchSupportMessages(workerId);
      setMessages(items);
    } catch {
      setMessages([]);
    } finally {
      setLoading(false);
    }
  }, [workerId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api.postSupportMessage(workerId, body);
      setText("");
      await load();
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100);
    } catch (e) {
      /* ignore */
    } finally {
      setSending(false);
    }
  };

  const renderItem = ({ item }: { item: SupportMessage }) => {
    const mine = item.authorId === workerId;
    return (
      <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther]}>
        <Text style={[styles.bubbleText, mine && styles.bubbleTextMine]}>{item.body}</Text>
        <Text style={[styles.time, mine && styles.timeMine]}>
          {new Date(item.createdAtISO).toLocaleString("ru-RU", {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit"
          })}
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <Text style={styles.title}>Поддержка</Text>
      <Text style={styles.sub}>Сообщения синхронизируются с панелью администратора на сайте</Text>
      {loading ? (
        <ActivityIndicator color={theme.brand} style={{ flex: 1 }} />
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
        />
      )}
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder="Напишите в поддержку…"
            value={text}
            onChangeText={setText}
            multiline
            maxLength={2000}
          />
          <Pressable style={[styles.sendBtn, sending && styles.sendDisabled]} onPress={send}>
            <Text style={styles.sendText}>{sending ? "…" : "→"}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.bg },
  title: { fontSize: 24, fontWeight: "800", paddingHorizontal: 20, color: theme.text },
  sub: { fontSize: 13, color: theme.textSecondary, paddingHorizontal: 20, marginBottom: 8 },
  list: { paddingHorizontal: 16, paddingBottom: 12, flexGrow: 1 },
  bubble: {
    maxWidth: "82%",
    padding: 12,
    borderRadius: 16,
    marginBottom: 10
  },
  bubbleMine: {
    alignSelf: "flex-end",
    backgroundColor: theme.brand,
    borderBottomRightRadius: 4
  },
  bubbleOther: {
    alignSelf: "flex-start",
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderBottomLeftRadius: 4
  },
  bubbleText: { fontSize: 15, color: theme.text },
  bubbleTextMine: { color: "#fff" },
  time: { fontSize: 10, color: theme.muted, marginTop: 6 },
  timeMine: { color: "rgba(255,255,255,0.75)" },
  inputRow: {
    flexDirection: "row",
    padding: 12,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    backgroundColor: theme.card
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 100,
    backgroundColor: theme.bg,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15
  },
  sendBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.brand,
    alignItems: "center",
    justifyContent: "center"
  },
  sendDisabled: { opacity: 0.5 },
  sendText: { color: "#fff", fontSize: 22, fontWeight: "700" }
});
