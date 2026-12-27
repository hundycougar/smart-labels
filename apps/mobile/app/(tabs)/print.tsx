import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as FileSystem from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {
  LABEL_TEMPLATES,
  type CreateLabelBatchResponse,
  type LabelTemplateId,
} from "@smartlabels/shared";
import { mobileApi } from "../../src/lib/api";
import { colors } from "../../src/lib/theme";

export default function PrintScreen() {
  const [templateId, setTemplateId] = useState<LabelTemplateId>("avery_5163");
  const [count, setCount] = useState("10");
  const [prefix, setPrefix] = useState("GARAGE");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateLabelBatchResponse | null>(null);

  const handleGenerate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const numericCount = Math.max(1, Math.min(60, Number.parseInt(count, 10) || 1));
      const res = await mobileApi.createLabelBatch({
        templateId,
        count: numericCount,
        prefix: prefix.trim() || undefined,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create label PDF.");
    } finally {
      setGenerating(false);
    }
  };

  const downloadTempPdf = async (pdfUrl: string, batchId: string): Promise<string> => {
    const target = `${FileSystem.cacheDirectory ?? ""}${batchId}.pdf`;
    const download = await FileSystem.downloadAsync(pdfUrl, target);
    return download.uri;
  };

  const handleAndroidPrint = async () => {
    if (!result) return;
    try {
      const localUri = await downloadTempPdf(result.pdfUrl, result.batchId);
      await Print.printAsync({ uri: localUri });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Printing failed.");
    }
  };

  const handleShareThermal = async () => {
    if (!result) return;
    try {
      const localUri = await downloadTempPdf(result.pdfUrl, result.batchId);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(localUri, {
          mimeType: "application/pdf",
          dialogTitle: "Send Smart Labels PDF to Printer App",
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sharing failed.");
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.title}>Print Label Batch</Text>
      <Text style={styles.sub}>
        Choose an Avery sticker sheet or thermal roll format to generate an exact-scale PDF.
      </Text>

      <View style={styles.guideBox}>
        <Text style={styles.guideTitle}>How printing works</Text>
        <Text style={styles.guideText}>
          1. Pick your sticker sheet size below. 2. Generate and print at 100% Actual Size. 3.
          Stick a QR label on any bin and scan it in the Scan QR tab to link it.
        </Text>
      </View>

      {error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      <View style={styles.list}>
        {LABEL_TEMPLATES.map((tpl) => {
          const active = tpl.id === templateId;
          return (
            <Pressable
              key={tpl.id}
              style={[styles.tplCard, active && styles.tplCardActive]}
              onPress={() => {
                setTemplateId(tpl.id);
                setCount(String(tpl.kind === "sheet" ? tpl.labelsPerPage : 4));
              }}
            >
              <View style={styles.rowBetween}>
                <Text style={styles.tplName}>{tpl.name}</Text>
                <Text style={styles.tplKind}>{tpl.kind.toUpperCase()}</Text>
              </View>
              <Text style={styles.tplDesc}>{tpl.description}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>STICKER COUNT (1-60)</Text>
          <TextInput
            style={styles.input}
            keyboardType="number-pad"
            value={count}
            onChangeText={setCount}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>LABEL HEADER (ROOM / CATEGORY)</Text>
          <TextInput
            style={styles.input}
            value={prefix}
            onChangeText={setPrefix}
            maxLength={24}
          />
        </View>
      </View>

      <Pressable style={styles.primaryBtn} onPress={() => void handleGenerate()} disabled={generating}>
        {generating ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.primaryBtnText}>Generate Label PDF</Text>
        )}
      </Pressable>

      {result && (
        <View style={styles.resultBox}>
          <Text style={styles.resultTitle}>
            Ready: {result.labels.length} unclaimed stickers
          </Text>
          <Text style={styles.resultCodes}>
            {result.labels.slice(0, 6).map((l) => l.shortCode).join(", ")}
            {result.labels.length > 6 ? " ..." : ""}
          </Text>
          <Text style={styles.resultHint}>
            Next: Print at 100% Actual Size, stick one on a bin, then scan it in the Scan QR tab.
          </Text>
          <View style={styles.row}>
            <Pressable style={[styles.darkBtn, { flex: 1 }]} onPress={() => void handleAndroidPrint()}>
              <Text style={styles.darkBtnText}>Android Print</Text>
            </Pressable>
            <Pressable style={[styles.outlineBtn, { flex: 1 }]} onPress={() => void handleShareThermal()}>
              <Text style={styles.outlineBtnText}>Share PDF</Text>
            </Pressable>
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 14 },
  title: { fontSize: 22, fontWeight: "800", color: colors.ink },
  sub: { fontSize: 13, color: colors.inkMuted },
  guideBox: {
    backgroundColor: colors.bgSubtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  guideTitle: { fontSize: 13, fontWeight: "700", color: colors.ink },
  guideText: { fontSize: 12.5, lineHeight: 18, color: colors.inkMuted },
  list: { gap: 8 },
  tplCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
  },
  tplCardActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  tplName: { fontSize: 14, fontWeight: "700", color: colors.ink },
  tplKind: { fontSize: 10, fontWeight: "700", color: colors.inkMuted },
  tplDesc: { fontSize: 12, color: colors.inkMuted, marginTop: 2 },
  row: { flexDirection: "row", gap: 10 },
  label: { fontSize: 11, fontWeight: "700", color: colors.inkMuted, marginBottom: 4 },
  input: {
    backgroundColor: "#fff",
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
    paddingVertical: 14,
    borderRadius: 999,
    alignItems: "center",
  },
  primaryBtnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  darkBtn: {
    backgroundColor: colors.ink,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: "center",
  },
  darkBtnText: { color: "#fff", fontSize: 13, fontWeight: "700" },
  outlineBtn: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: "center",
  },
  outlineBtnText: { color: colors.ink, fontSize: 13, fontWeight: "700" },
  resultBox: {
    backgroundColor: colors.tealSoft,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    padding: 14,
    gap: 10,
  },
  resultTitle: { fontSize: 14, fontWeight: "700", color: colors.ink },
  resultCodes: { fontSize: 12, color: colors.teal, fontWeight: "600" },
  resultHint: { fontSize: 12, lineHeight: 17, color: colors.inkMuted },
  errorBox: {
    padding: 10,
    borderRadius: 8,
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  errorText: { color: colors.dangerText, fontSize: 13, fontWeight: "600" },
});
