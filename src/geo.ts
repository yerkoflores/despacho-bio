// Servicios de mapa desde el Worker: geocodificación (Nominatim/OSM) y ruteo por calles (OSRM).
// Si un servicio no responde se usa una estimación en línea recta, para que la plataforma nunca se caiga.
import { matrizEstimada } from './rutas';

const UA = { 'User-Agent': 'DespachoBIO/1.0 (plataforma interna)', 'Accept-Language': 'es' };
const OSRM = 'https://router.project-osrm.org';

/** Dirección → [lat, lng] en Chile, o null. */
export async function geocodificar(direccion: string, comuna: string): Promise<[number, number] | null> {
  const q = [direccion, comuna, 'Chile'].filter(Boolean).join(', ');
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=cl&q=${encodeURIComponent(q)}`, { headers: UA });
    if (!r.ok) return null;
    const j = await r.json<{ lat: string; lon: string }[]>();
    return j[0] ? [Number(j[0].lat), Number(j[0].lon)] : null;
  } catch { return null; }
}

/** Matriz de km y minutos por calles entre todos los puntos (OSRM table), o estimada. */
export async function matrizViaje(p: [number, number][]): Promise<{ km: number[][]; min: number[][]; fuente: 'calles' | 'estimada' }> {
  if (p.length > 1 && p.length <= 100) {
    try {
      const coords = p.map(([la, lo]) => `${lo},${la}`).join(';');
      const r = await fetch(`${OSRM}/table/v1/driving/${coords}?annotations=duration,distance`, { headers: UA });
      if (r.ok) {
        const j = await r.json<{ code: string; durations: (number | null)[][]; distances: (number | null)[][] }>();
        if (j.code === 'Ok') {
          const est = matrizEstimada(p);
          return {
            km: j.distances.map((f, a) => f.map((d, b) => d == null ? est.km[a][b] : d / 1000)),
            min: j.durations.map((f, a) => f.map((d, b) => d == null ? est.min[a][b] : d / 60 * 1.15)),  // +15 % por tráfico
            fuente: 'calles',
          };
        }
      }
    } catch { /* se usa la estimación */ }
  }
  return { ...matrizEstimada(p), fuente: 'estimada' };
}

/** Recorrido por calles que pasa por los puntos en orden: tramos y trazado para el mapa. */
export async function recorrido(p: [number, number][]): Promise<{ tramos: { km: number; min: number }[]; trazado: [number, number][]; fuente: 'calles' | 'estimada' }> {
  try {
    const coords = p.map(([la, lo]) => `${lo},${la}`).join(';');
    const r = await fetch(`${OSRM}/route/v1/driving/${coords}?overview=full&geometries=geojson`, { headers: UA });
    if (r.ok) {
      const j = await r.json<{ code: string; routes: { legs: { distance: number; duration: number }[]; geometry: { coordinates: [number, number][] } }[] }>();
      if (j.code === 'Ok' && j.routes[0]) return {
        tramos: j.routes[0].legs.map(l => ({ km: Math.round(l.distance / 100) / 10, min: Math.round(l.duration / 60 * 1.15) })),
        trazado: j.routes[0].geometry.coordinates.map(([lo, la]) => [la, lo]),
        fuente: 'calles',
      };
    }
  } catch { /* estimación */ }
  const m = matrizEstimada(p);
  return { tramos: p.slice(1).map((_, i) => ({ km: Math.round(m.km[i][i + 1] * 10) / 10, min: Math.round(m.min[i][i + 1]) })), trazado: p, fuente: 'estimada' };
}
