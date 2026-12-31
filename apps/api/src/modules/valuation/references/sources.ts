import { check, ReferenceError, sha, type Candidate } from './cache';
export const nyu = 'https://pages.stern.nyu.edu/~adamodar/';
export const sources = {
  riskFreeRate: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10',
  fredApi: 'https://api.stlouisfed.org/fred/series/observations',
  impliedErp: nyu + 'pc/implprem/ERPbymonth.xlsx',
  countryRiskPremiums: nyu + 'New_Home_Page/datacurrent.html',
  industryBetas: nyu + 'pc/datasets/betas.xls',
  researchLives: nyu + 'pc/R&DConv.xls',
  ratingSpreads: nyu + 'pc/ratings.xls',
  ratingPage: nyu + 'New_Home_Page/datafile/ratings.html',
};
export function countryUrl(url: URL) {
  return (
    ['pages.stern.nyu.edu', 'www.stern.nyu.edu'].includes(url.host) &&
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    /^\/~adamodar\/pc\/datasets\/ctryprem[a-z0-9]*\.xlsx?$/i.test(url.pathname)
  );
}
export type Download = (url: string) => Promise<Buffer>;
export const download: Download = async (address) => {
  let url = new URL(address);
  const signal = AbortSignal.timeout(90000);
  for (let n = 0; n <= 3; n++) {
    const original = new URL(address);
    check(
      url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        ((url.origin === original.origin &&
          url.pathname === original.pathname) ||
          (countryUrl(original) &&
            countryUrl(url) &&
            url.pathname === original.pathname)),
      '拒绝非官方重定向',
    );
    const response = await fetch(url, { signal, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const dest = response.headers.get('location');
      check(
        dest && original.hostname.endsWith('.stern.nyu.edu'),
        '不允许重定向',
      );
      url = new URL(dest, url);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new ReferenceError('官方来源 HTTP ' + response.status);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      check(size <= 10 * 1024 * 1024, '文件过大');
      chunks.push(Buffer.from(chunk));
    }
    check(size > 0, '空文件');
    return Buffer.concat(chunks);
  }
  throw new ReferenceError('重定向过多');
};
export function isDay(day: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}
interface Observation {
  date: string;
  value: string;
}
function latest(rows: Observation[], until: string) {
  let selected: { date: string; rate: number } | undefined;
  for (const { date, value } of rows) {
    check(isDay(date), 'DGS10 日期无效');
    if (date > until || value == null || !value.trim() || value.trim() === '.')
      continue;
    check(
      /^[+-]?\d+(\.\d+)?$/.test(value.trim()) && Number.isFinite(Number(value)),
      'DGS10 数值无效',
    );
    const rate = Number(value) / 100;
    if (!selected || date > selected.date) selected = { date, rate };
    else if (date === selected.date)
      check(rate === selected.rate, 'DGS10 重复观测冲突');
  }
  return selected;
}
function rateSnapshot(
  bytes: Buffer,
  channel: 'api' | 'csv',
  row: NonNullable<ReturnType<typeof latest>>,
): Candidate<'riskFreeRate'> {
  return {
    key: 'riskFreeRate',
    data: { rate: row.rate },
    source: {
      url: channel === 'api' ? sources.fredApi : sources.riskFreeRate,
      channel,
      fields: 'DGS10',
      unit: 'percent → decimal',
    },
    dataDate: row.date,
    precision: 'day',
    publishedAt: null,
    revisedAt: null,
    sourceSha256: sha(bytes),
    warning: null,
  };
}
export async function fred(
  get: Download,
  until: string,
  key = process.env.FRED_API_KEY?.trim(),
) {
  let fallbackReason: string | undefined;
  if (key) {
    try {
      for (let offset = 0; offset < 100000;) {
        const params = new URLSearchParams({
          series_id: 'DGS10',
          file_type: 'json',
          units: 'lin',
          sort_order: 'desc',
          observation_end: until,
          limit: '30',
          offset: String(offset),
          api_key: key,
        });
        const bytes = await get(sources.fredApi + '?' + params);
        const body = JSON.parse(bytes.toString());
        check(
          !body.error_code &&
            Array.isArray(body.observations) &&
            body.observations.length,
          'FRED API 无观测',
        );
        const row = latest(body.observations, until);
        if (row) return { snapshot: rateSnapshot(bytes, 'api', row) };
        offset += body.observations.length;
        if (!(offset < Number(body.count))) break;
      }
      fallbackReason = 'FRED API 无有效观察';
    } catch (e) {
      fallbackReason =
        e instanceof ReferenceError ? e.message : 'FRED API 不可用';
    }
  }
  const bytes = await get(sources.riskFreeRate);
  const [header, ...lines] = bytes.toString().trim().split(/\r?\n/);
  check(header === 'observation_date,DGS10', 'DGS10 CSV 表头变化');
  const row = latest(
    lines.filter(Boolean).map((line) => {
      const parts = line.split(',');
      check(parts.length === 2, 'DGS10 CSV 格式错误');
      return { date: parts[0], value: parts[1] };
    }),
    until,
  );
  check(row, 'DGS10 无有效观察');
  return { snapshot: rateSnapshot(bytes, 'csv', row), fallbackReason };
}
