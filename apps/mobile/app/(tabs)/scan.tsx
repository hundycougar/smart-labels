import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { CameraView, useCameraPermissions, type CameraMountError } from "expo-camera";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useRouter } from "expo-router";
import { parseLabelCodeFromInput } from "@smartlabels/shared";
import { mobileApi } from "../../src/lib/api";
import { colors } from "../../src/lib/theme";

interface BatchTarget {
  shortCode: string;
  containerId: string | null;
  containerName: string;
  isClaimed: boolean;
}

const PENDING_BATCH_STORAGE_KEY = "smartlabels_pending_batch_target";

export default function ScanScreen() {
  const router = useRouter();
  const pendingResultCheckedRef = useRef(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [manualCode, setManualCode] = useState("");
  const [locked, setLocked] = useState(false);
  const [statusText, setStatusText] = useState("Point camera at a Smart Label QR sticker");

  // Rapid-Fire Batch Packing Mode state
  const [batchMode, setBatchMode] = useState(false);
  const [packedCount, setPackedCount] = useState(0);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchCapturing, setBatchCapturing] = useState(false);
  const [batchTarget, setBatchTarget] = useState<BatchTarget | null>(null);
  const [batchNameInput, setBatchNameInput] = useState("");

  // Lifecycle guards so hidden tabs and backgrounded app release Android Camera2 hardware
  const [isFocused, setIsFocused] = useState(false);
  const [cameraReadyToMount, setCameraReadyToMount] = useState(false);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === "active");
  const [cameraKey, setCameraKey] = useState(0);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const active = nextState === "active";
      setIsAppActive(active);
      if (!active) {
        setCameraReady(false);
      } else {
        setCameraKey((k) => k + 1);
      }
    });
    return () => sub.remove();
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLocked(false);
      setCameraError(null);
      setCameraReady(false);
      setStatusText(
        batchMode
          ? "Batch Pack: scan next QR sticker"
          : "Point camera at a Smart Label QR sticker",
      );
      setIsFocused(true);
      setCameraReadyToMount(false);

      // Brief settle delay lets any closing native camera intent finish releasing Camera2
      const timer = setTimeout(() => {
        setCameraKey((k) => k + 1);
        setCameraReadyToMount(true);
      }, 150);

      return () => {
        clearTimeout(timer);
        setIsFocused(false);
        setCameraReadyToMount(false);
        setCameraReady(false);
      };
    }, [batchMode]),
  );

  const handleResetCamera = () => {
    setLocked(false);
    setBatchCapturing(false);
    setBatchTarget(null);
    setCameraError(null);
    setCameraReady(false);
    setStatusText("Restarting camera...");
    setCameraKey((k) => k + 1);
  };

  const handleMountError = (event: CameraMountError) => {
    setCameraReady(false);
    setCameraError(event.message || "Camera failed to start.");
    setStatusText("Camera unavailable. Tap Reset Camera or enter the code below.");
  };

  const rearmScanner = (message: string) => {
    setBatchTarget(null);
    setBatchCapturing(false);
    setBatchBusy(false);
    setLocked(false);
    setStatusText(message);
    setCameraReady(false);
    setCameraKey((k) => k + 1);
  };

  const handleBatchLookup = async (code: string) => {
    setBatchBusy(true);
    setStatusText(`Looking up ${code}...`);
    try {
      const lookup = await mobileApi.lookupLabel(code);
      if (lookup.status === "retired") {
        rearmScanner(`Sticker ${code} is retired. Scan another sticker.`);
        return;
      }
      if (lookup.status === "claimed") {
        setBatchTarget({
          shortCode: code,
          containerId: lookup.container.id,
          containerName: lookup.container.name,
          isClaimed: true,
        });
        setBatchNameInput(lookup.container.name);
      } else {
        const defaultName = `Bin ${code}`;
        setBatchTarget({
          shortCode: code,
          containerId: null,
          containerName: defaultName,
          isClaimed: false,
        });
        setBatchNameInput(defaultName);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Lookup failed.";
      rearmScanner(`${msg} Scan next sticker.`);
    } finally {
      setBatchBusy(false);
    }
  };

  const completeBatchCapture = async (
    target: BatchTarget,
    chosenName: string,
    usedDefaultName: boolean,
    asset: ImagePicker.ImagePickerAsset,
  ) => {
    setBatchCapturing(true);
    setBatchBusy(true);
    setCameraReady(false);
    setStatusText(`Creating/saving ${chosenName}...`);

    try {
      let containerId = target.containerId;
      let finalName = chosenName;
      if (!containerId) {
        const created = await mobileApi.createContainer({
          name: chosenName,
          labelCode: target.shortCode,
        });
        containerId = created.container.id;
      }

      setStatusText("Optimizing photo & running Amazon Nova AI...");
      const full = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: Math.min(1568, asset.width || 1568) } }],
        { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG },
      );
      const thumb = await ImageManipulator.manipulateAsync(
        full.uri,
        [{ resize: { width: 400 } }],
        { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG },
      );

      const upload = await mobileApi.requestPhotoUploadUrl(containerId, full.width, full.height);
      await Promise.all([
        mobileApi.uploadLocalFile(upload.fullUploadUrl, full.uri),
        mobileApi.uploadLocalFile(upload.thumbUploadUrl, thumb.uri),
      ]);

      const analysis = await mobileApi.analyzePhoto(containerId, upload.photoId);

      if (usedDefaultName && analysis.suggestedContainerName) {
        finalName = analysis.suggestedContainerName;
        await mobileApi
          .updateContainer(containerId, { name: finalName })
          .catch(() => undefined);
      }

      if (analysis.newItems.length > 0) {
        await mobileApi.saveItemsBatch(containerId, {
          mode: "upsert",
          items: analysis.newItems.map((d) => ({
            sourcePhotoId: upload.photoId,
            name: d.name,
            quantity: Math.max(1, d.quantity),
            category: d.category,
            tags: d.tags,
            notes: d.notes,
            source: "ai",
            bbox: d.bbox,
          })),
        });
      }

      setPackedCount((n) => n + 1);
      rearmScanner(
        `Packed ${finalName} (${analysis.newItems.length} items). Scan next sticker.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Batch pack failed.";
      rearmScanner(`Error: ${msg}`);
    }
  };

  useEffect(() => {
    if (pendingResultCheckedRef.current || Platform.OS !== "android") return;
    pendingResultCheckedRef.current = true;
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(PENDING_BATCH_STORAGE_KEY);
        if (!raw) return;
        const pending = await ImagePicker.getPendingResultAsync();
        await AsyncStorage.removeItem(PENDING_BATCH_STORAGE_KEY);
        const item = Array.isArray(pending) ? pending[0] : pending;
        if (!item || !("canceled" in item) || item.canceled || !item.assets?.[0]) {
          return;
        }
        const saved = JSON.parse(raw) as {
          target: BatchTarget;
          chosenName: string;
          usedDefaultName: boolean;
        };
        if (saved?.target && saved.chosenName) {
          setBatchMode(true);
          await completeBatchCapture(
            saved.target,
            saved.chosenName,
            Boolean(saved.usedDefaultName),
            item.assets[0],
          );
        }
      } catch {
        await AsyncStorage.removeItem(PENDING_BATCH_STORAGE_KEY).catch(() => undefined);
      }
    })();
  }, []);

  const handleBatchSnapAndSave = async () => {
    if (!batchTarget) return;
    const target = batchTarget;
    const chosenName = batchNameInput.trim() || `Bin ${target.shortCode}`;
    const usedDefaultName = !target.isClaimed && chosenName === `Bin ${target.shortCode}`;

    setBatchTarget(null);
    // Unmount CameraView and give Android Camera2 180ms to release hardware
    setBatchCapturing(true);
    setBatchBusy(true);
    setCameraReady(false);
    setStatusText(`Opening camera for ${chosenName}...`);

    try {
      await new Promise((resolve) => setTimeout(resolve, 180));

      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        rearmScanner("Camera permission denied. Scan next sticker.");
        return;
      }

      await AsyncStorage.setItem(
        PENDING_BATCH_STORAGE_KEY,
        JSON.stringify({ target, chosenName, usedDefaultName }),
      );

      const picked = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        quality: 0.85,
      });

      await AsyncStorage.removeItem(PENDING_BATCH_STORAGE_KEY);

      if (picked.canceled || !picked.assets[0]) {
        rearmScanner("Cancelled photo. Ready to scan next sticker.");
        return;
      }

      await completeBatchCapture(target, chosenName, usedDefaultName, picked.assets[0]);
    } catch (err) {
      await AsyncStorage.removeItem(PENDING_BATCH_STORAGE_KEY).catch(() => undefined);
      const msg = err instanceof Error ? err.message : "Batch pack failed.";
      rearmScanner(`Error: ${msg}`);
    }
  };

  const handleResolvedInput = (raw: string) => {
    if (locked || batchBusy) return;
    const code = parseLabelCodeFromInput(raw);
    if (!code) {
      setStatusText("Not a valid Smart Label QR code.");
      return;
    }
    setLocked(true);
    setManualCode("");
    if (batchMode) {
      void handleBatchLookup(code);
      return;
    }
    setStatusText(`Opening ${code}...`);
    router.push(`/l/${code}`);
  };

  const shouldMountCamera =
    Boolean(permission?.granted) &&
    isFocused &&
    isAppActive &&
    cameraReadyToMount &&
    !batchCapturing &&
    !cameraError;

  return (
    <View style={styles.root}>
      {/* Batch Pack Mode Header Bar */}
      <View style={styles.batchBar}>
        <Pressable
          style={[styles.batchToggle, batchMode && styles.batchToggleActive]}
          onPress={() => {
            const next = !batchMode;
            setBatchMode(next);
            setLocked(false);
            setStatusText(
              next
                ? "Batch Pack ON: scan sticker -> snap photo -> auto-save"
                : "Point camera at a TagMyBins QR sticker",
            );
          }}
        >
          <Ionicons
            name="flash-outline"
            size={15}
            color={batchMode ? "#ffffff" : colors.ink}
          />
          <Text style={[styles.batchToggleText, batchMode && { color: "#ffffff" }]}>
            Batch Pack Mode {batchMode ? "ON" : "OFF"}
          </Text>
        </Pressable>
        {batchMode && (
          <View style={styles.packedPill}>
            <Text style={styles.packedPillText}>Packed: {packedCount}</Text>
          </View>
        )}
      </View>
      <View style={styles.modeHintBar}>
        <Text style={styles.modeHintText}>
          {batchMode
            ? "Batch Pack mode: scan sticker -> snap open bin -> AI saves automatically and readies the next scan."
            : "Standard mode: point at a TagMyBins QR sticker to open its bin or link a new sticker."}
        </Text>
      </View>

      {permission?.granted ? (
        <View style={styles.cameraWrap}>
          {shouldMountCamera && (
            <CameraView
              key={cameraKey}
              style={StyleSheet.absoluteFill}
              facing="back"
              active={isFocused && isAppActive && !batchCapturing}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onCameraReady={() => {
                setCameraReady(true);
                setCameraError(null);
              }}
              onMountError={handleMountError}
              onBarcodeScanned={
                locked || batchBusy ? undefined : ({ data }) => handleResolvedInput(data)
              }
            />
          )}

          {cameraError ? (
            <View style={styles.cameraOverlayMsg}>
              <Text style={styles.overlayTitle}>Camera Locked or Unavailable</Text>
              <Text style={styles.overlaySub}>{cameraError}</Text>
              <Pressable style={styles.primaryBtn} onPress={handleResetCamera}>
                <Text style={styles.primaryBtnText}>Reset Camera</Text>
              </Pressable>
            </View>
          ) : batchBusy ? (
            <View style={styles.cameraOverlayMsg}>
              <ActivityIndicator size="large" color={colors.accent} />
              <Text style={styles.overlayTitle}>{statusText}</Text>
              <Text style={styles.overlaySub}>
                Keep this screen open while AI catalogs your container.
              </Text>
            </View>
          ) : (
            <>
              <View
                style={[styles.reticle, batchMode && { borderColor: colors.teal }]}
                pointerEvents="none"
              />
              {!cameraReady && (
                <View style={styles.loadingBadge} pointerEvents="none">
                  <ActivityIndicator size="small" color="#ffffff" />
                  <Text style={styles.loadingText}>Starting camera...</Text>
                </View>
              )}
            </>
          )}
        </View>
      ) : (
        <View style={styles.permissionBox}>
          <Text style={styles.permissionTitle}>Camera Access Needed</Text>
          <Text style={styles.permissionSub}>
            Allow camera access to scan Smart Label QR stickers directly on Android.
          </Text>
          <Pressable style={styles.primaryBtn} onPress={() => void requestPermission()}>
            <Text style={styles.primaryBtnText}>Enable Camera</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.manualPanel}>
        <View style={styles.statusRow}>
          <Text style={styles.statusText}>{statusText}</Text>
          {permission?.granted && !batchBusy && (
            <Pressable style={styles.resetLinkBtn} onPress={handleResetCamera} hitSlop={8}>
              <Text style={styles.resetLinkText}>Reset Camera</Text>
            </Pressable>
          )}
        </View>
        <Text style={styles.manualHint}>
          No sticker yet? Use the Print Labels tab to print QR sheets, or enter an 8-character code below.
        </Text>
        <View style={styles.manualRow}>
          <TextInput
            style={styles.input}
            placeholder="Or enter code: 7K9M-2P4X"
            placeholderTextColor={colors.inkMuted}
            autoCapitalize="characters"
            value={manualCode}
            onChangeText={setManualCode}
          />
          <Pressable
            style={styles.darkBtn}
            onPress={() => handleResolvedInput(manualCode)}
            disabled={batchBusy}
          >
            <Text style={styles.darkBtnText}>{batchMode ? "Pack" : "Open"}</Text>
          </Pressable>
        </View>
      </View>

      {/* Batch Pack Quick Confirm Modal */}
      <Modal visible={Boolean(batchTarget)} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {batchTarget?.isClaimed ? "Add Photo to Bin" : "Pack New Bin"}
            </Text>
            <Text style={styles.modalSub}>
              Sticker: {batchTarget?.shortCode}
              {batchTarget?.isClaimed
                ? ` (linked to ${batchTarget.containerName})`
                : " — leave default name to auto-name with Amazon Nova AI"}
            </Text>
            {!batchTarget?.isClaimed && (
              <TextInput
                style={styles.input}
                placeholder="Container name (optional)"
                value={batchNameInput}
                onChangeText={setBatchNameInput}
              />
            )}
            <Pressable
              style={styles.primaryBtn}
              onPress={() => void handleBatchSnapAndSave()}
            >
              <Text style={[styles.primaryBtnText, { textAlign: "center" }]}>
                {batchTarget?.isClaimed
                  ? "Snap Photo & Auto-Add Items"
                  : "Snap Photo & Auto-Save Bin"}
              </Text>
            </Pressable>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {batchTarget?.isClaimed && batchTarget.containerId && (
                <Pressable
                  style={[styles.outlineBtn, { flex: 1 }]}
                  onPress={() => {
                    const cid = batchTarget.containerId!;
                    rearmScanner("Ready to scan next sticker.");
                    router.push(`/container/${cid}`);
                  }}
                >
                  <Text style={styles.outlineBtnText}>Open Bin</Text>
                </Pressable>
              )}
              <Pressable
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => rearmScanner("Skipped sticker. Ready to scan next.")}
              >
                <Text style={styles.outlineBtnText}>Skip</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bgPaper },
  batchBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 8,
  },
  batchToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bgPaper,
  },
  batchToggleActive: {
    backgroundColor: colors.teal,
    borderColor: colors.teal,
  },
  batchToggleText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.ink,
  },
  packedPill: {
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  packedPillText: {
    fontSize: 12,
    fontWeight: "800",
    color: colors.accent,
  },
  modeHintBar: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.bgSubtle,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modeHintText: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
  },
  cameraWrap: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "#111827" },
  reticle: {
    width: 220,
    height: 220,
    borderWidth: 3,
    borderColor: colors.accent,
    borderRadius: 18,
  },
  loadingBadge: {
    position: "absolute",
    bottom: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(17, 24, 39, 0.78)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  loadingText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "600",
  },
  cameraOverlayMsg: {
    padding: 24,
    alignItems: "center",
    gap: 10,
  },
  overlayTitle: {
    color: "#ffffff",
    fontSize: 17,
    fontWeight: "800",
    textAlign: "center",
  },
  overlaySub: {
    color: "#d4d4d8",
    fontSize: 13,
    textAlign: "center",
  },
  permissionBox: {
    flex: 1,
    padding: 28,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  permissionTitle: { fontSize: 20, fontWeight: "800", color: colors.ink },
  permissionSub: { fontSize: 14, color: colors.inkMuted, textAlign: "center" },
  primaryBtn: {
    marginTop: 4,
    backgroundColor: colors.accent,
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderRadius: 8,
    alignItems: "center",
  },
  primaryBtnText: { color: "#fff", fontSize: 14, fontWeight: "700" },
  outlineBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: "center",
  },
  outlineBtnText: { color: colors.ink, fontSize: 13, fontWeight: "700" },
  manualPanel: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    padding: 16,
    gap: 10,
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  statusText: { flex: 1, fontSize: 13, color: colors.inkMuted },
  resetLinkBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bgPaper,
  },
  resetLinkText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.ink,
  },
  manualHint: { fontSize: 12, lineHeight: 16, color: colors.inkMuted },
  manualRow: { flexDirection: "row", gap: 8 },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: "#fff",
    flexGrow: 1,
  },
  darkBtn: {
    backgroundColor: colors.ink,
    paddingHorizontal: 18,
    borderRadius: 8,
    justifyContent: "center",
  },
  darkBtnText: { color: "#fff", fontSize: 14, fontWeight: "700" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 20,
    gap: 12,
  },
  modalTitle: { fontSize: 19, fontWeight: "800", color: colors.ink },
  modalSub: { fontSize: 13, color: colors.inkMuted },
});
