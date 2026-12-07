import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

// La web de Rumor (SPEC §10.2), en web/site/. Se compila con
// `npm run build:site`, que antes compila el motor a WebAssembly (`build:web`):
// el icono de la portada suena con él. Sale en web/site-dist/, lista para
// subir a Cloudflare Pages.

/**
 * La última versión publicada, leída del `latest.json` de la rama `updater`
 * (el mismo que usa la auto-actualización de la app, SPEC §7). Con ella el
 * botón de Windows descarga el instalador directamente. Si no se puede leer
 * (sin conexión, sin la rama), la web enlaza a la página de versiones.
 */
function latestRelease(): { version: string; url: string } | null {
  try {
    execFileSync("git", ["fetch", "--quiet", "origin", "updater"], { stdio: "ignore" });
    const json = execFileSync("git", ["show", "origin/updater:latest.json"], { encoding: "utf8" });
    const version: unknown = JSON.parse(json).version;
    if (typeof version !== "string" || !/^[\w.-]+$/.test(version)) return null;
    const url = `https://github.com/YusteMa/rumor/releases/download/v${version}/Rumor_${version}_x64-setup.exe`;
    return { version, url };
  } catch {
    return null;
  }
}

/**
 * El icono de la app (src-tauri/icons/icon.png, de scripts/gen-app-icon.mjs)
 * servido como /icon.png de la web. Así hay una sola fuente: si se regenera
 * el icono de la app, la web lo recoge sola (docs/SURFACES.md).
 * En desarrollo lo sirve al vuelo; en el build lo copia a web/site-dist/.
 */
function appIcon(): Plugin {
  const icon = resolve(import.meta.dirname, "src-tauri/icons/icon.png");
  return {
    name: "rumor-app-icon",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? "").split("?")[0] !== "/icon.png") return next();
        res.setHeader("Content-Type", "image/png");
        res.end(readFileSync(icon));
      });
    },
    closeBundle() {
      cpSync(icon, resolve(import.meta.dirname, "web/site-dist/icon.png"));
    },
  };
}

/** El tipo de cada archivo del panel, para servirlo bien en desarrollo. */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/**
 * El panel de verdad (el de la app, compilado por `npm run build:web` en
 * web/dist/) servido como /panel/ de la web, que lo enseña en un <iframe>.
 * Una sola fuente: si cambia el panel, la web lo recoge al recompilar
 * (docs/SURFACES.md). En desarrollo se sirve al vuelo; en el build se copia.
 */
function panelDemo(): Plugin {
  const dist = resolve(import.meta.dirname, "web/dist");
  return {
    name: "rumor-panel-demo",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0];
        if (!path.startsWith("/panel/")) return next();
        // `normalize` + la comprobación de abajo: nada de salirse de web/dist
        // con un «../» en la dirección.
        const file = normalize(join(dist, path.slice("/panel/".length) || "index.html"));
        if (!file.startsWith(dist) || !existsSync(file)) return next();
        res.setHeader("Content-Type", MIME[extname(file)] ?? "application/octet-stream");
        res.end(readFileSync(file));
      });
    },
    closeBundle() {
      if (existsSync(dist)) cpSync(dist, resolve(import.meta.dirname, "web/site-dist/panel"), { recursive: true });
    },
  };
}

export default defineConfig({
  root: "web/site",
  base: "/",
  define: {
    __RUMOR_RELEASE__: JSON.stringify(latestRelease()),
  },
  plugins: [appIcon(), panelDemo()],
  build: {
    outDir: "../site-dist",
    emptyOutDir: true,
    target: "es2022",
    // El AudioWorklet (src/rumor-worklet.js) va siempre como archivo propio,
    // nunca metido en el código como `data:`, para que la CSP sea solo 'self'.
    assetsInlineLimit: (file) => (file.endsWith(".js") ? false : undefined),
  },
});
