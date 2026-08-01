/**
 * México abolió el horario de verano en 2022, así que America/Mexico_City
 * es UTC-6 todo el año. mexicoDayBounds depende de ese desfase fijo; si eso
 * cambiara, este archivo es el único lugar que hay que tocar.
 */
const MEXICO_UTC_OFFSET = '-06:00';

/** Clave de día YYYY-MM-DD según el calendario de Ciudad de México. */
export function toMexicoDateKey(d: Date): string {
  // 'en-CA' produce exactamente YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** Rango [start, end) en UTC que corresponde a un día mexicano. */
export function mexicoDayBounds(dateKey: string): { start: Date; end: Date } {
  const start = new Date(`${dateKey}T00:00:00${MEXICO_UTC_OFFSET}`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}
