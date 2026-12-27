import { Pressable, StyleSheet, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useAuth } from "../../src/lib/AuthContext";
import { colors } from "../../src/lib/theme";

export default function TabsLayout() {
  const { session, signOut } = useAuth();

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bgPaper },
        headerTintColor: colors.ink,
        headerTitleStyle: { fontWeight: "800" },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.inkMuted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: 62,
          paddingBottom: 8,
          paddingTop: 6,
        },
        sceneStyle: { backgroundColor: colors.bgPaper },
        headerRight: () =>
          session ? (
            <Pressable
              onPress={() => void signOut()}
              style={styles.signOutBtn}
              hitSlop={8}
            >
              <Ionicons name="log-out-outline" size={16} color={colors.ink} />
              <Text style={styles.signOutText}>Sign Out</Text>
            </Pressable>
          ) : null,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "My Bins",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="cube-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="scan"
        options={{
          title: "Scan QR",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="qr-code-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="print"
        options={{
          title: "Print Labels",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="print-outline" size={size} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  signOutBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginRight: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  signOutText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.ink,
  },
});
