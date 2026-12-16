import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The frontend calls the backend under /api; Vite proxies that to the local
// FastAPI server on :8000 (strip the /api prefix). This also covers the SSE
// stream at /api/stream, so no CORS is needed during local development.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        // 127.0.0.1 (not localhost) so we don't resolve to IPv6 ::1, which the
        // backend may not be listening on.
        // API_PROXY_TARGET points it elsewhere, as the end-to-end tests do.
        target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:8000",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
