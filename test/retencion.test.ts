import { describe, it, expect } from 'vitest';
import { sumarDias } from '../src/logic';
import { DIAS_RETENCION } from '../src/retencion';

describe('retención', () => {
  it('borra lo agendado hace más de 120 días', () => {
    expect(DIAS_RETENCION).toBe(120);
    expect(sumarDias('2026-12-12', -DIAS_RETENCION)).toBe('2026-08-14');
  });
});
