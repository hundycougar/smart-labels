import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AuthProvider, useAuth } from "../src/lib/AuthContext";
import { WorkspaceProvider } from "../src/lib/WorkspaceContext";
import { colors } from "../src/lib/theme";

function AuthNavigatorGuard({ children }: { children: React.ReactNode }) {
  const { loading, session, devBypass } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading || devBypass) return;
    const onAuthScreen = segments[0] === "auth";
    if (!session && !onAuthScreen) {
      router.replace("/auth");
    } else if (session && onAuthScreen) {
      router.replace("/(tabs)");
    }
  }, [loading, session, devBypass, segments, router]);

  if (loading) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color={colors.accent} />
        <Text style={styles.splashText}>Loading TagMyBins...</Text>
      </View>
    );
  }

  return <>{children}</>;
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <WorkspaceProvider>
        <StatusBar style="dark" />
        <AuthNavigatorGuard>
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: colors.bgPaper },
              headerTintColor: colors.ink,
              headerTitleStyle: { fontWeight: "700" },
              contentStyle: { backgroundColor: colors.bgPaper },
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="container/[id]" options={{ title: "Bin Details" }} />
            <Stack.Screen name="l/[shortCode]" options={{ title: "TagMyBins Label" }} />
            <Stack.Screen name="auth" options={{ headerShown: false }} />
          </Stack>
        </AuthNavigatorGuard>
      </WorkspaceProvider>
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgPaper,
    gap: 12,
  },
  splashText: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.inkMuted,
  },
});
