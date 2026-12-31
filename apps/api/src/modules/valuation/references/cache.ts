import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type {
  ReferenceKey,
  ReferenceSnapshot,
  ReferenceCheck,
  MacroReferences,
} from '@company-research/shared';

const files = {
  riskFreeRate: 'risk-free-rate',
  impliedErp: 'implied-erp',
  countryRiskPremiums: 'country-risk-premiums',
  industryBetas: 'industry-betas-us',
  researchLives: 'research-lives',
  ratingSpreads: 'rating-spreads',
};
export const keys = Object.keys(files) as ReferenceKey[];
export const referenceDir = resolve(
  __dirname,
  '../../../../data/valuation-references',
);
export const sha = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');
const digest = (s: ReferenceSnapshot<ReferenceKey>) =>
  sha(JSON.stringify({ ...s, version: undefined, fetchedAt: undefined }));
export type Candidate<K extends ReferenceKey = ReferenceKey> = Omit<
  ReferenceSnapshot<K>,
  'version' | 'schemaVersion' | 'parserVersion' | 'fetchedAt'
>;
export class ReferenceError extends Error {}
export function check(
  condition: unknown,
  message = '官方数据结构或数值异常',
): asserts condition {
  if (!condition) throw new ReferenceError(message);
}
async function atomic(path: string, value: unknown) {
  const tmp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(tmp, JSON.stringify(value) + '\n', { flag: 'wx' });
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
}
function expired(
  s: ReferenceSnapshot<ReferenceKey>,
  now: Date,
  checkedAt: string | null,
) {
  // Undated lookup assumptions are aged from the last successful check,
  // never represented as a dated observation.
  const d = new Date(
    s.dataDate === null
      ? (checkedAt ?? s.fetchedAt)
      : s.dataDate + 'T00:00:00Z',
  );
  if (s.key === 'riskFreeRate') {
    let days = 0;
    for (
      d.setUTCDate(d.getUTCDate() + 1);
      d <= now;
      d.setUTCDate(d.getUTCDate() + 1)
    ) {
      if (d.getUTCDay() % 6 && ++days > 1) return true;
    }
    return false;
  }
  const months =
    (now.getUTCFullYear() - d.getUTCFullYear()) * 12 +
    now.getUTCMonth() -
    d.getUTCMonth();
  return (
    months >=
    (s.key === 'impliedErp' ? 1 : s.key === 'countryRiskPremiums' ? 3 : 12)
  );
}
function file(dir: string, key: ReferenceKey) {
  return resolve(dir, files[key] + '.json');
}
async function load(path: string, key: ReferenceKey) {
  const s: ReferenceSnapshot<ReferenceKey> = JSON.parse(
    await readFile(path, 'utf8'),
  );
  check(
    s.key === key &&
      s.schemaVersion === 1 &&
      s.parserVersion === 1 &&
      s.data != null &&
      s.version === digest(s) &&
      Number.isFinite(Date.parse(s.fetchedAt)),
    '缓存损坏或版本不支持',
  );
  return s;
}
const blank: ReferenceCheck = {
  checkedAt: null,
  lastError: null,
  fallbackReason: null,
};
export async function readReferences(
  dir = referenceDir,
  now = new Date(),
): Promise<MacroReferences> {
  const result = await Promise.all(
    keys.map(async (key) => {
      const path = file(dir, key);
      let state = blank;
      try {
        const { checkedAt, lastError, fallbackReason }: ReferenceCheck =
          JSON.parse(await readFile(path + '.status', 'utf8'));
        check(
          checkedAt &&
            Number.isFinite(Date.parse(checkedAt)) &&
            [lastError, fallbackReason].every(
              (x) => x === null || typeof x === 'string',
            ),
        );
        state = { checkedAt, lastError, fallbackReason };
      } catch {
        state = { ...blank, lastError: '缺少有效更新状态' };
      }
      try {
        const s = await load(path, key);
        const today = now.toISOString().slice(0, 10);
        check(
          [s.dataDate, s.revisedAt, s.publishedAt].every(
            (d) => !d || d.slice(0, 10) <= today,
          ),
        );
        const stale =
          state.lastError || s.warning || expired(s, now, state.checkedAt);
        const warning =
          s.warning ??
          (stale ? '参考数据待核实，请核对来源日期及更新状态' : null);
        return [
          key,
          { ...s, ...state, warning, status: stale ? 'stale' : 'ready' },
        ];
      } catch {
        return [
          key,
          {
            ...state,
            key,
            status: 'missing',
            data: null,
            lastError: state.lastError || '本地数据不可用或版本不支持',
          },
        ];
      }
    }),
  );
  return Object.fromEntries(result);
}

export async function updateReference(
  key: ReferenceKey,
  fetchData: () => Promise<{ snapshot: Candidate; fallbackReason?: string }>,
  dir = referenceDir,
  now = new Date(),
) {
  await mkdir(dir, { recursive: true });
  const path = file(dir, key),
    lock = path + '.lock';
  await mkdir(lock).catch(() => {
    throw new ReferenceError('该集正在更新或目录不可写');
  });
  const state = { ...blank, checkedAt: now.toISOString() };
  try {
    try {
      const { snapshot, fallbackReason } = await fetchData();
      state.fallbackReason = fallbackReason ?? null;
      const today = now.toISOString().slice(0, 10);
      check(
        snapshot.key === key &&
          [snapshot.dataDate, snapshot.revisedAt, snapshot.publishedAt].every(
            (d) => !d || d.slice(0, 10) <= today,
          ),
        '数据日期或来源无效',
      );
      const prior = await load(path, key).catch(() => null);
      if (prior) {
        check(
          (snapshot.dataDate ?? '') >= (prior.dataDate ?? ''),
          '拒绝回退至旧观测',
        );
        if (snapshot.dataDate === prior.dataDate) {
          check(
            (snapshot.revisedAt ?? '') >= (prior.revisedAt ?? ''),
            '修订版本倒退',
          );
          if (
            key === 'countryRiskPremiums' &&
            JSON.stringify(snapshot.data) !== JSON.stringify(prior.data)
          )
            check(
              (snapshot.revisedAt ?? '') > (prior.revisedAt ?? ''),
              '同日国家风险修订顺序不明',
            );
        }
        if (Array.isArray(snapshot.data) && Array.isArray(prior.data))
          check(
            snapshot.data.length >= prior.data.length * 0.95,
            '来源异常缺行',
          );
      }
      const record: ReferenceSnapshot<ReferenceKey> = {
        ...snapshot,
        schemaVersion: 1,
        parserVersion: 1,
        version: '',
        fetchedAt: now.toISOString(),
      };
      record.version = digest(record);
      if (record.version !== prior?.version) await atomic(path, record);
    } catch (e) {
      state.lastError =
        e instanceof ReferenceError ? e.message : '获取、解析或发布失败';
    }
    await atomic(path + '.status', state);
    if (state.lastError) throw new ReferenceError(state.lastError);
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}
