import { datesToIso, toEpochMs, toEpochMsInclusive } from './format.ts';

/**
 * Lehnt eine nächste Rechnung von heute oder früher ab: weclapp könnte sie sofort erzeugen, verbuchen und
 * an den Kunden mailen, und das macht kein Rückgängig mehr ungeschehen. "Heute" gilt beim Mandanten.
 * Kein Datum (null, leer) hält die Vorlage an und ist erlaubt.
 */
export function assertFutureInvoiceDate(value: unknown, now = Date.now()): void {
  if (value === undefined || value === null || value === '') return;
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error('nextInvoiceDate: erwartet wird ein Datum als ISO-8601-String.');
  const { nowDate } = datesToIso({ nowDate: now }) as { nowDate: string };
  const today = nowDate.slice(0, 10);
  if (toEpochMs(String(value), 'nextInvoiceDate') <= toEpochMsInclusive(today)) {
    throw new Error('Abgebrochen: nextInvoiceDate liegt nicht in der Zukunft. weclapp könnte sofort eine Rechnung erzeugen und an den Kunden schicken. Frühestens morgen angeben oder den Schritt in weclapp selbst ausführen.');
  }
}
