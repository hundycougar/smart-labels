import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system";
import { useFocusEffect, useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import type {
  AskHouseResponse,
  CheckedOutItem,
  Container,
  Location,
  SearchHit,
  UsageQuotaResponse,
  WorkspaceInvite,
  WorkspaceMember,
} from "@smartlabels/shared";
import { mobileApi } from "../../src/lib/api";
import { useAuth } from "../../src/lib/AuthContext";
import {
  flushPendingQueue,
  getCachedWorkspaceList,
  getPendingQueue,
  isLikelyNetworkError,
  saveContainerDetailCache,
  saveWorkspaceListCache,
  searchCachedWorkspace,
} from "../../src/lib/offlineCache";
import { colors } from "../../src/lib/theme";
import { useWorkspace } from "../../src/lib/WorkspaceContext";

function formatUsdCompact(cents: number): string {
  const dollars = cents / 100;
  return dollars % 1 === 0
    ? `$${dollars.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
    : `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const GUIDE_DISMISSED_KEY = "tagmybins_guide_dismissed";

export default function HomeScreen() {
  const router = useRouter();
  const { deleteAccount } = useAuth();
  const { workspaces, activeWorkspace, activeWorkspaceId, refreshWorkspaces, selectWorkspace } =
    useWorkspace();

  const [containers, setContainers] = useState<Container[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [checkedOutItems, setCheckedOutItems] = useState<CheckedOutItem[]>([]);
  const [filterMode, setFilterMode] = useState<"all" | "checked-out">("all");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ask Your House modal state
  const [askVisible, setAskVisible] = useState(false);
  const [askInput, setAskInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [askResult, setAskResult] = useState<AskHouseResponse | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  // Create container modal state
  const [createVisible, setCreateVisible] = useState(false);
  const [newName, setNewName] = useState("");
  const [newLabelCode, setNewLabelCode] = useState("");
  const [newLocationId, setNewLocationId] = useState<string | null>(null);
  const [newLocationName, setNewLocationName] = useState("");
  const [creating, setCreating] = useState(false);

  // Household & spaces modal state
  const [householdVisible, setHouseholdVisible] = useState(false);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("editor");
  const [activeInvite, setActiveInvite] = useState<WorkspaceInvite | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [newWsName, setNewWsName] = useState("");
  const [householdBusy, setHouseholdBusy] = useState(false);
  const [householdMsg, setHouseholdMsg] = useState<string | null>(null);
  const [usageQuota, setUsageQuota] = useState<UsageQuotaResponse | null>(null);
  const [quickStarting, setQuickStarting] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    void AsyncStorage.getItem(GUIDE_DISMISSED_KEY)
      .then((val) => {
        if (val !== "true") setShowGuide(true);
      })
      .catch(() => setShowGuide(true));
  }, []);

  const dismissGuide = () => {
    setShowGuide(false);
    void AsyncStorage.setItem(GUIDE_DISMISSED_KEY, "true").catch(() => undefined);
  };

  const loadData = useCallback(async () => {
    const wsKey = activeWorkspaceId;
    const queued = await getPendingQueue(wsKey);
    setPendingCount(queued.length);

    try {
      setError(null);
      // Try flushing pending offline changes first when online
      if (queued.length > 0) {
        const res = await flushPendingQueue(wsKey, mobileApi);
        setPendingCount(res.remaining);
      }

      const [cRes, lRes, coRes] = await Promise.all([
        mobileApi.listContainers(),
        mobileApi.listLocations(),
        mobileApi.listCheckedOutItems().catch(() => ({ items: [] as CheckedOutItem[] })),
      ]);
      setIsOffline(false);
      setContainers(cRes.containers);
      setLocations(lRes.locations);
      setCheckedOutItems(coRes.items);
      await saveWorkspaceListCache(wsKey, cRes.containers, lRes.locations);

      // Background-warm container details for offline QR & search support (up to 15 most recent)
      void Promise.all(
        cRes.containers.slice(0, 15).map(async (c) => {
          try {
            const detail = await mobileApi.getContainer(c.id);
            await saveContainerDetailCache(wsKey, detail.container);
          } catch {
            // ignore individual prefetch failure
          }
        }),
      );
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const cached = await getCachedWorkspaceList(wsKey);
        setContainers(cached.containers);
        setLocations(cached.locations);
        setIsOffline(true);
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : "Unable to load containers.");
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeWorkspaceId]);

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData]),
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      return;
    }
    const timer = setTimeout(() => {
      if (isOffline) {
        void searchCachedWorkspace(activeWorkspaceId, trimmed).then(setHits);
        return;
      }
      mobileApi
        .search(trimmed)
        .then((res) => setHits(res.hits))
        .catch(() => {
          void searchCachedWorkspace(activeWorkspaceId, trimmed).then(setHits);
        });
    }, 200);
    return () => clearTimeout(timer);
  }, [query, isOffline, activeWorkspaceId]);

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      const res = await flushPendingQueue(activeWorkspaceId, mobileApi);
      setPendingCount(res.remaining);
      await loadData();
    } finally {
      setSyncing(false);
    }
  };

  const openHouseholdModal = async () => {
    setHouseholdVisible(true);
    setHouseholdMsg(null);
    setActiveInvite(null);
    mobileApi
      .getUsageQuota()
      .then((res) => setUsageQuota(res))
      .catch(() => setUsageQuota(null));
    if (activeWorkspace) {
      mobileApi
        .listWorkspaceMembers(activeWorkspace.id)
        .then((res) => setMembers(res.members))
        .catch(() => setMembers([]));
    }
  };

  const handleSwitchWorkspace = async (wsId: string) => {
    await selectWorkspace(wsId);
    setHouseholdVisible(false);
    setLoading(true);
    setTimeout(() => void loadData(), 50);
  };

  const handleCreateInvite = async () => {
    if (!activeWorkspace) return;
    setHouseholdBusy(true);
    setHouseholdMsg(null);
    try {
      const res = await mobileApi.createWorkspaceInvite(activeWorkspace.id, {
        role: inviteRole,
        maxUses: 5,
      });
      setActiveInvite(res.invite);
    } catch (err) {
      setHouseholdMsg(err instanceof Error ? err.message : "Failed to create invite.");
    } finally {
      setHouseholdBusy(false);
    }
  };

  const handleShareInvite = async () => {
    if (!activeInvite || !activeWorkspace) return;
    await Share.share({
      message: `Join my "${activeWorkspace.name}" Smart Labels household (${activeInvite.role}) using code: ${activeInvite.inviteCode}`,
    });
  };

  const handleJoinWorkspace = async () => {
    if (!joinCode.trim()) return;
    setHouseholdBusy(true);
    setHouseholdMsg(null);
    try {
      const res = await mobileApi.joinWorkspace(joinCode.trim());
      setJoinCode("");
      await refreshWorkspaces(res.workspace.id);
      setHouseholdVisible(false);
      setLoading(true);
      setTimeout(() => void loadData(), 50);
    } catch (err) {
      setHouseholdMsg(err instanceof Error ? err.message : "Failed to join workspace.");
    } finally {
      setHouseholdBusy(false);
    }
  };

  const handleCreateWorkspace = async () => {
    if (!newWsName.trim()) return;
    setHouseholdBusy(true);
    setHouseholdMsg(null);
    try {
      const res = await mobileApi.createWorkspace(newWsName.trim());
      setNewWsName("");
      await refreshWorkspaces(res.workspace.id);
      setHouseholdVisible(false);
      setLoading(true);
      setTimeout(() => void loadData(), 50);
    } catch (err) {
      setHouseholdMsg(err instanceof Error ? err.message : "Failed to create space.");
    } finally {
      setHouseholdBusy(false);
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!activeWorkspace) return;
    setHouseholdBusy(true);
    try {
      await mobileApi.removeWorkspaceMember(activeWorkspace.id, userId);
      const res = await mobileApi.listWorkspaceMembers(activeWorkspace.id);
      setMembers(res.members);
      await refreshWorkspaces();
    } catch (err) {
      setHouseholdMsg(err instanceof Error ? err.message : "Failed to remove member.");
    } finally {
      setHouseholdBusy(false);
    }
  };

  const handleAskHouse = async (preset?: string) => {
    const q = (preset ?? askInput).trim();
    if (q.length < 2) return;
    if (preset) setAskInput(preset);
    setAsking(true);
    setAskError(null);
    try {
      const res = await mobileApi.askHouse(q);
      setAskResult(res);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : "Failed to query inventory AI.");
    } finally {
      setAsking(false);
    }
  };

  const handleRunExport = async (format: "pdf" | "csv") => {
    setExporting(true);
    setError(null);
    try {
      const res = await mobileApi.exportInventory(format);
      const targetUri = `${FileSystem.cacheDirectory ?? ""}${res.filename}`;
      const dl = await FileSystem.downloadAsync(res.url, targetUri);
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(dl.uri, {
          mimeType: format === "pdf" ? "application/pdf" : "text/csv",
          dialogTitle:
            format === "pdf"
              ? "Share Home Inventory Insurance Report"
              : "Share Inventory CSV Export",
        });
      } else {
        Alert.alert(
          "Export Ready",
          `${res.itemCount} items (${formatUsdCompact(res.totalValueCents)}) saved locally.`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Export ${format.toUpperCase()} failed.`);
    } finally {
      setExporting(false);
    }
  };

  const handleExportPress = () => {
    if (isOffline) {
      Alert.alert("Offline", "Reconnect to the internet to generate insurance PDF or CSV exports.");
      return;
    }
    Alert.alert("Export Home Inventory", "Choose a report format to generate and share:", [
      { text: "Cancel", style: "cancel" },
      { text: "Insurance PDF", onPress: () => void handleRunExport("pdf") },
      { text: "Spreadsheet CSV", onPress: () => void handleRunExport("csv") },
    ]);
  };

  const handleCheckInItem = async (item: CheckedOutItem) => {
    setError(null);
    try {
      await mobileApi.checkoutItem(item.containerId, item.itemId, null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to check item back in.");
    }
  };

  const handleDeleteAccountConfirm = () => {
    Alert.alert(
      "Delete Account",
      "This permanently deletes your owned spaces, containers, labels, and login. Are you sure?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Continue",
          style: "destructive",
          onPress: () => {
            Alert.alert(
              "Final Confirmation",
              "This action cannot be undone. Delete your account now?",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete Forever",
                  style: "destructive",
                  onPress: async () => {
                    setHouseholdBusy(true);
                    try {
                      await deleteAccount();
                      setHouseholdVisible(false);
                      router.replace("/auth");
                    } catch (err) {
                      setHouseholdMsg(
                        err instanceof Error ? err.message : "Failed to delete account.",
                      );
                    } finally {
                      setHouseholdBusy(false);
                    }
                  },
                },
              ],
            );
          },
        },
      ],
    );
  };

  const handleAddLocation = async () => {
    const trimmed = newLocationName.trim();
    if (!trimmed) return;
    try {
      const res = await mobileApi.createLocation(trimmed);
      setLocations((prev) => [...prev, res.location]);
      setNewLocationId(res.location.id);
      setNewLocationName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create location.");
    }
  };

  const handleQuickStartSnap = async () => {
    setQuickStarting(true);
    setError(null);
    try {
      const res = await mobileApi.createContainer({ name: "Quick Scan Bin" });
      router.push(`/container/${res.container.id}?autoCapture=1`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start quick scan.");
    } finally {
      setQuickStarting(false);
    }
  };

  const handleCreateContainer = async () => {
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await mobileApi.createContainer({
        name: newName.trim(),
        labelCode: newLabelCode.trim() || undefined,
        locationId: newLocationId,
      });
      setNewName("");
      setNewLabelCode("");
      setNewLocationId(null);
      setCreateVisible(false);
      router.push(`/container/${res.container.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create container.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <View style={styles.root}>
      {/* Workspace switcher + Guide + Offline / Sync banners */}
      <View style={styles.wsBar}>
        <Pressable style={styles.wsPill} onPress={() => void openHouseholdModal()}>
          <Ionicons name="people-outline" size={14} color={colors.ink} />
          <Text style={styles.wsPillText} numberOfLines={1}>
            {activeWorkspace?.name ?? "My Home"} · Share
          </Text>
          <Ionicons name="chevron-down" size={14} color={colors.inkMuted} />
        </Pressable>
        {!showGuide && (
          <Pressable
            style={styles.guideTogglePill}
            onPress={() => setShowGuide(true)}
            hitSlop={6}
          >
            <Ionicons name="help-circle-outline" size={14} color={colors.inkMuted} />
            <Text style={styles.guideToggleText}>Guide</Text>
          </Pressable>
        )}
        {isOffline && (
          <View style={styles.offlineBadge}>
            <Ionicons name="cloud-offline-outline" size={13} color={colors.accent} />
            <Text style={styles.offlineBadgeText}>Offline</Text>
          </View>
        )}
        {pendingCount > 0 && (
          <Pressable
            style={styles.syncBadge}
            onPress={() => void handleManualSync()}
            disabled={syncing}
          >
            <Text style={styles.syncBadgeText}>
              {syncing ? "Syncing..." : `Sync (${pendingCount})`}
            </Text>
          </Pressable>
        )}
      </View>

      <View style={styles.topRow}>
        <TextInput
          style={styles.searchInput}
          placeholder={
            isOffline ? "Offline search cached items..." : "Search items, camping, or code..."
          }
          placeholderTextColor={colors.inkMuted}
          value={query}
          onChangeText={setQuery}
        />
        <Pressable
          style={styles.newBtn}
          onPress={() => setCreateVisible(true)}
          accessibilityRole="button"
        >
          <Ionicons name="add" size={18} color="#ffffff" />
          <Text style={styles.newBtnText}>New Bin</Text>
        </Pressable>
      </View>

      {/* Phase 2 quick actions */}
      {!query.trim() && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickActionRow}
        >
          <Pressable
            style={[styles.quickPill, filterMode === "all" && styles.quickPillActive]}
            onPress={() => setFilterMode("all")}
          >
            <Text
              style={[
                styles.quickPillText,
                filterMode === "all" && styles.quickPillTextActive,
              ]}
            >
              All ({containers.length})
            </Text>
          </Pressable>
          <Pressable
            style={[styles.quickPill, filterMode === "checked-out" && styles.quickPillActive]}
            onPress={() => setFilterMode("checked-out")}
          >
            <Ionicons
              name="swap-horizontal-outline"
              size={13}
              color={filterMode === "checked-out" ? "#fff" : colors.ink}
            />
            <Text
              style={[
                styles.quickPillText,
                filterMode === "checked-out" && styles.quickPillTextActive,
              ]}
            >
              Checked Out ({checkedOutItems.length})
            </Text>
          </Pressable>
          <Pressable
            style={styles.askPill}
            onPress={() => {
              setAskError(null);
              setAskVisible(true);
            }}
          >
            <Ionicons name="sparkles-outline" size={13} color="#fff" />
            <Text style={styles.askPillText}>Ask AI</Text>
          </Pressable>
          <Pressable
            style={styles.quickPill}
            onPress={handleExportPress}
            disabled={exporting}
          >
            <Ionicons name="document-text-outline" size={13} color={colors.ink} />
            <Text style={styles.quickPillText}>{exporting ? "Exporting..." : "Export PDF/CSV"}</Text>
          </Pressable>
        </ScrollView>
      )}

      {showGuide && !query.trim() && (
        <View style={styles.guideCard}>
          <View style={styles.rowBetween}>
            <Text style={styles.guideTitle}>Quick Start Guide</Text>
            <Pressable onPress={dismissGuide} hitSlop={8}>
              <Text style={styles.guideDismiss}>Hide</Text>
            </Pressable>
          </View>
          <Text style={styles.guideStep}>
            1. Tap Snap Your First Bin (or New Bin), open the lid, and take 1 photo. AI lists every
            item inside.
          </Text>
          <Text style={styles.guideStep}>
            2. Stickers are optional. Print Avery or thermal QR labels anytime in the Print Labels
            tab.
          </Text>
          <Text style={styles.guideStep}>
            3. Use Scan QR to open a stickered bin, or tap Search and Ask AI to find anything fast.
          </Text>
        </View>
      )}

      {error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {query.trim() ? (
        <FlatList
          data={hits}
          keyExtractor={(item) => `${item.containerId}-${item.itemId}`}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <Text style={styles.sectionLabel}>
              {isOffline ? "OFFLINE RESULTS" : "SEARCH RESULTS"} ({hits.length})
            </Text>
          }
          ListEmptyComponent={
            <Text style={styles.emptyText}>No matching items found.</Text>
          }
          renderItem={({ item }) => (
            <Pressable
              style={styles.hitCard}
              onPress={() => router.push(`/container/${item.containerId}`)}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>
                  {item.itemName} (x{item.quantity})
                </Text>
                <Text style={styles.cardMeta}>
                  {item.containerName}
                  {item.locationPath ? ` - ${item.locationPath}` : ""}
                </Text>
              </View>
              {item.labelCode && (
                <View style={styles.codeBadge}>
                  <Text style={styles.codeBadgeText}>{item.labelCode}</Text>
                </View>
              )}
            </Pressable>
          )}
        />
      ) : loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.accent} />
      ) : filterMode === "checked-out" ? (
        <FlatList
          data={checkedOutItems}
          keyExtractor={(item) => item.itemId}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void loadData();
              }}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Ionicons name="checkmark-circle-outline" size={38} color={colors.inkMuted} />
              <Text style={styles.emptyTitle}>Nothing checked out</Text>
              <Text style={styles.emptyText}>
                Open any container and tap Check Out on an item to track loans or items in use.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.hitCard}>
              <Pressable
                style={{ flex: 1, gap: 2 }}
                onPress={() => router.push(`/container/${item.containerId}`)}
              >
                <Text style={styles.cardTitle}>
                  {item.itemName} (x{item.quantity})
                </Text>
                <Text style={[styles.locationText, { color: colors.accent }]}>
                  Out: {item.checkedOutTo}
                </Text>
                <Text style={styles.cardMeta}>
                  {item.containerName}
                  {item.labelCode ? ` [${item.labelCode}]` : ""}
                  {item.locationPath ? ` - ${item.locationPath}` : ""}
                </Text>
              </Pressable>
              <Pressable
                style={styles.checkInBtn}
                onPress={() => void handleCheckInItem(item)}
              >
                <Text style={styles.checkInBtnText}>Check In</Text>
              </Pressable>
            </View>
          )}
        />
      ) : (
        <FlatList
          data={containers}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void loadData();
              }}
            />
          }
          ListEmptyComponent={
            <View style={styles.onboardingCard}>
              <View style={styles.onboardingIconWrap}>
                <Ionicons name="camera-outline" size={28} color={colors.accent} />
              </View>
              <Text style={styles.onboardingTitle}>Start with one bin photo</Text>
              <Text style={styles.onboardingBody}>
                You do not need QR stickers to begin. Tap below to create your first bin and open
                the camera — AI will list the items inside for you to review and save.
              </Text>
              <Pressable
                style={[styles.primaryBtn, { width: "100%" }]}
                onPress={() => void handleQuickStartSnap()}
                disabled={quickStarting}
              >
                <Text style={styles.primaryBtnText}>
                  {quickStarting ? "Starting Camera..." : "Snap Your First Bin"}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.outlineBtn, { width: "100%" }]}
                onPress={() => router.push("/(tabs)/scan")}
              >
                <Text style={styles.outlineBtnText}>Have a printed QR sticker? Scan it</Text>
              </Pressable>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              style={styles.containerCard}
              onPress={() => router.push(`/container/${item.id}`)}
            >
              {item.coverThumbUrl ? (
                <Image source={{ uri: item.coverThumbUrl }} style={styles.thumb} />
              ) : (
                <View style={styles.thumbPlaceholder}>
                  <Ionicons name="camera-outline" size={24} color={colors.inkMuted} />
                  <Text style={styles.thumbPlaceholderText}>NO PHOTO YET</Text>
                </View>
              )}
              <View style={styles.cardBody}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {item.name}
                  </Text>
                  {item.labelCode && (
                    <View style={styles.codeBadge}>
                      <Text style={styles.codeBadgeText}>{item.labelCode}</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.cardMeta}>
                  {item.itemCount} items - {item.photoCount} photos
                  {item.totalValueCents > 0
                    ? ` - ${formatUsdCompact(item.totalValueCents)}`
                    : ""}
                  {item.checkedOutCount > 0 ? ` - ${item.checkedOutCount} out` : ""}
                </Text>
                {item.locationPath && (
                  <Text style={styles.locationText}>{item.locationPath}</Text>
                )}
              </View>
            </Pressable>
          )}
        />
      )}

      <Pressable
        style={styles.fab}
        onPress={() => router.push("/(tabs)/scan")}
        accessibilityRole="button"
      >
        <Ionicons name="qr-code-outline" size={18} color="#ffffff" />
        <Text style={styles.fabText}>Scan QR</Text>
      </Pressable>

      {/* Create Container Modal */}
      <Modal visible={createVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Create Container</Text>
            <ScrollView contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
              <View style={styles.field}>
                <Text style={styles.label}>CONTAINER NAME</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g., Camping Gear"
                  value={newName}
                  onChangeText={setNewName}
                />
              </View>
              <View style={styles.field}>
                <Text style={styles.label}>LABEL CODE (OPTIONAL)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="7K9M-2P4X"
                  placeholderTextColor={colors.inkMuted}
                  autoCapitalize="characters"
                  value={newLabelCode}
                  onChangeText={setNewLabelCode}
                />
                <Text style={styles.fieldHint}>
                  Leave blank if you do not have a sticker yet — you can attach one later.
                </Text>
              </View>
              <View style={styles.field}>
                <Text style={styles.label}>LOCATION</Text>
                <View style={styles.chipRow}>
                  <Pressable
                    style={[styles.chip, newLocationId === null && styles.chipActive]}
                    onPress={() => setNewLocationId(null)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        newLocationId === null && styles.chipTextActive,
                      ]}
                    >
                      None
                    </Text>
                  </Pressable>
                  {locations.map((loc) => (
                    <Pressable
                      key={loc.id}
                      style={[styles.chip, newLocationId === loc.id && styles.chipActive]}
                      onPress={() => setNewLocationId(loc.id)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          newLocationId === loc.id && styles.chipTextActive,
                        ]}
                      >
                        {loc.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.inlineRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    placeholder="Add location (e.g., Garage)"
                    value={newLocationName}
                    onChangeText={setNewLocationName}
                  />
                  <Pressable style={styles.addLocBtn} onPress={() => void handleAddLocation()}>
                    <Text style={styles.addLocBtnText}>Add</Text>
                  </Pressable>
                </View>
              </View>
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => setCreateVisible(false)}
              >
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={() => void handleCreateContainer()}
                disabled={creating}
              >
                <Text style={styles.primaryBtnText}>
                  {creating ? "Creating..." : "Create & Open Bin"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Household & Spaces Sharing Modal */}
      <Modal visible={householdVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Household &amp; Spaces</Text>
            <ScrollView contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled">
              {householdMsg && (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{householdMsg}</Text>
                </View>
              )}

              <View style={styles.field}>
                <Text style={styles.label}>SWITCH SPACE</Text>
                <View style={styles.chipRow}>
                  {workspaces.map((ws) => (
                    <Pressable
                      key={ws.id}
                      style={[
                        styles.chip,
                        ws.id === activeWorkspace?.id && styles.chipActive,
                      ]}
                      onPress={() => void handleSwitchWorkspace(ws.id)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          ws.id === activeWorkspace?.id && styles.chipTextActive,
                        ]}
                      >
                        {ws.name} ({ws.role})
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {activeWorkspace && (
                <View style={styles.field}>
                  <Text style={styles.label}>
                    MEMBERS ({members.length})
                  </Text>
                  {members.map((m) => (
                    <View key={m.userId} style={styles.memberRow}>
                      <Text style={styles.memberText} numberOfLines={1}>
                        {m.email || m.userId}
                      </Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={styles.roleTag}>{m.role}</Text>
                        {activeWorkspace.role === "owner" && m.role !== "owner" && (
                          <Pressable onPress={() => void handleRemoveMember(m.userId)}>
                            <Ionicons name="trash-outline" size={16} color={colors.dangerText} />
                          </Pressable>
                        )}
                      </View>
                    </View>
                  ))}

                  {activeWorkspace.role === "owner" && (
                    <View style={{ gap: 8, marginTop: 6 }}>
                      <View style={styles.chipRow}>
                        <Pressable
                          style={[styles.chip, inviteRole === "editor" && styles.chipActive]}
                          onPress={() => setInviteRole("editor")}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              inviteRole === "editor" && styles.chipTextActive,
                            ]}
                          >
                            Editor (can edit)
                          </Text>
                        </Pressable>
                        <Pressable
                          style={[styles.chip, inviteRole === "viewer" && styles.chipActive]}
                          onPress={() => setInviteRole("viewer")}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              inviteRole === "viewer" && styles.chipTextActive,
                            ]}
                          >
                            Viewer (read-only)
                          </Text>
                        </Pressable>
                      </View>
                      <Pressable
                        style={styles.addLocBtn}
                        onPress={() => void handleCreateInvite()}
                        disabled={householdBusy}
                      >
                        <Text style={[styles.addLocBtnText, { paddingVertical: 10, textAlign: "center" }]}>
                          Generate Invite Code
                        </Text>
                      </Pressable>
                    </View>
                  )}

                  {activeInvite && (
                    <View style={styles.inviteCard}>
                      <Text style={styles.inviteLabel}>
                        Share this {activeInvite.role} code (7-day expiry)
                      </Text>
                      <Text style={styles.inviteCode}>{activeInvite.inviteCode}</Text>
                      <Pressable style={styles.primaryBtn} onPress={() => void handleShareInvite()}>
                        <Text style={styles.primaryBtnText}>Share Code</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              )}

              <View style={styles.field}>
                <Text style={styles.label}>JOIN SHARED HOUSEHOLD</Text>
                <View style={styles.inlineRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    placeholder="Invite code (e.g., 7K9M-2P4X)"
                    autoCapitalize="characters"
                    value={joinCode}
                    onChangeText={setJoinCode}
                  />
                  <Pressable
                    style={styles.addLocBtn}
                    onPress={() => void handleJoinWorkspace()}
                    disabled={householdBusy}
                  >
                    <Text style={styles.addLocBtnText}>Join</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>CREATE ANOTHER SPACE</Text>
                <View style={styles.inlineRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    placeholder="e.g., Storage Unit"
                    value={newWsName}
                    onChangeText={setNewWsName}
                  />
                  <Pressable
                    style={styles.newBtn}
                    onPress={() => void handleCreateWorkspace()}
                    disabled={householdBusy}
                  >
                    <Text style={styles.newBtnText}>Create</Text>
                  </Pressable>
                </View>
              </View>

              <View style={[styles.field, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 }]}>
                <Text style={styles.label}>MONTHLY AI USAGE</Text>
                {usageQuota ? (
                  <View style={styles.quotaBox}>
                    <Text style={styles.quotaText}>
                      AI Photo Scans:{" "}
                      {usageQuota.visionScansLimit === null
                        ? `${usageQuota.visionScansUsed} (Unlimited - Admin)`
                        : `${usageQuota.visionScansUsed} / ${usageQuota.visionScansLimit} this month`}
                    </Text>
                    <Text style={styles.quotaText}>
                      Ask AI Queries:{" "}
                      {usageQuota.askQueriesLimit === null
                        ? `${usageQuota.askQueriesUsed} (Unlimited - Admin)`
                        : `${usageQuota.askQueriesUsed} / ${usageQuota.askQueriesLimit} this month`}
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.cardMeta}>Quota resets on the 1st of each month (UTC).</Text>
                )}
              </View>

              <View style={[styles.field, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 }]}>
                <Text style={[styles.label, { color: colors.dangerText }]}>ACCOUNT &amp; PRIVACY</Text>
                <Pressable
                  style={styles.deleteAccountBtn}
                  onPress={handleDeleteAccountConfirm}
                  disabled={householdBusy}
                >
                  <Text style={styles.deleteAccountBtnText}>Delete Account</Text>
                </Pressable>
              </View>
            </ScrollView>
            <Pressable
              style={styles.outlineBtn}
              onPress={() => setHouseholdVisible(false)}
            >
              <Text style={styles.outlineBtnText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Ask Your House AI Modal */}
      <Modal visible={askVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Ask Your House</Text>
            <Text style={styles.cardMeta}>
              Ask natural-language questions powered by Amazon Nova Pro and your cataloged bins.
            </Text>
            <View style={styles.inlineRow}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="e.g. Do we have spare headlamps or HDMI cables?"
                value={askInput}
                onChangeText={setAskInput}
              />
              <Pressable
                style={styles.addLocBtn}
                onPress={() => void handleAskHouse()}
                disabled={asking}
              >
                <Text style={styles.addLocBtnText}>{asking ? "..." : "Ask"}</Text>
              </Pressable>
            </View>
            <View style={styles.chipRow}>
              {[
                "Do we have camping lights?",
                "Where are my HDMI cables?",
                "What items are checked out?",
              ].map((prompt) => (
                <Pressable
                  key={prompt}
                  style={styles.chip}
                  onPress={() => void handleAskHouse(prompt)}
                >
                  <Text style={styles.chipText}>{prompt}</Text>
                </Pressable>
              ))}
            </View>
            {askError && (
              <View style={[styles.errorBox, { marginHorizontal: 0 }]}>
                <Text style={styles.errorText}>{askError}</Text>
              </View>
            )}
            {askResult && (
              <ScrollView style={{ maxHeight: 240 }} contentContainerStyle={{ gap: 8 }}>
                <View style={styles.inviteCard}>
                  <Text style={styles.askAnswerText}>{askResult.answer}</Text>
                </View>
                {askResult.citations.length > 0 && (
                  <View style={{ gap: 6 }}>
                    <Text style={styles.label}>SOURCES</Text>
                    {askResult.citations.map((cit) => (
                      <Pressable
                        key={`${cit.containerId}-${cit.itemId}`}
                        style={styles.memberRow}
                        onPress={() => {
                          setAskVisible(false);
                          router.push(`/container/${cit.containerId}`);
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.memberText} numberOfLines={1}>
                            {cit.itemName} (x{cit.quantity})
                          </Text>
                          <Text style={styles.cardMeta}>
                            {cit.containerName}
                            {cit.labelCode ? ` [${cit.labelCode}]` : ""}
                            {cit.checkedOutTo ? ` - Out: ${cit.checkedOutTo}` : ""}
                          </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
                      </Pressable>
                    ))}
                  </View>
                )}
              </ScrollView>
            )}
            <Pressable style={styles.outlineBtn} onPress={() => setAskVisible(false)}>
              <Text style={styles.outlineBtnText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bgPaper },
  wsBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  wsPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    maxWidth: "60%",
  },
  wsPillText: { fontSize: 13, fontWeight: "700", color: colors.ink, flexShrink: 1 },
  offlineBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  offlineBadgeText: { fontSize: 11, fontWeight: "700", color: colors.accent },
  syncBadge: {
    backgroundColor: colors.teal,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  syncBadgeText: { fontSize: 11, fontWeight: "700", color: "#fff" },
  topRow: { flexDirection: "row", gap: 8, padding: 14, paddingTop: 10, paddingBottom: 8 },
  searchInput: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.ink,
  },
  newBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.ink,
    paddingHorizontal: 12,
    borderRadius: 10,
    justifyContent: "center",
  },
  newBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  quickActionRow: { paddingHorizontal: 14, paddingBottom: 8, gap: 8, alignItems: "center" },
  quickPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  quickPillActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  quickPillText: { fontSize: 12, fontWeight: "700", color: colors.ink },
  quickPillTextActive: { color: "#fff" },
  askPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.teal,
  },
  askPillText: { fontSize: 12, fontWeight: "700", color: "#fff" },
  checkInBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bgPaper,
  },
  checkInBtnText: { fontSize: 12, fontWeight: "700", color: colors.ink },
  askAnswerText: { fontSize: 14, lineHeight: 20, color: colors.ink },
  deleteAccountBtn: {
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    alignItems: "center",
  },
  deleteAccountBtnText: { fontSize: 13, fontWeight: "700", color: colors.dangerText },
  listContent: { padding: 14, paddingBottom: 96, gap: 12 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    color: colors.accent,
    marginBottom: 4,
  },
  emptyState: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 56,
    paddingHorizontal: 24,
    gap: 8,
  },
  emptyTitle: { fontSize: 17, fontWeight: "800", color: colors.ink },
  onboardingCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 22,
    marginTop: 12,
    alignItems: "center",
    gap: 10,
  },
  onboardingIconWrap: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.accentSoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  onboardingTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: colors.ink,
    textAlign: "center",
  },
  onboardingBody: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.inkMuted,
    textAlign: "center",
    marginBottom: 4,
  },
  quotaBox: {
    backgroundColor: colors.bgPaper,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 10,
    gap: 4,
  },
  quotaText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.ink,
  },
  guideTogglePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgSubtle,
  },
  guideToggleText: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.inkMuted,
  },
  guideCard: {
    marginHorizontal: 14,
    marginBottom: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    backgroundColor: colors.accentSoft,
    gap: 5,
  },
  guideTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: colors.ink,
  },
  guideDismiss: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.accent,
  },
  guideStep: {
    fontSize: 12.5,
    lineHeight: 17.5,
    color: colors.ink,
  },
  fieldHint: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.inkMuted,
  },
  containerCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  thumb: { width: "100%", height: 150, backgroundColor: colors.muted },
  thumbPlaceholder: {
    width: "100%",
    height: 110,
    backgroundColor: colors.muted,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  thumbPlaceholderText: { fontSize: 11, fontWeight: "700", color: colors.inkMuted },
  cardBody: { padding: 14, gap: 4 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: "700", color: colors.ink, flexShrink: 1 },
  cardMeta: { fontSize: 13, color: colors.inkMuted },
  locationText: { fontSize: 12, fontWeight: "600", color: colors.teal, marginTop: 2 },
  codeBadge: {
    backgroundColor: colors.ink,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  codeBadgeText: { color: "#fff", fontSize: 11, fontWeight: "700" },
  hitCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
  },
  emptyText: { color: colors.inkMuted, fontSize: 14, textAlign: "center" },
  errorBox: {
    marginHorizontal: 14,
    marginBottom: 4,
    padding: 10,
    borderRadius: 8,
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  errorText: { color: colors.dangerText, fontSize: 13, fontWeight: "600" },
  fab: {
    position: "absolute",
    right: 18,
    bottom: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: colors.accent,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 999,
    elevation: 4,
  },
  fabText: { color: "#fff", fontSize: 15, fontWeight: "800" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  modalCard: {
    maxHeight: "88%",
    backgroundColor: colors.surface,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 20,
    gap: 14,
  },
  modalTitle: { fontSize: 19, fontWeight: "800", color: colors.ink },
  field: { gap: 6 },
  label: { fontSize: 11, fontWeight: "700", color: colors.inkMuted, letterSpacing: 0.6 },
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
  inlineRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  addLocBtn: {
    backgroundColor: colors.teal,
    paddingHorizontal: 14,
    borderRadius: 8,
    justifyContent: "center",
  },
  addLocBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 10,
    borderRadius: 8,
    backgroundColor: colors.bgPaper,
    borderWidth: 1,
    borderColor: colors.border,
  },
  memberText: { fontSize: 13, color: colors.ink, flex: 1, marginRight: 8 },
  roleTag: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.teal,
    textTransform: "uppercase",
  },
  inviteCard: {
    backgroundColor: colors.tealSoft,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    padding: 12,
    gap: 8,
    marginTop: 6,
  },
  inviteLabel: { fontSize: 12, fontWeight: "700", color: colors.teal },
  inviteCode: { fontSize: 22, fontWeight: "800", color: colors.ink, letterSpacing: 1.5 },
  modalActions: { flexDirection: "row", gap: 10 },
  primaryBtn: {
    backgroundColor: colors.accent,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  primaryBtnText: { color: "#fff", fontSize: 14, fontWeight: "700" },
  outlineBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  outlineBtnText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
});
