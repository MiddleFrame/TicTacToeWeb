import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import react from "@vitejs/plugin-react";

const root = fileURLToPath(new URL("../../public/", import.meta.url));
const directory = new URL("../../outputs/duel-lab/", import.meta.url);
const result = await build({
  root,
  configFile: false,
  envFile: false,
  publicDir: false,
  plugins: [react()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    target: "es2020",
    write: false,
    lib: { entry: fileURLToPath(new URL("view.tsx", import.meta.url)), formats: ["iife"], name: "DuelLab" },
  },
});
const files = (Array.isArray(result) ? result : [result]).flatMap((bundle) => bundle.output);
const code = files.filter((file) => file.type === "chunk");
const css = files.filter((file) => file.fileName.endsWith(".css"));
if (code.length !== 1 || css.length !== 1 || files.length !== 2) throw new Error("Expected one standalone script and stylesheet");
const html = [
  '<!doctype html><html lang="ru"><head><meta charset="UTF-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
  '<title>Tic Tac Toe Plus · Тренировка</title>',
  '<style>', css[0].source, '</style></head><body><div id="root"></div><script>',
  code[0].code.replace(/<\/script/gi, "<\\/script"), '</script></body></html>',
].join("");
await mkdir(directory, { recursive: true });
for (const name of ["index", "match", "reply", "deck", "rounds", "combos"]) {
  const page = html.replace("<body>", '<body data-entry="' + name + '">');
  const output = new URL(name + ".html", directory);
  await writeFile(output, page);
  console.log(fileURLToPath(output), Buffer.byteLength(page), "bytes");
}
