import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "/kookhulp-app/",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      manifest: {
        id: "/kookhulp-app/",
        name: "Kookhulp",
        short_name: "Kookhulp",
        description: "Samen boodschappen doen en koken, ook zonder bereik",
        lang: "nl",
        start_url: "/kookhulp-app/",
        scope: "/kookhulp-app/",
        display: "standalone",
        background_color: "#f4f6f1",
        theme_color: "#23573f",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      injectManifest: {
        // The panel only runs inside Home Assistant, which needs a connection.
        globPatterns: ["**/*.{html,js,css,png,wasm}"],
        globIgnores: ["panel.js"],
      },
    }),
  ],
  build: {
    outDir: "../custom_components/kookhulp/app",
    emptyOutDir: true,
    rollupOptions: {
      input: { index: "index.html", panel: "src/panel.tsx" },
      preserveEntrySignatures: false,
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "panel" ? "panel.js" : "assets/[name]-[hash].js",
      },
    },
  },
});
