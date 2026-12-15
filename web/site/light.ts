// El dibujo de la luz de la portada (SPEC §10.2): una luz de los tres colores
// detrás de un cristal acanalado, hecha de grano. El grano es ruido, que es
// justo lo que hace Rumor.
//
// La dibuja la tarjeta gráfica con un «shader»: un programa pequeño, en un
// lenguaje muy parecido a C (GLSL), que se ejecuta una vez por cada punto de
// la imagen y devuelve su color. Aquí solo se dibuja; cuánto brilla cada color
// y cuánto sube cada canal lo decide hero.ts.

/** Los canales del cristal que caben como mucho (el tamaño del array del shader). */
export const MAX_CHANNELS = 64;
/** Ancho de un canal en px de pantalla: en una pantalla ancha y en una estrecha. */
const CHANNEL_WIDE = 48;
const CHANNEL_NARROW = 26;
/** En pantallas muy anchas, los canales se ensanchan para no pasar de estos. */
const CHANNELS_IDEAL = 40;
/** Por debajo de este ancho, la luz usa las medidas del móvil (como site.css). */
const NARROW = 760;

/** El eje de la onda, en partes del alto de la portada: en pantalla ancha y en estrecha. */
const WAVE_AXIS = 0.76;
const WAVE_AXIS_NARROW = 0.6;

/** Lo que cambia de un sitio a otro donde se pone la luz (la portada, el monitor). */
export interface Place {
  /** Ancho de un canal en px, si no es el de la portada. */
  channel?: number;
  /** Dónde flota la onda, si no es como en la portada: 0 arriba, 1 abajo. */
  axis?: number;
  /** La parte del ancho, desde la izquierda, donde caben los tres colores (1 = todo). */
  span?: () => number;
}

/** Lo que cambia en cada fotograma. */
export interface Frame {
  /** Cuánto luce cada color, de 0 a 1: rosa, marrón y blanco. */
  levels: readonly [number, number, number];
  /** Cuánto sube o baja cada canal (0 = su altura; 0,1 = un 10 % más alto). */
  bars: Float32Array;
  /** El reloj del grano: al avanzar, unos puntos se encienden y otros se apagan. */
  grain: number;
  /** La entrada: de 0 (apagada) a 1 (en su sitio). */
  intro: number;
  /** El ratón: dónde está (px desde la izquierda) y cuánto se nota, de 0 a 1. */
  pointer: { x: number; strength: number };
  /**
   * Cuánto han despegado las barras: 0, salen del suelo (la cúpula); 1, flotan
   * alrededor de un eje (la onda).
   */
  lift: number;
  /** Por dónde empieza el despegue, de 0 (izquierda) a 1 (derecha). */
  origin: number;
}

export interface Light {
  /** Cuántos canales se ven ahora. */
  channels(): number;
  /**
   * Cuánto cae una altura de la portada (0 arriba, 1 abajo) dentro de las
   * barras: 1 encima de ellas, 0 lejos, y entre medias, poco a poco.
   */
  over(y: number, lift: number): number;
  draw(frame: Frame): void;
  /** Vuelve a leer los colores de tokens.css (al cambiar de tema). */
  recolor(): void;
}

// Un triángulo que tapa todo el lienzo: lo demás lo hace el shader de color.
const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uSize;        // el lienzo, en px de pantalla
uniform float uScale;      // px de pantalla por cada grano
uniform float uHero;       // dónde está el suelo de la luz: el final de la portada
uniform float uChannel;    // ancho de un canal
uniform float uNarrow;     // 1 en el móvil
uniform float uLightTheme; // 1 en el tema claro
uniform float uGrain;
uniform float uIntro;
uniform vec2 uPointer;      // dónde está el ratón y cuánto se nota
uniform float uSpan;       // la parte del ancho que ocupan los tres colores
uniform float uAxis;       // dónde flota la onda, en partes del alto
uniform vec2 uLift;        // cuánto han despegado las barras y desde dónde empiezan
uniform vec3 uLevels;
uniform float uBars[${MAX_CHANNELS}];
uniform vec3 uInk;
uniform vec3 uDeep[3];     // cada color en la orilla de la luz…
uniform vec3 uGlow[3];     // …en su cuerpo…
uniform vec3 uCore[3];     // …y en lo más vivo

out vec4 color;

// Un número al azar entre 0 y 1 para cada grano, siempre el mismo para ese grano.
float random(uvec2 p) {
  uint h = p.x * 374761393u + p.y * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h = (h ^ (h >> 16)) * 2246822519u;
  return float(h ^ (h >> 13)) / 4294967295.0;
}

void main() {
  float x = gl_FragCoord.x * uScale;
  float y = uSize.y - gl_FragCoord.y * uScale;   // hacia abajo, como en CSS
  float W = uSize.x * uSpan;

  // En qué canal cae este punto (n) y en qué parte de él (u, de -1 a 1).
  float n = floor(x / uChannel);
  float u = fract(x / uChannel) * 2.0 - 1.0;
  // Cada canal es una lente: enseña un trozo más ancho de lo que tiene detrás.
  float spread = uChannel * mix(3.1, 2.4, uNarrow);
  float behind = ((n + 0.5) * uChannel + sign(u) * pow(abs(u), 1.25) * spread) / W;
  // Y por arriba su luz es redondeada.
  float yy = y - (1.0 - u * u) * mix(26.0, 16.0, uNarrow);

  // Cada color tiene su sitio y su altura (las proporciones del icono), y
  // entre uno y otro se pasa sin cortes.
  vec3 place = mix(vec3(0.17, 0.50, 0.83), vec3(0.10, 0.50, 0.90), uNarrow);
  vec3 height = mix(vec3(0.40, 0.52, 0.45), vec3(0.36, 0.50, 0.41), uNarrow);
  vec3 q = (vec3(behind) - place) / mix(0.19, 0.24, uNarrow);
  vec3 w = exp(-q * q) + 1e-6;
  w /= w.x + w.y + w.z;
  float level = dot(w, uLevels);
  // Cerca del ratón, los canales se encienden un poco (y, al encenderse, suben).
  float away = ((n + 0.5) * uChannel - uPointer.x) / (uChannel * 3.6);
  level = min(1.0, level + 0.24 * uPointer.y * exp(-away * away));
  float side = abs(behind - 0.5) * 2.0;

  // El despegue: las barras se sueltan una tras otra, primero las más cercanas
  // a uLift.y. m es lo que lleva esta: 0 en el suelo, 1 flotando.
  float wait = 0.9 * min(abs((n + 0.5) * uChannel / W - uLift.y), 1.0);
  float m = smoothstep(0.0, 1.0, uLift.x * 1.9 - wait);

  // Flotando, cada lado mide la mitad, y la onda se afina hacia las puntas.
  float floating = mix(0.23, 0.17, uNarrow) * mix(0.55, 1.0, level) * (1.0 - 0.55 * smoothstep(0.35, 1.05, side));
  float standing = dot(w, height) * mix(0.52, 1.0, level);
  standing *= 1.0 - mix(0.34, 0.10, uNarrow) * smoothstep(0.55, 1.05, side);
  float top = mix(standing, floating, m);
  top *= 1.0 + uBars[int(clamp(n, 0.0, ${MAX_CHANNELS - 1}.0))];
  top *= mix(0.35, 1.0, uIntro);

  // z: 0 en el eje de la barra, 1 en la orilla de la luz. En el suelo, el eje
  // es el propio suelo y por debajo la luz sigue igual; al despegar, el eje
  // sube y aparece la orilla de abajo.
  float above = mix(1.0, uAxis, m) - y / uHero;
  float lens = (y - yy) / uHero;
  float z = mix(max(above + lens, 0.0), abs(above) + lens, m) / top;
  float f = exp(-pow(z / 0.80, 3.4));
  float shade = 0.80 + 0.20 * cos(u * 1.5 + 0.55);
  float edge = smoothstep(0.80, 1.0, u);
  f *= mix(0.80, 1.0, smoothstep(0.0, 0.60, z)) * shade * (1.0 - 0.42 * edge);
  f *= 1.0 - 0.25 * smoothstep(0.6, 1.1, side);

  // El grano: donde la luz es floja se deshace en puntos. Cada punto tiene su
  // turno, y al avanzar uGrain le llega a otros.
  uvec2 cell = uvec2(gl_FragCoord.xy);
  float g = fract(random(cell) + uGrain * (0.5 + random(cell + 7919u)));
  float dots = step(g, pow(f, 1.1));
  float amount = 0.66 * smoothstep(0.0, 0.06, f) * (1.0 - 0.86 * smoothstep(0.42, 0.86, f));
  float v = pow(clamp(mix(f, dots, amount), 0.0, 1.0), 0.62) * mix(mix(0.30, 0.46, uLightTheme), 1.0, level) * uIntro;

  float body = smoothstep(0.06, 0.62, f);
  float hot = smoothstep(0.60, 1.0, f) * 0.80 * level * (1.0 - smoothstep(0.9, 1.2, z));
  vec3 tint = vec3(0.0);
  for (int i = 0; i < 3; i++) tint += w[i] * mix(mix(uDeep[i], uGlow[i], body), uCore[i], hot);

  // En oscuro la luz se suma al fondo; en claro lo tiñe, como un papel.
  vec3 dark = 1.0 - (1.0 - uInk) * (1.0 - tint * v);
  vec3 light = mix(uInk, tint, v);
  vec3 c = mix(dark, light, uLightTheme);
  // El cristal apenas se nota donde no hay luz; y un grano mínimo evita las bandas.
  float glass = edge * 0.02 * smoothstep(0.15, 0.8, y / uHero);
  c += mix(glass, -glass, uLightTheme) + (random(cell) - 0.5) * 0.009;
  color = vec4(c, 1.0);
}`;

/** Un color de tokens.css (#rrggbb) en tres números de 0 a 1, como los quiere el shader. */
function token(style: CSSStyleDeclaration, name: string): [number, number, number] {
  const value = Number.parseInt(style.getPropertyValue(name).trim().slice(1), 16) || 0;
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/**
 * Prepara la luz en un lienzo. Devuelve null si el navegador no tiene WebGL 2:
 * entonces se queda el degradado que pone site.css.
 */
export function createLight(canvas: HTMLCanvasElement, place: Place = {}): Light | null {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl) return null;

  // Como en C++: se compilan las dos partes y luego se enlazan en un programa.
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("light: el shader no compila", gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const where = {
    grain: at("uGrain"),
    intro: at("uIntro"),
    levels: at("uLevels"),
    bars: at("uBars"),
    pointer: at("uPointer"),
    lift: at("uLift"),
  };

  let channels = 1;
  let axis = WAVE_AXIS;

  /** Ajusta el lienzo a la pantalla. Cada grano ocupa un número entero de píxeles, para que salga nítido. */
  function resize() {
    if (!gl) return;
    const hero = canvas.parentElement?.clientHeight ?? canvas.clientHeight;
    const dpr = devicePixelRatio || 1;
    const grain = Math.max(1, Math.round(dpr));
    const width = Math.max(1, Math.round((canvas.clientWidth * dpr) / grain));
    const height = Math.max(1, Math.round((canvas.clientHeight * dpr) / grain));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const narrow = canvas.clientWidth <= NARROW;
    const channel = Math.max(place.channel ?? (narrow ? CHANNEL_NARROW : CHANNEL_WIDE), canvas.clientWidth / CHANNELS_IDEAL);
    channels = Math.min(MAX_CHANNELS, Math.ceil(canvas.clientWidth / channel));
    axis = place.axis ?? (narrow ? WAVE_AXIS_NARROW : WAVE_AXIS);
    gl.viewport(0, 0, width, height);
    gl.uniform1f(at("uAxis"), axis);
    gl.uniform1f(at("uSpan"), place.span?.() ?? 1);
    gl.uniform2f(at("uSize"), canvas.clientWidth, canvas.clientHeight);
    gl.uniform1f(at("uScale"), canvas.clientWidth / width);
    gl.uniform1f(at("uHero"), hero);
    gl.uniform1f(at("uChannel"), channel);
    gl.uniform1f(at("uNarrow"), narrow ? 1 : 0);
  }

  function recolor() {
    if (!gl) return;
    const style = getComputedStyle(document.documentElement);
    const three = (part: string) => ["pink", "brown", "white"].flatMap((c) => token(style, `--site-glow-${c}${part}`));
    gl.uniform3fv(at("uInk"), token(style, "--site-ink"));
    gl.uniform3fv(at("uDeep"), three("-deep"));
    gl.uniform3fv(at("uGlow"), three(""));
    gl.uniform3fv(at("uCore"), three("-core"));
    gl.uniform1f(at("uLightTheme"), document.documentElement.dataset.theme === "light" ? 1 : 0);
  }

  let last: Frame | null = null;
  function draw(frame: Frame) {
    if (!gl) return;
    last = frame;
    gl.uniform3fv(where.levels, frame.levels);
    gl.uniform1fv(where.bars, frame.bars);
    gl.uniform1f(where.grain, frame.grain);
    gl.uniform1f(where.intro, frame.intro);
    gl.uniform2f(where.pointer, frame.pointer.x, frame.pointer.strength);
    gl.uniform2f(where.lift, frame.lift, frame.origin);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  resize();
  recolor();
  // Al cambiar de tamaño el lienzo se borra: se vuelve a pintar en el acto.
  new ResizeObserver(() => {
    resize();
    if (last) draw(last);
  }).observe(canvas);

  return {
    channels: () => channels,
    over(y, lift) {
      const narrow = canvas.clientWidth <= NARROW;
      // Cuánto falta para llegar a las barras, en partes del alto de la portada.
      const floating = Math.abs(y - axis) - 0.13;
      const standing = (narrow ? 0.74 : 0.68) - y;
      const gap = standing + (floating - standing) * lift;
      const t = Math.min(1, Math.max(0, 1 - gap / 0.07));
      return t * t * (3 - 2 * t);
    },
    draw,
    recolor() {
      recolor();
      if (last) draw(last);
    },
  };
}
