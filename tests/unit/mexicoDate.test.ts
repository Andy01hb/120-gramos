import { describe, expect, it } from 'vitest';
import { toMexicoDateKey, mexicoDayBounds } from '../../functions/src/lib/mexicoDate';

describe('corte de día en America/Mexico_City', () => {
  it('las 19:00 de México siguen siendo el mismo día, aunque en UTC ya sea el siguiente', () => {
    // 2026-07-30T01:00:00Z === 2026-07-29 19:00 en México (UTC-6).
    expect(toMexicoDateKey(new Date('2026-07-30T01:00:00Z'))).toBe('2026-07-29');
  });

  it('el mediodía de México cae en su propio día', () => {
    expect(toMexicoDateKey(new Date('2026-07-30T18:00:00Z'))).toBe('2026-07-30');
  });

  it('justo después de medianoche en México ya es el día nuevo', () => {
    // 2026-07-30T06:00:01Z === 2026-07-30 00:00:01 en México.
    expect(toMexicoDateKey(new Date('2026-07-30T06:00:01Z'))).toBe('2026-07-30');
  });

  it('justo antes de medianoche en México sigue siendo el día anterior', () => {
    expect(toMexicoDateKey(new Date('2026-07-30T05:59:59Z'))).toBe('2026-07-29');
  });

  it('los límites del día abarcan exactamente 24 horas desde las 06:00Z', () => {
    const { start, end } = mexicoDayBounds('2026-07-30');
    expect(start.toISOString()).toBe('2026-07-30T06:00:00.000Z');
    expect(end.toISOString()).toBe('2026-07-31T06:00:00.000Z');
  });

  it('los límites contienen la fecha que los generó y excluyen la siguiente', () => {
    const { start, end } = mexicoDayBounds('2026-07-30');
    expect(toMexicoDateKey(start)).toBe('2026-07-30');
    expect(toMexicoDateKey(new Date(end.getTime() - 1))).toBe('2026-07-30');
    expect(toMexicoDateKey(end)).toBe('2026-07-31');
  });
});
