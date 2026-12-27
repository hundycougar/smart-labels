import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useAuth } from "../src/lib/AuthContext";
import { colors } from "../src/lib/theme";

type AuthMode = "signin" | "signup" | "confirm" | "forgot" | "reset";

export default function AuthScreen() {
  const router = useRouter();
  const { signIn, signUp, confirmSignUp, forgotPassword, confirmForgotPassword } = useAuth();
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError("Please enter your email address.");
      return;
    }
    if (mode !== "confirm" && mode !== "forgot" && password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if ((mode === "confirm" || mode === "reset") && !code.trim()) {
      setError("Please enter the code from your email.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "signin") {
        await signIn(cleanEmail, password);
        router.replace("/(tabs)");
      } else if (mode === "signup") {
        const res = await signUp(cleanEmail, password);
        if (res.userConfirmed) {
          await signIn(cleanEmail, password);
          router.replace("/(tabs)");
        } else {
          setMode("confirm");
          setNotice("Check your email for the 6-digit verification code.");
        }
      } else if (mode === "confirm") {
        await confirmSignUp(cleanEmail, code);
        setMode("signin");
        setCode("");
        setNotice("Email verified. You can sign in now.");
      } else if (mode === "forgot") {
        await forgotPassword(cleanEmail);
        setMode("reset");
        setCode("");
        setPassword("");
        setNotice("Reset code sent. Check your email and enter a new password.");
      } else {
        await confirmForgotPassword(cleanEmail, code, password);
        setMode("signin");
        setCode("");
        setNotice("Password updated. You can sign in with your new password.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.card}>
          <View style={styles.brandRow}>
            <View style={styles.brandMark}>
              <Ionicons name="qr-code-outline" size={20} color="#ffffff" />
            </View>
            <Text style={styles.brandText}>TagMyBins</Text>
          </View>

          <Text style={styles.title}>
            {mode === "signin"
              ? "Sign in"
              : mode === "signup"
                ? "Create account"
                : mode === "confirm"
                  ? "Verify email"
                  : mode === "forgot"
                    ? "Reset password"
                    : "Set new password"}
          </Text>
          <Text style={styles.sub}>
            {mode === "confirm"
              ? `Enter the 6-digit code sent to ${email.trim() || "your email"}.`
              : mode === "forgot"
                ? "Enter your email and we will send a 6-digit password reset code."
                : mode === "reset"
                  ? `Enter the reset code sent to ${email.trim() || "your email"} and your new password.`
                  : mode === "signup"
                    ? "Next: we will send a 6-digit code to your email to verify your account."
                    : "Photograph storage bins, print QR labels, and find anything in seconds."}
          </Text>

          {error && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}
          {notice && (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>{notice}</Text>
            </View>
          )}

          <View style={styles.field}>
            <Text style={styles.label}>EMAIL</Text>
            <TextInput
              style={styles.input}
              placeholder="you@example.com"
              placeholderTextColor={colors.inkMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              value={email}
              onChangeText={setEmail}
            />
          </View>

          {(mode === "confirm" || mode === "reset") && (
            <View style={styles.field}>
              <Text style={styles.label}>
                {mode === "reset" ? "RESET CODE" : "VERIFICATION CODE"}
              </Text>
              <TextInput
                style={styles.input}
                placeholder="123456"
                placeholderTextColor={colors.inkMuted}
                keyboardType="number-pad"
                value={code}
                onChangeText={setCode}
              />
            </View>
          )}

          {mode !== "confirm" && mode !== "forgot" && (
            <View style={styles.field}>
              <Text style={styles.label}>
                {mode === "reset" ? "NEW PASSWORD" : "PASSWORD"}
              </Text>
              <TextInput
                style={styles.input}
                placeholder="At least 8 characters"
                placeholderTextColor={colors.inkMuted}
                secureTextEntry
                autoCapitalize="none"
                textContentType={mode === "signin" ? "password" : "newPassword"}
                value={password}
                onChangeText={setPassword}
              />
              {(mode === "signup" || mode === "reset") && (
                <Text style={styles.fieldHint}>
                  Use at least 8 characters with 1 uppercase letter, 1 lowercase letter, and 1 number.
                </Text>
              )}
            </View>
          )}

          <Pressable
            style={styles.primaryBtn}
            onPress={() => void handleSubmit()}
            disabled={submitting}
          >
            {submitting ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.primaryBtnText}>
                {mode === "signin"
                  ? "Sign In"
                  : mode === "signup"
                    ? "Create Account"
                    : mode === "confirm"
                      ? "Verify Email"
                      : mode === "forgot"
                        ? "Send Reset Code"
                        : "Update Password"}
              </Text>
            )}
          </Pressable>

          <View style={styles.footerRow}>
            {mode === "signin" ? (
              <>
                <Pressable
                  onPress={() => {
                    setMode("signup");
                    setError(null);
                    setNotice(null);
                  }}
                >
                  <Text style={styles.linkAccent}>Create an account</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setMode("forgot");
                    setError(null);
                    setNotice(null);
                  }}
                >
                  <Text style={styles.linkMuted}>Forgot password?</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setMode("confirm");
                    setError(null);
                    setNotice(null);
                  }}
                >
                  <Text style={styles.linkMuted}>Have a code?</Text>
                </Pressable>
              </>
            ) : (
              <Pressable
                onPress={() => {
                  setMode("signin");
                  setError(null);
                  setNotice(null);
                }}
              >
                <Text style={styles.linkAccent}>Back to sign in</Text>
              </Pressable>
            )}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPaper,
  },
  scrollContent: {
    flexGrow: 1,
    padding: 20,
    justifyContent: "center",
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 22,
    gap: 12,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 4,
  },
  brandMark: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  brandText: {
    fontSize: 18,
    fontWeight: "800",
    color: colors.ink,
  },
  title: {
    fontSize: 24,
    fontWeight: "800",
    color: colors.ink,
  },
  sub: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.inkMuted,
    marginBottom: 4,
  },
  field: {
    gap: 5,
  },
  fieldHint: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
  },
  label: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    color: colors.inkMuted,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: "#ffffff",
  },
  primaryBtn: {
    marginTop: 6,
    backgroundColor: colors.ink,
    paddingVertical: 14,
    borderRadius: 999,
    alignItems: "center",
  },
  primaryBtnText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  footerRow: {
    marginTop: 6,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
  },
  linkAccent: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: "700",
  },
  linkMuted: {
    color: colors.inkMuted,
    fontSize: 14,
    fontWeight: "600",
  },
  errorBox: {
    padding: 10,
    borderRadius: 8,
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  errorText: {
    color: colors.dangerText,
    fontSize: 13,
    fontWeight: "600",
  },
  noticeBox: {
    padding: 10,
    borderRadius: 8,
    backgroundColor: colors.tealSoft,
    borderWidth: 1,
    borderColor: colors.accentBorder,
  },
  noticeText: {
    color: colors.teal,
    fontSize: 13,
    fontWeight: "600",
  },
});
