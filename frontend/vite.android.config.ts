import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The app on one phone, without Home Assistant. See ../android. */
export default defineConfig({
  base: "./",
  // These are only for a page that is installed from the browser.
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: "../android/app/src/main/assets/app",
    emptyOutDir: true,
    rollupOptions: { input: "android.html" },
  },
});
