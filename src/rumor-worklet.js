// El AudioWorklet de Rumor en el navegador (web-engine.ts). Corre en el hilo
// de audio del navegador: recibe los bytes del .wasm, los compila aquí y le
// pide al motor cada bloque de 128 muestras, como el callback de cpal.
//
// Va en su propio archivo (y no en un texto cargado desde un blob) para que
// la CSP de la web pueda quedarse en 'self': Vite lo publica en /assets/ con
// un hash en el nombre. Es JavaScript normal porque el navegador lo carga tal
// cual, sin pasar por TypeScript.

class Rumor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { bytes, seed } = options.processorOptions;
    this.m = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
    this.m.rumor_init(sampleRate, seed);
    this.max = this.m.rumor_max_frames();
    this.bands = this.m.rumor_bands_len();
    // Último «¿está en silencio?» que se contó a la página (empieza parado).
    this.silent = 1;
    this.port.onmessage = ({ data: [key, value] }) => {
      if (key === "playing") this.m.rumor_set_playing(value ? 1 : 0);
      else if (key === "color") this.m.rumor_set_color(value);
      else if (key === "volume") this.m.rumor_set_volume(value);
    };
  }

  process(_inputs, [out]) {
    const n = out[0].length;
    const p = this.m.rumor_render(n);
    const mem = this.m.memory.buffer;
    out[0].set(new Float32Array(mem, p, n));
    if (out[1]) out[1].set(new Float32Array(mem, p + this.max * 4, n));
    const q = this.m.rumor_bands();
    if (q) this.port.postMessage(Array.from(new Float32Array(mem, q, this.bands)));
    // Cuando el fundido de salida termina (la salida ya son ceros exactos), se
    // avisa a la página: entonces puede pausar el <audio> sin que se oiga un corte.
    const silent = this.m.rumor_is_silent();
    if (silent !== this.silent) {
      this.silent = silent;
      this.port.postMessage({ silent: silent === 1 });
    }
    return true;
  }
}

registerProcessor("rumor", Rumor);
