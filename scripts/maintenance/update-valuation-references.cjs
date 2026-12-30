// Run after build:api. Public data only, independent of company updates.
const fs = require('node:fs');
const path = require('node:path');
const {
  keys,
  updateReference,
  readReferences,
  ReferenceError,
} = require('../../apps/api/dist/modules/valuation/references/cache');
const {
  download,
  fred,
} = require('../../apps/api/dist/modules/valuation/references/sources');
const {
  workbook,
} = require('../../apps/api/dist/modules/valuation/references/workbooks');

async function main() {
  const env = path.resolve(__dirname, '../../apps/api/.env');
  if (fs.existsSync(env)) process.loadEnvFile(env);
  const [target = 'all', flag, folder, ...rest] = process.argv.slice(2);
  if (
    (target !== 'all' && !keys.includes(target)) ||
    (flag !== undefined && (flag !== '--dir' || !folder || rest.length))
  )
    throw new ReferenceError(
      '请指定 all 或 ' + keys.join(', ') + '，可选 --dir 本地来源目录',
    );
  const get = folder
    ? async (url) =>
        fs.promises.readFile(
          path.join(
            folder,
            url.includes('fredgraph.csv')
              ? 'DGS10.csv'
              : path.basename(new URL(url).pathname),
          ),
        )
    : download;
  const today = new Date().toISOString().slice(0, 10);
  const selected = target === 'all' ? keys : [target];
  await Promise.all(
    selected.map(async (key) => {
      try {
        await updateReference(key, async () =>
          key === 'riskFreeRate'
            ? fred(get, today, folder ? '' : undefined)
            : { snapshot: await workbook(key, get, today) },
        );
      } catch (e) {
        console.error(
          key,
          e instanceof ReferenceError ? e.message : '维护失败',
        );
        process.exitCode = 1;
      }
    }),
  );
  const data = await readReferences();
  for (const key of selected) {
    const item = data[key];
    console.log(
      key,
      item.status,
      item.dataDate ?? '—',
      item.source?.channel ?? '—',
      item.version?.slice(0, 12) ?? '—',
      item.fallbackReason ?? '',
    );
  }
}
main().catch((e) => {
  console.error(e instanceof ReferenceError ? e.message : '参考数据维护失败');
  process.exitCode = 1;
});
