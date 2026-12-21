// Las páginas de la web, en español y en inglés (SPEC §10.2).
//
// Cada página se escribe una sola vez, en web/site/, y aquí se saca una copia
// por idioma, como una plantilla de C++ que se instancia dos veces:
//
//   web/site/index.html            →  /             y  /en/
//   web/site/descargar/index.html  →  /descargar/   y  /en/download/
//   web/site/404.html              →  /404.html     y  /en/404.html
//
// Los textos salen todos de web/site/i18n.ts. En el HTML, `data-i18n="clave"`
// marca el elemento que lleva cada uno, y `{{nombre}}`, los datos que cambian
// con el idioma o con la versión (direcciones, instalador). Aquí se escribe
// también lo que leen los buscadores y las redes (`head`).
//
// En desarrollo se traduce al vuelo; en el build, al final, sobre lo que Vite
// ya ha dejado en web/site-dist/.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Plugin } from "vite";
import { en, es, type Key, type Lang } from "./site/i18n";

const SITE = "https://rumor.marioyuste.com";
const RELEASES = "https://github.com/YusteMa/rumor/releases";
const LANGS: readonly Lang[] = ["es", "en"];

/** La última versión publicada, o null si no se pudo saber al compilar. */
export type Release = { version: string; url: string } | null;

interface Page {
  /** Su archivo en web/site/ (y, en español, también en web/site-dist/). */
  file: string;
  /** Su dirección en cada idioma. */
  path: Record<Lang, string>;
  title: Key;
  description: Key;
  /** Una página de error: los buscadores no la guardan. */
  error?: boolean;
}

const HOME: Page = {
  file: "index.html",
  path: { es: "/", en: "/en/" },
  title: "pageTitle",
  description: "pageDescription",
};
const DOWNLOAD: Page = {
  file: "descargar/index.html",
  path: { es: "/descargar/", en: "/en/download/" },
  title: "dlPageTitle",
  description: "dlPageDescription",
};
const NOT_FOUND: Page = {
  file: "404.html",
  path: { es: "/404.html", en: "/en/404.html" },
  title: "lostPageTitle",
  description: "lostText",
  error: true,
};
const PAGES: readonly Page[] = [HOME, DOWNLOAD, NOT_FOUND];

/** Los archivos de entrada, para `rollupOptions.input`. */
export const pageInputs = (root: string) => PAGES.map((p) => resolve(root, p.file));

/** Textos que nombran la versión, y cuál los sustituye si no se sabe. */
const WITHOUT_VERSION: Partial<Record<Key, Key>> = {
  windowsMeta: "windowsMetaPlain",
  footerVersion: "footerVersionPlain",
};

/** Un texto metido en HTML: `&`, `<`, `>` y `"` tienen significado propio. */
const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Lo que va en el <head>: el título, la descripción, los idiomas y la tarjeta de las redes. */
function head(page: Page, lang: Lang, text: (key: Key) => string, release: Release): string {
  const title = escape(text(page.title));
  const description = escape(text(page.description));
  const lines = [`<title>${title}</title>`, `<meta name="description" content="${description}" />`];
  if (page.error) return [...lines, `<meta name="robots" content="noindex" />`].join("\n    ");

  const url = SITE + page.path[lang];
  const image = `${SITE}/og-${lang}.jpg`;
  lines.push(
    `<link rel="canonical" href="${url}" />`,
    ...LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${page.path[l]}" />`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}${page.path.es}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Rumor" />`,
    `<meta property="og:locale" content="${lang === "es" ? "es_ES" : "en_GB"}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escape(text("ogAlt"))}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  );

  // La ficha de la app para los buscadores (schema.org). Es un bloque de
  // datos, no un script que se ejecute, así que la CSP lo deja pasar.
  const app = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Rumor",
    description: text(HOME.description),
    url: SITE + HOME.path[lang],
    image: `${SITE}/icon.png`,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Windows 10, Windows 11",
    inLanguage: ["es", "en"],
    offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
    license: "https://github.com/YusteMa/rumor/blob/main/LICENSE",
    author: { "@type": "Person", name: "Mario Yuste", url: "https://marioyuste.com" },
    ...(release && { softwareVersion: release.version, downloadUrl: SITE + DOWNLOAD.path[lang] }),
  };
  // `<` escrito como \u003c: así ningún texto puede cerrar la etiqueta.
  lines.push(`<script type="application/ld+json">${JSON.stringify(app).replaceAll("<", "\\u003c")}</script>`);
  return lines.join("\n    ");
}

/** Una página en un idioma: textos, direcciones y <head>. */
function localize(html: string, page: Page, lang: Lang, release: Release): string {
  const texts: Record<Key, string> = lang === "es" ? es : en;
  const text = (key: Key): string => {
    const value = texts[release ? key : (WITHOUT_VERSION[key] ?? key)];
    // Mejor un error al compilar que un hueco en la página.
    if (value === undefined) throw new Error(`site-pages: falta el texto «${key}» (${page.file})`);
    return value.replace("{version}", release?.version ?? "");
  };
  const other: Lang = lang === "es" ? "en" : "es";
  const installer = release?.url ?? RELEASES;
  const data: Record<string, string> = {
    head: head(page, lang, text, release),
    home: HOME.path[lang],
    download: DOWNLOAD.path[lang],
    // De una página de error no se va a la otra: se va a la portada.
    otherPath: (page.error ? HOME : page).path[other],
    otherLang: other,
    otherName: other.toUpperCase(),
    installer,
    installerName: release ? (installer.split("/").pop() ?? "") : "Rumor_x64-setup.exe",
  };

  return (
    html
      .replace(/<html lang="\w+"/, `<html lang="${lang}"`)
      // El texto de cada elemento marcado con data-i18n.
      .replace(
        /<(\w+)([^>]*\sdata-i18n="(\w+)"[^>]*)>([^]*?)<\/\1>/g,
        (_, tag: string, attrs: string, key: string, inner: string) => {
          if (inner.includes("<")) throw new Error(`site-pages: «${key}» tiene etiquetas dentro (${page.file})`);
          return `<${tag}${attrs}>${escape(text(key as Key))}</${tag}>`;
        },
      )
      // Y los atributos: data-i18n-aria pone `aria-label` y data-i18n-title, `title`.
      .replace(/<\w+[^>]*\sdata-i18n-(?:aria|title)="[^>]*>/g, (tag) =>
        tag
          .replace(/\saria-label="[^"]*"/, "")
          .replace(/\sdata-i18n-aria="(\w+)"/, (m, key: string) => `${m} aria-label="${escape(text(key as Key))}"`)
          .replace(/\stitle="[^"]*"/, (m) => (tag.includes("data-i18n-title=") ? "" : m))
          .replace(/\sdata-i18n-title="(\w+)"/, (m, key: string) => `${m} title="${escape(text(key as Key))}"`),
      )
      .replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
        const value = data[name];
        if (value === undefined) throw new Error(`site-pages: {{${name}}} no existe (${page.file})`);
        return value;
      })
  );
}

/** El mapa de la web para los buscadores, con cada página en sus dos idiomas. */
function sitemap(): string {
  const urls = PAGES.filter((p) => !p.error).flatMap((p) =>
    LANGS.map((lang) => {
      const alternates = LANGS.map(
        (l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${SITE}${p.path[l]}"/>`,
      );
      return ["  <url>", `    <loc>${SITE}${p.path[lang]}</loc>`, ...alternates, "  </url>"].join("\n");
    }),
  );
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">`,
    ...urls,
    `</urlset>`,
    "",
  ].join("\n");
}

export function sitePages(release: Release): Plugin {
  const src = resolve(import.meta.dirname, "site");
  const out = resolve(import.meta.dirname, "site-dist");
  let serving = false;

  /** Qué página y en qué idioma es una dirección, en desarrollo. */
  const find = (url: string) => {
    const path = url.split(/[?#]/)[0].replace(/index\.html$/, "");
    for (const page of PAGES) for (const lang of LANGS) if (page.path[lang] === path) return { page, lang };
    return null;
  };

  return {
    name: "rumor-site-pages",
    configResolved(config) {
      serving = config.command === "serve";
    },
    configureServer(server) {
      // /en/ no tiene archivo propio: se sirve el de la página en español, y
      // `transformIndexHtml` lo traduce mirando la dirección que se pidió.
      server.middlewares.use((req, _res, next) => {
        const found = find(req.url ?? "");
        if (found) req.url = `/${found.page.file}`;
        next();
      });
    },
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        // Los trozos que comparten las páginas (web/site/parts/), como un #include.
        const whole = html.replace(/<!-- include: ([\w-]+) -->/g, (_, name: string) =>
          readFileSync(resolve(src, "parts", `${name}.html`), "utf8"),
        );
        if (!serving) return whole;
        // og.html no es una página de la web (es para scripts/gen-og-image.mjs): se deja como está.
        const found = find(ctx.originalUrl ?? ctx.path);
        return found ? localize(whole, found.page, found.lang, release) : whole;
      },
    },
    closeBundle() {
      // Vite también llama aquí al cerrar el servidor de desarrollo: entonces no
      // hay nada que escribir, y las páginas de web/site-dist/ ya están traducidas.
      if (serving) return;
      for (const page of PAGES) {
        const html = readFileSync(resolve(out, page.file), "utf8");
        for (const lang of LANGS) {
          // Una dirección que acaba en «/» es el index.html de esa carpeta.
          const file = resolve(out, `.${page.path[lang].replace(/\/$/, "/index.html")}`);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, localize(html, page, lang, release));
        }
      }
      writeFileSync(resolve(out, "sitemap.xml"), sitemap());
    },
  };
}
