import type { CheerioAPI } from 'cheerio';
import type {
  BasePeriod,
  BaseSource,
  NormalizationCoverage,
  NormalizationEvent,
} from '@company-research/shared';
import type { SecFilingDocument } from '../sec/sec-filings.service';
import type { SecFilingReference } from '../sec/filing-identity';
import type { AiSummary } from '@prisma/client';

const labels: Record<string, string> = {
  RestructuringCharges: '重组费用',
  RestructuringAndRelatedCostRestructuringCosts: '重组费用',
  SeveranceCosts: '遣散费用',
  RestructuringAndRelatedCostSeveranceCosts: '遣散费用',
  GoodwillImpairmentLoss: '商誉减值',
  AssetImpairmentCharges: '资产减值',
  ImpairmentOfLongLivedAssetsToBeDisposedOf: '待处置长期资产减值',
  ImpairmentOfIntangibleAssetsIndefinitelivedExcludingGoodwill: '无形资产减值',
  BusinessCombinationAcquisitionRelatedCosts: '收购相关费用',
  LossContingencyLossInPeriod: '诉讼及或有损失',
  LitigationSettlementExpense: '诉讼和解费用',
  LossContingencyAccrualPayments: '已计提事项付款',
  LossContingencyAccrualAtCarryingValue: '或有损失负债余额',
  OtherCostAndExpenseOperating: '其他营业费用',
  GainLossOnSaleOfPropertyPlantEquipment: '固定资产处置损益',
  GainLossOnSaleOfBusiness: '业务处置损益',
};
export const eventTags = Object.keys(labels);
type Event = NormalizationEvent;
type Source = Event['sources'][number];
type Row = Pick<
  AiSummary,
  'id' | 'summaryJson' | 'accessionNumber' | 'filingDate' | 'filingType'
>;
export interface Notes {
  source: Source;
  end: string;
  lines: string[];
}
export function readNotes(doc: SecFilingDocument, $: CheerioAPI): Notes {
  const f = doc.filing;
  const lines = new Set<string>();
  $('div,p').each((_, el) => {
    if ($(el).children('div,table,p').length) return;
    const line = $(el).text().replace(/\s+/g, ' ').trim();
    if (
      /legal charges|regulatory fine|previously accrued|employee compensation charge|other operating charges|impairment charge|severance|restructuring charge|acquisition.related (?:costs|expenses)|one.time (?:operating )?gain/i.test(
        line,
      )
    )
      lines.add(line);
  });
  return {
    source: {
      url: f.sourceUrl,
      accession: f.accessionNumber,
      filed: f.filingDate,
      hash: doc.hash,
    },
    end: f.reportDate!,
    lines: [...lines],
  };
}
const million = (n: string, unit: string) =>
  Number(n.replaceAll(',', '')) * (unit.toLowerCase() === 'billion' ? 1000 : 1);
function noteEvents(doc: Notes, p: BasePeriod) {
  const result: Event[] = [];
  const sources = [doc.source];
  const year = doc.end.slice(0, 4);
  for (const evidence of doc.lines) {
    // Only the separately classified principal is eligible. A subsequent award
    // date or the total damages fact alone cannot establish operating earnings.
    const charge = evidence.match(
      /^(?:•\s*)?In the (first|second|third|fourth) quarter of (\d{4}), we accrued \$([\d,.]+) (billion|million) in legal charges [^.]*?brought against .{1,100}? by ([^(.]{2,90}?)(?: \([^)]*\))?\. The principal damages of \$([\d,.]+) (billion|million) were accrued in general and administrative expenses[^.]*?and accrued interest and costs of \$([\d,.]+) (billion|million) was recognized in other income \(expense\), net\./i,
    );
    if (charge) {
      const [, q, y, total, u, party, principal, pu, other, ou] = charge;
      const quarter = ['first', 'second', 'third', 'fourth'].indexOf(
        q.toLowerCase(),
      );
      const start = y + '-' + ['01', '04', '07', '10'][quarter] + '-01';
      const end = y + '-' + ['03-31', '06-30', '09-30', '12-31'][quarter];
      const amount = million(total, u),
        ebitAmount = million(principal, pu),
        outside = million(other, ou);
      if (
        start >= p.start &&
        end === doc.end &&
        end <= p.end &&
        ebitAmount > 0 &&
        outside > 0 &&
        ebitAmount <= amount &&
        outside <= amount &&
        Math.abs(ebitAmount + outside - amount) <=
          [
            [total, u],
            [principal, pu],
            [other, ou],
          ].reduce(
            (delta, [value, unit]) =>
              delta +
              million('1', unit) *
                0.5 *
                10 ** -(value.split('.')[1]?.length ?? 0),
            0,
          )
      )
        result.push({
          recognition: { start, end },
          nature: 'expense',
          classification: 'generalAdmin',
          nonOperatingAmount: outside,
          key: 'legal:' + party.trim().toLowerCase() + ':' + start,
          name: party.trim() + ' 诉讼',
          period: start + ' 至 ' + end,
          amount,
          ebitAmount,
          direction: 'add',
          status:
            '一般及行政费用，约数。另有 ' +
            outside +
            ' 计入营业外损益，不加回。',
          sources,
          evidence,
        });
    }
    // A note can disclose a charge without identifying an operating line.
    // Keep such observations read-only, even when the amount is explicit.
    const item = evidence.match(
      /\b(?:we|the company) (?:recognized|recorded|incurred) (?:a |an )?\$([\d,.]+) (million|billion) (?:in |of )?((?:goodwill |asset )?impairment charge|severance (?:cost|charge)|restructuring charge|acquisition-related (?:cost|expense)|one-time operating gain|regulatory fine)s?\b/i,
    );
    if (item) {
      const value = million(item[1], item[2]);
      if (Number.isFinite(value) && value > 0)
        result.push({
          nature: 'unverified',
          key: 'note:' + item[3].toLowerCase() + ':' + value,
          name: item[3],
          period: doc.end + ' 报告，确认期待核',
          amount: value,
          ebitAmount: null,
          status: '附注线索，需核实确认期间、营业归属及与合计项重叠情况',
          sources,
          evidence,
        });
    }
    const pay = evidence.match(
      /(?:^|•)On ([A-Z][a-z]+) \d+, (\d{4}), .{1,140}? ([\w-]+)-related .+?fine and interest of \$([\d,.]+) (billion|million), which was previously accrued, was paid in ([A-Za-z]+) (\d{4})/i,
    );
    if (pay) {
      const month = Date.parse(pay[6] + ' 01, ' + pay[7] + ' UTC');
      if (!Number.isFinite(month)) continue;
      const date = new Date(month).toISOString().slice(0, 7);
      if (date >= p.start.slice(0, 7) && date <= p.end.slice(0, 7))
        result.push({
          paymentMonth: date,
          nature: 'payment',
          key: 'paid:' + pay[3] + date,
          name: pay[3] + ' 罚款及利息',
          period: date + ' 支付',
          amount: million(pay[4], pay[5]),
          ebitAmount: null,
          status: '以前已计提，本期付款，不能据此加回营业费用',
          sources,
          evidence,
        });
    }
    const reward = evidence.match(
      /year ended December 31, (\d{4}) included a \$([\d,.]+) (billion|million) employee compensation charge recognized in the fourth quarter for ([^,]+), primarily reflected in research and development expenses/i,
    );
    if (
      reward &&
      reward[1] === year &&
      doc.end === year + '-12-31' &&
      year + '-10-01' >= p.start
    )
      result.push({
        recognition: { start: year + '-10-01', end: doc.end },
        nature: 'expense',
        classification: 'mainlyResearch',
        key: 'award:' + year + reward[4],
        name: reward[4] + ' 特殊员工薪酬',
        period: year + ' Q4',
        amount: million(reward[2], reward[3]),
        ebitAmount: null,
        status: '主要计入研发，具体拆分未核准。避免与研发资本化重复调整',
        sources,
        evidence,
      });
  }
  return result;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function researchLines(row: Row, f: SecFilingReference) {
  const summary = record(row.summaryJson),
    id = record(summary.identity),
    blocks = record(summary.blocks);
  if (
    id.cik !== f.cik ||
    id.accessionNumber !== f.accessionNumber ||
    id.sourceUrl !== f.sourceUrl ||
    row.filingDate !== f.filingDate ||
    row.filingType !== f.formType ||
    !['READY', 'PARTIAL'].includes(String(summary.status))
  )
    return;
  const event = f.formType === '8-K',
    block = record(event ? blocks.events : blocks.performance);
  if (!['VALID', 'PARTIAL'].includes(String(block.status))) return;
  const list: unknown = event ? record(block.data).events : block.data;
  if (!Array.isArray(list)) return;
  return list.flatMap((entry: unknown) => {
    const obj = record(entry),
      item = event ? record(obj.data) : obj;
    if ((event ? item.nature : item.kind) !== 'fact') return [];
    const text = event ? item.summary : item.text;
    return typeof text === 'string' &&
      /诉讼|罚款|和解|重组费用|减值损失|遣散|裁员|并购费用|收购费用|一次性收益|估值相关薪酬/.test(
        text,
      )
      ? [text]
      : [];
  });
}

export function normalizationCoverage(
  p: BasePeriod,
  notes: Notes[],
  facts: BaseSource[],
  refs: SecFilingReference[],
  rows: Row[],
): NormalizationCoverage {
  const cutoff = p.ebit.sources
    .map((x) => x.filed)
    .sort()
    .at(-1);
  const eligible = refs.filter(
    (f) =>
      f.reportDate &&
      f.reportDate >= p.start &&
      f.reportDate <= p.end &&
      cutoff &&
      f.filingDate <= cutoff,
  );
  const index = new Map(eligible.map((f) => [f.accessionNumber, f]));
  const docs = notes.filter((d) => {
    const f = index.get(d.source.accession);
    return (
      f &&
      f.sourceUrl === d.source.url &&
      f.filingDate === d.source.filed &&
      f.reportDate === d.end
    );
  });
  const results = new Map<string, Event>();
  function add(event: Event) {
    const old = results.get(event.key);
    if (!old) {
      results.set(event.key, event);
      return;
    }
    if (old.amount !== event.amount || old.ebitAmount !== event.ebitAmount) {
      old.direction = undefined;
      old.ebitAmount = null;
      old.amount = null;
      old.status = '不同披露金额冲突，需复核';
    }
    for (const s of event.sources)
      if (
        !old.sources.some(
          (x) => x.accession === s.accession && x.researchId === s.researchId,
        )
      )
        old.sources.push(s);
  }
  for (const d of docs)
    for (const event of noteEvents(d, p)) {
      if (
        event.direction &&
        eligible.some(
          (f) =>
            f.formType === '10-Q' &&
            f.reportDate === d.end &&
            f.accessionNumber !== d.source.accession,
        )
      ) {
        event.direction = undefined;
        event.status = '同期申报存在多个版本，需复核。';
      }
      add(event);
    }
  // Consolidated facts only. Keep one widest period per overlapping series.
  const covered = new Map<string, string>();
  for (const x of [...facts]
    .filter((x) => eventTags.includes(x.concept.split(':')[1]))
    .sort(
      (a, b) =>
        b.end.localeCompare(a.end) ||
        String(a.start).localeCompare(String(b.start)),
    )) {
    const f = index.get(x.accn);
    if (
      !f ||
      x.filed !== f.filingDate ||
      x.url !== f.sourceUrl ||
      x.end > p.end ||
      x.end < p.start ||
      x.end !== f.reportDate ||
      !Number.isFinite(x.val) ||
      !x.val
    )
      continue;
    const tag = x.concept.split(':')[1],
      name = labels[tag];
    const balance = tag === 'LossContingencyAccrualAtCarryingValue';
    if (balance ? x.end !== p.end : !x.start || x.start < p.start) continue;
    const start = x.start ?? x.end,
      key = name + start + x.end;
    if (!results.has(key) && x.end >= (covered.get(name) ?? '9999-12-31'))
      continue;
    if (
      tag === 'LossContingencyAccrualPayments' &&
      [...results.values()].some(
        (e) =>
          e.key.startsWith('paid:') &&
          e.amount === x.val / 1e6 &&
          e.period.startsWith(x.end.slice(0, 7)),
      )
    )
      continue;
    covered.set(name, start);
    const aggregate = tag === 'OtherCostAndExpenseOperating';
    const evidence = docs
      .find((d) => d.source.accession === x.accn)
      ?.lines.find((l) =>
        l.includes('other operating charges of $' + x.val / 1e6 + ' million'),
      );
    add({
      key,
      name,
      nature: balance
        ? 'balance'
        : tag.endsWith('Payments')
          ? 'payment'
          : aggregate
            ? 'expense'
            : 'unverified',
      classification: aggregate ? 'operatingTotal' : undefined,
      recognition: aggregate ? { start, end: x.end } : undefined,
      period: balance ? x.end : start + ' 至 ' + x.end,
      amount: x.val / 1e6,
      ebitAmount: aggregate ? x.val / 1e6 : null,
      status: balance
        ? '期末余额，不代表当期费用'
        : aggregate
          ? '营业费用合计，含多个组成，需另核单项'
          : tag.endsWith('Payments')
            ? '现金支付，非确认额'
            : '财报项目，营业归属或独立范围待核实',
      evidence: evidence ?? x.concept,
      sources: [
        { accession: x.accn, filed: x.filed, url: f.sourceUrl, hash: x.hash },
      ],
    });
  }
  let research = 0;
  const seen = new Set<string>();
  for (const row of rows) {
    const f = index.get(row.accessionNumber);
    if (!f || seen.has(row.accessionNumber)) continue;
    const lines = researchLines(row, f);
    if (!lines) continue;
    seen.add(row.accessionNumber);
    research++;
    for (const line of lines) {
      const source = {
        researchId: row.id,
        url: f.sourceUrl,
        accession: f.accessionNumber,
        filed: f.filingDate,
      };
      const match = [...results.values()].find((e) =>
        line.includes(e.name.split(' ')[0]),
      );
      if (match && !match.key.startsWith('research:')) {
        if (!match.sources.some((s) => s.researchId === row.id))
          match.sources.push(source);
        continue;
      }
      if (
        /^(?:截至|\d{4}年末)|有效税率|上年.{0,8}计提/.test(line) ||
        (f.formType === '10-K' && f.reportDate !== p.end)
      )
        continue;
      add({
        nature: 'unverified',
        key: 'research:' + line,
        name: '研究线索',
        period: '确认期间待核',
        amount: null,
        ebitAmount: null,
        status: '研究摘要，营业归属及金额待核',
        sources: [source],
        evidence: line,
      });
    }
  }
  return {
    unit: 'USD millions',
    events: [...results.values()],
    filings: docs.length,
    research,
  };
}
