// Generates the app icon in src-tauri/icons/ (installer, Start menu, .exe).
//
//   node scripts/gen-app-icon.mjs
//
// Qué dibuja (SPEC §4.1): una tesela oscura y cálida con tres barras, una por
// ruido y en su acento (rosa, caramelo y perla), con relieve suave. La luz
// viene de arriba a la izquierda: la tesela tiene un bisel y las barras se
// curvan solo cerca del borde (planas en el centro y sin brillo, que las
// hacía parecer pastillas), se aclaran un poco arriba, dejan una sombra
// corta y un resplandor de su color. El relieve crece con el tamaño: a 48 px
// o menos emborronaría las barras, así que ahí el icono es plano y nítido.
//
// Cómo evita que se vea pixelado:
// - Cada tamaño se dibuja desde cero en su propia rejilla de píxeles (barras
//   de ancho entero, centradas en píxeles enteros); nunca se reduce uno grande.
// - Cada píxel promedia 36–256 muestras (supermuestreo), y el promedio se
//   hace en luz lineal, no en sRGB, para que los bordes no salgan dentados
//   ni más finos de la cuenta.
// - Los degradados oscuros llevan un tramado («dither») ordenado, que evita
//   que se vean escalones (bandas) a 256 y 512 px.
// - Los PNG usan los filtros de fila del formato, para que todo esto no pese.
// - icon.ico lleva todos los tamaños que Windows pide a cualquier escala de
//   pantalla, como entradas PNG: así Windows nunca reescala uno por su
//   cuenta, que es lo que deja los iconos borrosos.

import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "icons");
// Barra de tareas, Inicio y Explorador, de 100 % a 200 % de escala.
const ICO_SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256];
const PNGS = { "32x32.png": 32, "128x128.png": 128, "128x128@2x.png": 256, "icon.png": 512 };

// --- Diseño ----------------------------------------------------------------

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// Colores del tema oscuro de SPEC §4.5. La tesela y su borde van en
// degradado: más claros arriba, donde da la luz.
const TILE_TOP = hex("#2c2826");
const TILE_BOTTOM = hex("#141211");
const RIM_TOP = hex("#544b46");
const RIM_BOTTOM = hex("#2a2523");
const BARS = [hex("#e8899f"), hex("#e5a05e"), hex("#afbacb")]; // rosa, caramelo, perla

// Forma: un «squircle» (superelipse) en vez de un cuadrado de esquinas
// redondas; la curva entra poco a poco y se ve más suave a tamaños grandes.
const SQUIRCLE = 5;
// Barras, en fracción de la tesela. La del centro es la más alta.
const HEIGHTS = [0.62, 1, 0.76];
// Finas: cuanto más ancha, más parece una cápsula y menos una barra.
const BAR_WIDTH = 0.15;
const BAR_GAP = 0.09;
const BAR_AREA = 0.66; // alto de la barra más alta
const BAR_AREA_SMALL = 0.76; // a 24 px o menos, para que las cortas no se queden en puntos

// Relieve. La luz es un vector 3D (x a la derecha, y hacia abajo, z hacia
// quien mira): arriba a la izquierda y por delante.
const LIGHT = normalize([-0.35, -0.75, 0.75]);
// Cuánto se aclara cada barra arriba y se oscurece abajo (0 = nada); en
// medio queda su acento exacto.
const BAR_LIGHT = 0.08;
// Las barras son planas en el centro y se curvan en este último tanto de su
// radio, donde cambian de color según miren o no a la luz (y cuánto).
const BAR_EDGE = 0.4;
const BAR_SHADE = 0.4;
const TILE_BEVEL = 0.045; // ancho del bisel de la tesela
const TILE_BEVEL_LIGHT = 0.55;
const SHADOW = { offset: 0.022, blur: 0.03, opacity: 0.5 }; // sombra de las barras
const GLOW = { blur: 0.06, opacity: 0.3 }; // resplandor de su color alrededor

// --- PNG and ICO encoding -----------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// Filtros de PNG: antes de comprimir, cada fila se guarda como la diferencia
// con una predicción (el píxel de la izquierda, el de arriba…). En un
// degradado esas diferencias son casi todas iguales y se comprimen mucho
// mejor que los colores tal cual. Se prueba los cinco por fila y se queda el
// que deja los números más pequeños, como hacen los compresores de PNG.
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function filterRow(type, row, prev, out) {
  for (let i = 0; i < row.length; i++) {
    const a = i >= 4 ? row[i - 4] : 0; // izquierda (4 bytes por píxel)
    const b = prev[i]; // arriba
    const c = i >= 4 ? prev[i - 4] : 0; // arriba a la izquierda
    const pred = type === 0 ? 0 : type === 1 ? a : type === 2 ? b : type === 3 ? (a + b) >> 1 : paeth(a, b, c);
    out[i] = (row[i] - pred) & 0xff;
  }
}

function png(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  const zeros = Buffer.alloc(stride);
  const candidate = Buffer.alloc(stride);
  for (let y = 0; y < size; y++) {
    const row = rgba.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? rgba.subarray((y - 1) * stride, y * stride) : zeros;
    let best = Infinity;
    for (let type = 0; type <= 4; type++) {
      filterRow(type, row, prev, candidate);
      // Las diferencias se leen con signo: 255 es −1, casi cero.
      let cost = 0;
      for (const v of candidate) cost += v < 128 ? v : 256 - v;
      if (cost < best) {
        best = cost;
        raw[y * (stride + 1)] = type;
        candidate.copy(raw, y * (stride + 1) + 1);
      }
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

// --- Utilidades ----------------------------------------------------------------

function normalize(v) {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));

// Mezcla lineal de dos colores: k = 0 → a, k = 1 → b.
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

// Aplica un factor de luz: 1 deja el color igual, más de 1 lo acerca al
// blanco y menos de 1 al negro. Así el centro plano de cada barra conserva
// su acento exacto.
const lit = (c, f) => (f >= 1 ? mix(c, [255, 255, 255], Math.min(1, f - 1)) : mix(c, [0, 0, 0], 1 - f));

// sRGB ↔ luz lineal (canal de 0 a 255 ↔ 0 a 1). Promediar en lineal es lo
// físicamente correcto: un píxel medio cubierto por una barra clara recibe
// la mitad de su luz, no la mitad de su valor sRGB.
const toLinear = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};
const toSrgb = (l) => 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055);

// Tramado ordenado (matriz de Bayer 4×4): a cada píxel le toca un umbral
// distinto entre −0.5 y 0.5 antes de redondear, así que un tono que cae entre
// dos niveles se reparte entre ambos en vez de saltar de golpe. Como el
// patrón se repite cada 4 píxeles, el PNG lo comprime mucho mejor que un
// ruido al azar, y el icono sale idéntico cada vez que se genera.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const bayer = (x, y) => (BAYER[(y % 4) * 4 + (x % 4)] + 0.5) / 16 - 0.5;

// Desenfoque gaussiano separable (primero en horizontal, luego en vertical),
// con sigma en píxeles y sin redondearla: sirve igual a 30 px que a 512.
function gaussianBlur(src, size, sigma) {
  if (sigma < 0.3) return src;
  const r = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = kernel.reduce((a, b) => a + b, 0);
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  const pass = (from, horizontal) => {
    const to = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let acc = 0;
        for (let k = -r; k <= r; k++) {
          const xx = horizontal ? x + k : x;
          const yy = horizontal ? y : y + k;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) acc += from[yy * size + xx] * kernel[k + r];
        }
        to[y * size + x] = acc;
      }
    }
    return to;
  };
  return pass(pass(src, true), false);
}

// --- Formas --------------------------------------------------------------------

// Norma de la superelipse centrada en (c, c) con semilado `half`: ≤ 1 dentro.
// Fuera solo importa que pase de 1, así que se ahorra la raíz.
function squircle(px, py, c, half) {
  const sum = Math.pow(Math.abs(px - c) / half, SQUIRCLE) + Math.pow(Math.abs(py - c) / half, SQUIRCLE);
  return sum > 1 ? sum : Math.pow(sum, 1 / SQUIRCLE);
}

// Barra vertical con extremos redondos: distancia firmada al borde
// (negativa dentro) y el punto más cercano de su eje, que da la dirección
// hacia la que mira la curva del borde.
function capsule(px, py, bar) {
  const qy = Math.min(bar.y1, Math.max(bar.y0, py));
  return { d: Math.hypot(px - bar.x, py - qy) - bar.r, ax: px - bar.x, ay: py - qy };
}

function layout(size) {
  const margin = Math.floor(size / 16);
  const tile = size - 2 * margin;
  const ideal = tile * BAR_WIDTH;
  let w = Math.max(2, Math.round(ideal));
  const gap = Math.max(1, Math.round(tile * BAR_GAP));
  // An even leftover splits evenly: the bars sit exactly in the middle.
  // Si sobra un píxel impar, la barra gana o pierde uno. A 24 px o menos
  // gana: ahí una barra fina se pierde. Por encima, lo que quede más cerca de
  // su ancho ideal (antes siempre ganaba, y a 32 px quedaba gorda).
  if ((tile - 3 * w - 2 * gap) % 2 !== 0) {
    const grow = size <= 24 || w - 1 < 2 || w + 1 - ideal <= ideal - (w - 1);
    w += grow ? 1 : -1;
  }
  const left = margin + (tile - 3 * w - 2 * gap) / 2;
  const area = tile * (size <= 24 ? BAR_AREA_SMALL : BAR_AREA);
  const bars = HEIGHTS.map((f, i) => {
    let h = Math.max(w, Math.round(area * f));
    if ((size - h) % 2 !== 0) h += 1; // centre on whole pixels
    const top = (size - h) / 2;
    // El eje va del centro de la tapa de arriba al de la de abajo.
    return { x: left + i * (w + gap) + w / 2, y0: top + w / 2, y1: top + h - w / 2, r: w / 2, color: BARS[i] };
  });
  return { margin, tile, bars };
}

// --- Dibujo --------------------------------------------------------------------

// Color de una barra en un punto (`hit`, de capsule): con la luz de arriba,
// un poco más clara arriba y más oscura abajo, como la tesela. En el centro
// es plana; cerca del borde se curva, así que la parte que mira a la luz se
// aclara y la de enfrente se oscurece. Sin brillo: con él parecían pastillas.
function shadeBar(bar, y, relief, hit) {
  if (relief === 0) return bar.color;
  const top = bar.y0 - bar.r;
  const t = (y - top) / (bar.y1 + bar.r - top); // 0 arriba, 1 abajo
  const base = lit(bar.color, 1 + BAR_LIGHT * (1 - 2 * t) * relief);
  // Cuánto se ha curvado ya el borde: 0 en la parte plana, 1 en el filo.
  const fromAxis = (hit.d + bar.r) / bar.r; // 0 en el eje, 1 en el borde
  const s = clamp01((fromAxis - (1 - BAR_EDGE)) / BAR_EDGE);
  const sin = Math.sin((s * Math.PI) / 2);
  // La normal de la superficie: hacia fuera en el borde, hacia quien mira en el centro.
  const len = Math.hypot(hit.ax, hit.ay) || 1;
  const nx = (hit.ax / len) * sin;
  const ny = (hit.ay / len) * sin;
  const nz = Math.sqrt(1 - sin * sin);
  // Iluminación difusa, medida respecto a la parte plana (que se queda igual).
  const diffuse = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
  return lit(base, 1 + BAR_SHADE * (diffuse - LIGHT[2]) * relief);
}

function draw(size) {
  const { margin, tile, bars } = layout(size);
  const c = size / 2;
  const half = tile / 2;
  // 0 a 48 px o menos (ahí el resplandor y la sombra emborronan las barras),
  // 1 desde 80 px, y en medio crece poco a poco.
  const relief = clamp01((size - 48) / 32);
  // A 1 px rim keeps the tile from melting into dark backgrounds; 2 px on the
  // 512 px master, which is only ever shown at half size or less.
  const rim = Math.max(1, size / 256);
  const bevel = TILE_BEVEL * tile;
  const shadowOffset = SHADOW.offset * tile * relief;
  // Muestras por eje: más en los tamaños pequeños, donde cada píxel cuenta.
  const SS = size <= 96 ? 16 : size <= 256 ? 8 : 6;

  const n = size * size;
  const color = new Float32Array(n * 3); // promedio en luz lineal
  const alpha = new Float32Array(n);
  const barCover = BARS.map(() => new Float32Array(n)); // para el resplandor
  const shadowCover = new Float32Array(n); // las barras, desplazadas hacia abajo

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const j = py * size + px;
      let r = 0;
      let g = 0;
      let b = 0;
      let inside = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS;
          const y = py + (sy + 0.5) / SS;
          const q = squircle(x, y, c, half);
          if (q > 1) continue;
          inside++;
          const v = (y - margin) / tile; // 0 arriba de la tesela, 1 abajo
          const onRim = q > 1 - rim / half;
          let col = onRim ? mix(RIM_TOP, RIM_BOTTOM, v) : mix(TILE_TOP, TILE_BOTTOM, v);

          // Bisel: cerca del borde, la cara que mira a la luz se aclara y la
          // de enfrente se oscurece. La dirección del borde sale del
          // gradiente de la superelipse.
          const edge = (1 - q) * half;
          if (relief > 0 && !onRim && edge < bevel) {
            const dx = x - c;
            const dy = y - c;
            let gx = Math.sign(dx) * Math.pow(Math.abs(dx) / half, SQUIRCLE - 1);
            let gy = Math.sign(dy) * Math.pow(Math.abs(dy) / half, SQUIRCLE - 1);
            const gl = Math.hypot(gx, gy) || 1;
            gx /= gl;
            gy /= gl;
            const facing = -(gx * LIGHT[0] + gy * LIGHT[1]); // > 0 si mira a la luz
            const k = (1 - edge / bevel) ** 2 * relief;
            col = lit(col, 1 + facing * TILE_BEVEL_LIGHT * k);
          }

          for (let i = 0; i < bars.length; i++) {
            const bar = bars[i];
            const hit = capsule(x, y, bar);
            if (hit.d <= 0) {
              col = shadeBar(bar, y, relief, hit);
              barCover[i][j] += 1;
            }
            if (shadowOffset > 0 && capsule(x, y - shadowOffset, bar).d <= 0) shadowCover[j] += 1;
          }

          r += toLinear(col[0]);
          g += toLinear(col[1]);
          b += toLinear(col[2]);
        }
      }
      const total = SS * SS;
      if (inside > 0) {
        color[j * 3] = r / inside;
        color[j * 3 + 1] = g / inside;
        color[j * 3 + 2] = b / inside;
      }
      alpha[j] = inside / total;
      for (const cover of barCover) cover[j] /= total;
      shadowCover[j] = Math.min(1, shadowCover[j] / total);
    }
  }

  // Sombra y resplandor: las barras desenfocadas. Solo tiñen la tesela, no
  // las barras (por eso se multiplican por la parte del píxel que queda libre).
  const shadow = relief > 0 ? gaussianBlur(shadowCover, size, SHADOW.blur * tile * relief) : null;
  const glows = relief > 0 ? barCover.map((cover) => gaussianBlur(cover, size, GLOW.blur * tile)) : null;

  const rgba = Buffer.alloc(n * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const j = py * size + px;
      let col = [toSrgb(color[j * 3]), toSrgb(color[j * 3 + 1]), toSrgb(color[j * 3 + 2])];
      const free = 1 - Math.min(1, barCover[0][j] + barCover[1][j] + barCover[2][j]);
      if (shadow) col = mix(col, [0, 0, 0], Math.min(1, shadow[j]) * SHADOW.opacity * free);
      if (glows) {
        for (let i = 0; i < bars.length; i++) {
          col = mix(col, bars[i].color, Math.min(1, glows[i][j] * GLOW.opacity * relief) * free);
        }
      }
      // Tramado solo en los tamaños con degradados largos; en los pequeños
      // cada píxel tiene su color exacto.
      const dither = size >= 64 ? bayer(px, py) : 0;
      for (let k = 0; k < 3; k++) rgba[j * 4 + k] = Math.max(0, Math.min(255, Math.round(col[k] + dither)));
      rgba[j * 4 + 3] = Math.round(255 * alpha[j]);
    }
  }
  return png(size, rgba);
}

for (const [name, size] of Object.entries(PNGS)) writeFileSync(join(OUT, name), draw(size));
writeFileSync(join(OUT, "icon.ico"), ico(ICO_SIZES.map((size) => ({ size, data: draw(size) }))));
console.log(`wrote ${Object.keys(PNGS).length} PNGs and icon.ico (${ICO_SIZES.join(", ")} px) to ${OUT}`);
