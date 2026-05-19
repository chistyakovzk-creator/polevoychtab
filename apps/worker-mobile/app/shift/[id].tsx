import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Crypto from "expo-crypto";
import * as Location from "expo-location";
import { Stack, useLocalSearchParams } from "expo-router";
import * as api from "../../src/api";
import { useWorker } from "../../src/context/WorkerContext";
import { taskTypeLabels, theme } from "../../src/theme";
import type { Shift, ShiftPoint } from "../../src/types";

type CapturedPhoto = {
  dataUrl: string;
  hash: string;
  lat: number;
  lng: number;
  capturedAtISO: string;
};

export default function ShiftDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { workerId, activeSession } = useWorker();
  const [shift, setShift] = useState<Shift | null>(null);
  const [loading, setLoading] = useState(true);
  const [point, setPoint] = useState<ShiftPoint | null>(null);
  const [photos, setPhotos] = useState<CapturedPhoto[]>([]);
  const [showCamera, setShowCamera] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [submitting, setSubmitting] = useState(false);
  const [units, setUnits] = useState("10");

  useEffect(() => {
    if (!id) return;
    api
      .fetchShiftById(id)
      .then((s) => {
        setShift(s);
        setPoint(s.points[0] ?? null);
      })
      .catch((e) => Alert.alert("Ошибка", e.message))
      .finally(() => setLoading(false));
  }, [id]);

  const openCamera = async () => {
    if (!permission?.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        Alert.alert("Камера", "Нужен доступ к камере. Загрузка из галереи запрещена.");
        return;
      }
    }
    if (activeSession?.status !== "active") {
      Alert.alert("Смена", "Сначала начните смену на вкладке «Смена».");
      return;
    }
    setShowCamera(true);
  };

  const capturePhoto = async () => {
    if (!cameraRef.current) return;
    try {
      const picture = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.65,
        skipProcessing: false
      });
      if (!picture?.base64) throw new Error("Не удалось получить снимок");

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Геолокация", "Для фотоотчёта нужна геопозиция.");
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const capturedAtISO = new Date().toISOString();
      const dataUrl = `data:image/jpeg;base64,${picture.base64}`;
      const hash = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        `${dataUrl}:${capturedAtISO}:${pos.coords.latitude}:${pos.coords.longitude}`
      );

      setPhotos((prev) => {
        if (prev.length >= 2) return prev;
        return [
          ...prev,
          {
            dataUrl,
            hash,
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            capturedAtISO
          }
        ];
      });
      setShowCamera(false);
    } catch (e) {
      Alert.alert("Ошибка", e instanceof Error ? e.message : "Не удалось сделать фото");
    }
  };

  const submitReport = async () => {
    if (!shift || !point) return;
    if (photos.length < 2) {
      Alert.alert("Фото", "Нужно два снимка с камеры (лицо и результат на точке).");
      return;
    }
    const claimedUnits = Number(units);
    if (!Number.isFinite(claimedUnits) || claimedUnits <= 0) {
      Alert.alert("Количество", "Укажите количество единиц.");
      return;
    }

    setSubmitting(true);
    try {
      const lat = photos[0].lat;
      const lng = photos[0].lng;
      await api.submitMobileReport({
        shiftId: shift.id,
        workerId,
        pointId: point.id,
        claimedUnits,
        lat,
        lng,
        capturedAtISO: photos[1].capturedAtISO,
        cameraOnly: true,
        photoHashes: [photos[0].hash, photos[1].hash],
        photoDataUrls: [photos[0].dataUrl, photos[1].dataUrl]
      });
      Alert.alert("Отправлено", "Отчёт ушёл на модерацию в панель администратора.");
      setPhotos([]);
    } catch (e) {
      Alert.alert("Ошибка", e instanceof Error ? e.message : "Не удалось отправить");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={theme.brand} />
      </View>
    );
  }

  if (showCamera) {
    return (
      <View style={styles.cameraWrap}>
        <Stack.Screen options={{ title: "Съёмка" }} />
        <CameraView
          ref={cameraRef}
          style={styles.camera}
          facing={photos.length === 0 ? "front" : "back"}
        >
          <View style={styles.cameraOverlay}>
            <Text style={styles.cameraHint}>Только камера · с геометкой · лицо в кадре</Text>
            <Pressable style={styles.shutter} onPress={capturePhoto}>
              <View style={styles.shutterInner} />
            </Pressable>
            <Pressable onPress={() => setShowCamera(false)}>
              <Text style={styles.cancelCam}>Отмена</Text>
            </Pressable>
          </View>
        </CameraView>
      </View>
    );
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: "Задание" }} />
      <Text style={styles.badge}>{shift ? taskTypeLabels[shift.taskType] : ""}</Text>
      <Text style={styles.title}>{shift?.title}</Text>
      <Text style={styles.desc}>
        {shift?.points.length} точек · {shift?.plannedUnits} ед. · оплата{" "}
        {shift?.payModel === "fixed" ? `${shift.payValue} ₽` : `${shift?.payValue} ₽/ед.`}
      </Text>

      {shift?.points.map((p) => (
        <Pressable
          key={p.id}
          style={[styles.pointRow, point?.id === p.id && styles.pointActive]}
          onPress={() => setPoint(p)}
        >
          <Text style={styles.pointAddr}>{p.address}</Text>
          <Text style={styles.pointMeta}>План: {p.plannedUnits} ед.</Text>
        </Pressable>
      ))}

      <Text style={styles.section}>Фотоотчёт (2 снимка, только камера)</Text>
      <Text style={styles.photoStatus}>
        Сделано: {photos.length}/2 · геометка: {photos[0] ? `${photos[0].lat.toFixed(4)}, ${photos[0].lng.toFixed(4)}` : "—"}
      </Text>

      <Pressable style={styles.camBtn} onPress={openCamera}>
        <Text style={styles.camBtnText}>Сделать фото {photos.length + 1}</Text>
      </Pressable>

      <Text style={styles.section}>Заявлено единиц</Text>
      <Pressable style={styles.unitsBox}>
        <Text style={styles.unitsValue}>{units}</Text>
      </Pressable>
      <View style={styles.unitsRow}>
        {["5", "10", "20", "50"].map((v) => (
          <Pressable key={v} style={styles.unitChip} onPress={() => setUnits(v)}>
            <Text>{v}</Text>
          </Pressable>
        ))}
      </View>

      <Pressable
        style={[styles.submit, (photos.length < 2 || submitting) && styles.submitDisabled]}
        onPress={submitReport}
        disabled={photos.length < 2 || submitting}
      >
        <Text style={styles.submitText}>{submitting ? "Отправка…" : "Отправить отчёт"}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.bg },
  content: { padding: 20, paddingBottom: 48 },
  centered: { flex: 1, justifyContent: "center", alignItems: "center" },
  badge: { color: theme.brand, fontWeight: "700", fontSize: 12 },
  title: { fontSize: 22, fontWeight: "800", color: theme.text, marginTop: 4 },
  desc: { fontSize: 14, color: theme.textSecondary, marginTop: 8, marginBottom: 16 },
  pointRow: {
    backgroundColor: theme.card,
    padding: 12,
    borderRadius: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: theme.border
  },
  pointActive: { borderColor: theme.brand, borderWidth: 2 },
  pointAddr: { fontWeight: "600", color: theme.text },
  pointMeta: { fontSize: 12, color: theme.muted, marginTop: 4 },
  section: { fontWeight: "700", marginTop: 20, marginBottom: 8, color: theme.text },
  photoStatus: { fontSize: 13, color: theme.textSecondary, marginBottom: 10 },
  camBtn: {
    backgroundColor: theme.brand,
    padding: 14,
    borderRadius: 12,
    alignItems: "center"
  },
  camBtnText: { color: "#fff", fontWeight: "800" },
  unitsBox: {
    backgroundColor: theme.card,
    padding: 16,
    borderRadius: 12,
    alignItems: "center"
  },
  unitsValue: { fontSize: 28, fontWeight: "800" },
  unitsRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  unitChip: {
    flex: 1,
    padding: 10,
    backgroundColor: theme.card,
    borderRadius: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: theme.border
  },
  submit: {
    marginTop: 24,
    backgroundColor: theme.accent,
    padding: 16,
    borderRadius: 14,
    alignItems: "center"
  },
  submitDisabled: { opacity: 0.5 },
  submitText: { fontWeight: "800", fontSize: 16 },
  cameraWrap: { flex: 1, backgroundColor: "#000" },
  camera: { flex: 1 },
  cameraOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    paddingBottom: 48,
    backgroundColor: "rgba(0,0,0,0.2)"
  },
  cameraHint: { color: "#fff", marginBottom: 24, fontWeight: "600", textAlign: "center", paddingHorizontal: 20 },
  shutter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 4,
    borderColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16
  },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: "#fff" },
  cancelCam: { color: "#fff", fontSize: 16 }
});
