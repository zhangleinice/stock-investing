import * as XLSX from 'xlsx';
import { load } from 'cheerio';
import type {
  RatingClass,
  RatingTables,
  ReferenceKey,
  ReferenceData,
  SpreadBand,
} from '@company-research/shared';
import { check, sha, type Candidate } from './cache';
import { countryUrl, isDay, sources, type Download } from './sources';

type Cell = string | number | null;
const text = (v: Cell) =>
  typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
function number(v: Cell) {
  if (v === null || ['', 'NA', 'N/A', 'NM', '-'].includes(String(v).trim()))
    return null;
  if (typeof v === 'string' && /^[+-]?\d+(\.\d+)?%$/.test(v.trim()))
    return Number(v.trim().slice(0, -1)) / 100;
  check(typeof v === 'number' && Number.isFinite(v), '工作簿数值格式无效');
  return v;
}
function rate(v: Cell) {
  const x = number(v);
  check(x === null || Math.abs(x) < 1, '利率或利差单位异常');
  return x;
}
function sheet(bytes: Buffer, name: string) {
  const book = XLSX.read(bytes, { type: 'buffer' });
  const ws = book.Sheets[name];
  check(ws, '缺少所需工作表');
  const rows = XLSX.utils.sheet_to_json<Cell[]>(ws, {
    header: 1,
    defval: null,
    raw: true,
  });
  function date(v: Cell) {
    if (typeof v === 'string' && /^\d{1,2}-[a-z]{3}-\d{2,4}$/i.test(v))
      return englishDate(v);
    check(typeof v === 'number', '工作簿日期缺失');
    const d = XLSX.SSF.parse_date_code(
      v + (book.Workbook?.WBProps?.date1904 ? 1462 : 0),
    );
    check(d && d.y >= 1900, '日期异常');
    return [
      d.y,
      String(d.m).padStart(2, '0'),
      String(d.d).padStart(2, '0'),
    ].join('-');
  }
  function table(first: string, fields: string[]) {
    const index = rows.findIndex((row) => text(row[0]) === first);
    check(index >= 0, '缺少表头');
    const labels = rows[index].map(text);
    const cols = fields.map((label) => {
      const i = labels.indexOf(label);
      check(i >= 0 && i === labels.lastIndexOf(label), '字段缺失或重复');
      return i;
    });
    return rows.slice(index + 1).map((row) => cols.map((i) => row[i]));
  }
  return { rows, ws, date, table };
}
function excel<K extends ReferenceKey>(
  key: K,
  url: string,
  bytes: Buffer,
  dataDate: Candidate<K>['dataDate'],
  fields: string,
  data: ReferenceData[K],
): Candidate<K> {
  return {
    key,
    data,
    source: {
      url,
      channel: 'excel',
      fields,
      unit: 'rates: decimal; ratios: multiple',
    },
    dataDate,
    precision: 'day',
    publishedAt: null,
    revisedAt: null,
    sourceSha256: sha(bytes),
    warning: null,
  };
}
export function parseErp(bytes: Buffer, until: string) {
  const { date, table } = sheet(bytes, 'Historical ERP');
  const fields = ['Start of month', 'T.Bond Rate', 'ERP (T12m)'];
  const dates = new Set<string>();
  const series = table(fields[0], fields)
    .filter(([v]) => v !== null)
    .map(([v, t, e]) => {
      const day = date(v);
      check(!dates.has(day), 'ERP 月份重复');
      dates.add(day);
      return { day, treasuryRate: rate(t), erp: rate(e) };
    })
    .filter((x) => x.day <= until)
    .sort((a, b) => b.day.localeCompare(a.day));
  const row = series.find((x) => x.erp !== null && x.treasuryRate !== null);
  check(
    row && row.erp !== null && row.treasuryRate !== null,
    'ERP 无有效完整月份',
  );
  const result = excel(
    'impliedErp',
    sources.impliedErp,
    bytes,
    row.day,
    fields.join(', '),
    { erp: row.erp, treasuryRate: row.treasuryRate },
  );
  result.precision = 'month';
  if (row !== series[0]) result.warning = '最新月份字段不完整';
  return result;
}
export function parseBetas(bytes: Buffer) {
  const { rows, table, date } = sheet(bytes, 'Industry Averages');
  check(
    rows.some((row) => row.some((x) => text(x) === 'US companies')),
    '行业地区不符',
  );
  const day = date(
    rows.find((r) => text(r[0]) === 'Date updated:')?.[1] ?? null,
  );
  const fields = [
    'Industry Name',
    'Number of firms',
    'Beta',
    'D/E Ratio',
    'Effective Tax rate',
    'Unlevered beta',
    'Cash/Firm value',
    'Unlevered beta corrected for cash',
  ];
  const data = table(fields[0], fields)
    .filter((r) => text(r[0]) && !/^Total Market/i.test(text(r[0])))
    .map(([name, count, b, de, t, u, c, adj]) => {
      const firms = number(count);
      check(
        firms !== null && Number.isInteger(firms) && firms > 0,
        '行业样本数异常',
      );
      return {
        industry: text(name),
        firms,
        beta: number(b),
        debtEquity: number(de),
        effectiveTax: number(t),
        unlevered: number(u),
        cashShare: number(c),
        cashAdjusted: number(adj),
      };
    });
  check(
    data.length >= 50 &&
      new Set(data.map((x) => x.industry)).size === data.length &&
      data.some((x) => x.cashAdjusted !== null) &&
      data.some((x) => x.unlevered !== null),
    '行业覆盖异常',
  );
  return excel(
    'industryBetas',
    sources.industryBetas,
    bytes,
    day,
    fields.join(', '),
    data,
  );
}
function englishDate(s: string) {
  const ms = Date.parse(s + ' UTC');
  check(Number.isFinite(ms), '无法核对来源日期');
  return new Date(ms).toISOString().slice(0, 10);
}
export function discoverCountry(html: Buffer, until: string) {
  const $ = load(html.toString('latin1'));
  const links = $('a[href]')
    .toArray()
    .flatMap((el) => {
      const href = $(el).attr('href')!;
      if (!/ctryprem\w*\.xlsx?$/i.test(href)) return [];
      if (!text($(el).text())) return [];
      const url = new URL(href, sources.countryRiskPremiums);
      check(countryUrl(url), '国家表链接未核准');
      const stamp = text($(el).text()).match(/[A-Za-z]+ \d{1,2}, \d{4}/)?.[0];
      check(stamp, '国家表版本无法确定');
      const day = englishDate(stamp);
      return day <= until ? [{ url: url.href, day }] : [];
    })
    .sort((a, b) => b.day.localeCompare(a.day));
  check(links.length > 0, '缺少适用国家表');
  return [
    ...new Map(
      links.filter((x) => x.day === links[0].day).map((x) => [x.url, x]),
    ).values(),
  ];
}
export function parseCountry(bytes: Buffer, url: string, expected: string) {
  const { rows, date, table } = sheet(bytes, 'ERPs by country');
  const info = rows.find((r) => text(r[0]) === 'Date of update:');
  check(info && date(info[1]) === expected, '国家表内外日期冲突');
  const fields = [
    'Country',
    "Moody's rating",
    'Rating-based Default Spread',
    'Total Equity Risk Premium',
    'Country Risk Premium',
  ];
  const data: ReferenceData['countryRiskPremiums'] = [];
  for (const [name, rating, d, total, crp] of table(fields[0], fields)) {
    const country = text(name);
    if (country === 'Country' || country.startsWith('Frontier Markets')) break;
    if (!country) continue;
    data.push({
      country,
      rating: text(rating) || null,
      defaultSpread: rate(d),
      totalErp: rate(total),
      crp: rate(crp),
    });
  }
  check(
    data.length >= 100 &&
      new Set(data.map((x) => x.country)).size === data.length &&
      data.some((x) => x.country === 'United States' && x.crp !== null),
    '国家表覆盖异常',
  );
  const result = excel(
    'countryRiskPremiums',
    url,
    bytes,
    expected,
    fields.join(', '),
    data,
  );
  result.source.supportUrl = sources.countryRiskPremiums;
  const revised = text(info[2]).match(/[A-Za-z]+ \d{1,2}, \d{4}/)?.[0];
  if (revised) {
    result.revisedAt = englishDate(revised);
    check(result.revisedAt >= expected, '国家表修订日期异常');
  }
  return result;
}
export async function countryData(get: Download, until: string) {
  const links = discoverCountry(await get(sources.countryRiskPremiums), until);
  const versions = await Promise.all(
    links.map(async (x) => parseCountry(await get(x.url), x.url, x.day)),
  );
  versions.sort((a, b) => (b.revisedAt ?? '').localeCompare(a.revisedAt ?? ''));
  check(
    versions.length === 1 || versions[0].revisedAt !== versions[1].revisedAt,
    '无法判断同日版本顺序',
  );
  return versions[0];
}
export function parseRatings(bytes: Buffer, page: Buffer) {
  const { rows, ws } = sheet(bytes, 'Start here Ratings sheet');
  const tables = {} as RatingTables;
  const classes: [RatingClass, string][] = [
    ['large', 'For large non-financial'],
    ['smaller', 'For smaller and riskier'],
    ['financial', 'For financial service'],
  ];
  const formulas = Object.values(ws).map((cell) =>
    String(cell.f ?? '')
      .replace(/\s|\$/g, '')
      .toUpperCase(),
  );
  for (const [key, title] of classes) {
    const index = rows.findIndex((row) =>
      row.some((v) => text(v).startsWith(title)),
    );
    check(index >= 0, '评级类别缺失');
    const c = rows[index].findIndex((v) => text(v).startsWith(title));
    const [lowerLabel, upperLabel, ratingLabel, spreadLabel] = rows[index + 2]
      .slice(c, c + 4)
      .map(text);
    check(
      ['>', 'greater than'].includes(lowerLabel) &&
        upperLabel === '≤ to' &&
        ratingLabel === 'Rating is' &&
        spreadLabel === 'Spread is',
      '评级表头变化',
    );
    const bands: SpreadBand[] = [];
    for (
      let i = index + 3;
      i < rows.length && typeof rows[i][c] === 'number';
      i++
    ) {
      const [l, u, r, s] = rows[i].slice(c, c + 4);
      const lower = number(l),
        upper = number(u),
        rating = text(r),
        spread = rate(s);
      const prev = bands.at(-1);
      check(
        lower !== null &&
          upper !== null &&
          lower < upper &&
          rating.includes('/') &&
          spread !== null &&
          spread >= 0,
        '无效评级区间',
      );
      check(
        !prev || (prev.upper < lower && lower - prev.upper <= 0.0001),
        '评级区间重叠或断档',
      );
      bands.push({ lower, upper, rating, spread, row: i + 1 });
    }
    check(
      bands.length >= 2 &&
        bands[0].rating.endsWith('/D') &&
        bands.at(-1)?.rating.endsWith('/AAA') &&
        new Set(bands.map((b) => b.rating)).size === bands.length,
      '评级表不完整',
    );
    const range = XLSX.utils.encode_range(
      { r: index + 3, c },
      { r: index + 2 + bands.length, c: c + 3 },
    );
    tables[key] = {
      title: text(rows[index][c]),
      range,
      lowerLabel,
      upperLabel,
      bands,
    };
  }
  for (const col of [3, 4]) {
    const [large, small, fin] = classes.map(
      ([key]) => 'VLOOKUP(D10,' + tables[key].range + ',' + col + ')',
    );
    check(
      formulas.includes(
        'IF(C4=1,' + large + ',(IF(C4=2,' + small + ',' + fin + ')))',
      ),
      '评级查找公式变化',
    );
  }
  const $ = load(page.toString('latin1'));
  const stamp = text($('body').text()).match(
    /Date of Analysis:.*?as of ([a-z]+) (\d{4})/i,
  );
  check(stamp, '评级版本日期无法核对');
  const day = englishDate(stamp[1] + ' 1, ' + stamp[2]);
  check(isDay(day));
  const html = $('tr')
    .toArray()
    .map((tr) =>
      $(tr)
        .find('td')
        .toArray()
        .map((td) => text($(td).text())),
    );
  for (const [category, c] of [
    ['large', 0],
    ['financial', 5],
  ] as const) {
    for (const band of tables[category].bands) {
      const row = html.find((r) => r[c + 2] === band.rating);
      check(
        row &&
          row[c] &&
          Number(row[c]) === band.lower &&
          Number(row[c + 1]) === band.upper &&
          Math.abs((rate(row[c + 3]) ?? -1) - band.spread) < 1e-9,
        '评级网页与工作簿不一致',
      );
    }
  }
  const result = excel(
    'ratingSpreads',
    sources.ratingSpreads,
    bytes,
    day,
    'Interest coverage, Rating, Spread',
    tables,
  );
  result.precision = 'month';
  result.source.supportUrl = sources.ratingPage;
  return result;
}
export async function workbook(
  key: Exclude<ReferenceKey, 'riskFreeRate'>,
  get: Download,
  until: string,
) {
  if (key === 'countryRiskPremiums') return countryData(get, until);
  const bytes = await get(sources[key]);
  if (key === 'researchLives') return parseResearchLives(bytes);
  if (key === 'ratingSpreads')
    return parseRatings(bytes, await get(sources.ratingPage));
  return key === 'industryBetas' ? parseBetas(bytes) : parseErp(bytes, until);
}

export function parseResearchLives(bytes: Buffer) {
  const name = 'Amortizable Lives Look-up Table';
  const { rows, ws } = sheet(bytes, name);
  const header = rows.findIndex((r) => text(r[0]) === 'Industry Name');
  check(
    header >= 0 && text(rows[header][1]) === 'Amortization Period',
    '研发年限表头变化',
  );
  const offset = XLSX.utils.decode_range(ws['!ref']!).s.r;
  const seen = new Set<string>();
  const data: ReferenceData['researchLives'] = [];
  rows.slice(header + 1).forEach((r, i) => {
    if (r[0] == null && r[1] == null) return;
    const industry = text(r[0]),
      years = r[1];
    check(industry && !seen.has(industry.toLowerCase()), '研发行业缺失或重复');
    check(
      typeof years === 'number' &&
        Number.isInteger(years) &&
        years >= 1 &&
        years <= 10,
      '无效研发年限',
    );
    seen.add(industry.toLowerCase());
    data.push({ industry, years, sheet: name, row: offset + header + i + 2 });
  });
  check(data.length > 0, '研发年限表为空');
  const result = excel(
    'researchLives',
    sources.researchLives,
    bytes,
    null,
    'Industry Name / Amortization Period',
    data,
  );
  result.precision = 'unknown';
  result.source.unit = 'years';
  return result;
}
