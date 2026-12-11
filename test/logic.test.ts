import { describe, it, expect } from 'vitest';
import { leerExport, aFecha, zonaDe, repartir, tocaDescarga, ahoraChile, sumarDias, inicioDiaChileUTC, GRUPOS_BASE } from '../src/logic';

const CAB = ['ID OFSC', 'ID externo', 'Tipo de actividad', 'Fecha Agendamiento', 'Bloque horario', 'Rut Cliente',
  'Estado de actividad', 'Zona de trabajo', 'Comuna', 'Nombre Cliente', 'Recurso', 'Tipo de actividad'];

describe('leerExport', () => {
  it('aplica las reglas de descarte del script LeerCargaWFM', () => {
    const r = leerExport([
      CAB,
      ['-85725', '', 'Almuerzo', '23/10/26', 'Almuerzo', '', 'pendiente', '', '', '', 'Tecnico X', 'dup'],
      ['8931800', '90000001', 'Retiro-Hogar-Fibra', '23/10/26', 'AM (09:00-14:00)', '11111111-1', 'pendiente', 'IQUIQUE', 'Iquique', 'CLIENTE PRUEBA', 'BIO_ZN_B2C_IQUIQUE', 'dup'],
      ['8931801', '1', 'Instalación-Hogar-Fibra', 46333, 'PM (14:00-20:00)', '1-9', 'completada', 'MAIPU', 'MAIPU', 'A', 'BIO_ZRM_B2C_RM', ''],
      ['8931802', '2', 'Instalación-Hogar-Fibra', '24/10/2026', 'PM (14:00-20:00)', '1-9', 'pendiente', 'PEÑALOLÉN', 'Peñalolén', 'B', 'Juan Pérez', ''],
      ['8931802', '2', 'Instalación-Hogar-Fibra', '24/10/2026', 'PM (14:00-20:00)', '1-9', 'pendiente', 'X', 'X', 'B', 'Juan Pérez', ''],
      ['8931803', '3', 'Instalación-Hogar-Fibra', '24/10/2026', 'PM', '1-9', 'pendiente', '', '', 'C', 'BIO_ZRM_B2C_RM', ''],
    ]);
    expect(r.filas).toBe(6);
    expect(r.descartadas).toBe(4);
    expect(r.actividades.map(a => a.id_ofsc)).toEqual(['8931800', '8931802']);
    const [a, b] = r.actividades;
    expect(a).toMatchObject({ fecha_agenda: '2026-10-23', zona: 'NORTE', tecnico: '', comuna: 'IQUIQUE', tipo_actividad: 'Retiro-Hogar-Fibra' });
    expect(b).toMatchObject({ fecha_agenda: '2026-10-24', zona: 'RM', tecnico: 'Juan Pérez', comuna: 'PENALOLEN' });
  });

  it('lee el formato CARGA (Tecnico asignado / Estado en WFM)', () => {
    const r = leerExport([
      ['Tecnico asignado', 'ID OFSC', 'Fecha Agendamiento', 'Estado en WFM', 'Comuna'],
      ['BIO_ZRM_B2C_RM', '9329838', '2026-11-04', 'PENDIENTE', 'CERRILLOS'],
    ]);
    expect(r.actividades[0]).toMatchObject({ id_ofsc: '9329838', zona: 'RM', recurso: 'BIO_ZRM_B2C_RM' });
  });
});

describe('fechas y zonas', () => {
  it('convierte formatos de fecha', () => {
    expect(aFecha('04/11/26')).toBe('2026-11-04');
    expect(aFecha(46330)).toBe('2026-11-04');
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('deduce la zona por recurso o comuna', () => {
    expect(zonaDe('Tecnico X', 'Calama')).toBe('NORTE');
    expect(zonaDe('Tecnico X', 'Maipú')).toBe('RM');
  });
  it('programa la descarga cada 2 h de 8 a 18 hora Chile (verano UTC-3)', () => {
    expect(ahoraChile(new Date('2026-12-07T11:05:00Z')).hora).toBe('08:05');
    expect(tocaDescarga(new Date('2026-12-07T11:05:00Z'))).toBe(true);   // 08:05
    expect(tocaDescarga(new Date('2026-12-07T12:05:00Z'))).toBe(false);  // 09:05
    expect(tocaDescarga(new Date('2026-12-07T21:10:00Z'))).toBe(true);   // 18:10
    expect(tocaDescarga(new Date('2026-12-07T23:05:00Z'))).toBe(false);  // 20:05
    expect(tocaDescarga(new Date('2026-07-07T12:05:00Z'))).toBe(true);   // invierno 08:05
  });
});

describe('repartir', () => {
  const despachos = [
    { nombre: 'KATHERINE', zona: 'RM', grupo: 'RM', activo: 1 },
    { nombre: 'CARLA', zona: 'RM', grupo: 'RM', activo: 1 },
    { nombre: 'CESAR', zona: 'NORTE', grupo: 'NORTE-IQQ-ARI', activo: 1 },
    { nombre: 'JOEL', zona: 'NORTE', grupo: 'NORTE-RESTO', activo: 1 },
    { nombre: 'VANESSA', zona: 'NORTE', grupo: 'NORTE-RESTO', activo: 1 },
  ];
  const config = [
    { turno: 'APERTURA', hora_inicio: '08:00', hora_fin: '17:00' },
    { turno: 'CIERRE', hora_inicio: '11:00', hora_fin: '20:00' },
  ];
  const turnos = { KATHERINE: 'APERTURA', CARLA: 'CIERRE', CESAR: 'APERTURA', JOEL: 'APERTURA', VANESSA: 'CIERRE' };
  const grupos = { IQUIQUE: 'NORTE-IQQ-ARI' };
  const ord = (id: string, zona: string, comuna: string, despacho: string | null = null) => ({ id_ofsc: id, zona, comuna, despacho, retirada: 0 });

  it('solo reparte instalaciones; reparaciones y retiros quedan sin despacho', () => {
    const r = repartir([{ ...ord('1', 'RM', 'MAIPU'), tipo_actividad: 'Instalación-Hogar-Fibra' }, { ...ord('2', 'RM', 'MAIPU'), tipo_actividad: 'Reparación-Hogar-Fibra' },
      { ...ord('3', 'RM', 'MAIPU'), tipo_actividad: 'Retiro Equipos Bodega' }], despachos, turnos, config, grupos, 9 * 60);
    expect([...r.keys()]).toEqual(['1']);
  });

  it('RM agenda de mañana: 40 % / 40 % apertura y 20 % cierre, a cualquier hora', () => {
    const rm = [...despachos, { nombre: 'MARIA', zona: 'RM', grupo: 'RM', activo: 1 }];
    const t = { ...turnos, MARIA: 'APERTURA' };
    const ordenes = Array.from({ length: 10 }, (_, i) => ord(String(i), 'RM', 'MAIPU'));
    const r = repartir(ordenes, rm, t, config, grupos, 9 * 60);
    const n = (x: string) => [...r.values()].filter(v => v === x).length;
    expect([n('KATHERINE'), n('MARIA'), n('CARLA')]).toEqual([4, 4, 2]);
  });

  it('RM mismo día: antes de las 11 solo a quien está en turno', () => {
    const r = repartir([ord('1', 'RM', 'MAIPU'), ord('2', 'RM', 'MAIPU')], despachos, turnos, config, grupos, 9 * 60, undefined, true);
    expect([...r.values()]).toEqual(['KATHERINE', 'KATHERINE']);
  });

  it('respeta las reglas de zona del Norte', () => {
    const r = repartir([ord('1', 'NORTE', 'IQUIQUE'), ord('2', 'NORTE', 'CALAMA'), ord('3', 'NORTE', 'COPIAPO')], despachos, turnos, config, grupos, 12 * 60);
    expect(r.get('1')).toBe('CESAR');
    expect(new Set([r.get('2'), r.get('3')])).toEqual(new Set(['JOEL', 'VANESSA']));
  });

  it('fuera de horario usa a quien tiene turno hoy y no asigna a quien está libre', () => {
    const r = repartir([ord('1', 'RM', 'MAIPU')], despachos, { KATHERINE: 'LIBRE', CARLA: 'CIERRE' }, config, grupos, 21 * 60);
    expect(r.get('1')).toBe('CARLA');
  });

  it('no toca retiradas ni ya asignadas', () => {
    const r = repartir([{ ...ord('1', 'RM', 'MAIPU'), retirada: 1 }, ord('2', 'RM', 'MAIPU', 'CARLA')], despachos, turnos, config, grupos, 12 * 60);
    expect(r.size).toBe(0);
  });

  it('usa grupos creados por el administrador, también en RM', () => {
    const g = [...GRUPOS_BASE, { nombre: 'RM-ORIENTE', zona: 'RM', por_defecto: 0 }];
    const d = [...despachos, { nombre: 'MAYRA', zona: 'RM', grupo: 'RM-ORIENTE', activo: 1 }];
    const r = repartir([ord('1', 'RM', 'LAS CONDES'), ord('2', 'RM', 'MAIPU')], d, { ...turnos, MAYRA: 'APERTURA' }, config,
      { ...grupos, 'LAS CONDES': 'RM-ORIENTE' }, 12 * 60, g);
    expect(r.get('1')).toBe('MAYRA');
    expect(['KATHERINE', 'CARLA']).toContain(r.get('2'));
  });

  it('las comunas sin regla van al grupo por defecto de la zona', () => {
    const g = [{ nombre: 'RM', zona: 'RM', por_defecto: 0 }, { nombre: 'RM-CENTRO', zona: 'RM', por_defecto: 1 }];
    const d = [{ nombre: 'ANA', zona: 'RM', grupo: 'RM-CENTRO', activo: 1 }, ...despachos];
    const r = repartir([ord('1', 'RM', 'MAIPU')], d, { ...turnos, ANA: 'APERTURA' }, config, {}, 12 * 60, g);
    expect(r.get('1')).toBe('ANA');
  });

  it('ignora una regla que apunta a un grupo de otra zona', () => {
    const r = repartir([ord('1', 'RM', 'IQUIQUE')], despachos, turnos, config, grupos, 12 * 60);
    expect(['KATHERINE', 'CARLA']).toContain(r.get('1'));
  });
});

describe('inicioDiaChileUTC', () => {
  it('convierte medianoche de Chile a UTC según horario de verano o invierno', () => {
    expect(inicioDiaChileUTC('2026-12-09')).toBe('2026-12-09 03:00:00');
    expect(inicioDiaChileUTC('2026-07-01')).toBe('2026-07-01 04:00:00');
  });
});

import { leerEstados, esFinalizada, esCerrada } from '../src/logic';
import { leerCSV } from '../src/robot';
describe('cierre WFM', () => {
  it('lee estados finales del CSV de WFM, con saltos de línea dentro de campos', () => {
    const csv = '"Recurso","ID OFSC","Tipo de actividad","Fecha Agendamiento","Estado de actividad","Notas"\n' +
      '"Tec 1","100","Instalación-Hogar-Fibra","06/12/26","completada","linea1\nlinea2"\n' +
      '"Tec 1","-5","Almuerzo","06/12/26","pendiente",""\n' +
      '"Tec 2","101","Reparación-Hogar-Fibra","06/12/26","no realizada","x"\n';
    const e = leerEstados(leerCSV(csv));
    expect(e).toEqual([{ id_ofsc: '100', fecha: '2026-12-06', estado: 'completada' }, { id_ofsc: '101', fecha: '2026-12-06', estado: 'no realizada' }]);
    expect(esFinalizada('completada')).toBe(true);
    expect(esCerrada('no realizada')).toBe(true);
    expect(esCerrada('pendiente')).toBe(false);
  });
});

describe('leerExport: ubicación y datos extra', () => {
  it('lee coordenadas, duración, ID de recurso y Observaciones', () => {
    const r = leerExport([
      ['ID OFSC', 'Fecha Agendamiento', 'Estado de actividad', 'Comuna', 'Recurso', 'Coordenada X', 'Coordenada Y', 'Duración', 'ID de recurso', 'Observaciones'],
      ['1', '2026-12-11', 'pendiente', 'Antofagasta', 'BIO_ZN_B2C_ANTOFAGASTA', '-70.38807', '-23.6408', '02:04', '5508', 'cliente confirma'],
      ['2', '2026-12-11', 'pendiente', 'Antofagasta', 'BIO_ZN_B2C_ANTOFAGASTA', '', '', '', '', ''],
    ]);
    expect(r.actividades[0]).toMatchObject({ lat: -23.6408, lng: -70.38807, duracion_min: 124, recurso_id: '5508', obs_wfm: 'cliente confirma' });
    expect(r.actividades[1]).toMatchObject({ lat: null, lng: null, duracion_min: null });
  });
});
