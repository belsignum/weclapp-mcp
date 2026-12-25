import * as z from 'zod';
import { compact, contains, toEpochMs, toEpochMsInclusive } from '../weclapp/format.ts';
import { READ, allFieldsArg, filterArg, idArg, pagingArgs, refArg, run, search, sortArg, type ToolContext } from './common.ts';

const COMPACT_FIELDS =
  'id,recurringInvoiceNumber,customerId,description,intervalType,interval,intervalDayOfMonth,nextInvoiceDate,lastInvoiceDate,desiredInvoiceStatus,netAmount,grossAmount,recordCurrencyId,responsibleUserId';

/**
 * Wiederkehrende Rechnungen (/recurringInvoice), der Vorläufer der Verträge. Nicht jeder Mandant hat sie,
 * deshalb nur mit WECLAPP_RECURRING_INVOICES=true.
 *
 * Der Datentyp steht nicht in der OpenAPI-Spezifikation; Feldnamen und Filter sind an einem Mandanten beobachtet.
 * Ändern lässt ihn die API nicht: PUT beantwortet weclapp in v1 und v2 mit 405, "Allow: GET, HEAD, OPTIONS" (25.12.2026).
 */
export function registerRecurringInvoiceTools({ server, client, recurringInvoices }: ToolContext): void {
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
        'Liest eine wiederkehrende Rechnung mit allen Feldern: Positionen (recurringInvoiceItems), Intervall, nächste Rechnung, Leistungszeitraum, Belegtexte, E-Mail-Empfänger. Ändern lässt sie sich über die API nicht, nur in weclapp selbst.',
      inputSchema: z.object({ id: idArg }),
      annotations: READ,
    },
    ({ id }) => run(() => client.get('recurringInvoice', id)),
  );
}
