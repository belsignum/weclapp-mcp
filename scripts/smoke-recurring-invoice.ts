/**
 * Geführter Rauchtest für wiederkehrende Rechnungen am echten weclapp-Mandanten.
 *
 *   node scripts/smoke-recurring-invoice.ts [Nummer der Vorlage]
 *
 * Der Datentyp steht nicht in der OpenAPI-Spezifikation; dieses Skript zeigt, ob weclapp Änderungen annimmt.
 * Es liest eine Vorlage OHNE geplante nächste Rechnung (sie erzeugt nichts) und lässt weclapp nach Rückfrage
 * zwei Änderungen nur im Probelauf (dryRun) prüfen: Beschreibung und die unveränderten Positionen. Danach prüft es,
 * dass nichts gespeichert wurde. Nach einer zweiten Rückfrage ändert es die Beschreibung wirklich und setzt sie zurück.
 * Ausgegeben werden Nummer, id und Version, keine Kunden, Texte oder Beträge.
 */
import { call, confirm, must, runSmoke, say, startSession } from './smoke-common.ts';

async function main(): Promise<void> {
  const { client, close } = await startSession('smoke-recurring-invoice');
  try {
    const number = process.argv[2];
    const found = must('Suche', await call(client, 'weclapp_search_recurring_invoices', { scheduled: false, sort: '-id', pageSize: 1, ...(number ? { filter: `recurringInvoiceNumber-eq=${number}` } : {}) })).result;
    if (found.length === 0) throw new Error('Keine passende wiederkehrende Rechnung ohne geplante nächste Rechnung gefunden.');
    const id: string = found[0].id;
    const read = async () => must('Lesen', await call(client, 'weclapp_get_recurring_invoice', { id }));
    const before = await read();
    say(`1. Vorlage ${before.recurringInvoiceNumber} (id ${id}, Version ${before.version}, ${before.recurringInvoiceItems.length} Positionen, keine nächste Rechnung geplant)`);

    if (!(await confirm('2. Zwei Änderungen im Probelauf prüfen lassen (weclapp speichert nichts)?'))) return;
    const description = `${before.description ?? ''} [MCP-Test]`.trim();
    for (const [title, fields] of [['Beschreibung', { description }], ['Positionen', { recurringInvoiceItems: before.recurringInvoiceItems }]] as const) {
      const dry = await call(client, 'weclapp_update_recurring_invoice', { id, fields, dryRun: true });
      say(`   ${title}: ${dry.ok ? 'weclapp nimmt die Änderung an' : `ABGELEHNT: ${dry.error}`}`);
      if ((await read()).version !== before.version) throw new Error('Der Probelauf hat gespeichert! Bitte die Vorlage in weclapp prüfen.');
    }
    say('   Nachgeprüft: nichts gespeichert.');

    if (!(await confirm('3. Beschreibung jetzt wirklich ändern und gleich zurücksetzen?'))) return;
    const changed = must('Ändern', await call(client, 'weclapp_update_recurring_invoice', { id, fields: { description } }));
    say(`   Geändert: ${(await read()).description === description ? 'ja' : 'NEIN, weclapp hat den Wert nicht übernommen'} (changeId ${changed.changeId})`);
    must('Rückgängig', await call(client, 'weclapp_undo_change', { changeId: changed.changeId }));
    say(`   Zurückgesetzt: ${((await read()).description ?? null) === (before.description ?? null) ? 'ja' : 'NEIN, bitte in weclapp prüfen'}`);
  } finally {
    await close();
  }
}

runSmoke(main);
