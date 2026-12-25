import * as z from 'zod';
import { assertFutureInvoiceDate } from '../weclapp/recurring.ts';
import { compact, contains, toEpochMs, toEpochMsInclusive } from '../weclapp/format.ts';
import { READ, UPDATE, allFieldsArg, auditedUpdate, dryRunArg, fieldsArg, filterArg, idArg, pagingArgs, refArg, run, search, sortArg, versionArg, type ToolContext } from './common.ts';

const COMPACT_FIELDS =
  'id,recurringInvoiceNumber,customerId,description,intervalType,interval,intervalDayOfMonth,nextInvoiceDate,lastInvoiceDate,desiredInvoiceStatus,netAmount,grossAmount,recordCurrencyId,responsibleUserId';

/**
 * Wiederkehrende Rechnungen (/recurringInvoice), der Vorläufer der Verträge. Nicht jeder Mandant hat sie,
 * deshalb nur mit WECLAPP_RECURRING_INVOICES=true.
 *
 * Der Datentyp steht nicht in der OpenAPI-Spezifikation; Feldnamen und Filter sind an einem Mandanten
 * beobachtet (25.12.2026, nur lesend).
 */
export function registerRecurringInvoiceTools(ctx: ToolContext): void {
  const { server, client, readOnly, recurringInvoices } = ctx;
  if (!recurringInvoices) return;

  server.registerTool(
    'weclapp_search_recurring_invoices',
    {
      title: 'Wiederkehrende Rechnungen suchen',
      description:
        'Sucht wiederkehrende Rechnungen (Vorlagen, aus denen weclapp regelmäßig Ausgangsrechnungen erzeugt) und liefert eine kompakte Übersicht: Nummer, Kunde, Intervall, nächste und letzte Rechnung, Beträge. ' +
        'Für Positionen und Texte weclapp_get_recurring_invoice verwenden. Die daraus erzeugten Rechnungen findet weclapp_search_sales_invoices mit filter "recurringInvoiceId-eq=<id>".',
      inputSchema: z.object({
        query: z.string().optional().describe('Suchbegriff in Nummer oder Beschreibung (Teilstring).'),
        customerId: refArg('Kunde als partyId (weclapp_search_parties).'),
        articleId: refArg('Nur Vorlagen mit diesem Artikel in einer Position (weclapp_search_articles).'),
        scheduled: z.boolean().optional().describe('true = nur Vorlagen mit geplanter nächster Rechnung, false = nur solche ohne (ausgelaufen oder angehalten).'),
        intervalType: z.string().regex(/^[A-Z_]{1,40}$/, 'Erwartet wird der weclapp-Wert in Großbuchstaben.').optional().describe('Intervall mit dem Wert aus weclapp, z. B. MONTHLY, HALF_YEARLY, YEARLY.'),
        nextInvoiceDateFrom: z.string().optional().describe('Nächste Rechnung ab (ISO-8601).'),
        nextInvoiceDateTo: z.string().optional().describe('Nächste Rechnung bis einschließlich (ISO-8601); ein reines Datum meint den ganzen Tag.'),
        filter: filterArg,
        sort: sortArg,
        ...pagingArgs,
        allFields: allFieldsArg,
      }),
      annotations: READ,
    },
    (input) => run(() =>
      search(client, 'recurringInvoice', input, {
        compactFields: COMPACT_FIELDS,
        defaultSort: 'recurringInvoiceNumber',
        filters: compact({
          'customerId-eq': input.customerId,
          'recurringInvoiceItems.articleId-eq': input.articleId,
          'intervalType-eq': input.intervalType,
          'nextInvoiceDate-notnull': input.scheduled === true ? true : undefined,
          'nextInvoiceDate-null': input.scheduled === false ? true : undefined,
          'nextInvoiceDate-ge': input.nextInvoiceDateFrom ? toEpochMs(input.nextInvoiceDateFrom, 'nextInvoiceDateFrom') : undefined,
          'nextInvoiceDate-le': input.nextInvoiceDateTo ? toEpochMsInclusive(input.nextInvoiceDateTo, 'nextInvoiceDateTo') : undefined,
        }),
        anyOf: input.query ? { 'recurringInvoiceNumber-ilike': contains(input.query), 'description-ilike': contains(input.query) } : undefined,
      }),
    ),
  );

  server.registerTool(
    'weclapp_get_recurring_invoice',
    {
      title: 'Wiederkehrende Rechnung lesen',
      description:
        'Liest eine wiederkehrende Rechnung mit allen Feldern: Positionen (recurringInvoiceItems), Intervall, nächste Rechnung, Leistungszeitraum, Belegtexte, E-Mail-Empfänger und "version" für Änderungen.',
      inputSchema: z.object({ id: idArg }),
      annotations: READ,
    },
    ({ id }) => run(() => client.get('recurringInvoice', id)),
  );

  if (readOnly) return;

  server.registerTool(
    'weclapp_update_recurring_invoice',
    {
      title: 'Wiederkehrende Rechnung ändern',
      description:
        'Ändert Felder einer wiederkehrenden Rechnung, z. B. Positionen und Preise, Intervall, nächste Rechnung (nextInvoiceDate), Texte oder Zahlungsbedingung. ' +
        'Die Änderung wirkt auf alle künftigen Rechnungen; bereits erzeugte Rechnungen bleiben, wie sie sind. ' +
        'weclapp erzeugt die nächste Rechnung am nextInvoiceDate von selbst und verschickt sie je nach Einstellung der Vorlage per E-Mail an den Kunden: das dem Nutzer nennen, wenn Datum, Empfänger (recordEmailAddresses), Mailvorlage oder desiredInvoiceStatus geändert werden. Ein nextInvoiceDate von heute oder früher lehnt das Tool ab. ' +
        'Positionen (recurringInvoiceItems) werden als Ganzes ersetzt: vorher mit weclapp_get_recurring_invoice lesen und alle bleibenden Positionen mit ihrer id mitschicken. Änderung vorher mit dem Nutzer bestätigen.',
      inputSchema: z.object({
        id: idArg,
        fields: fieldsArg('{"nextInvoiceDate": "2027-02-01", "recordFreeText": "..."}'),
        version: versionArg,
        dryRun: dryRunArg,
      }),
      annotations: UPDATE,
    },
    ({ id, fields, version, dryRun }) => run(async () => {
      assertFutureInvoiceDate(fields.nextInvoiceDate);
      return auditedUpdate(ctx, 'weclapp_update_recurring_invoice', 'recurringInvoice', id, fields, { version, dryRun });
    }),
  );
}
