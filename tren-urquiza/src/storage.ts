export interface Estacion {
  id: number;
  nombre: string;
  orden: number;
  min_desde_lacroze: number;
  min_desde_lemos: number;
}

export interface SalidaCabecera {
  id: string;
  sentido: 'Lemos' | 'Lacroze';
  dias_operacion: string;
  hora_salida: string;
  nota: string | null;
}

export interface EstadoWeb {
  estadoNormal: boolean;
  minutosRetraso: number;
  mensaje: string;
  esFeriado?: boolean;
}

export interface RutaFavorita {
  origenId: number;
  destinoId: number;
  nombreOrigen: string;
  nombreDestino: string;
}

interface CacheEntry<T> {
  data: T;
  updatedAt: number;
}

const KEYS = {
  estaciones: 'urquiza_cache_estaciones',
  estado: 'urquiza_cache_estado',
  salidasPrefix: 'urquiza_cache_salidas_',
  favoritos: 'urquiza_favoritos',
  origen: 'urquiza_origen',
  destino: 'urquiza_destino',
} as const;

export function leerCache<T>(key: string): CacheEntry<T> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed.updatedAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function guardarCache<T>(key: string, data: T): number {
  const updatedAt = Date.now();
  try {
    const payload: CacheEntry<T> = { data, updatedAt };
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignorar errores de cuota de almacenamiento
  }
  return updatedAt;
}

export function cacheKeyEstaciones(): string {
  return KEYS.estaciones;
}

export function cacheKeyEstado(): string {
  return KEYS.estado;
}

export function cacheKeySalidas(sentido: string, diaOperacion: string): string {
  return `${KEYS.salidasPrefix}${sentido}_${diaOperacion}`;
}

export function leerFavoritos(): RutaFavorita[] {
  try {
    const raw = localStorage.getItem(KEYS.favoritos);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function guardarFavoritos(favoritos: RutaFavorita[]): void {
  try {
    localStorage.setItem(KEYS.favoritos, JSON.stringify(favoritos));
  } catch {
    // Ignorar errores de cuota de almacenamiento
  }
}

export function leerEstacionInicial(tipo: 'origen' | 'destino', fallback: number): number {
  const param = new URLSearchParams(window.location.search).get(tipo);
  if (param && !Number.isNaN(Number(param)) && Number(param) > 0) {
    return Number(param);
  }
  const stored = localStorage.getItem(tipo === 'origen' ? KEYS.origen : KEYS.destino);
  return stored && !Number.isNaN(Number(stored)) ? Number(stored) : fallback;
}

export function guardarEstacionesSeleccionadas(origenId: number, destinoId: number): void {
  try {
    localStorage.setItem(KEYS.origen, String(origenId));
    localStorage.setItem(KEYS.destino, String(destinoId));
  } catch {
    // Ignorar errores de cuota de almacenamiento
  }
}
