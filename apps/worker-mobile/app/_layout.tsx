import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { WorkerProvider } from "../src/context/WorkerContext";

export default function RootLayout() {
  return (
    <WorkerProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="shift/[id]"
          options={{ headerShown: true, title: "Задание", presentation: "card" }}
        />
      </Stack>
    </WorkerProvider>
  );
}
