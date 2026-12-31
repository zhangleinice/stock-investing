import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as XLSX from 'xlsx';
import {
  researchCandidate,
  betaCandidate,
  ratingBand,
} from '@company-research/shared';
import { configureApp } from '../src/setup';
import { ReferencesController } from '../src/modules/valuation/references/references.controller';
import * as cache from '../src/modules/valuation/references/cache';
import { fred, sources } from '../src/modules/valuation/references/sources';
import {
  parseBetas,
  parseResearchLives,
  parseErp,
  parseCountry,
  parseRatings,
  discoverCountry,
} from '../src/modules/valuation/references/workbooks';

const until = '2026-12-29',
  now = new Date(until);
const csv = (line = '2026-12-29,5.04') =>
  Buffer.from(
    'observation_date,DGS10\n2026-12-30,6\n2026-12-28,.\n2026-12-27,\n' + line,
  );
const source = () => fred(async () => csv(), until, '');
const testKey = 'fake-key-only';
test('prefer API, page past holidays, skip future and preserve zero without exposing key', async () => {
  const get = jest.fn(async (url: string) => {
    expect(url.startsWith(sources.fredApi)).toBe(true);
    const q = new URL(url).searchParams;
    expect(q.get('api_key')).toBe(testKey);
    return Buffer.from(
      JSON.stringify({
        count: 2,
        observations: [
          { date: until, value: q.get('offset') === '0' ? '.' : '0' },
        ],
      }),
    );
  });
  const result = await fred(get, until, testKey);
  expect(result.snapshot.data.rate).toBe(0);
  expect(get).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(result)).not.toContain(testKey);
});
test.each([400, 429, 500, 'timeout', 'empty'])(
  'one sanitized CSV fallback for %s',
  async (reason) => {
    const get = jest.fn(async (url: string) => {
      if (url === sources.riskFreeRate) return csv();
      if (reason === 'empty') return Buffer.from('{"observations":[]}');
      if (reason === 'timeout') throw Error(url);
      throw new cache.ReferenceError('官方来源 HTTP ' + reason);
    });
    const r = await fred(get, until, testKey);
    expect(r.snapshot.data.rate).toBe(0.0504);
    expect(r.snapshot.source.channel).toBe('csv');
    expect(get).toHaveBeenCalledTimes(2);
    expect(r.fallbackReason).toBeTruthy();
    expect(JSON.stringify(r)).not.toContain(testKey);
  },
);
test('no key goes directly to CSV, malformed inputs fail closed', async () => {
  const get = jest.fn(async () => csv());
  await fred(get, until, '');
  expect(get).toHaveBeenCalledWith(sources.riskFreeRate);
  await expect(
    fred(async () => csv('2026-12-27,.'), until, ''),
  ).rejects.toThrow();
  await expect(
    fred(async () => Buffer.from('broken'), until, testKey),
  ).rejects.toThrow();
});
function book(
  name: string,
  rows: unknown[][],
  formulas: Record<string, string> = {},
  epoch = false,
) {
  const w = XLSX.utils.book_new(),
    sheet = XLSX.utils.aoa_to_sheet(rows);
  for (const [cell, f] of Object.entries(formulas))
    sheet[cell] = { t: 'n', v: 1, f };
  XLSX.utils.book_append_sheet(w, sheet, name);
  w.Workbook = { WBProps: { date1904: epoch } };
  return XLSX.write(w, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
test('ERP uses unadjusted T12m on the 1904 calendar and warns on incomplete newest row', () => {
  const data = book(
    'Historical ERP',
    [
      [
        'Start of month',
        'ERP (T12m) with adj riskfree rate',
        'ERP (T12m)',
        'T.Bond Rate',
      ],
      [44742, 0.0419, 0.0397, '4.96%'],
      ['1-Aug-26', 0.03, null, 0.03],
    ],
    {},
    true,
  );
  expect(parseErp(data, until)).toMatchObject({
    dataDate: '2026-07-01',
    data: { erp: 0.0397, treasuryRate: 0.0496 },
    warning: expect.any(String),
  });
});
test('discover dated country updates, validate internal version and exclude CDS and secondary tables', () => {
  const links = [
    ['July 1, 2026', 'July26'],
    ['January 1, 2026', ''],
    ['April 1, 2026', 'Apr26'],
  ].map(
    ([d, f]) =>
      '<a href="/~adamodar/pc/datasets/ctryprem' +
      f +
      '.xlsx">' +
      d +
      ' update</a>',
  );
  const [target] = discoverCountry(Buffer.from(links.join('')), until);
  expect(target.url).toContain('July26');
  const data = book(
    'ERPs by country',
    [
      ['Date of update:', 44742, 'Default spreads corrected on July 9, 2026'],
      [
        'Country',
        "Moody's rating",
        'Rating-based Default Spread',
        'Total Equity Risk Premium',
        'Country Risk Premium',
        'Country Risk Premium3',
      ],
      ['China', 'A1', 0.0056, 0.0507, 0.0087, 0.0061],
      ['United States', 'Aa1', 0.0022, 0.0442, 0.0022],
      ...Array.from({ length: 100 }, (_, i) => [
        'Country ' + i,
        'A1',
        0,
        0,
        i ? 0 : null,
      ]),
      ['Country', 'PRS'],
      ['Other', 'A1'],
    ],
    {},
    true,
  );
  const r = parseCountry(data, target.url, target.day);
  expect(r.revisedAt).toBe('2026-07-09');
  expect(r.data).toHaveLength(102);
  expect(r.data.map((x) => x.crp).slice(0, 4)).toEqual([
    0.0087,
    0.0022,
    null,
    0,
  ]);
  expect(() => parseCountry(data, target.url, until)).toThrow();
  expect(() =>
    discoverCountry(
      Buffer.from(links[0].replace('/~', 'https://example.org/~')),
      until,
    ),
  ).toThrow();
});
test('US beta fields remain independent and exact or approximate SIC cannot fall back to market', () => {
  const rows = [
    ['Date updated:', 46027],
    ['US companies'],
    [
      'Industry Name',
      'Number of firms',
      'Beta ',
      'D/E Ratio',
      'Effective Tax rate',
      'Unlevered beta',
      'Cash/Firm value',
      'Unlevered beta corrected for cash',
    ],
    ...[
      'Computers/Peripherals',
      'Computer Services',
      ...Array.from({ length: 92 }, (_, i) => 'Sector ' + i),
      'Total Market',
    ].map((x) => [x, 3, 1.6, 0.3, 0.25, 1.31, 0.1, 1.32]),
  ];
  const data = parseBetas(book('Industry Averages', rows)).data;
  expect(data).toHaveLength(94);
  expect(betaCandidate(data, '3571')).toMatchObject({
    exact: true,
    row: { unlevered: 1.31, cashAdjusted: 1.32 },
  });
  expect(betaCandidate(data, '7370')?.exact).toBe(false);
  expect(betaCandidate(data, '9999')).toBeNull();
  expect(() =>
    parseBetas(book('Industry Averages', [...rows, rows[3]])),
  ).toThrow();
});
function ratings(bad = false) {
  const header = ['>', '≤ to', 'Rating is', 'Spread is'];
  const large = [
    [-100000, 2.499999, 'D2/D', 0.19],
    [2.5, 2.999999, 'Baa2/BBB', 0.0111],
    [3, 8.499999, 'A3/A-', 0.0089],
    [8.5, 100000, 'Aaa/AAA', 0.004],
  ];
  const rows = [
    ['test', null, null, 1],
    [
      'For large non-financial',
      null,
      null,
      null,
      null,
      'For financial service',
    ],
    [],
    [...header, null, ...header],
    ...large.map((r) => [...r, null, ...r]),
    ['For smaller and riskier'],
    [],
    header,
    [-100000, 3.999999, 'D2/D', 0.19],
    [4, 12.499999, 'Baa2/BBB', 0.0111],
    [12.5, 100000, 'Aaa/AAA', 0.004],
  ];
  const formula = (c: number) =>
    'IF(C4=1,VLOOKUP(D10,A5:D8,' +
    c +
    '),(IF(C4=2,VLOOKUP(D10,A12:D14,' +
    c +
    '),VLOOKUP(D10,F5:I8,' +
    c +
    '))))';
  const page = Buffer.from(
    'Date of Analysis: Data used is as of January 2026 <table>' +
      large
        .map(
          (r) =>
            '<tr>' +
            [...r, '', ...r]
              .map(
                (x, i) =>
                  '<td>' +
                  (i % 5 === 3 ? (Number(x) * 100).toFixed(2) + '%' : x) +
                  '</td>',
              )
              .join('') +
            '</tr>',
        )
        .join('') +
      '</table>',
  );
  return parseRatings(
    book('Start here Ratings sheet', rows, {
      D1: formula(3),
      D2: formula(bad ? 3 : 4),
    }),
    page,
  );
}
test('confirmed VLOOKUP boundaries, category, tail and lookup formula changes', () => {
  const t = ratings().data;
  expect(ratingBand(t, 'large', 2.9999995)?.spread).toBe(0.0111);
  expect(ratingBand(t, 'large', 3)?.spread).toBe(0.0089);
  expect(ratingBand(t, 'smaller', 4)?.rating).toBe('Baa2/BBB');
  expect(ratingBand(t, 'large', 1e6)?.spread).toBe(0.004);
  expect(ratingBand(t, 'financial', -1e6)).toBeNull();
  expect(ratingBand(t, 'large', NaN)).toBeNull();
  expect(() => ratings(true)).toThrow();
});
describe('global reference cache', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'valuation-ref-'));
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });
  const read = () => cache.readReferences(dir, now);
  test('R&D lookup is independent of Beta and keeps a reliable version on failure', async () => {
    const parse = (rows: unknown[][]) =>
      parseResearchLives(
        book('Amortizable Lives Look-up Table', [
          ['Industry Name', 'Amortization Period'],
          ...rows,
        ]),
      );
    const snapshot = parse([
      ['Computer & Peripherals', 5],
      ['Computer Software & Svcs', 3],
      ['Internet', 3],
      ['Beverage (Soft Drink)', 3],
    ]);
    expect(snapshot.dataDate).toBeNull();
    expect(snapshot.data[0]).toMatchObject({ row: 2, years: 5 });
    expect(researchCandidate(snapshot.data, '3571')).toMatchObject({
      exact: true,
      row: { years: 5 },
    });
    expect(researchCandidate(snapshot.data, '7370')).toMatchObject({
      exact: false,
      row: { years: 3 },
      alternative: { industry: 'Internet' },
    });
    expect(researchCandidate(snapshot.data, '7372')?.exact).toBe(true);
    expect(researchCandidate(snapshot.data, '2080')?.exact).toBe(false);
    expect(researchCandidate(snapshot.data, '0000')).toBeNull();
    expect(() => parse([['Internet', 1.5]])).toThrow();
    expect(() =>
      parseResearchLives(
        book('Amortizable Lives Look-up Table', [
          ['Industry Name', 'Years'],
          ['Internet', 3],
        ]),
      ),
    ).toThrow();
    await cache.updateReference(
      'researchLives',
      async () => ({ snapshot }),
      dir,
      now,
    );
    await expect(
      cache.updateReference(
        'researchLives',
        async () => ({
          snapshot: parse([
            ['Internet', 3],
            ['Internet', 7],
          ]),
        }),
        dir,
        now,
      ),
    ).rejects.toThrow();
    expect((await read()).researchLives).toMatchObject({
      status: 'stale',
      data: snapshot.data,
    });
  });
  test('missing, atomic publish, independent failure, unchanged version, rollback and corruption', async () => {
    const update = (fn = source) =>
      cache.updateReference('riskFreeRate', fn, dir, now);
    expect((await read()).riskFreeRate.status).toBe('missing');
    await update();
    const first = (await read()).riskFreeRate;
    expect(first.status).toBe('ready');
    await update();
    expect((await read()).riskFreeRate).toEqual(first);
    await expect(
      update(() => fred(async () => csv('2026-12-26,4'), until, '')),
    ).rejects.toThrow();
    await expect(
      update(async () => {
        throw Error(testKey);
      }),
    ).rejects.toThrow();
    const old = (await read()).riskFreeRate;
    expect(old).toMatchObject({ status: 'stale', data: first.data });
    if (first.status !== 'missing' && old.status !== 'missing')
      expect(old.version).toBe(first.version);
    expect(JSON.stringify(old)).not.toContain(testKey);
    const path = join(dir, 'risk-free-rate.json');
    await writeFile(
      path,
      (await readFile(path, 'utf8')).replace('0.0504', '0.9504'),
    );
    expect((await read()).riskFreeRate.status).toBe('missing');
  });
  test('independent sets, failed first fetch, staleness and recovering on a fresh read', async () => {
    await expect(
      cache.updateReference(
        'industryBetas',
        async () => {
          throw Error(testKey);
        },
        dir,
        now,
      ),
    ).rejects.toThrow();
    await cache.updateReference('riskFreeRate', source, dir, now);
    const later = await cache.readReferences(dir, new Date('2027-01-05'));
    expect(later.riskFreeRate.status).toBe('stale');
    expect(later.industryBetas.status).toBe('missing');
    await writeFile(join(dir, 'risk-free-rate.json.status'), 'null');
    expect((await read()).riskFreeRate.status).toBe('stale');
    await cache.updateReference('riskFreeRate', source, dir, now);
    expect((await read()).riskFreeRate.status).toBe('ready');
  });
  test('competing writers fetch only once', async () => {
    const get = jest.fn(async () => {
      await new Promise((r) => setTimeout(r, 40));
      return source();
    });
    const run = () => cache.updateReference('riskFreeRate', get, dir, now);
    const results = await Promise.allSettled([run(), run()]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(get).toHaveBeenCalledTimes(1);
  });
  test('GET reads all sets offline, including missing ones', async () => {
    const mod = await Test.createTestingModule({
      controllers: [ReferencesController],
    }).compile();
    const app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(Error('offline'));
    const reader = cache.readReferences;
    jest
      .spyOn(cache, 'readReferences')
      .mockImplementation(() => reader(dir, now));
    try {
      for (let i = 0; i < 2; i++) {
        const res = await request(app.getHttpServer())
          .get('/api/valuation-v2/references')
          .expect(200);
        expect(Object.keys(res.body)).toEqual(cache.keys);
        expect(res.body.ratingSpreads.status).toBe('missing');
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
