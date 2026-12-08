// El «pulso» del sonido (SPEC §10.2): cuánto se aparta ahora cada medida del
// espectro de lo normal en ella.
//
// El ruido es constante: su espectro casi no cambia. Lo que se ve moverse en
// la página (el logo de arriba, las rayas de los colores, el reproductor de
// abajo) es cuánto se aparta cada medida de su media lenta. Pero cada medida
// varía distinto: los graves, bastante (cada banda junta pocas frecuencias);
// los agudos, casi nada (cada banda junta miles). Medido en dB, los agudos
// parecerían quietos. Por eso aquí se cuenta en «desviaciones típicas»: lo
// que se aparta ahora dividido entre lo que suele apartarse esa medida. Así
// todas se mueven parecido.

/** Lo que tarda en olvidarse la media lenta (por medida: unos 20 espectros, ~0,7 s). */
const SLOW = 0.05;
/** Lo poco que se suaviza cada medida antes de compararla (~80 ms): quita el temblor. */
const LEVEL = 0.35;
/** Tras arrancar o cambiar de color, el sonido sube durante un rato: eso no es pulso (ms). */
const WARM_MS = 700;
/** Tope del pulso, en desviaciones típicas: un salto raro no dispara nada. */
const MAX = 3;

export class Pulse {
  // `Float64Array` es un array de doubles de tamaño fijo, como un
  // `std::vector<double>` que no cambia de tamaño: no crea memoria nueva en
  // cada espectro.
  private readonly avg: Float64Array;
  private readonly level: Float64Array;
  private readonly spread: Float64Array;
  /** El pulso de cada medida, en desviaciones típicas (0 = lo normal). */
  readonly z: Float64Array;
  private seen = 0;
  private warmUntil = 0;

  /**
   * `size`: cuántas medidas. `smooth`: cuánto se suaviza cada una antes de
   * compararla (de 0 a 1; menos = más suave y más lento).
   */
  constructor(
    readonly size: number,
    private readonly smooth = LEVEL,
  ) {
    this.avg = new Float64Array(size);
    this.level = new Float64Array(size);
    this.spread = new Float64Array(size);
    this.z = new Float64Array(size);
  }

  /** Vuelve a empezar: llámalo cuando el sonido arranca o cambia de color. */
  reset(now: number): void {
    this.seen = 0;
    this.warmUntil = now + WARM_MS;
    this.z.fill(0);
  }

  /** Un espectro nuevo: una medida por canal, en dB. */
  push(values: ArrayLike<number>, now: number): void {
    // Mientras sube el sonido (o con el primer espectro), solo se sigue el
    // nivel: si esa subida contara, después todo parecería quieto un buen rato.
    if (now < this.warmUntil || this.seen === 0) {
      for (let i = 0; i < this.size; i++) {
        this.avg[i] = values[i];
        this.level[i] = values[i];
        this.spread[i] = 0;
        this.z[i] = 0;
      }
      if (now >= this.warmUntil) this.seen = 1;
      return;
    }
    this.seen++;
    // Al principio, la media de todo lo visto (se asienta enseguida); luego, una media lenta.
    const settle = Math.max(SLOW, 1 / this.seen);
    for (let i = 0; i < this.size; i++) {
      const v = values[i];
      this.avg[i] += (v - this.avg[i]) * SLOW;
      this.level[i] += (v - this.level[i]) * this.smooth;
      const d = this.level[i] - this.avg[i];
      this.spread[i] += (d * d - this.spread[i]) * settle;
      const z = d / Math.sqrt(this.spread[i] + 1e-9);
      this.z[i] = Math.max(-MAX, Math.min(MAX, z));
    }
  }
}
