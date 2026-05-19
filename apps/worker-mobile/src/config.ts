import Constants from "expo-constants";
import { Platform } from "react-native";

/** Демо-исполнитель из seed бэкенда */
export const DEMO_WORKER_ID = "u-worker-1";

function defaultApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, "");

  const extra = Constants.expoConfig?.extra as { apiUrl?: string } | undefined;
  if (extra?.apiUrl && !extra.apiUrl.includes("localhost")) {
    return extra.apiUrl.replace(/\/$/, "");
  }

  if (Platform.OS === "android") {
    return "http://10.0.2.2:4000";
  }
  return "http://localhost:4000";
}

export const API_URL = defaultApiUrl();
