import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { pageInputs, sitePages, type Release } from "./web/site-pages";

// La web de Rumor (SPEC §10.2), en web/site/. Se compila con
// `npm run build:site`, que antes compila el panel para el navegador, con el
// motor en WebAssembly (`build:web`): el panel de la web suena con él. Sale en
// web/site-dist/, lista para subir a Cloudflare Pages.

/**
 * La última versión publicada, leída del `latest.json` de la rama `updater`
 * (el mismo que usa la auto-actualización de la app, SPEC §7). Con ella el
 * botón de Windows descarga el instalador directamente. Si no se puede leer
 * (sin conexión, sin la rama), la web enlaza a la página de versiones.
 */
function latestRelease(): Release {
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
 * Los ambientes del catálogo de la app (src-tauri/src/ambients.rs, SPEC §3.5),
 * leídos al compilar: su id, su nombre y su pista. Una sola fuente: si se añade un ambiente a la app, la web lo enseña sola
 * (docs/SURFACES.md). Su nombre y su pista («en el bosque») se leen de los
 * textos de la app (src/i18n/*.json): así la web no tiene que cargar todos
 * los textos del panel para enseñar cuatro nombres.
 */
type Texts = { es: string; en: string };
function ambientCatalog(): { id: string; name: Texts; hint: Texts }[] {
  const rs = readFileSync(resolve(import.meta.dirname, "src-tauri/src/ambients.rs"), "utf8");
  const app = (lang: string): Record<string, unknown> =>
    JSON.parse(readFileSync(resolve(import.meta.dirname, `src/i18n/${lang}.json`), "utf8"));
  const es = app("es");
  const en = app("en");
  // "rain-soft" → "RainSoft": así se llaman sus textos en la app (ambientRainSoft, hintRainSoft).
  const pascal = (id: string) =>
    id
      .split("-")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join("");
  // El texto en los dos idiomas; si aún no existe (un ambiente sin traducir), lo que se indique.
  const texts = (key: string, fallback: string): Texts => ({
    es: typeof es[key] === "string" ? (es[key] as string) : fallback,
    en: typeof en[key] === "string" ? (en[key] as string) : fallback,
  });
  // Cada ambiente es un bloque `Ambient { id: "…", … }`.
  const list = rs
    .split("Ambient {")
    .slice(1)
    .flatMap((block) => {
      const id = /\bid:\s*"([\w-]+)"/.exec(block)?.[1];
      if (!id) return [];
      const key = pascal(id);
      return [{ id, name: texts(`ambient${key}`, id), hint: texts(`hint${key}`, "") }];
    });
  // Mejor un error al compilar que una web sin ambientes sin que nadie se entere.
  if (list.length === 0) throw new Error("vite.site.config.ts: no se pudo leer el catálogo de ambients.rs");
  return list;
}

/**
 * El icono de la app (src-tauri/icons/icon.png, de scripts/gen-app-icon.mjs)
 * servido como /icon.png de la web, y su icon.ico como /favicon.ico, el que
 * piden por su cuenta los navegadores y programas que no entienden el SVG.
 * Así hay una sola fuente: si se regenera el icono de la app, la web lo
 * recoge sola (docs/SURFACES.md).
 * En desarrollo lo sirve al vuelo; en el build lo copia a web/site-dist/.
 */
function appIcon(): Plugin {
  const icons = resolve(import.meta.dirname, "src-tauri/icons");
  // Dirección en la web → archivo y tipo.
  const served: Record<string, { file: string; type: string }> = {
    "/icon.png": { file: resolve(icons, "icon.png"), type: "image/png" },
    "/favicon.ico": { file: resolve(icons, "icon.ico"), type: "image/x-icon" },
  };
  return {
    name: "rumor-app-icon",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const icon = served[(req.url ?? "").split("?")[0]];
        if (!icon) return next();
        res.setHeader("Content-Type", icon.type);
        res.end(readFileSync(icon.file));
      });
    },
    closeBundle() {
      for (const [url, { file }] of Object.entries(served)) {
        cpSync(file, resolve(import.meta.dirname, `web/site-dist${url}`));
      }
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

/**
 * `vite preview` (la web ya compilada, en este PC) se porta como Cloudflare
 * Pages: manda las cabeceras de web/site/public/_headers y, si la página no
 * existe, enseña la 404 de su carpeta. Así la CSP se prueba antes de publicar.
 */
function likeCloudflare(): Plugin {
  const dist = resolve(import.meta.dirname, "web/site-dist");
  return {
    name: "rumor-like-cloudflare",
    configurePreviewServer(server) {
      // Cada regla: una línea con la ruta y, debajo y sangradas, sus cabeceras.
      const rules: { start: string; headers: [string, string][] }[] = [];
      for (const line of readFileSync(resolve(dist, "_headers"), "utf8").split(/\r?\n/)) {
        if (!line.trim() || line.startsWith("#")) continue;
        if (line.startsWith("/")) rules.push({ start: line.trim().replace("*", ""), headers: [] });
        else {
          const colon = line.indexOf(":");
          rules.at(-1)?.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
        }
      }
      server.middlewares.use((req, res, next) => {
        for (const rule of rules) {
          if (req.url?.startsWith(rule.start)) for (const [name, value] of rule.headers) res.setHeader(name, value);
        }
        next();
      });
      // La función que se devuelve se ejecuta al final, cuando Vite ya sabe qué
      // página toca (`req.url`): si no existe, la 404.
      return () => {
        server.middlewares.use((req, res, next) => {
          const file = join(dist, normalize((req.url ?? "").split("?")[0]));
          if (extname(file) === ".html" && existsSync(file)) return next();
          res.statusCode = 404;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(readFileSync(resolve(dist, req.originalUrl?.startsWith("/en/") ? "en/404.html" : "404.html")));
        });
      };
    },
  };
}

export default defineConfig({
  root: "web/site",
  base: "/",
  // Varias páginas sueltas: una dirección que no existe es un 404, no la portada.
  appType: "mpa",
  define: {
    __RUMOR_AMBIENTS__: JSON.stringify(ambientCatalog()),
  },
  plugins: [sitePages(latestRelease()), appIcon(), panelDemo(), likeCloudflare()],
  build: {
    outDir: "../site-dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: { input: pageInputs(resolve(import.meta.dirname, "web/site")) },
    // El AudioWorklet (src/rumor-worklet.js) va siempre como archivo propio,
    // nunca metido en el código como `data:`, para que la CSP sea solo 'self'.
    assetsInlineLimit: (file) => (file.endsWith(".js") ? false : undefined),
  },
});
