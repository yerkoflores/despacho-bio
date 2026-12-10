import { describe, it, expect } from 'vitest';
import { ciudadDe, leerCoord, ventana, proponerRutas, matrizEstimada, type Tecnico, type OrdenRuta } from '../src/rutas';

describe('utilidades de mapa', () => {
  it('ciudad por comuna', () => {
    expect(ciudadDe('NORTE', 'Copiapó')).toBe('COPIAPO');
    expect(ciudadDe('RM', 'MAIPU')).toBe('RM');
    expect(ciudadDe('NORTE', 'TALTAL')).toBeNull();
  });
  it('coordenadas en distintos formatos', () => {
    expect(leerCoord('-33,4489', 'lat')).toBe(-33.4489);
    expect(leerCoord(-70650000, 'lng')).toBe(-70.65);
    expect(leerCoord('0', 'lat')).toBeNull();
    expect(leerCoord('40.4', 'lat')).toBeNull();
  });
  it('bloques horarios', () => {
    expect(ventana('09-13')).toEqual([540, 780]);
    expect(ventana('14:00 - 18:00')).toEqual([840, 1080]);
  });
});

describe('proponerRutas', () => {
  const casa: [number, number] = [-23.63, -70.39];
  const tec = (nombre: string, solo = 0, d = 0): Tecnico => ({ nombre, lat: casa[0] + d, lng: casa[1], solo_reparaciones: solo });
  const ord = (id: string, i: number, tipo = 'Instalación', bloque = '09-18'): OrdenRuta =>
    ({ id_ofsc: id, lat: casa[0] + (i % 5) * 0.005, lng: casa[1] + Math.floor(i / 5) * 0.005, tipo_actividad: tipo, bloque, duracion: 45 });
  const run = (t: Tecnico[], o: OrdenRuta[]) => proponerRutas(t, o, matrizEstimada([...t.map(x => [x.lat, x.lng] as [number, number]), ...o.map(x => [x.lat, x.lng] as [number, number])]));

  it('usa solo los técnicos necesarios para que cada uno tenga al menos 4', () => {
    const o = Array.from({ length: 9 }, (_, i) => ord('O' + i, i));
    const p = run([tec('A'), tec('B', 0, 0.01), tec('C', 0, 0.05)], o);
    expect(p.rutas.length).toBe(2);
    expect(p.rutas.every(r => r.paradas.length >= 4)).toBe(true);
    expect(p.sin_asignar.length).toBe(0);
  });

  it('a los técnicos de solo reparaciones les da solo reparaciones', () => {
    const o = [...Array.from({ length: 4 }, (_, i) => ord('R' + i, i, 'Reparación')), ...Array.from({ length: 4 }, (_, i) => ord('I' + i, i + 5))];
    const p = run([tec('GONZALO', 1), tec('B', 0, 0.01)], o);
    const g = p.rutas.find(r => r.tecnico === 'GONZALO')!;
    expect(g.paradas.length).toBe(4);
    expect(g.paradas.every(x => x.id_ofsc.startsWith('R'))).toBe(true);
  });

  it('respeta los bloques horarios', () => {
    const o = [ord('T', 0, 'Instalación', '14-18'), ord('M', 1, 'Instalación', '09-13')];
    const p = run([tec('A')], o);
    expect(p.rutas[0].paradas.map(x => x.id_ofsc)).toEqual(['M', 'T']);
    expect(p.rutas[0].paradas[1].inicio).toBeGreaterThanOrEqual(14 * 60);
  });
});
