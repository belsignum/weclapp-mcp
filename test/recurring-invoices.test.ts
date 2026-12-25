import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Client } from '@modelcontextprotocol/client';
import { loadWeclappConfig } from '../src/config.ts';
import { connect, json, startMcp } from './helpers.ts';
import { startMockWeclapp } from './mock-weclapp.ts';

const DAY = 86_400_000;
const TOOLS = ['weclapp_get_recurring_invoice', 'weclapp_search_recurring_invoices'];

test('WECLAPP_RECURRING_INVOICES: Standard aus, Schalter in beiden Compose-Dateien und .env.example', async () => {
  assert.equal(loadWeclappConfig({ WECLAPP_TENANT: 'acme' }).recurringInvoices, false);
  assert.equal(loadWeclappConfig({ WECLAPP_TENANT: 'acme', WECLAPP_RECURRING_INVOICES: 'true' }).recurringInvoices, true);
  for (const file of ['docker-compose.yml', 'docker-compose.nginx.yml']) {
    assert.match(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'), /WECLAPP_RECURRING_INVOICES: \$\{WECLAPP_RECURRING_INVOICES:-false\}/, file);
  }
  assert.match(await readFile(new URL('../.env.example', import.meta.url), 'utf8'), /^WECLAPP_RECURRING_INVOICES=false$/m);
});

describe('Wiederkehrende Rechnungen', () => {
  let mock: Awaited<ReturnType<typeof startMockWeclapp>>;
  let mcp: Awaited<ReturnType<typeof startMcp>>;
  let anna: Client;
  const next = Date.now() + 30 * DAY;

  before(async () => {
    mock = await startMockWeclapp();
    // Feldnamen am echten Mandanten beobachtet (25.12.2026); Werte erfunden
    mock.data.recurringInvoice = [
      {
        id: '90',
        recurringInvoiceNumber: 'WR-0001',
        customerId: '50',
        intervalType: 'MONTHLY',
        interval: 1,
        intervalDayOfMonth: 1,
        nextInvoiceDate: next,
        desiredInvoiceStatus: 'OPEN_ITEM_CREATED',
        recordFreeText: 'alt',
        version: '3',
        recurringInvoiceItems: [
          { id: '901', articleId: '1', title: 'Hosting', quantity: '1', unitPrice: '10', version: '0' },
          { id: '902', articleId: '1', title: 'Domain', quantity: '1', unitPrice: '2', version: '0' },
        ],
      },
      { id: '91', recurringInvoiceNumber: 'WR-0002', customerId: '51', description: 'Altes Hosting', intervalType: 'YEARLY', interval: 1, version: '1', recurringInvoiceItems: [] },
    ];
    mcp = await startMcp(mock.baseUrl, { recurringInvoices: true });
    anna = await connect(mcp.url, 'token-anna');
  });

  after(async () => {
    await anna?.close();
    await mcp?.close();
    await mock?.close();
  });

  const call = (name: string, args: Record<string, unknown> = {}) => anna.callTool({ name, arguments: args });
  const names = async (client: Client) => (await client.listTools()).tools.map((tool) => tool.name).filter((name) => name.includes('recurring')).sort();

  test('Schalter: aus = keine Tools, an = suchen und lesen, auch im Nur-Lesen-Modus', async () => {
    assert.deepEqual(await names(anna), TOOLS);
    for (const [options, expected] of [[{}, []], [{ recurringInvoices: true, readOnly: true }, TOOLS]] as const) {
      const other = await startMcp(mock.baseUrl, options);
      const client = await connect(other.url, 'token-anna');
      try {
        assert.deepEqual(await names(client), expected);
      } finally {
        await client.close();
        await other.close();
      }
    }
  });

  test('Suche: kompakt, nach Nummer oder Beschreibung, Kunde, geplant, Intervall, Zeitraum', async () => {
    const ids = async (args: Record<string, unknown>) => json(await call('weclapp_search_recurring_invoices', args)).result.map((entry: { id: string }) => entry.id);
    mock.requests.length = 0;
    assert.deepEqual(await ids({}), ['90', '91']);
    const query = mock.requests.find((r) => r.path === '/recurringInvoice')!.query;
    assert.ok(query.properties.includes('nextInvoiceDate') && !query.properties.includes('recurringInvoiceItems'));
    assert.deepEqual(await ids({ query: 'wr-0001' }), ['90']);
    assert.deepEqual(await ids({ query: 'hosting' }), ['91']);
    assert.deepEqual(await ids({ customerId: '51' }), ['91']);
    assert.deepEqual(await ids({ scheduled: true }), ['90']);
    assert.deepEqual(await ids({ scheduled: false }), ['91']);
    assert.deepEqual(await ids({ intervalType: 'YEARLY' }), ['91']);
    const day = (offset: number) => new Date(next + offset * DAY).toISOString().slice(0, 10);
    assert.deepEqual(await ids({ nextInvoiceDateFrom: day(0), nextInvoiceDateTo: day(0) }), ['90']);
    assert.deepEqual(await ids({ nextInvoiceDateFrom: day(1) }), []);
    mock.requests.length = 0;
    await call('weclapp_search_recurring_invoices', { articleId: '1' });
    assert.equal(mock.requests.find((r) => r.path === '/recurringInvoice')!.query['recurringInvoiceItems.articleId-eq'], '1');
  });

  test('Lesen: Positionen und Datum als ISO', async () => {
    const data = json(await call('weclapp_get_recurring_invoice', { id: '90' }));
    assert.equal(data.nextInvoiceDate, new Date(next).toISOString());
    assert.equal(data.recurringInvoiceItems.length, 2);
  });
});
