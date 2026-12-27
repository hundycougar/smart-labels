import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { LabelLookupResponse } from "@smartlabels/shared";
import { mobileApi } from "../../src/lib/api";
import {
  isLikelyNetworkError,
  lookupCachedLabelContainerId,
  saveContainerDetailCache,
} from "../../src/lib/offlineCache";
import { colors } from "../../src/lib/theme";
import { useWorkspace } from "../../src/lib/WorkspaceContext";

export default function LabelDeepLinkScreen() {
  const { shortCode } = useLocalSearchParams<{ shortCode: string }>();
  const router = useRouter();
  const { activeWorkspaceId } = useWorkspace();
  const [lookup, setLookup] = useState<LabelLookupResponse | null>(null);
  const [name, setName] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shortCode) return;
    mobileApi
      .lookupLabel(shortCode)
      .then(async (res) => {
        if (res.status === "claimed") {
          await saveContainerDetailCache(activeWorkspaceId, res.container);
          router.replace(`/container/${res.container.id}`);
          return;
        }
        setLookup(res);
      })
      .catch(async (err) => {
        if (isLikelyNetworkError(err)) {
          const cachedId = await lookupCachedLabelContainerId(activeWorkspaceId, shortCode);
          if (cachedId) {
            router.replace(`/container/${cachedId}`);
            return;
          }
          setError("Offline and this QR label has not been cached on this device yet.");
          return;
        }
        setError(err instanceof Error ? err.message : "Could not resolve label.");
      });
  }, [shortCode, router, activeWorkspaceId]);

  const handleClaim = async (autoCapture: boolean) => {
    if (!shortCode || !name.trim()) return;
    setClaiming(true);
    setError(null);
    try {
      const res = await mobileApi.createContainer({
        name: name.trim(),
        labelCode: shortCode,
      });
      router.replace(
        autoCapture
          ? `/container/${res.container.id}?autoCapture=1`
          : `/container/${res.container.id}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to claim label.");
    } finally {
      setClaiming(false);
    }
  };

  if (error) {
    return (
      <View style={styles.root}>
        <Text style={styles.errorText}>{error}</Text>
      </View>
    );
  }

  if (!lookup) {
    return (
      <View style={styles.root}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.card}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{lookup.label.shortCode}</Text>
        </View>
        <Text style={styles.title}>Link New QR Sticker</Text>
        <Text style={styles.sub}>
          Step 1: Name this bin below. Step 2: Take a photo of what is inside so AI can catalog it
          automatically.
        </Text>
        <TextInput
          style={styles.input}
          placeholder="e.g., Holiday Decorations"
          placeholderTextColor={colors.inkMuted}
          value={name}
          onChangeText={setName}
        />
        <Pressable
          style={styles.primaryBtn}
          onPress={() => void handleClaim(true)}
          disabled={claiming || !name.trim()}
        >
          <Text style={styles.primaryBtnText}>
            {claiming ? "Linking..." : "Link & Take Photo Now"}
          </Text>
        </Pressable>
        <Pressable
          style={styles.outlineBtn}
          onPress={() => void handleClaim(false)}
          disabled={claiming || !name.trim()}
        >
          <Text style={styles.outlineBtnText}>Link Without Photo</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    padding: 20,
    justifyContent: "center",
    backgroundColor: colors.bgPaper,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 20,
    gap: 12,
  },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: colors.ink,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  title: { fontSize: 20, fontWeight: "800", color: colors.ink },
  sub: { fontSize: 13, color: colors.inkMuted },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.ink,
  },
  primaryBtn: {
    backgroundColor: colors.accent,
    paddingVertical: 13,
    borderRadius: 999,
    alignItems: "center",
  },
  primaryBtnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  outlineBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: 12,
    borderRadius: 999,
    alignItems: "center",
  },
  outlineBtnText: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  errorText: { color: colors.dangerText, fontSize: 14, fontWeight: "600", textAlign: "center" },
});
