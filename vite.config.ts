import fs from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const pkg = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig({
  plugins: [react()],
  base: "/",
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:4789",
      "/media": "http://127.0.0.1:4789",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
