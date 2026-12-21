// Genera la imagen que sale al compartir el enlace de Rumor (WhatsApp, X,
// Discord…), en español y en inglés:
//
//   node scripts/gen-og-image.mjs
//
// Qué hace: arranca la web en desarrollo, abre web/site/og.html en el Edge
// que ya trae Windows, sin ventana, y le hace una foto de 1200 × 630. Así la
// imagen sale de la web de verdad (sus letras, sus colores y su luz) y no de
// una copia. Repítelo si cambian el logo, el titular o la luz de la portada.
//
// Con el navegador se habla por su protocolo de depuración (CDP): mensajes
// JSON por un WebSocket, cada uno con un número para emparejar la respuesta.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "web", "site", "public");
const SIZE = { width: 1200, height: 630 };
const BROWSERS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** Repite `check` hasta que devuelva algo, como mucho 20 segundos. */
async function until(what, check) {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(`gen-og-image: se acabó el tiempo esperando ${what}`);
}

const browserPath = BROWSERS.find((path) => existsSync(path));
if (!browserPath) throw new Error("gen-og-image: hace falta Edge o Chrome");

const server = await createServer({ configFile: join(ROOT, "vite.site.config.ts"), server: { port: 5190, watch: null } });
await server.listen();
const base = server.resolvedUrls.local[0];

// Un perfil vacío y temporal: ni usa ni toca el del usuario.
const profile = mkdtempSync(join(tmpdir(), "rumor-og-"));
const browser = spawn(browserPath, [
  "--headless=new",
  "--remote-debugging-port=0",
  `--user-data-dir=${profile}`,
  "--no-first-run",
  "--hide-scrollbars",
  "about:blank",
]);

try {
  // El navegador escribe en este archivo el puerto que ha elegido.
  const portFile = join(profile, "DevToolsActivePort");
  const port = await until("al navegador", () => existsSync(portFile) && readFileSync(portFile, "utf8").split("\n")[0]);
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const socket = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((open) => socket.addEventListener("open", open, { once: true }));

  let id = 0;
  const waiting = new Map();
  socket.addEventListener("message", (e) => {
    const { id: answered, result, error } = JSON.parse(e.data);
    const call = waiting.get(answered);
    waiting.delete(answered);
    if (error) call?.reject(new Error(error.message));
    else call?.resolve(result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send("Emulation.setDeviceMetricsOverride", { ...SIZE, deviceScaleFactor: 1, mobile: false });
  for (const lang of ["es", "en"]) {
    await send("Page.navigate", { url: `${base}og.html?lang=${lang}` });
    await until("a la página", async () => {
      const expression = `location.search === "?lang=${lang}" && document.documentElement.hasAttribute("data-ready")`;
      return (await send("Runtime.evaluate", { expression })).result.value;
    });
    await sleep(500);
    // JPEG: con tanto grano, un PNG pesa 750 KB y WhatsApp no lo enseña.
    const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 86 });
    writeFileSync(join(OUT, `og-${lang}.jpg`), Buffer.from(data, "base64"));
    console.log(`og-${lang}.jpg`);
  }
  await send("Browser.close").catch(() => undefined);
} finally {
  browser.kill();
  await server.close();
  await sleep(500);
  // Edge puede tardar en soltar sus archivos: si no se puede borrar, es temporal.
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
