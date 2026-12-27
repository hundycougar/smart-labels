import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function injectAssetLinksFingerprint(): Plugin {
  return {
    name: "inject-assetlinks-fingerprint",
    closeBundle() {
      const fingerprint = process.env.VITE_ANDROID_SHA256_FINGERPRINT?.trim();
      if (!fingerprint) return;
      const target = path.resolve(process.cwd(), "dist/.well-known/assetlinks.json");
      if (!existsSync(target)) return;
      const content = readFileSync(target, "utf8").replace(
        "REPLACE_WITH_ANDROID_SHA256_FINGERPRINT",
        fingerprint,
      );
      writeFileSync(target, content, "utf8");
    },
  };
}

export default defineConfig({
  plugins: [react(), injectAssetLinksFingerprint()],
  server: {
    port: 5173,
  },
});
