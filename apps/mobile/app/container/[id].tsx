import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import type {
  BBoxNorm,
  ContainerDetail,
  DraftItem,
  Item,
  Location,
  QuantityUpdate,
} from "@smartlabels/shared";
import { InteractivePhotoOverlay } from "../../src/components/InteractivePhotoOverlay";
import { mobileApi } from "../../src/lib/api";
import {
  enqueueManualItem,
  enqueueOfflinePhoto,
  getCachedContainerDetail,
  isLikelyNetworkError,
  saveContainerDetailCache,
} from "../../src/lib/offlineCache";
import { colors } from "../../src/lib/theme";
import { useWorkspace } from "../../src/lib/WorkspaceContext";

function formatUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function parseDollarsToCents(raw: string): number | null {
  const clean = raw.replace(/[$,\s]/g, "");
  if (!clean) return null;
  const num = Number(clean);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export default function ContainerDetailScreen() {
  const { id, autoCapture } = useLocalSearchParams<{ id: string; autoCapture?: string }>();
  const router = useRouter();
  const { activeWorkspaceId } = useWorkspace();
  const autoCaptureTriggeredRef = useRef(false);
  const pendingResultCheckedRef = useRef(false);
  const [container, setContainer] = useState<ContainerDetail | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [locations, setLocations] = useState<Location[]>([]);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rich AI draft review state
  const [draftModalVisible, setDraftModalVisible] = useState(false);
  const [suggestedName, setSuggestedName] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [qtyUpdates, setQtyUpdates] = useState<QuantityUpdate[]>([]);
  const [acceptedUpdateIds, setAcceptedUpdateIds] = useState<Set<string>>(new Set());
  const [draftPhotoId, setDraftPhotoId] = useState<string | null>(null);

  // Manual / edit item modal state
  const [itemModalVisible, setItemModalVisible] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [pendingPin, setPendingPin] = useState<BBoxNorm | null>(null);
  const [itemName, setItemName] = useState("");
  const [itemQty, setItemQty] = useState("1");
  const [itemCategory, setItemCategory] = useState("");
  const [itemValueUsd, setItemValueUsd] = useState("");
  const [itemSerial, setItemSerial] = useState("");
  const [itemPurchaseDate, setItemPurchaseDate] = useState("");

  // Check-out modal state
  const [checkoutItem, setCheckoutItem] = useState<Item | null>(null);
  const [checkoutTarget, setCheckoutTarget] = useState("");

  // Container settings modal state
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [editName, setEditName] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editLocationId, setEditLocationId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      const [cRes, lRes] = await Promise.all([
        mobileApi.getContainer(id),
        mobileApi.listLocations(),
      ]);
      setIsOffline(false);
      setContainer(cRes.container);
      setLocations(lRes.locations);
      setActivePhotoId((prev) => prev ?? cRes.container.photos[0]?.id ?? null);
      await saveContainerDetailCache(activeWorkspaceId, cRes.container);
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const cached = await getCachedContainerDetail(activeWorkspaceId, id);
        if (cached) {
          setIsOffline(true);
          setContainer(cached);
          setActivePhotoId((prev) => prev ?? cached.photos[0]?.id ?? null);
          setError(null);
        } else {
          setError("Offline and this container is not cached yet.");
        }
      } else {
        setError(err instanceof Error ? err.message : "Failed to load container.");
      }
    } finally {
      setLoading(false);
    }
  }, [id, activeWorkspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const activePhoto = useMemo(
    () => container?.photos.find((p) => p.id === activePhotoId) ?? container?.photos[0] ?? null,
    [container, activePhotoId],
  );

  const numberedItems = useMemo(() => {
    let pin = 1;
    return (container?.items ?? []).map((it) => {
      const showOnActive =
        Boolean(it.bbox) &&
        (!activePhoto || !it.sourcePhotoId || it.sourcePhotoId === activePhoto.id);
      return { ...it, pinNumber: showOnActive ? pin++ : 0 };
    });
  }, [container, activePhoto]);

  const activePhotoItems = useMemo(
    () => numberedItems.filter((it) => it.pinNumber > 0),
    [numberedItems],
  );

  const processAsset = async (asset: ImagePicker.ImagePickerAsset) => {
    if (!container) return;
    setScanning(true);
    setError(null);
    let fullUri = "";
    let thumbUri = "";
    let fullW = 1200;
    let fullH = 800;
    try {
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
      fullUri = full.uri;
      thumbUri = thumb.uri;
      fullW = full.width;
      fullH = full.height;

      const upload = await mobileApi.requestPhotoUploadUrl(container.id, full.width, full.height);
      await Promise.all([
        mobileApi.uploadLocalFile(upload.fullUploadUrl, full.uri),
        mobileApi.uploadLocalFile(upload.thumbUploadUrl, thumb.uri),
      ]);

      const analysis = await mobileApi.analyzePhoto(container.id, upload.photoId);
      setSuggestedName(analysis.suggestedContainerName);
      setDraftItems(analysis.newItems);
      setQtyUpdates(analysis.quantityUpdates);
      setAcceptedUpdateIds(new Set(analysis.quantityUpdates.map((u) => u.existingItemId)));
      setDraftPhotoId(upload.photoId);
      await load();
      setActivePhotoId(upload.photoId);
      setDraftModalVisible(true);
    } catch (err) {
      if (isLikelyNetworkError(err) && fullUri && thumbUri) {
        await enqueueOfflinePhoto(activeWorkspaceId, container.id, fullUri, thumbUri, fullW, fullH);
        setIsOffline(true);
        Alert.alert(
          "Saved Offline",
          "Photo queued locally. It will upload and run AI scanning when you are back online.",
        );
      } else {
        setError(err instanceof Error ? err.message : "Failed to analyze photo.");
      }
    } finally {
      setScanning(false);
    }
  };

  const handleCaptureCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setError("Camera permission is required to photograph containers.");
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.85,
    });
    if (!picked.canceled && picked.assets[0]) {
      await processAsset(picked.assets[0]);
    }
  };

  const handlePickGallery = async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.85,
    });
    if (!picked.canceled && picked.assets[0]) {
      await processAsset(picked.assets[0]);
    }
  };

  useEffect(() => {
    if (!container || pendingResultCheckedRef.current || Platform.OS !== "android") return;
    pendingResultCheckedRef.current = true;
    void (async () => {
      try {
        const pending = await ImagePicker.getPendingResultAsync();
        const item = Array.isArray(pending) ? pending[0] : pending;
        if (item && "canceled" in item && !item.canceled && item.assets?.[0]) {
          await processAsset(item.assets[0]);
        }
      } catch {
        // Ignore unavailable or stale pending camera result
      }
    })();
  }, [container]);

  useEffect(() => {
    if (
      autoCapture !== "1" ||
      !container ||
      container.photos.length > 0 ||
      autoCaptureTriggeredRef.current
    ) {
      return;
    }
    autoCaptureTriggeredRef.current = true;
    const timer = setTimeout(() => {
      void handleCaptureCamera();
    }, 250);
    return () => clearTimeout(timer);
  }, [autoCapture, container]);

  const handleApplySuggestedName = async () => {
    if (!container || !suggestedName) return;
    try {
      await mobileApi.updateContainer(container.id, { name: suggestedName });
      setSuggestedName(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename container.");
    }
  };

  const handleCommitDrafts = async () => {
    if (!container) return;
    setSaving(true);
    setError(null);
    try {
      const updatedExisting = container.items
        .filter((it) => acceptedUpdateIds.has(it.id))
        .map((it) => {
          const upd = qtyUpdates.find((u) => u.existingItemId === it.id);
          return {
            id: it.id,
            sourcePhotoId: it.sourcePhotoId,
            name: it.name,
            quantity: upd ? upd.suggestedQuantity : it.quantity,
            category: it.category,
            tags: it.tags,
            notes: it.notes,
            source: it.source,
            bbox: it.bbox,
            estimatedValueCents: it.estimatedValueCents,
            purchaseDate: it.purchaseDate,
            serialNumber: it.serialNumber,
            checkedOutTo: it.checkedOutTo,
            checkedOutAt: it.checkedOutAt,
          };
        });

      const newEntries = draftItems
        .filter((d) => d.name.trim().length > 0)
        .map((d) => ({
          sourcePhotoId: draftPhotoId,
          name: d.name.trim(),
          quantity: Math.max(1, d.quantity),
          category: d.category,
          tags: d.tags,
          notes: d.notes,
          source: "ai" as const,
          bbox: d.bbox,
        }));

      if (updatedExisting.length > 0 || newEntries.length > 0) {
        await mobileApi.saveItemsBatch(container.id, {
          mode: "upsert",
          items: [...updatedExisting, ...newEntries],
        });
      }

      setDraftModalVisible(false);
      setDraftItems([]);
      setQtyUpdates([]);
      setAcceptedUpdateIds(new Set());
      setDraftPhotoId(null);
      setSuggestedName(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save scanned items.");
    } finally {
      setSaving(false);
    }
  };

  const openAddManualModal = (bbox: BBoxNorm | null) => {
    setEditingItemId(null);
    setPendingPin(bbox);
    setItemName("");
    setItemQty("1");
    setItemCategory("");
    setItemValueUsd("");
    setItemSerial("");
    setItemPurchaseDate("");
    setItemModalVisible(true);
  };

  const openEditItemModal = (item: Item) => {
    setEditingItemId(item.id);
    setPendingPin(item.bbox);
    setItemName(item.name);
    setItemQty(String(item.quantity));
    setItemCategory(item.category ?? "");
    setItemValueUsd(
      item.estimatedValueCents !== null ? (item.estimatedValueCents / 100).toFixed(2) : "",
    );
    setItemSerial(item.serialNumber ?? "");
    setItemPurchaseDate(item.purchaseDate ?? "");
    setItemModalVisible(true);
  };

  const handleSaveItemModal = async () => {
    if (!container || !itemName.trim()) return;
    const cleanDate = itemPurchaseDate.trim();
    if (cleanDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      setError("Purchase date must use YYYY-MM-DD format.");
      return;
    }
    const parsedCents = parseDollarsToCents(itemValueUsd);
    const cleanSerial = itemSerial.trim() || null;

    setSaving(true);
    setError(null);
    try {
      const existing = editingItemId
        ? container.items.find((i) => i.id === editingItemId)
        : null;
      await mobileApi.saveItemsBatch(container.id, {
        mode: "upsert",
        items: [
          {
            id: existing?.id,
            sourcePhotoId: existing
              ? existing.sourcePhotoId
              : pendingPin && activePhoto
                ? activePhoto.id
                : null,
            name: itemName.trim(),
            quantity: Math.max(1, Number.parseInt(itemQty, 10) || 1),
            category: itemCategory.trim() || null,
            tags: existing?.tags ?? [],
            notes: existing?.notes ?? null,
            source: existing?.source ?? "manual",
            bbox: existing ? existing.bbox : pendingPin,
            estimatedValueCents: parsedCents,
            serialNumber: cleanSerial,
            purchaseDate: cleanDate || null,
          },
        ],
      });
      setItemModalVisible(false);
      setEditingItemId(null);
      setPendingPin(null);
      await load();
    } catch (err) {
      if (isLikelyNetworkError(err) && !editingItemId) {
        await enqueueManualItem(activeWorkspaceId, container.id, {
          sourcePhotoId: pendingPin && activePhoto ? activePhoto.id : null,
          name: itemName.trim(),
          quantity: Math.max(1, Number.parseInt(itemQty, 10) || 1),
          category: itemCategory.trim() || null,
          tags: [],
          notes: "Queued offline",
          source: "manual",
          bbox: pendingPin,
          estimatedValueCents: parsedCents,
          serialNumber: cleanSerial,
          purchaseDate: cleanDate || null,
        });
        setIsOffline(true);
        setItemModalVisible(false);
        setPendingPin(null);
        await load();
        Alert.alert("Saved Offline", "Item queued to sync automatically when back online.");
      } else {
        setError(err instanceof Error ? err.message : "Failed to save item.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCheckout = async (target: string | null) => {
    if (!container || !checkoutItem) return;
    setSaving(true);
    setError(null);
    try {
      await mobileApi.checkoutItem(container.id, checkoutItem.id, target);
      setCheckoutItem(null);
      setCheckoutTarget("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update checkout status.");
    } finally {
      setSaving(false);
    }
  };

  const handleQuickCheckIn = async (item: Item) => {
    if (!container) return;
    setSaving(true);
    try {
      await mobileApi.checkoutItem(container.id, item.id, null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to check item back in.");
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustQty = async (item: Item, delta: number) => {
    if (!container) return;
    const nextQty = Math.max(1, item.quantity + delta);
    if (nextQty === item.quantity) return;
    try {
      await mobileApi.saveItemsBatch(container.id, {
        mode: "upsert",
        items: [
          {
            id: item.id,
            sourcePhotoId: item.sourcePhotoId,
            name: item.name,
            quantity: nextQty,
            category: item.category,
            tags: item.tags,
            notes: item.notes,
            source: item.source,
            bbox: item.bbox,
            estimatedValueCents: item.estimatedValueCents,
            purchaseDate: item.purchaseDate,
            serialNumber: item.serialNumber,
            checkedOutTo: item.checkedOutTo,
            checkedOutAt: item.checkedOutAt,
          },
        ],
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update quantity.");
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!container) return;
    setSaving(true);
    try {
      const remaining = container.items.filter((i) => i.id !== itemId);
      await mobileApi.saveItemsBatch(container.id, {
        mode: "replace",
        items: remaining.map((it) => ({
          id: it.id,
          sourcePhotoId: it.sourcePhotoId,
          name: it.name,
          quantity: it.quantity,
          category: it.category,
          tags: it.tags,
          notes: it.notes,
          source: it.source,
          bbox: it.bbox,
          estimatedValueCents: it.estimatedValueCents,
          purchaseDate: it.purchaseDate,
          serialNumber: it.serialNumber,
          checkedOutTo: it.checkedOutTo,
          checkedOutAt: it.checkedOutAt,
        })),
      });
      setSelectedItemId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete item.");
    } finally {
      setSaving(false);
    }
  };

  const openSettings = () => {
    if (!container) return;
    setEditName(container.name);
    setEditNotes(container.notes ?? "");
    setEditLocationId(container.locationId);
    setSettingsVisible(true);
  };

  const handleSaveSettings = async () => {
    if (!container || !editName.trim()) return;
    setSaving(true);
    try {
      await mobileApi.updateContainer(container.id, {
        name: editName.trim(),
        notes: editNotes.trim() || null,
        locationId: editLocationId,
      });
      setSettingsVisible(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update container.");
    } finally {
      setSaving(false);
    }
  };

  const handleUnlinkLabel = async () => {
    if (!container?.labelCode) return;
    Alert.alert(
      "Unlink QR Sticker",
      `Release ${container.labelCode} so it can be reused on another container?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unlink",
          style: "destructive",
          onPress: async () => {
            try {
              await mobileApi.unlinkLabel(container.labelCode!);
              setSettingsVisible(false);
              await load();
            } catch (err) {
              setError(err instanceof Error ? err.message : "Failed to unlink label.");
            }
          },
        },
      ],
    );
  };

  const handleDeleteContainer = () => {
    if (!container) return;
    Alert.alert("Delete Container", `Delete "${container.name}" and its items?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await mobileApi.deleteContainer(container.id);
            setSettingsVisible(false);
            router.replace("/(tabs)");
          } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to delete container.");
          }
        },
      },
    ]);
  };

  const handleSelectItemRow = (item: Item) => {
    setSelectedItemId((prev) => (prev === item.id ? null : item.id));
    if (item.sourcePhotoId && item.sourcePhotoId !== activePhotoId) {
      setActivePhotoId(item.sourcePhotoId);
    }
  };

  if (loading) {
    return <ActivityIndicator style={{ marginTop: 48 }} color={colors.accent} />;
  }

  if (!container) {
    return (
      <View style={styles.center}>
        <Text style={styles.meta}>Container not found.</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>{container.name}</Text>
            <View style={styles.metaRow}>
              {container.labelCode && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{container.labelCode}</Text>
                </View>
              )}
              {container.locationPath && (
                <Text style={styles.location}>{container.locationPath}</Text>
              )}
              {container.totalValueCents > 0 && (
                <Text style={styles.valueBadgeText}>
                  {formatUsd(container.totalValueCents)}
                </Text>
              )}
              {container.checkedOutCount > 0 && (
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent }}>
                  {container.checkedOutCount} out
                </Text>
              )}
              {isOffline && (
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent }}>
                  Offline cached copy
                </Text>
              )}
            </View>
          </View>
          <Pressable style={styles.iconBtn} onPress={openSettings} hitSlop={8}>
            <Ionicons name="settings-outline" size={20} color={colors.ink} />
          </Pressable>
        </View>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {scanning && (
          <View style={styles.scanningCard}>
            <ActivityIndicator color={colors.accent} size="small" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.scanningTitle}>Analyzing photo with AI...</Text>
              <Text style={styles.meta}>
                Uploading image and spotting visible items. This usually takes 4 to 8 seconds.
              </Text>
            </View>
          </View>
        )}

        {activePhoto ? (
          <View style={{ gap: 8 }}>
            <InteractivePhotoOverlay
              imageUrl={activePhoto.url}
              items={activePhotoItems}
              selectedItemId={selectedItemId}
              pendingPin={pendingPin}
              onSelectItem={(itemId) => setSelectedItemId(itemId)}
              onDropManualPin={(bbox) => openAddManualModal(bbox)}
            />
            {container.photos.length > 1 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                {container.photos.map((p, idx) => (
                  <Pressable
                    key={p.id}
                    style={[styles.chip, p.id === activePhoto.id && styles.chipActive]}
                    onPress={() => setActivePhotoId(p.id)}
                  >
                    <Text style={[styles.chipText, p.id === activePhoto.id && styles.chipTextActive]}>
                      Photo {idx + 1}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
            <Text style={styles.hint}>
              Tap a pin to highlight its box, or tap an empty spot to drop a manual pin.
            </Text>
          </View>
        ) : (
          <View style={styles.noPhoto}>
            <Ionicons name="camera-outline" size={30} color={colors.accent} />
            <Text style={styles.noPhotoTitle}>Add a photo to catalog this bin</Text>
            <Text style={styles.noPhotoStep}>
              Step 1: Open this bin and tap Take Photo (AI) below (or pick from Gallery).
            </Text>
            <Text style={styles.noPhotoStep}>
              Step 2: Review the AI item list, fix anything needed, and tap Save to Container.
            </Text>
          </View>
        )}

        <View style={styles.actions}>
          <Pressable
            style={[styles.primaryBtn, { flex: 1 }]}
            onPress={() => void handleCaptureCamera()}
            disabled={scanning}
          >
            <Ionicons name="camera-outline" size={16} color="#fff" />
            <Text style={styles.primaryBtnText}>
              {scanning ? "Scanning..." : "Take Photo (AI)"}
            </Text>
          </Pressable>
          <Pressable
            style={styles.darkBtn}
            onPress={() => void handlePickGallery()}
            disabled={scanning}
          >
            <Ionicons name="images-outline" size={16} color="#fff" />
            <Text style={styles.darkBtnText}>Gallery</Text>
          </Pressable>
          <Pressable style={styles.outlineBtn} onPress={() => openAddManualModal(null)}>
            <Ionicons name="add" size={16} color={colors.ink} />
            <Text style={styles.outlineBtnText}>Add Item</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionLabel}>ITEMS ({numberedItems.length})</Text>
        {numberedItems.length > 0 && (
          <Text style={styles.hint}>
            Tap any item below to change quantity, check it out, add value/serial, or remove it.
          </Text>
        )}
        <View style={{ gap: 8 }}>
          {numberedItems.length === 0 ? (
            <Text style={styles.meta}>No items cataloged yet.</Text>
          ) : (
            numberedItems.map((it) => {
              const selected = it.id === selectedItemId;
              return (
                <Pressable
                  key={it.id}
                  style={[styles.itemCard, selected && styles.itemRowSelected]}
                  onPress={() => handleSelectItemRow(it)}
                >
                  <View style={styles.itemRowTop}>
                    <View
                      style={[
                        styles.pinCircle,
                        selected && { backgroundColor: colors.accent },
                        it.pinNumber === 0 && { backgroundColor: colors.muted },
                      ]}
                    >
                      <Text
                        style={[
                          styles.pinCircleText,
                          it.pinNumber === 0 && { color: colors.inkMuted },
                        ]}
                      >
                        {it.pinNumber > 0 ? String(it.pinNumber) : "-"}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemName}>
                        {it.name} (x{it.quantity})
                      </Text>
                      <Text style={styles.meta}>
                        {[
                          it.category,
                          it.estimatedValueCents !== null
                            ? formatUsd(it.estimatedValueCents)
                            : null,
                          it.serialNumber ? `SN:${it.serialNumber}` : null,
                          it.source === "manual" ? "manual" : "ai",
                        ]
                          .filter(Boolean)
                          .join(" - ")}
                      </Text>
                      {it.checkedOutTo && (
                        <Text style={styles.checkedOutMeta}>Out: {it.checkedOutTo}</Text>
                      )}
                    </View>
                  </View>

                  {selected && (
                    <View style={styles.itemActions}>
                      <View style={styles.qtyStepper}>
                        <Pressable
                          style={styles.stepBtn}
                          onPress={() => void handleAdjustQty(it, -1)}
                        >
                          <Text style={styles.stepText}>-</Text>
                        </Pressable>
                        <Text style={styles.stepVal}>{it.quantity}</Text>
                        <Pressable
                          style={styles.stepBtn}
                          onPress={() => void handleAdjustQty(it, 1)}
                        >
                          <Text style={styles.stepText}>+</Text>
                        </Pressable>
                      </View>
                      {it.checkedOutTo ? (
                        <Pressable
                          style={styles.smallTealBtn}
                          onPress={() => void handleQuickCheckIn(it)}
                        >
                          <Text style={styles.smallTealText}>Check In</Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          style={styles.smallOutlineBtn}
                          onPress={() => {
                            setCheckoutItem(it);
                            setCheckoutTarget("");
                          }}
                        >
                          <Text style={styles.smallOutlineText}>Check Out</Text>
                        </Pressable>
                      )}
                      <Pressable
                        style={styles.smallOutlineBtn}
                        onPress={() => openEditItemModal(it)}
                      >
                        <Text style={styles.smallOutlineText}>Edit</Text>
                      </Pressable>
                      <Pressable
                        style={styles.smallDangerBtn}
                        onPress={() => void handleDeleteItem(it.id)}
                      >
                        <Text style={styles.smallDangerText}>Remove</Text>
                      </Pressable>
                    </View>
                  )}
                </Pressable>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* Rich AI Draft Review Modal */}
      <Modal visible={draftModalVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: "88%" }]}>
            <Text style={styles.modalTitle}>Review AI Scan</Text>
            <Text style={styles.meta}>
              Edit any name, adjust counts, or remove mistakes before saving to this bin.
            </Text>
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              {suggestedName && suggestedName !== container.name && (
                <View style={styles.suggestBox}>
                  <Text style={styles.meta}>Suggested container name: {suggestedName}</Text>
                  <Pressable
                    style={styles.smallTealBtn}
                    onPress={() => void handleApplySuggestedName()}
                  >
                    <Text style={styles.smallTealText}>Rename Container</Text>
                  </Pressable>
                </View>
              )}

              {qtyUpdates.length > 0 && (
                <View style={{ gap: 6 }}>
                  <Text style={styles.sectionLabel}>QUANTITY UPDATES</Text>
                  {qtyUpdates.map((upd) => {
                    const checked = acceptedUpdateIds.has(upd.existingItemId);
                    return (
                      <Pressable
                        key={upd.existingItemId}
                        style={[styles.draftRow, checked && styles.itemRowSelected]}
                        onPress={() => {
                          setAcceptedUpdateIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(upd.existingItemId)) next.delete(upd.existingItemId);
                            else next.add(upd.existingItemId);
                            return next;
                          });
                        }}
                      >
                        <Ionicons
                          name={checked ? "checkbox" : "square-outline"}
                          size={20}
                          color={checked ? colors.accent : colors.inkMuted}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.itemName}>
                            {upd.name}: {upd.previousQuantity} to {upd.suggestedQuantity}
                          </Text>
                          {upd.reason && <Text style={styles.meta}>{upd.reason}</Text>}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}

              <Text style={styles.sectionLabel}>NEW ITEMS ({draftItems.length})</Text>
              {draftItems.length === 0 ? (
                <Text style={styles.meta}>No new items detected in this photo.</Text>
              ) : (
                draftItems.map((draft, idx) => (
                  <View key={draft.tempId} style={styles.draftRow}>
                    <View style={{ flex: 1, gap: 6 }}>
                      <TextInput
                        style={styles.input}
                        value={draft.name}
                        onChangeText={(text) => {
                          setDraftItems((prev) =>
                            prev.map((d, i) => (i === idx ? { ...d, name: text } : d)),
                          );
                        }}
                      />
                      <View style={styles.itemActions}>
                        <View style={styles.qtyStepper}>
                          <Pressable
                            style={styles.stepBtn}
                            onPress={() =>
                              setDraftItems((prev) =>
                                prev.map((d, i) =>
                                  i === idx ? { ...d, quantity: Math.max(1, d.quantity - 1) } : d,
                                ),
                              )
                            }
                          >
                            <Text style={styles.stepText}>-</Text>
                          </Pressable>
                          <Text style={styles.stepVal}>{draft.quantity}</Text>
                          <Pressable
                            style={styles.stepBtn}
                            onPress={() =>
                              setDraftItems((prev) =>
                                prev.map((d, i) =>
                                  i === idx ? { ...d, quantity: d.quantity + 1 } : d,
                                ),
                              )
                            }
                          >
                            <Text style={styles.stepText}>+</Text>
                          </Pressable>
                        </View>
                        <Pressable
                          style={styles.smallDangerBtn}
                          onPress={() =>
                            setDraftItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Text style={styles.smallDangerText}>Remove</Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                ))
              )}
            </ScrollView>
            <View style={styles.actions}>
              <Pressable
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => setDraftModalVisible(false)}
              >
                <Text style={styles.outlineBtnText}>Discard</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={() => void handleCommitDrafts()}
                disabled={saving}
              >
                <Text style={styles.primaryBtnText}>
                  {saving ? "Saving..." : "Save to Container"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Manual / Edit Item Modal */}
      <Modal visible={itemModalVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {editingItemId
                ? "Edit Item"
                : pendingPin
                  ? "Add Pinned Item"
                  : "Add Manual Item"}
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Item name"
              value={itemName}
              onChangeText={setItemName}
            />
            <View style={styles.actions}>
              <TextInput
                style={[styles.input, { width: 90 }]}
                placeholder="Qty"
                keyboardType="number-pad"
                value={itemQty}
                onChangeText={setItemQty}
              />
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Category (optional)"
                value={itemCategory}
                onChangeText={setItemCategory}
              />
            </View>
            <View style={styles.actions}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Est. value USD (e.g. 149.99)"
                keyboardType="decimal-pad"
                value={itemValueUsd}
                onChangeText={setItemValueUsd}
              />
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Serial # (optional)"
                value={itemSerial}
                onChangeText={setItemSerial}
              />
            </View>
            <TextInput
              style={styles.input}
              placeholder="Purchase date YYYY-MM-DD (optional)"
              value={itemPurchaseDate}
              onChangeText={setItemPurchaseDate}
            />
            <View style={styles.actions}>
              <Pressable
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => {
                  setItemModalVisible(false);
                  setPendingPin(null);
                }}
              >
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={() => void handleSaveItemModal()}
                disabled={saving}
              >
                <Text style={styles.primaryBtnText}>Save Item</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Check Out / Loan Modal */}
      <Modal visible={Boolean(checkoutItem)} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Check Out Item</Text>
            <Text style={styles.meta}>
              Track who borrowed or where you moved &ldquo;{checkoutItem?.name}&rdquo;.
            </Text>
            <View style={styles.chipRow}>
              {["Borrowed", "Garage Bench", "Office", "In Car"].map((preset) => (
                <Pressable
                  key={preset}
                  style={styles.chip}
                  onPress={() => setCheckoutTarget(preset)}
                >
                  <Text style={styles.chipText}>{preset}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              style={styles.input}
              placeholder="Name or location (e.g. Neighbor Bob)"
              value={checkoutTarget}
              onChangeText={setCheckoutTarget}
            />
            <View style={styles.actions}>
              <Pressable
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => {
                  setCheckoutItem(null);
                  setCheckoutTarget("");
                }}
              >
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={() => void handleConfirmCheckout(checkoutTarget.trim())}
                disabled={saving || !checkoutTarget.trim()}
              >
                <Text style={styles.primaryBtnText}>Confirm Check Out</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Container Settings Modal */}
      <Modal visible={settingsVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Container Settings</Text>
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              <Text style={styles.sectionLabel}>NAME</Text>
              <TextInput style={styles.input} value={editName} onChangeText={setEditName} />
              <Text style={styles.sectionLabel}>NOTES</Text>
              <TextInput
                style={styles.input}
                placeholder="Optional notes"
                value={editNotes}
                onChangeText={setEditNotes}
              />
              <Text style={styles.sectionLabel}>LOCATION</Text>
              <View style={styles.chipRow}>
                <Pressable
                  style={[styles.chip, editLocationId === null && styles.chipActive]}
                  onPress={() => setEditLocationId(null)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      editLocationId === null && styles.chipTextActive,
                    ]}
                  >
                    None
                  </Text>
                </Pressable>
                {locations.map((loc) => (
                  <Pressable
                    key={loc.id}
                    style={[styles.chip, editLocationId === loc.id && styles.chipActive]}
                    onPress={() => setEditLocationId(loc.id)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        editLocationId === loc.id && styles.chipTextActive,
                      ]}
                    >
                      {loc.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {container.labelCode && (
                <View style={{ gap: 4 }}>
                  <Pressable style={styles.outlineBtn} onPress={() => void handleUnlinkLabel()}>
                    <Text style={styles.outlineBtnText}>
                      Unlink &amp; Reuse Sticker ({container.labelCode})
                    </Text>
                  </Pressable>
                  <Text style={styles.meta}>
                    Frees this QR sticker for another bin without deleting this container or items.
                  </Text>
                </View>
              )}
              <View style={{ gap: 4 }}>
                <Pressable style={styles.dangerBtn} onPress={handleDeleteContainer}>
                  <Text style={styles.dangerBtnText}>Delete Container</Text>
                </Pressable>
                <Text style={styles.meta}>
                  Permanently deletes this bin, its photos, and its cataloged items.
                </Text>
              </View>
            </ScrollView>
            <View style={styles.actions}>
              <Pressable
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => setSettingsVisible(false)}
              >
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={() => void handleSaveSettings()}
                disabled={saving}
              >
                <Text style={styles.primaryBtnText}>Save</Text>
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
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  headerRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" },
  title: { fontSize: 22, fontWeight: "800", color: colors.ink },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: { backgroundColor: colors.ink, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  location: { fontSize: 13, fontWeight: "600", color: colors.teal },
  valueBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.teal,
    backgroundColor: colors.tealSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  checkedOutMeta: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.accent,
    marginTop: 2,
  },
  hint: { fontSize: 12, color: colors.inkMuted },
  noPhoto: {
    padding: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgSubtle,
    alignItems: "center",
    gap: 8,
  },
  noPhotoTitle: { fontSize: 15, fontWeight: "700", color: colors.ink, textAlign: "center" },
  noPhotoStep: { fontSize: 12.5, lineHeight: 18, color: colors.inkMuted, textAlign: "center" },
  scanningCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    backgroundColor: colors.accentSoft,
  },
  scanningTitle: { fontSize: 14, fontWeight: "700", color: colors.ink },
  actions: { flexDirection: "row", gap: 8 },
  primaryBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.accent,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  primaryBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  darkBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.ink,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  darkBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  outlineBtn: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  outlineBtnText: { color: colors.ink, fontSize: 13, fontWeight: "700" },
  dangerBtn: {
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  dangerBtnText: { color: colors.dangerText, fontSize: 13, fontWeight: "700" },
  sectionLabel: { fontSize: 11, fontWeight: "700", letterSpacing: 0.8, color: colors.inkMuted, marginTop: 4 },
  itemCard: {
    gap: 10,
    padding: 12,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  itemRowTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  itemRowSelected: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  itemActions: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  qtyStepper: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 8,
    backgroundColor: "#fff",
  },
  stepBtn: { paddingHorizontal: 12, paddingVertical: 5 },
  stepText: { fontSize: 15, fontWeight: "800", color: colors.ink },
  stepVal: { fontSize: 13, fontWeight: "700", color: colors.ink, minWidth: 22, textAlign: "center" },
  smallOutlineBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: "#fff",
  },
  smallOutlineText: { fontSize: 12, fontWeight: "700", color: colors.ink },
  smallDangerBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  smallDangerText: { fontSize: 12, fontWeight: "700", color: colors.dangerText },
  smallTealBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: colors.teal,
  },
  smallTealText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  suggestBox: {
    padding: 10,
    borderRadius: 8,
    backgroundColor: colors.tealSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    gap: 8,
  },
  draftRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgPaper,
  },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bgPaper,
  },
  chipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.ink },
  chipTextActive: { color: "#fff" },
  pinCircle: {
    width: 26,
    height: 26,
    borderRadius: 999,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  pinCircleText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  itemName: { fontSize: 14, fontWeight: "700", color: colors.ink },
  meta: { fontSize: 12, color: colors.inkMuted },
  errorBox: {
    padding: 10,
    borderRadius: 8,
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  errorText: { color: colors.dangerText, fontSize: 13, fontWeight: "600" },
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
  modalTitle: { fontSize: 18, fontWeight: "800", color: colors.ink },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: "#fff",
  },
});
