import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { photonBrowserPlugin } from "./build/photon-browser-plugin";

const path = (value: string) => fileURLToPath(new URL(value, import.meta.url));

export default defineConfig(({ isSsrBuild }) => isSsrBuild ? {
  publicDir: false,
  resolve: { alias: { "cloudflare:workers": path("./vps/environment.mjs") } },
  ssr: { noExternal: true },
  build: {
    target: "node22",
    outDir: path("./dist/vps/api"),
    emptyOutDir: true,
    rolldownOptions: { output: { entryFileNames: "[name].mjs" } },
  },
} : {
  root: path("./vps/web"),
  publicDir: path("./public"),
  plugins: [photonBrowserPlugin, react()],
  define: {
    "process.env.NEXT_PUBLIC_API_ORIGIN": JSON.stringify(""),
    "process.env.NEXT_PUBLIC_PHOTON_APP_ID": JSON.stringify(process.env.NEXT_PUBLIC_PHOTON_APP_ID ?? ""),
    "process.env.NEXT_PUBLIC_VPS": JSON.stringify("1"),
  },
  build: { target: "chrome111", outDir: path("./dist/vps/web"), emptyOutDir: true },
});
