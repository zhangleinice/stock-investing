# V2 技术设计文档（TDD）

本文按模块增补。本版记录已实现的 [PRD-V2 §3 竞争优势](PRD-V2.md)，沿用 [V1 PRD](PRD.md) 的财务口径和 [V1 TDD](TDD.md) 的数据链路。§1–8 记录竞争优势的实现与验收基线。§9 按 [PRD-V2 §4 财务分析](PRD-V2.md#4-financial-analysis--财务分析) 记录已实现的财务分析模块。§10 记录管理层实现及统一更新的任务范围。§11 记录研究报告。§12 按 [PRD-V2 §7](PRD-V2.md) 记录估值重构，第一阶段实现见 §12.15。

## 1. 设计边界与总体方案

| 状态 | 决策 |
|---|---|
| 现有 | 七项指标均有后端计算及读取能力。公司详情提供六项，年度 ROIC 由质量接口读取年度记录计算。 |
| 本期已实现 | 新增竞争优势一级 Tab。盈利能力共用一组年度数据，另外三个部分只展示固定研究问题。保留现有企业质量入口及所有其他业务。 |
| 已知限制 | 有数值不代表范围已核准。ROA 使用归母利润时须标明参考口径。ROIC 可以整条曲线缺失，仍显示指标名称和原因。 |
| 年度 ROIC | 沿用融资端公式，补充历史申报、债务和流动投资核准。冲突未解时保留缺失。 |

竞争优势阶段调整 ROA 分子选择与展示、年度 ROIC 输入归一化，不改平均总资产公式、数据库结构、估值政策或 FULL 编排，不增加研究任务、数据源、付费调用或独立缓存。模块不判断企业是否拥有护城河，不计算 WACC 差额。

### 1.1 数据链路

```mermaid
flowchart TD
  SEC["SEC CompanyFacts 与已有申报补充"] --> N["V1 财务归一化与来源核准"]
  N --> DB["年度财务记录及来源快照"]
  DB --> D["公司详情 annual · 六项指标"]
  DB --> R["质量接口 annualRoic · 年度回报及缺失原因"]
  D --> V["竞争优势 · 年度展示数据"]
  R --> V
  V --> C["四张图及最新值"]
  V --> H["历史均值及样本数"]
  Q["本地固定问题"] --> P["利润来源、行业竞争结构、竞争优势持续时间"]
```

- **获取与写入**。公司首次采集及显式更新沿用 [CompanyService](../apps/api/src/modules/company/company.service.ts) 的 `fetchFinancials`、`getFinancialInputs` 和 [FinancialService](../apps/api/src/modules/financials/financial.service.ts)。SEC Submissions 定位申报，CompanyFacts 提供主要事实，已有原始财报补充用于核对债务等范围。浏览器不直接读取 XBRL。
- **保存**。[AnnualFinancial](../apps/api/prisma/schema.prisma) 对应 `annual_financials`。按公司和实际期间读取，金额及指标为可空 Decimal，来源与计算输入保存在 `sources`。不把十年历史另存一份。
- **读取**。沿用 [共享财务契约](../packages/shared/src/index.ts) 的 `CompanyDetail`、`FinancialPeriod`、`FinancialMetric`、`FINANCIAL_METRICS`。六项指标经详情映射，年度 ROIC 使用 [EnterpriseQuality](../packages/shared/src/enterprise-quality.ts) 和 [AnnualRoicHistory / AnnualRoicResult](../packages/shared/src/annual-roic.ts)。共享包定义契约，SEC 归一化和回报率计算仍在 API 端。

### 1.2 数据库与接口边界

| 现有数据 | 本模块用途 |
|---|---|
| `companyCik`、`fiscalYear`、`fiscalQuarter`、`periodStart`、`periodEnd`、`currency` | 标识公司、完整财年及实际起止日。年度行的季度字段为空。 |
| `revenue`、`grossProfit`、`netIncome`、`operatingCashFlow`、`capex`、`assets`、`equity`、`operatingIncome` | 已归一化的事实或派生输入。期末列不能替代计算实际使用的两端来源。 |
| `fcf`、`fcfMargin`、`grossMargin`、`netMargin`、`roe`、`roa` | 已持久化。详情的 `period()` 将 Decimal 转为 number，保留 null，并用同一现金流函数从已存数据重算 FCF Margin，兼容历史行。 |
| `sources.roe.inputs`、`sources.roa.inputs`、`beginningEquity`、`beginningAssets`（均在 sources 内） | 追溯利润和期初期末余额。详情响应没有透传整份 sources。 |
| `sources.annualRoicInputs`、`sources.roicBeginningCapital` | 年度收入表及资本输入、期初资本快照。ROIC 按读取时的核准规则计算，不要求新增 ROIC 列。 |

## 2. 七项指标的现有口径

### 2.1 期间与取数规则

下表均指 **完整财年**，单位为 USD 或百分比。依据 [normalizeCompanyFacts](../apps/api/src/modules/financials/normalize-company-facts.ts) 中的 `annualFact`、`pick`、`row`。年度锚点为 330～400 天的 10-K、20-F、40-F（含相应修订），有 fp 时须为 FY。实际可用性仍受已支持标签约束。按实际起止日选择流量，标签按优先顺序匹配，同标签按 filed、accession 倒序取值。ROIC 另有更严格的同申报要求。

余额期初日为财年开始日前一天，期末日为财年结束日。ROE、ROA 优先使用与利润同 accession 的余额，否则取不晚于利润申报日的同一时点可用披露。两端都要存在，不能只用期末值。归一化先计算再截取最近十年，最早展示年需要额外的期初时点，不要求表中一定保存第十一条完整年度行。

### 2.2 计算与返回单位

表内 R 为年度收入，平均余额为两端算术平均。所有公式沿用后端实现，必要输入缺失、非有限或条件不满足时按现有规则返回空值。允许真实零、负利润和负现金流，不能用真假值判断缺失。

| 指标 / 返回字段 | 年度公式及原始字段 | 条件与限制 | API 单位 / 实现 |
|---|---|---|---|
| FCF 自由现金流 / `fcf` | `operatingCashFlow − capex` | 现金 PP&E 购置按正支出扣一次。负 CapEx 置空，不取绝对值。未囊括非现金租赁等投入，不代替 FCFF。 | USD · [归一化 row](../apps/api/src/modules/financials/normalize-company-facts.ts) |
| FCF Margin 自由现金流利润率 / `fcfMargin` | `fcf / R × 100` | R > 0，允许负值及超过 100% | 百分点 · [cashFlowQualityMetrics](../apps/api/src/modules/financials/cash-flow-calculations.ts) |
| Gross Margin 毛利率 / `grossMargin` | `grossProfit / R × 100` | R > 0，毛利须直接披露或满足下表的配对规则 | 百分点 · [归一化 row](../apps/api/src/modules/financials/normalize-company-facts.ts) |
| Net Margin 净利率 / `netMargin` | `netIncome / R × 100` | R > 0，采用 V1 净利润优先级，可能与 ROA 分子不同 | 百分点 · [归一化 row](../apps/api/src/modules/financials/normalize-company-facts.ts) |
| ROIC 投入资本回报率 / `roic` | `NOPAT / 平均投入资本`，明细见 §2.4 | 两端资本均须核准且为正，税率及适用性通过检查。只采用 READY。 | 小数比率 · [annualRoicHistory](../apps/api/src/modules/financials/annual-roic.ts) |
| ROE 净资产收益率 / `roe` | `netIncome / 平均匹配权益 × 100` | 利润与权益归属对应，期初、期末权益均 > 0 | 百分点 · [归一化 row](../apps/api/src/modules/financials/normalize-company-facts.ts) |
| ROA 总资产收益率 / `roa` | `totalIncome / 平均总资产 × 100` | 两端资产均 > 0。totalIncome 是归一化时选出的利润。展示还须通过 §3 的范围检查。 | 百分点 · [归一化 row](../apps/api/src/modules/financials/normalize-company-facts.ts) |

### 2.3 SEC 字段映射

以下为现有 CompanyFacts 的 `us-gaap` 标签。箭头表示候选顺序，组合条件按归一化与资产负债表核准函数执行，前端不再维护映射。

| 输入与用途 | 标签及选择规则 |
|---|---|
| 收入 R，三项利润率 | `RevenueFromContractWithCustomerExcludingAssessedTax` → `Revenues` → `SalesRevenueNet` → `RevenueFromContractWithCustomerIncludingAssessedTax` |
| OCF、CapEx，FCF 及其利润率 | `NetCashProvidedByUsedInOperatingActivities`、`PaymentsToAcquirePropertyPlantAndEquipment`，同财年 USD，不能用净投资现金流替代 |
| 毛利 | 优先 `GrossProfit`。缺失时仅前三类收入可减 `CostOfRevenue` 或 `CostOfGoodsAndServicesSold`。成本非负，期间、单位、accession、申报日和表单一致，不用营业费用代替。 |
| 净利润与权益，Net Margin、ROE | `NetIncomeLoss` → `ProfitLoss`。前者对应 `StockholdersEquity`，后者对应 `StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest`。 |
| ROA 利润与资产 | 在同一年度利润申报内按 §3.1 选择直接合并、归属加总或归母参考利润。两端均用 `Assets`。 |
| ROIC 经营利润、所得税、税前利润 | `OperatingIncomeLoss`、`IncomeTaxExpenseBenefit`、`IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest`。按 [reportedRoicIncome](../apps/api/src/modules/financials/annual-roic-inputs.ts) 选择同一 10-K 或 10-K/A 的年度 USD 事实，排除分部维度及冲突值。 |
| ROIC 合并权益 | 优先含少数股东的权益总额，其次 `StockholdersEquity` 加 `MinorityInterest`，或在 `Assets − Liabilities` 等于归母权益时按现有规则核对。冲突不采用。 |
| ROIC 现金与流动金融投资 | `CashAndCashEquivalentsAtCarryingValue`，结合 `CashCashEquivalentsAndShortTermInvestments`、`MarketableSecuritiesCurrent`、`ShortTermInvestments`、`OtherShortTermInvestments` 核对。不能把未区分流动性的 `MarketableSecurities` 直接视作流动投资。 |
| ROIC 融资债务 | `DebtCurrent`、`LongTermDebtCurrent`、`LongTermDebtNoncurrent`、`ShortTermBorrowings`、`ShortTermDebt`、`OtherShortTermBorrowings`、`CommercialPaper` 核对普通债务。融资租赁用 `FinanceLeaseLiability` 或 `FinanceLeaseLiabilityCurrent`、`FinanceLeaseLiabilityNoncurrent` 两分项。另可按已有规则用 `LongTermDebtAndCapitalLeaseObligationsCurrent`、`LongTermDebtAndCapitalLeaseObligations` 及独立短借核对含租赁口径。合计与组成不重复加总。 |

### 2.4 ROIC 核准边界

```text
历史有效税率 = 年度所得税费用 / 同范围税前利润
NOPAT = 经营利润 × (1 − 历史有效税率)
投入资本 = 合并权益 + financingDebt − 现金及现金等价物 − 流动金融投资
年度 ROIC = NOPAT / ((期初投入资本 + 期末投入资本) / 2)
```

税前利润须为正，税率在 [0, 1] 内，不使用估值假设税率。投入资本保留商誉与长期投资，不另行资本化研发和经营租赁。融资租赁只计一次，不能以普通 `totalDebt` 填补 `financingDebt`。核准依据见 [资产负债表输入](../apps/api/src/modules/financials/balance-sheet-inputs.ts)、[财务健康](../apps/api/src/modules/financials/financial-health.ts) 和 [债务补充](../apps/api/src/modules/financials/apply-debt-disclosure.ts)。

[年度 ROIC](../apps/api/src/modules/financials/annual-roic.ts) 检查公司、期间、币种、申报可用日期、输入版本、适用行业及资本快照唯一性。期初按上期末或匹配的期初快照核准。无有效输入时保留 `missingReasons`，不能跨年借值或按 TTM 替代。

### 2.5 年度 ROIC 历史输入标准化

**税前利润**。标准标签缺失时，接受同一年度、申报、币种及范围下的 `IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments`，要求经营利润加 `NonoperatingIncomeExpense` 等于候选值，且候选值减所得税等于 `ProfitLoss`（缺失时用 `NetIncomeLoss` 核对）。保留候选标签和勾稽事实，不跨版本补数，不改变季度规则。

**流动投资**。主标签不可得时，`AvailableForSaleSecuritiesCurrent` 须与现金及短期投资合计勾稽。没有合计时，仅在现金、该证券、应收账款、存货、非贸易应收及其他流动资产全部存在且加总恰好等于流动资产时采用。不叠加替代标签。

| 顺序 | 融资债务选择 |
|---|---|
| P1 | 优先完整的含租赁披露，例如流动债务总额与含租赁非流动债务，或单独短借与含租赁的长期债务流动及非流动两部分。合计中的租赁不再累加。 |
| P2 | 普通短借、当期到期与非流动长期债务、融资租赁合计。多条完整路径必须一致。比较列缺少总额时，核对原申报和比较列的主要资产负债、已披露债务分项及合并范围，整套选用兼容快照。 |
| P3 | 复用 10-K 资产负债表和债务附注，核对账面余额、到期部分、发行折溢价及租赁范围。没有独立短借及票据事实时，要求流动负债明细完整勾稽并识别到期债务，不生成虚构的零值。 |
| P4 | 必要组成缺失、重分类差异未解、待售负债归属不清或同申报金额冲突时返回 null。 |

**获取和存储**。[公司财务更新](../apps/api/src/modules/company/company.service.ts) 完成常规归一化后，[年度资本补充](../apps/api/src/modules/financials/annual-roic-capital.ts) 仅对十年窗口及期初缺口检查历史申报。若仍需原文，[SEC 服务](../apps/api/src/modules/sec/sec.service.ts) 检索近期和历史索引，按 accession 去重并复用原文缓存，选择缺口及相关比较年度的正式 Inline 10-K。[DEI 命名空间](../apps/api/src/modules/sec/dei.ts) 兼容年、季度和日期版本，仍核对 CIK、报告期及表单。[债务解析](../apps/api/src/modules/financials/debt-disclosure.ts) 仅接受明确的零值变换，包括 SEC numwordsen 的 no 和 zero。

补充快照存入年度 `sources.annualRoicCapital` 和对应期初快照的同名字段。只有年度 ROIC 读取该字段，缺省沿用 `balanceSheetInputs`。不覆盖原财务健康快照，不将年度补充用于季度或 DCF。读取质量接口不联网、不重算其他缓存，无数据库迁移。

## 3. 数据质量与展示边界

### 3.1 年度 ROA 的分子选择与展示

```text
平均总资产 = (期初 Assets + 期末 Assets) / 2
ROA（百分点）= 选定年度净利润 / 平均总资产 × 100
```

[年度归一化](../apps/api/src/modules/financials/normalize-company-facts.ts) 和 [ROA 来源检查](../apps/api/src/modules/financials/roa-scope.ts) 共用 `roaIncome`。以本公司普通年度净利润选定的申报为基准，候选须匹配起止日、accession、申报日、表单、USD 和公司整体范围，排除分部维度。不跨版本拼接。仅改变 ROA 的利润选择，不回写普通净利润，不影响 ROE、Net Margin 或估值。

| 优先级 | CompanyFacts 中的 us-gaap 事实 | 年度详情响应 |
|---|---|---|
| P1 直接合并 | 优先使用 `ProfitLoss`，不再叠加任何归属分项 | `matched` |
| P2 归属加总 | P1 不可得时，以 `NetIncomeLoss` 加 `NetIncomeLossAttributableToNoncontrollingInterest`。亏损按负数计入，明确披露的零有效 | `matched` |
| P3 归母参考 | 没有可配对的少数股东损益时单独使用有效 `NetIncomeLoss`。不假设少数股东损益为零，不要求全资证明 | `parent_reference` |
| P4 缺失 | 无有效分子、同一候选存在冲突金额、两端资产缺失或非正、期间或已存来源无法核对 | `unconfirmed`，年度详情 `roa` 返回 null，不参与绘图和统计 |

**存储与兼容**。沿用 `AnnualFinancial.roa`、`sources.roa` 及可选的 `FinancialPeriod.roaScope`。新计算写入 priority、formula 和 inputs，最后两项依次为期初、期末资产，前面为直接利润或 P2 的两项原始损益。旧缓存没有 priority 时从实际 inputs 识别 P1 或 P3，无须重写历史行。若已存 P2 的组成不完整或版本冲突，不将其数值改标为 P3。历史行不从其他申报补取分项，后续正常归一化时才会使用新取得的 P2 输入。

**展示**。资本回报图沿用原有三条曲线。P3 年度点和采用 P3 的最新值在 Tooltip 提示“采用归母净利润计算，可能与严格合并口径存在差异。”历史平均包含任一有效 P3 样本时同样提示，并说明平均值包含参考口径。合并及参考口径均按未格式化数值参与算术平均和有效样本统计，真实零和负数保留。旧接口若完全没有范围标记则不展示裸数值。无新增图表、开关、明细表或附注解析。

### 3.2 四家公司历史基线

下表来自本地年度记录、公司详情映射及前端年度视图的只读核对。FCF、FCF Margin、Gross Margin、Net Margin、ROE 各有 10/10 个可展示值。ROA 沿用已有数据。KO 的十年均为 P1，其余三家均为 P3。样本中没有自然触发 P2 的年度，使用离线测试验证 P2。

| 公司 | 完整财年窗口 | ROA 展示 | ROIC READY | 已识别的主要缺口（不同年度可能不同） |
|---|---|---|---|---|
| AAPL | FY2017–2026 | 10/10（P3） | 6/10（FY2021–2026） | FY2016–2019 期末短借和租赁范围不足 |
| GOOGL | FY2016–2025 | 10/10（P3） | 4/10（FY2020–2022、2025） | FY2016–2018 期末短借范围不完整，FY2023 含租赁债务存在比较列重分类差异 |
| MSFT | FY2017–2026 | 10/10（P3） | 8/10（FY2019–2026） | FY2016 期末融资租赁不足，FY2017 短借合计小于票据候选 |
| KO | FY2016–2025 | 10/10（P1） | 0/10 | 早期短借、融资租赁和后期待售处置组范围未核准 |

样本年度 NOPAT 有效 40/40。包含最早期初的 44 个资本时点中，流动投资有效 44/44，融资债务有效 23/44。每个年度需要两个连续有效时点，实际 ROIC 有效 18/40。样本随窗口滚动，不作为公司分支或强制覆盖率目标。

## 4. API 组合及状态管理

### 4.1 只读契约与年度匹配

| 接口 | 响应及复用方式 |
|---|---|
| `GET /api/companies/:identifier` | 直接使用父级已加载的 `CompanyDetail.cik / ticker / annual[] / lastFetchedAt`。详情取最近十条年度记录。忽略单期 `financial` 和 `quarterly[]`。 |
| `GET /api/companies/:ticker/valuation/quality` | [quality()](../apps/api/src/modules/valuation/valuation.module.ts) 最多读取十一条年度记录，返回 `annualRoic.results[]` 及状态、原因、政策版本、单位。其他质量字段可依赖估值缓存，年度 ROIC 不以存在 TTM 基准为前提。 |

1. 以当前详情 CIK、ticker 和刷新代次限定响应。质量接口 CIK 可为空，有明确冲突时拒用；为空时核对本次请求标识及可用的 `incomeInputs.cik`，不能跨公司拼接。
2. 以年度行为主，按实际结束日取最近十个完整财年，绘图升序。保留年度行中的空指标。不补造不存在的年份。若整年记录缺失或期间不连续，在相邻真实点间断开，不将前后年份连线。适配非自然财年及 52/53 周财年。
3. 复用 [matchRoic、roicPercent、roicReasons](../apps/web/src/pages/CompanyDetail/utils/roic-presentation.ts)，固定 annual。起止日、财年、币种、年度身份全部一致且唯一才匹配。重复期末或多义记录不任取。不得按下标、FY 文本、接口 asOf 或自然年关联。
4. 仅 READY 且有限的 ROIC 乘 100 **一次**，如 0.125 → 12.5%。其余五种比率的 12.5 已表示 12.5%。先完成唯一匹配，再生成图表按 periodEnd 读取的 `roicValues`。保留状态和原因，不能因一个期间失败丢弃整个序列。
5. 形成只读年度视图，保留原期间、七项可展示值和缺失原因。图表和摘要使用同一组数据。FCF 原值为美元，展示统一用百万美元，除以 1,000,000 仅发生在格式化层。不同币种或已知不可比范围不混算。

### 4.2 请求生命周期

现有 [详情入口](../apps/web/src/pages/CompanyDetail/index.tsx) 管理详情加载及更新，[CompanyResearchSections](../apps/web/src/pages/CompanyDetail/components/CompanyResearchSections.tsx) 管理活动 Tab 并调用 [useEnterpriseQuality](../apps/web/src/pages/CompanyDetail/hooks/useEnterpriseQuality.ts)。两个子模块通过 props 接收同一份质量资源。

| 场景 | 当前行为 |
|---|---|
| 首次打开 | 复用详情及 [API 客户端](../apps/web/src/services/api.ts)。在两个 Tab 的共同父级共享一份 QualityResource，首次访问任一相关 Tab 才启用读取。保持商业模式默认打开。 |
| 切换 Tab | 保留 `destroyOnHidden={false}`，同公司同 revision 共享已加载结果和在途请求。企业质量切换季度不改变竞争优势的年度数据，切回保留原选择。 |
| 切换公司 | 以 CIK 隔离实例，取消旧请求，沿用 AbortController 与 ticker、revision 返回前核对。旧响应晚到不得展示到新公司。 |
| 页面刷新 | 按 V1 详情缓存规则重新读取，质量接口只读。不自动调用 FULL、估值 refresh 或 AI 生成。 |
| 显式更新后 | 跟随父级已刷新详情及传入的 revision 失效质量资源。区分详情重载计数与传给研究区的刷新代次。新质量结果到达前不混用旧 ROIC。未访问相关 Tab 时延迟读取。 |
| 局部失败 | 质量加载中、读取失败、无有效值和不适用分别提示。只影响 ROIC。详情无数据时仍展示三个固定提示部分。 |

## 5. 前端模块设计

### 5.1 页面组合

在商业模式之后、企业质量之前加入 `competitive-advantage`，显示“竞争优势”。沿用现有 Tabs、Card、Space 和响应式栅格，无独立路由，不迁移或删除 V1 图表。模块入口顺序组合四个区域。

| 区域 | 数据与组件职责 |
|---|---|
| 盈利能力 | 一个年度视图驱动四图、最新值、历史均值和有效样本数。无期间、年限或季度选择器。 |
| 利润来源 | 按 PRD-V2 §3.2 固定展示真实差异化、可感知差异化、低成本、转换成本和进入壁垒五组问题。 |
| 行业竞争结构 | 按 §3.3 展示竞争者及集中度、价格竞争、进入与替代、上下游议价和企业位置。 |
| 竞争优势持续时间 | 按 §3.4 提示优势来源与强度、衰退因素及持续时间、与增长阶段及安全边际假设的关系。 |

后三组问题按稳定键、标题和中文问题列表组织为本地常量，统一渲染。无需接口、个人输入框、评分或自动结论。用户自行在研究报告记录判断，不向估值写入任何假设。

### 5.2 盈利能力

| 桌面位置 | 展示 | 复用与差异 |
|---|---|---|
| 左上 | FCF 柱状图 | 复用现金流年度数据及格式化。现有现金流图是折线，新增轻量单系列柱图，零轴可见，负数向下，真实零有读数，缺失不画柱。 |
| 右上 | FCF Margin 单折线 | 仅配置 fcfMargin，不带现金转化率。 |
| 左下 | Gross Margin、Net Margin 双折线 | 同一百分比轴，不附带营业利润率或 V1 切换器。 |
| 右下 | ROIC、ROE、ROA 三折线 | 复用 ROIC 显示转换和年度 ROE、ROA 指标定义。独立保留三条图例。 |

- 桌面两列两行，窄屏按上述顺序单列。复用 [FinancialTrendChart](../apps/web/src/pages/CompanyDetail/components/financial/FinancialTrendChart.tsx) 的年度模式、`retainEmptyPeriods`、`includeFiscalYear`、悬停和孤立点。复用现有断线规则，任一端为空或相邻年度期末相距超过 400 天时不连线。FCF 传入 `bars`，保留其余图表默认折线模式。
- 参考 [现金流](../apps/web/src/pages/CompanyDetail/EnterpriseQuality/CashFlow/components/CashFlowCharts.tsx)、[现金流质量](../apps/web/src/pages/CompanyDetail/EnterpriseQuality/CashFlow/components/CashFlowQualityChart.tsx)、[利润率](../apps/web/src/pages/CompanyDetail/EnterpriseQuality/Profitability/components/ProfitabilityCharts.tsx)、[资本回报](../apps/web/src/pages/CompanyDetail/EnterpriseQuality/Profitability/components/RoicPresentation.tsx) 的系列配置。复用 [指标标题与 Tooltip](../apps/web/src/pages/CompanyDetail/components/financial/Metrics.tsx) 和 [指标定义及格式化](../apps/web/src/pages/CompanyDetail/utils/financial-analysis.ts)，避免整块嵌入带有 V1 控件的页面。
- **最新值**取窗口最后一个完整财年，缺失时显示 —，不得回溯到更早有效年。Tooltip 显示实际起止日、单位、口径及可用的缺失原因，不推造来源链接。
- **历史平均**逐指标取同一窗口内有效、可比的有限值算术平均。先求和除以有效数量，最后格式化。真实零和负值计入。展示有效财年范围及 n/N（有效数 / 实际年度行数），悬停样本数可查看有效财年。n=1 保留单样本提示，n=0 显示 —，不计算均值。
- **逐年数据**通过悬停图表中的柱或数据点查看。ROIC 全空仍保留名称、摘要行及“暂无可用数据”，其他系列继续绘制。区分获取失败与成功读取后全空。

## 6. 主要实现文件

前端路径相对 `apps/web/src/pages/CompanyDetail/`。

| 文件 | 职责 |
|---|---|
| [CompetitiveAdvantage/index.tsx](../apps/web/src/pages/CompanyDetail/CompetitiveAdvantage/index.tsx)、[research-prompts.ts](../apps/web/src/pages/CompanyDetail/CompetitiveAdvantage/research-prompts.ts) | 入口、盈利能力和三组固定问题 |
| [Profitability/index.tsx](../apps/web/src/pages/CompanyDetail/CompetitiveAdvantage/Profitability/index.tsx)、[annual-view.ts](../apps/web/src/pages/CompanyDetail/CompetitiveAdvantage/Profitability/annual-view.ts)、[MetricSummary.tsx](../apps/web/src/pages/CompanyDetail/CompetitiveAdvantage/Profitability/MetricSummary.tsx) | 四图及摘要、年度筛选与匹配、统计和缺失说明 |
| `components/CompanyResearchSections.tsx`、`EnterpriseQuality/index.tsx` | 共享资源，保留企业质量期间状态及收入明细刷新信号 |
| `hooks/useEnterpriseQuality.ts`、`utils/roic-presentation.ts` | 从企业质量上移到公司详情公共层，更新原有调用方及测试 |
| `components/financial/FinancialTrendChart.tsx` | 复用图例、坐标轴和原始值提示，增加可选单系列柱状展示 |
| [财务契约](../packages/shared/src/index.ts)、[详情映射](../apps/api/src/modules/company/company.service.ts)、[范围检查](../apps/api/src/modules/financials/roa-scope.ts) | 年度详情的只读 ROA 范围标记。列表、季度及数据库结构不变。 |
| [范围测试](../apps/api/tests/roa-scope.spec.ts)、[竞争优势测试](../apps/web/tests/competitive-advantage.test.ts)、[财务展示测试](../apps/web/tests/financial-analysis.test.ts)、[资本回报测试](../apps/web/tests/roic-presentation.test.ts) | 来源匹配、年度展示、入口及兼容性 |

## 7. 测试与验收

| 验收项 | 输入与预期 |
|---|---|
| 七项指标 | 从同年事实独立核对 OCF 减现金 CapEx、三项利润率、历史税率及 NOPAT、两端资本、权益与资产平均值。负 CapEx、收入非正、缺少任一余额及异常税率不得形成虚假结果。生产前端不实现复算。 |
| ROA 范围 | 验证 P1 优先、P2 正负及真实零、错期和错申报不拼接、P3 参考标记与混合均值提示、P4 缺失，以及旧缓存兼容性。 |
| ROIC | 用 AAPL、MSFT 验证部分年度，用 GOOGL 验证跨年断线及孤立点，用 KO 验证全空。另用夹具验证中间缺失、无整行、重复期末及 NOT_APPLICABLE，检查图例、原因与其他曲线。 |
| 单位及统计 | API ROIC 0.125 与 ROE 12.5 均展示 12.5%。FCF 美元转换一次。序列 0、−3、6、null 的均值为 1，n/N 为 3/4，最新值为空。全空及仅一项有效分别验证。 |
| 年度匹配 | 打乱接口顺序、同年不同起止日、不同币种、短历史、非自然年、53 周财年、年度与 Q4 同日。十年首期有期初快照时可核准，缺失时不借期末值。 |
| 页面与状态 | 首访任一相关 Tab、频繁切换、旧公司慢响应、页面刷新、更新后的 revision 和质量接口失败。确认无重复读取、无跨公司数据、无额外 AI 任务，三个问题区域不依赖财务请求成功。 |
| 回归 | 企业质量年度及季度图表、商业模式、管理层、估值手动参数、研究报告及既有更新行为不变。竞争优势无年限切换、保存入口或自动投资判断。 |

回归命令为 `npm test`、`npm run typecheck`、`npm run lint`、`npm run build`。使用已有年度缓存核对七项指标、有效样本和期间。浏览器离线验收复用真实缓存响应，模拟请求乱序和更新完成后的 revision 变化，无需执行真实 FULL 或触发付费任务。

## 8. 后续数据质量任务

- **已确定**。ROIC 保留正式展示位置，缺失时按实提示。剩余历史缺口须取得可勾稽的披露后再纳入，不根据四家公司名称决定计算或展示。

## 9. 财务分析（Financial Analysis）技术设计

**状态：已实现。** 依据 PRD-V2 §2、§4、§5.4、§7–9。公司详情第三个一级 Tab 已由财务分析替换 Enterprise Quality。财务分析复用年度财务快照和年度研究，个人判断留给研究报告。本节不改变竞争优势、资本配置、财务公式或估值政策。

### 9.1 数据链路与读取边界

| 现有入口 | V2 使用方式 |
|---|---|
| [公司详情](../apps/api/src/modules/company/company.service.ts) `GET /api/companies/:identifier` | 复用父级 `detail.annual[]`，承载成长性、利润表、财务健康。只扩展年度详情的可选字段，列表、季度和单期摘要不变。 |
| `GET /api/companies/:cik/revenue-breakdown` | 复用现有折叠原表、披露期间、SEC 来源和刷新信号，位于 CAGR 汇总表之后、成长来源之前，见 §9.7。 |
| [年度研究](../apps/api/src/modules/ai-research/annual-research.service.ts) `GET /api/companies/:cik/annual-research` | 同一份最新适用正式 10-K 结果供成长来源和风险分析读取，按业务块状态独立展示。 |

沿用 §4 的公司隔离和年度排序规则。按实际起止日、完整财年身份和币种核对，最近十年按时间升序展示，兼容非自然年、52/53 周财年。短历史只列实际财年，缺指标保留年度位置，缺整期断线。无季度或年限切换。财务分析不额外请求估值质量接口，竞争优势仍使用原有 ROIC 读取路径。

首次进入时按 CIK 与研究区 revision 共享年度读取及在途请求。切 Tab 保留已加载数据和显示模式，切公司释放旧请求并拒绝迟到响应。显式更新完成后使用父级重载的详情，并随新 revision 重读年度研究和收入明细。研究失败不阻断财务图表，财务数据缺失不隐藏有效研究及固定提示。打开、切换、刷新均不触发生成任务。

### 9.2 成长性（Growth）

**现有字段与展示。** 复用 [年度归一化](../apps/api/src/modules/financials/normalize-company-facts.ts) 和 `FinancialPeriod`。金额图同轴展示 `revenue`、`netIncome`，同比图同轴展示 `revenueGrowth`、`netIncomeGrowth`。金额由 USD 格式化为百万美元，同比字段已是百分点。净利润沿用现有净利润序列，不借用 ROA 的合并利润选择规则。EPS 继续服务列表及 PE/PEG。

**后台增长规则。** 复用现有可比性判断及同比结果。新增 CAGR 在完整年度序列上计算，先取基期和中间年度，再执行现有 `annual.slice(-10)`。表格以当前最新完整财年为统一终点，行是 Revenue、Net Income，列是 3Y、5Y、10Y，顶部注明单位 %。不退到更早的有效终点。

| 项目 | 有效条件与返回 |
|---|---|
| YoY | 可比上年同期为正，沿用 `(本期 / 上期 − 1) × 100`。正转负保留真实负增长并提示亏损，正转零为 −100%。零或负基期、由亏转盈标记不适用，缺期或口径未核准显示缺失及原因。 |
| CAGR | `((期末值 / 基期值)^(1/n) − 1) × 100`。逐一检查 4、6、11 个完整财年均连续、唯一、可比、有限且为正。任一年度非正则不适用，不取绝对值。中途断档、重述冲突或缺少基期返回缺失。 |
| 口径变化 | 按报告日和财年链判断相邻关系，不按数组距离推算。沿用相同指标、范围和货币要求。跨营收标签继续要求至少两个可比重叠期一致且无冲突，不能直接拼接新旧收入确认口径。 |

现有 `revenueCagr3y/5y` 的端点计算不能单独证明中间年度可比。复用后台幂运算与现有结果前核对完整窗口，V2 输出经检查的六个值。保持 V1 原字段及 EPS、FCF、估值增长假设不变。前端不复算 CAGR，也不从已舍入同比反推第十一年。

**成长来源。** 读取 `record.blocks.performance.data` 中 10-K Item 7 的经营回顾，分别组织收入变化与利润变化。销量、价格、产品组合、新产品及市场、份额、收购剥离、汇率和成本费用仅按实际披露展示。只有原文量化的贡献才列金额或比例及对应期间。保留事实、计划和预期的区别，不能把业务增长额直接解释为某个因素的贡献。

现有条目为文本，未必有归因字段。已有明确归属时分组，复合或未分项披露的原因保留原意，无法确认的分解明确注明，不按关键词猜测、重复归因或强制凑数。若现有摘要不足，后续仅在既有年度显式更新路径处理，浏览时不补生成。成长性内部不再单列成长质量问题。

### 9.3 收益性（Profitability）

**标准化。** 在现有年度归一化中复用 CompanyFacts 及利润表取数。按公司、完整起止日、币种、合并范围、申报版本匹配，优先同一 accession 的同口径事实。不同版本未勾稽、分部与合并混用、重复或冲突未解时，相关新增字段留空。金额保留原始值和来源，统一为正数表示费用支出，明确披露的冲回保留反向影响，不机械取绝对值。

| 行项目 | 年度字段或新增键 | 选择与计算 |
|---|---|---|
| Revenue | `revenue` | 复用核准营收，作为本列分母。 |
| Cost of Revenue | `costOfRevenue` | 复用毛利润取数中的 `CostOfRevenue`、`CostOfGoodsAndServicesSold` 等适用合计，替代标签不相加。 |
| Gross Profit | `grossProfit` | 复用已披露毛利润或现有同范围收入减销售成本结果。 |
| SG&A | `sga` | 优先 `SellingGeneralAndAdministrativeExpense`。合计缺失且分项完整、互斥时才相加 `SellingAndMarketingExpense` 和 `GeneralAndAdministrativeExpense`。 |
| R&D | `researchAndDevelopment` | 采用单列 `ResearchAndDevelopmentExpense`。未单列、已包含于其他费用且无法分离时留空并说明，不当作零或再次扣减。 |
| Other Operating Expenses | `otherOperatingExpenses` | 优先核对 `OtherCostAndExpenseOperating` 等披露的适用范围。其他收益净额、重组分项、营业费用总额均不能直接代替该行。 |
| Operating Income | `operatingIncome` | 沿用经营利润，作为费用勾稽终点，不用推导结果覆盖。 |
| Net Income | `netIncome` | 与成长性使用同一年度净利润。 |

新增费用合计缺失时，仅允许完整、同范围且互斥的分项汇总。其他营业费用仅在确认营业利润桥接中没有未分离的其他收益、重复费用或未知调整，且原披露能解释剩余项目时，才可使用 `Gross Profit − SG&A − R&D − Operating Income`。该式要求各项可独立取值。缺研发数据不能省略该项，差额恰为零也不能证明已披露为零。保留推导输入、依据及异常原因，不为使表格平衡反推未知费用。

**展示。** 仅一张表，按上表顺序排列，实际财年为列，强调毛利润、营业利润、净利润。仅提供金额与百分比模式，默认百分比。金额顶部注明百万美元，百分比顶部注明营业收入为 100%、单位 %，单元格只显示数字。后台按同年 `金额 / Revenue × 100` 返回百分点，营收非正或缺失时该列百分比不可用，金额仍可读。保留真实零、负利润和费用冲回，缺失显示 `—`。无附加图表或编辑器。

### 9.4 财务健康（Financial Health）

复用 [六项指标卡片](../apps/web/src/pages/CompanyDetail/FinancialAnalysis/FinancialHealth/index.tsx) 及最新完整财年来源说明。最新年度缺项不以历史值替代。

| 指标 | 保留口径 |
|---|---|
| `cashAndShortTermSecurities` | 现金及现金等价物加已核准且无重叠的流动有价证券，缺任一组成或勾稽不足则缺失。 |
| `totalDebt` | 已核准的流动及非流动有息债务，排除明确融资租赁，不能替换为 `financingDebt`。 |
| `netDebt` | `totalDebt − cash`，Tooltip 明示仅扣现金及现金等价物，不扣证券或长期投资。 |
| `currentRatio`、`debtToEquity`、`interestCoverage` | 分别沿用流动资产 / 流动负债、总债务 / 股东权益、营业利润 / 核准利息费用。沿用既有分母适用性及来源校验，不用净利息、现金付息或 TTM 替代年度费用。 |

**两张图。** 现金储备与有息债务图改用核准现金证券合计、总债务两条金额线。财务比率图移除全部对比，默认 Current Ratio，仅切换 Current Ratio、Debt / Equity、Interest Coverage，单位为倍。沿用年度断线规则。

**嵌套来源兼容。** [healthRatios](../apps/api/src/modules/financials/health-ratios.ts) 在读取时重新校验净债务。当前仅识别直接 `items`，部分 `sources.totalDebt` 为 `calculated` 且证据在 `inputs[].items`。在原校验处兼容已知计算来源结构，要求所有必要分支非空、无冲突且逐项匹配期末、USD、快照 accession 和 filed。保留原政策版本、缺债状态、现金来源和有限值检查。不得扁平化后丢弃失败分支、重复加总或直接信任已存净额。仅修复读取，不重写财务记录，不扩展融资债务核准或修改 DCF、ROIC。

### 9.5 风险分析（Risk Analysis）与年度研究复用

- 从 [管理层风险组件](../apps/web/src/pages/CompanyDetail/Management/Risks/index.tsx) 复用年度读取和 SEC 链接。仅显示最新适用 10-K Item 1A 的 `record.blocks.risks.data.groups[].findings`，保持披露顺序，合并完全重复文本，保留具体对象、条件和可能影响。统一文本列表，不显示分类卡片或季度更新。
- 两个 AI 区域均核对 CIK、报告期、申报标识和来源，展示实际财年及 SEC 原文入口。年度基准未确认或与最新申报冲突时明确提示，不将旧摘要冒充新年度。整体 PARTIAL 时仍展示各自有效块。区分加载中、未生成、读取或生成失败、有效但无可展示条目，不据此断言不存在风险。
- [现有组合 Hook](../apps/web/src/pages/CompanyDetail/Management/hooks/useFilingResearch.ts) 同时读取三类申报。单资源读取与在途复用已移至详情层 hooks/useAnnualResearch.ts 和 hooks/read-request.ts，财务分析只调用 [fetchAnnualResearch](../apps/web/src/services/api.ts)。保留既有年度缓存读取、有效修订与局部失败保护，不为页面重排修改历史生成身份。

**个人思考。** `FinancialAnalysis/index.tsx` 在风险分析之后挂载 `PersonalReflection.tsx`。按 PRD-V2 §4.5 使用单一 Card、纵向 Space 和有序列表，依次展示成长性、收益性、财务健康、风险分析各四个问题。无嵌套卡片、编辑状态或数据请求，年度研究缺失时仍展示。风险分析内部不再单列研究方向。

### 9.6 契约、存储及旧缓存

优先复用 [年度记录](../apps/api/prisma/schema.prisma) 的 `sources` JSON 和 [FinancialPeriod](../packages/shared/src/index.ts) 的年度可选扩展方式。新增 `annualAnalysis?`，仅由详情年度映射返回，不加入全局必填财务指标集合，不增加表、独立接口或缓存。

| 层级 | 实现内容 |
|---|---|
| `sources.annualAnalysis` | 按版本保存新增费用的标准化金额、直接披露或组合依据及增长窗口结果。沿用来源事实的 concept、单位、期间、accession、filed 等信息。CAGR 记录基期、终期、窗口检查及失败原因，无需复制整份历史财报。 |
| `annualAnalysis.growth` | 按 `revenue / netIncome` 和 `3y / 5y / 10y` 返回可空百分点、基期及原因。已有同比数值仍取原字段，补充必要的不可比或不适用说明。 |
| `annualAnalysis.incomeStatement` | 八行共用稳定键。四项已有金额直接引用年度字段，四项新金额来自标准化费用。返回各行可空营收占比和精简来源说明，不重复存储显示值。 |

旧快照无扩展键时，已有年度金额、同比和健康指标继续可读。能由缓存完整核验的窗口及已有行占比通过同一后台函数生成，缺十一年基期或费用证据则保持缺失。正常显式财务更新时写入新结果，读取不补采、不写库、不触发批量重建。收入明细和 AI 结果沿用各自原有存储及版本，不混入年度财务 JSON。

### 9.7 迁移边界及预计文件

1. 新模块通过组件测试后已原位切换。保留旧组件及回归测试，不再挂载旧入口。收入明细按 PRD-V2 §4.1 保留一个默认折叠原表，置于成长来源之前，不补齐十年、不提前删除。
2. 资本回报率、FCF 和 FCF Margin 继续由竞争优势展示。营业利润率由百分比利润表承接。保留 EPS、OCF、CapEx、现金转化率、季度数据、质量接口与其他调用方。旧组件仅在调用方迁移、回归通过后移除。
3. 年度经营回顾、风险读取迁移完成后，按管理层改造进度协调旧视图下线，保留资本配置。检查 [增量任务规划](../apps/api/src/modules/ai-research/incremental-research.service.ts) 中年报、季报、重大事项任务及其他调用方。仅在对应视图下线且确认无剩余业务依赖后，从 FULL 的新增付费任务范围排除专属任务。不能仅隐藏前端，也不能提前停用仍在使用的读取或生成。保留年度统一研究、财务所需 10-Q、原文、证据、历史摘要、任务和 Usage。管理层其他功能和个人报告结构不在本节实现。

| 实现范围 | 文件及职责 |
|---|---|
| 后台，修改 | `apps/api/src/modules/financials/normalize-company-facts.ts` 归一化及截取前计算，`financials/health-ratios.ts` 嵌套来源校验，`company/company.service.ts` 年度映射。在 financials 内新增 `annual-analysis.ts` 封装可测试的窗口与费用规则。 |
| 共享契约，修改 | `packages/shared/src/index.ts` 新增年度可选结构。沿用现有数据库、CompanyFacts 获取及年度写入路径。 |
| 前端，新增 | 在 `apps/web/src/pages/CompanyDetail/FinancialAnalysis/` 下建立 `index.tsx`，按 `Growth`、`Profitability`、`FinancialHealth`、`RiskAnalysis` 组织入口。 |
| 前端，迁移与复用 | `components/CompanyResearchSections.tsx`、`FinancialAnalysis/Growth/components/RevenueBreakdown.tsx`、`FinancialAnalysis/FinancialHealth/`、`components/financial/Metrics.tsx`、`Management/hooks/useFilingResearch.ts`、`Management/Risks/index.tsx`。复用 `components/financial/FinancialTrendChart.tsx` 和竞争优势年度断线逻辑，公共代码不得反向依赖旧入口。 |
| 验收与联动 | 在 `apps/api/tests/` 和 `apps/web/tests/` 补充对应测试。旧视图正式下线时才按依赖核查结果调整任务选择及测试，不改模型调用或财务更新链路。 |

### 9.8 已知数据缺口

下表为本次只读调研基线，AAPL、MSFT 为 FY2017–2026，GOOGL、KO 为 FY2016–2025。数量是年度详情可用年数，费用另按本地 CompanyFacts 候选核对，不作为程序条件或强制覆盖目标。

| 指标（最多 10 年） | AAPL | GOOGL | MSFT | KO |
|---|---:|---:|---:|---:|
| 营收、毛利润、营业利润、净利润、净利润同比、流动比率（各项） | 10 | 10 | 10 | 10 |
| 营收同比 | 10 | 10 | 10 | 9 |
| 现金及流动证券合计 | 0 | 9 | 9 | 6 |
| 总债务、债务权益比（各项） | 4 | 3 | 4 | 5 |
| 净债务 | 4 | 3 | 4 | 0 |
| 利息保障倍数 | 0 | 1 | 1 | 1 |

- 历史基期有收入标签切换或重述差异，特别是 MSFT FY2016 和 KO FY2015。已有金额不足以证明 10Y CAGR 可比。
- 四家销售成本及 SG&A 合计或分项均有十年候选。KO 未找到独立 R&D 标准事实。另三家仅用毛利减 SG&A 和研发与营业利润勾稽，分别有 AAPL 10 年、GOOGL 7 年、MSFT 9 年相符，不能直接将未解释差额归入其他费用。
- KO FY2019–2023 有已存净债务但嵌套证据未通过读取检查。AAPL 缺流动证券合计核准，历史短债及租赁范围存在缺口，利息保障倍数受估值缓存同期间利息费用覆盖限制。仅处理 §9.4 的兼容问题。
- 调研时仅 GOOGL 有有效统一年度研究（FY2025 经营表现 16 条、风险 39 条）。其余样本用于检验未生成状态，不因缺摘要自动调用 AI。

### 9.9 实施顺序与验收

| 顺序 | 实施与验证 |
|---|---|
| 1. 年度增长 | 核对四家公司最新财年及第十一年基期。测试 4/6/11 期、少一期、断档、53 周、跨标签重述、零基期、转亏、扭亏及中间亏损。确认仅展示十年且百分比不重复乘 100。 |
| 2. 费用与契约 | 同申报合计优先、完整分项相加、合计与分项共存、重复研发、冲回、未披露、跨申报冲突、无法解释差额、收入非正及旧 JSON 均有测试。核对源金额与推导来源。 |
| 3. 成长与收益页面 | 验证两图、CAGR 表、单份折叠收入原表、固定提示、八行两模式、单位与断线。检查无历史区间切换、重复图表或记录入口。 |
| 4. 财务健康 | 对照 KO 五年嵌套证据和直接披露样本，混合申报、空分支、日期或单位不符必须拒绝。核对六卡、两条金额线及三个单选比率，回归 DCF、ROIC。 |
| 5. 年度研究 | 用已有缓存及离线夹具验证有效、局部失败、未生成、旧年报、空条目、跨公司慢响应及更新后失效。两区共享读取，来源可追溯，无季度风险或新增付费请求。 |
| 6. 切换与回归 | 新模块验收后替换入口。核对六个一级 Tab 顺序、商业模式默认、收入明细不重复、竞争优势、资本配置、PE/PEG、DCF 手动参数及用户报告。用 Mock 检查 FULL 只计划有实际依赖的研究，不重生成有效缓存。 |

### 9.10 实施及离线验证结果

四家样本仅使用本地 CompanyFacts 快照。核对 CIK、实际财年、申报来源和已有利润表金额后，事务内仅为 40 条年度记录补充 `sources.annualAnalysis`，未改变原有金额或数据库结构。新采集数据在归一化时自动产生同一结构。以下 CAGR 单位为 %，依次为 3Y / 5Y / 10Y，费用覆盖按有效年度计。

| 样本 | 营收 CAGR | 净利润 CAGR | 销售成本 / SG&A / R&D / 其他营业费用 | 净债务 |
|---|---|---|---|---|
| AAPL | 7.70 / 5.53 / 8.30 | 10.87 / 6.90 / 11.21 | 10 / 10 / 10 / 0 | 4 |
| GOOGL | 12.51 / 17.15 / 18.31 | 30.14 / 26.83 / 23.24 | 10 / 10 / 7 / 0 | 3 |
| MSFT | 16.12 / 14.57 / 13.79 | 22.72 / 16.90 / 20.61 | 10 / 10 / 9 / 0 | 4 |
| KO | 3.69 / 7.75 / — | 11.16 / 11.09 / 5.95 | 10 / 10 / 0 / 6 | 5 |

- 收入、毛利润、营业利润、净利润均为 10 年。KO FY2015 缺可用标准营收基期。GOOGL FY2017–2019、MSFT FY2017 的研发费用有候选，但独立费用范围勾稽不足。KO 缺单列研发费用。表中 0 表示可用年数为零，金额仍缺失。其他费用推导要求营业费用合计与单列其他费用共同印证。
- §9.4 仅改变读取校验，KO FY2019–2023 净债务恢复。其余健康指标维持 §9.8 基线。
- 年度经营表现和年度风险已迁移。经营表现沿用原有事实、计划和预期条目，收入及利润驱动分别给出阅读提示，未结构化的复合披露保持原文含义。原管理层经营分析、风险及重大事项视图已退出导航。年度读取由财务分析按需订阅，历史记录保留。自动任务范围见 §10.6。
- 按 §7 执行自动化回归。浏览器用本地详情、收入明细和年度研究响应验证交互，更新使用模拟状态，不触发真实 FULL。

## 10. 管理层（Management）技术设计

**状态：已实施。** 对应 [PRD-V2 §5](PRD-V2.md#5-management--管理层)。保持公司详情一级导航不变。复用现有 Management 二级 Tabs 和挂载行为，首次进入按下表第一项打开。

| 顺序 | 二级 Tab | 数据与职责 |
|---|---|---|
| 1 | 薪酬与利益一致性 | 同一份年度 DEF 14A 的薪酬汇总表、管理层实益持股表及 PRD-V2 §5.1 三个固定问题 |
| 2 | 资本配置 | 原样挂载 V1 的 CapitalAllocationContent，保留财务与年度研究输入 |
| 3 | 诚信与公司治理 | PRD-V2 §5.3 四组固定问题及 10-K、DEF 14A 原文入口 |

### 10.1 正式代理声明选择及身份校验

复用 [SecFilingsService](../apps/api/src/modules/sec/sec-filings.service.ts) 的 Submissions、SEC 限流客户端、同文件在途请求合并和原文存储。[申报身份规则](../apps/api/src/modules/sec/filing-identity.ts) 支持代理声明日期特例。[候选选择](../apps/api/src/modules/proxy-statement/proxy.service.ts) 和 [正文校验](../apps/api/src/modules/sec/proxy-identity.ts) 独立于 10-K、10-Q、8-K 研究发现，共享文件获取能力，不把 DEF 14A 纳入 AI 研究类型或年报后的季度窗口。

1. 仅在单公司 FULL 中读取当次已刷新的 Submissions。精确匹配正式 `DEF 14A`，按 filingDate 倒序，按 accession 去重。排除初步、补充和修订材料，不把不同申报拼接成一份文件。
2. 在正文开头的会议通知中确认年度大会表述，仅明确识别为特别会议时跳过。仅检查 recent 清单，不为代理声明拉取历史分页。清单不足、同日候选无法区分或更晚文件读取失败时，标记无法确认最新文件。不能因新文件缺一张表就回退旧年度。
3. 核对 Submissions 所属 CIK、accession、主文件名、官方 Archives 路径及正文中的申报人和文件类型。允许代理提交方的 accession 前缀不同于公司 CIK。正文身份冲突时禁止发布。文件来源 URL 由可信元数据构造，不接受客户端传入的下载地址。
4. `filingDate` 是申报日。DEF 14A 的 `reportDate` 可以为空或晚于申报日，只有会议通知明确支持时才展示为股东大会日。薪酬年度取表内年度，持股时点取对应引言的 as of 日期，无法确认时提示查阅原文，例外日期保留在原说明中。不得用申报日、会议日或 10-K 期末替代。其他表单原有日期及正文校验保持不变。

### 10.2 两张表的确定性识别

借用 [收入明细解析器](../apps/api/src/modules/revenue/parser/table-core.cjs) 的 Cheerio 遍历、表格位置和原始顺序记录方式。其收入概念、维度、金额换算和同比逻辑不适用于代理声明。[表格解析器](../apps/api/src/modules/proxy-statement/parser.ts) 只读 HTML，不使用 AI 或固定表号。

| 目标 | 正向证据 | 排除或保留规则 |
|---|---|---|
| Summary Compensation Table | 标题或邻近引言，姓名与主要职位、年度、多种薪酬组成、总额等组合表头，正文存在高管和年度数据行 | 排除目录引用、董事薪酬、股权授予明细、薪酬与绩效对比表。允许列名差异和各人年度数不同 |
| Beneficial Ownership | 持股章节及披露时点，姓名、实益持股份额或比例，董事、高管、管理层分组或合计行等对象证据 | 仅含外部主要股东的表不作为管理层表。同表保留机构、个人、分组及合计全部行，分表只取管理层对应表。保留各类股份、投票权、潜在股份和说明列 |

- 仅对匹配副本规范化空白、零宽字符及拆行标题。结合章节锚点、相邻说明、多层表头和数据行交叉确认。不得仅凭单个英文标题、固定列数、表格大小或出现顺序选表。
- 分别判定两张表。多个候选均合理且无法唯一定位时，该表返回无法识别。当前不自动拼接分页续表，含嵌套表的候选拒绝展示。缺少表格不能推断未持股或没有薪酬。
- 保留行列次序、原始标签、数值字符串、币种及单位、换行、上标和分组。使用占位网格校验 `rowspan`、`colspan`，跨格只保留一个起始单元格。处理仅属当前表的行和单元格，避免嵌套布局重复取值。仅在确认无语义且不破坏跨度时忽略排版空行。
- 按相邻内容块、连续编号、星号及章节边界收集附注，保留可识别的薪酬假设小表和字母注释。无附注或上标数字无法对应时提示核对原文，不自动补写。保留星号、破折号、零、括号、`<1%`、`N/A`。解析与存储阶段不重算持股比例、薪酬总额或换算单位。

### 10.3 只读接口与结构化契约

新增 `GET /api/companies/:cik/proxy-statement`。要求 10 位 CIK，响应见 [共享契约](../packages/shared/src/proxy-statement.ts)。已知公司未采集时返回可展示的缓存状态，未知公司沿用现有错误约定。GET 不联网补采、不解析原文、不写缓存、不创建任务。

| 响应字段 | 类型与含义 |
|---|---|
| `cik / status / checkedAt / reason` | 公司、整体状态、最近检查时间及原因。日期时间沿用现有 ISO 格式，未知值为 null |
| `annualUrl` | 当前申报清单的正式 10-K 链接，缺失时尝试已有年度发现缓存 |
| `filing` | 可空。包含 formType、accessionNumber、primaryDocument、sourceUrl、filingDate、reportDate、meetingDate。已定位申报但解析失败时仍可提供可信原文入口 |
| `sourceHash / parserVersion` | 有效文件的原文哈希（未取得为 null）和当前解析版本 proxy-v2 |
| `compensation / ownership` | 分别返回 `{ status, reason, table }`。仅有效表携带内容，另一张表的失败不影响读取 |
| `table` | 表格类别、披露引言、实际年度列表或持股时点、原表索引（从 0 开始），单位随引言及表头保留、按原序排列的 rows、notes 及必要警告 |
| `rows[][]` | 起始列、表头或数据格、rowSpan、colSpan、有序文本片段。片段仅允许文本、换行和上标等有限类型 |
| `notes[]` | label、text、sourceBlock（正文块索引）和可选的补充表 rows，按原顺序折叠展示 |

**状态约定。** 整体未采集为 `NOT_FETCHED`，确认无适用文件为 `NOT_APPLICABLE`，未确认最新身份或版本失效为 `STALE`。两表有效为 `READY`，仅一表有效为 `PARTIAL`。单表分别使用 `READY / MISSING / UNRECOGNIZED / NOT_APPLICABLE / FAILED`，区分已核对未找到、候选不明、明确不适用及技术错误。两表均无结果时保留各自原因，技术失败标为 `FAILED`，其他情况标为 `UNAVAILABLE`。不把未执行的解析记为未披露。

### 10.4 FULL 更新及文件缓存

| 步骤 | 处理 |
|---|---|
| 发现 | 接入 [公司更新编排](../apps/api/src/modules/ai-research/company-update.service.ts) 的显式 FULL。复用当次 Submissions 和公司任务租约，不依赖年度 AI 是否成功，不新增定时任务 |
| 获取 | 复用现有按 CIK、accession、primaryDocument 隔离的文件目录及 `<hash>.html.gz`。命中时核对申报身份和原文哈希，未命中才获取必要主文件。缓存损坏不可直接使用 |
| 解析 | 结构化 JSON 与原文同目录，以原文 hash 和 parserVersion 区分，内容记录完整申报身份。相同输入及版本复用既有结果，解析器升级仅重读已缓存 HTML。部分成功时保留有效表，不因切 Tab 重试 |
| 发布 | 沿用原子写入，先写对应版本结果，再更新公司级最新检查索引。发布前通过原任务租约核对归属。公司目录下的 proxy-statement.json 只指向本次检查结果。读取时复核公司、申报、hash 和版本，防止跨公司或过期响应覆盖 |
| 失败 | 新文件获取或解析失败时保留旧文件及结果，单独记录本次目标、状态和原因。旧表不填入新申报。通过现有更新状态反映局部失败，不阻断财务、收入明细和年度研究，后续显式更新可重试技术失败 |

首版使用现有文件存储和更新状态，不新增数据库表或迁移。结构化文件不写入收入明细、年度财务记录或 AI 摘要。解析版本变化不得改写旧结果的生成身份。

### 10.5 前端组合与安全渲染

- `Management/index.tsx` 按 §10 顺序组合三个 Tab。薪酬和治理共用一次代理声明读取，按 CIK、revision 隔离，复用 [请求合并与释放机制](../apps/web/src/pages/CompanyDetail/hooks/read-request.ts)。显式更新后重读，切换公司取消旧订阅并拒绝迟到响应。
- `CompensationAlignment/index.tsx` 依次展示高管薪酬、实益持股及固定问题。两个表分别展示实际期间、申报日期、单位、SEC 原文、脚注及状态。复用 [收入明细](../apps/web/src/pages/CompanyDetail/FinancialAnalysis/Growth/components/RevenueBreakdown.tsx) 的动态展示思路和横向滚动方式，使用专属 `ProxyDisclosureTable` 按原表行列渲染，保留多层表头及跨度，不增加图表、占比和评分。
- 后端仅输出白名单结构化文本。前端用 React 文本节点及语义化 `table / th / td / sup` 与文本换行 渲染，限制跨度为表格范围内的有效整数。禁止注入原始 HTML、脚本、样式、事件属性或外部资源。附注在表下展开，原文链接复用 [SecLink](../apps/web/src/pages/CompanyDetail/components/FilingResearch.tsx) 的 SEC 官方路径限制。
- `CapitalAllocationContent.tsx` 原样接收详情年度记录、management 摘要及更新状态。保留总览环形图、覆盖不足横条、桑基图、股息分红、股票回购、再投资、企业收购、债务融资及来源说明。继续复用 `detail.annual[].capitalAllocation` 和 `GET /api/companies/:cik/ai/management`，不改图表、公式、数据来源或年度口径。
- `IntegrityGovernance/index.tsx` 按 [个人思考组件](../apps/web/src/pages/CompanyDetail/FinancialAnalysis/PersonalReflection.tsx) 的单列样式，照录 PRD-V2 §5.3 的诚信与透明度、承诺与执行、利益冲突、公司治理四组问题。复用已核对的 10-K 来源和本次 DEF 14A 来源，缺失时分别提示。无新增采集、AI、评分、编辑或存储。

#### 10.5.1 代理声明表格展示

[展示规则](../apps/web/src/pages/CompanyDetail/Management/CompensationAlignment/components/proxy-presentation.ts) 和 [动态表格](../apps/web/src/pages/CompanyDetail/Management/CompensationAlignment/components/ProxyDisclosureTable.tsx) 只读取共享契约，不改变原始 JSON、解析版本、API 或缓存。

| 项目 | 前端处理 |
|---|---|
| 表头 | 在匹配副本中去除脚注、金额单位及多余空白，按词典精确匹配。仅当相邻表头的起始列与列跨度相同且完整短语可识别时，合读拆行标题。中文优先，悬停查看英文原文。保留表头单位、注号、股份类别和多层分组，未知标题显示原文 |
| 行列 | 仅跳过没有内容且不参与跨行合并的排版行。空格子压缩留白，不删除原列或改变跨格坐标。姓名与职务按原换行及明确职务前缀分行，其他情况保留原文。文本左对齐，数值右对齐，宽表在容器内横向滚动 |
| 金额 | 仅薪酬主表内明确标注 `(USD)` 或 `(US$)` 的已知单列金额，在没有缩放或单位冲突、整列有效值均为安全非负整数且不含混合标记时显示百万美元，保留 2–6 位小数，悬停可见原数。单独的 `$`、不明单位、拆分金额列、股数、比例、投票权及附注小表均保持原值 |
| 附注 | 原表附注默认折叠，展开后按缓存顺序展示说明文字和相关小表。各年度、人员、上标及独立注号均保留，无年份筛选 |

### 10.6 旧视图及 AI 依赖迁移

| 现有依赖 | 切换时的处理 |
|---|---|
| 年度经营表现及年度风险 | 已由财务分析读取。保留 `useAnnualResearch`、有效年度缓存、业务块状态及来源。治理的 10-K 链接可复用年度来源，不要求先生成 AI |
| 经营分析、年度展望、季度分析及展望、季度风险、重大事项 | 移除管理层独立入口和对应订阅。仅在无引用后移除专属展示代码，保留共享组件。年度统一输出中的 Outlook 可继续保留，避免重生成 |
| Annual Research | 继续服务商业模式、资本配置、成长来源及年度风险。保留已有读取适配、生成身份及防重复付费规则 |
| Quarterly Research、Material Events | 管理层不再挂载 useFilingResearch。FULL 和 INITIAL 共用增量规划器，只计划 annualResearch，执行器拒绝其他类型。仍保留历史读取和显式后台接口 |
| 历史与财务依赖 | 保留历史任务、原始响应、Usage、Evidence、申报及解析缓存和后台读取能力。既有在途任务沿用租约与失败保护，不重复提交。不从 SEC 发现层全局过滤 10-Q 或 8-K，不影响季度财务、TTM、债务、折旧及估值输入 |

### 10.7 实现文件及职责

代理声明由现有公司更新模块注册，独立于 AI 模型和任务生成。

| 顺序 | 文件范围 | 工作 |
|---|---|---|
| 1 | `apps/api/src/modules/sec/{filing-identity,proxy-identity,sec-filings.service}.ts` | 文件身份、专用日期规则、原文获取及复用 |
| 2 | `apps/api/src/modules/proxy-statement/`、`packages/shared/src/` | 新增选择器、表格解析、缓存服务、Controller、模块注册及共享响应类型 |
| 3 | `apps/api/src/modules/ai-research/company-update.service.ts` | FULL 确定性更新及失败隔离，兼容旧进度记录 |
| 4 | `apps/web/src/services/api.ts`、`pages/CompanyDetail/Management/` | 新增读取、CompensationAlignment、其 components/ProxyDisclosureTable 和 IntegrityGovernance，保留原资本配置组合 |
| 5 | `CompanyDetail/components/CompanyResearchSections.tsx`、`Management/index.tsx`、`Management/hooks/useFilingResearch.ts`、[增量任务规划](../apps/api/src/modules/ai-research/incremental-research.service.ts) | 验证新视图后切换入口，按 §10.6 同步收缩订阅及自动任务 |
| 6 | `apps/api/tests/`、`apps/web/tests/` | 固化解析、缓存、组件及 FULL 回归用例，保留历史研究兼容性测试 |

### 10.8 真实样本与验收

下表是调研时已定位的正式文件，用作固定回归样本，不代表运行时永远选用这些申报。日期分别为申报日和表内披露时点，不能写入生产匹配条件。

| SEC 样本 | 申报日 | 薪酬年度 | 持股时点 | 核对重点 |
|---|---|---|---|---|
| [AAPL](https://www.sec.gov/Archives/edgar/data/320193/000130817926000008/aapl014016-def14a.htm) | 2026-01-08 | 2023–2025 | 2026-01-02 | 姓名跨年、单年任职、上标及星号，机构与管理层同表 |
| [GOOGL](https://www.sec.gov/Archives/edgar/data/1652044/000130817926000342/goog-20260424.htm) | 2026-04-24 | 2023–2025 | 2026-04-06 | 跨行跨列、独立注号、A/B 类股份与投票权，保留外部持有人分组 |
| [MSFT](https://www.sec.gov/Archives/edgar/data/789019/000119312526427849/d61756ddef14a.htm) | 2026-10-21 | 2024–2026 | 2026-09-30 | 非自然财年、额外股份及股票单位、N/A，排除独立机构表 |
| [KO](https://www.sec.gov/Archives/edgar/data/21344/000110465926028215/ko-20260429xdef14a.htm) | 2026-03-16 | 2023–2025 | 2026-03-02 | 多行拆分表头、独立美元符号、养老金列、长说明，排除独立机构表 |

**原始解析验证**。使用上述四份 SEC 原文及本地申报清单，八张主表均为 READY。对照原文、缓存及 React 静态渲染，逐格检查 2,425 个单元格的文本（忽略排版空白和零宽字符）、行列跨度和顺序。下表按薪酬 / 持股列示，包含原表排版行。

| 样本 | 行数 | 单元格 | 带标记附注 |
|---|---|---|---|
| AAPL | 15 / 17 | 202 / 68 | 9 / 18 |
| GOOGL | 17 / 22 | 263 / 227 | 12 / 8 |
| MSFT | 17 / 41 | 393 / 452 | 7 / 14 |
| KO | 26 / 22 | 666 / 154 | 4 / 2 |

MSFT 薪酬附注另含三张说明表。解析器升级后从同一份压缩原文重新解析，再次更新命中结构化缓存。表格与附注识别依赖可读的 HTML、表头和邻近上下文，不能保证跨页叙述或非标准注号全部收录。未覆盖、身份不明确或披露形式特殊时应核对 SEC 原文。FULL 编排通过模拟验证，不发起付费生成。

**中文展示验证**。复用四家公司 proxy-v2 缓存，逐格核对八张主表及三张 MSFT 附注小表。样本金额表头仅标注 `($)`，保留原始金额。重点覆盖 GOOGL 的多类别股份与投票权、MSFT 的股票单位、AAPL 的独立注号、KO 的拆行表头和独立货币符号。另用 [展示测试](../apps/web/tests/proxy-presentation.test.ts) 验证明确美元列的换算和不明确列的回退。

**回归验收范围**

1. **文件选择**。四份样本均验证会议日晚于申报日。另测空 reportDate、更新的特别会议、修订材料、候选冲突、错误 CIK 及截断清单。回归原有 10-K、10-Q、8-K 日期限制。
2. **八张原表**。逐份对照原 HTML 的标题、披露范围、人员与合计行顺序、金额字符串、单位、跨格、脚注及表前说明。测试拆行、同表与分表、错误候选、附注缺损和单表失败。不能只以找到两张表作为通过依据。
3. **安全与状态**。用恶意 HTML、事件属性、伪造链接及无效跨度验证安全渲染。检查各表独立状态、原文入口、窄屏滚动、切公司迟到响应、切 Tab 不重复请求、旧缓存不冒充新申报。
4. **更新与费用**。离线模拟首次 FULL、重复 FULL、新 accession、同文件 hash 变化、仅解析版本变化、并发和失败恢复。命中有效缓存时下载和解析均为零。普通 GET 不写入、不访问 SEC 或模型。旧视图下线后核对新增任务清单及实际模型调用，保留必要年度研究，不新增季度及重大事项自动付费任务。
5. **产品回归**。验证三个二级 Tab 顺序和默认项、固定问题单列展示、资本配置六部分及既有金额和勾稽、财务分析年度研究、季度财务、TTM 和估值读取。按 §7 运行自动化测试、类型检查、Lint 和构建，使用离线夹具及 Mock，不依赖付费 AI。

## 11. 研究报告（Research Report）

对应 [PRD-V2 §6](PRD-V2.md#6-research-report--研究报告)。沿用公司详情最后一个 Tab、[共享契约](../packages/shared/src/research-reports.ts) 和 [报告服务](../apps/api/src/modules/research-reports/research-reports.service.ts)。

| 层次 | 设计 |
|---|---|
| 存储 | [ResearchReport](../apps/api/prisma/schema.prisma) 仍按 companyId 唯一。加法迁移增加 businessModel、competitiveAdvantage、financialAnalysis、management、valuation 五个 TEXT 列（默认空串）及各自的可空 UpdatedAt 时间列。原 content 只读保留，既有 id、归属及时间不回填或重置 |
| 读取 | GET `/api/companies/:cik/research-report` 按本地 CIK 解析 companyId，返回完整报告与 ISO 时间。尚未创建返回 report 为 null。旧正文如有内容，可折叠查看原文，不参与新章节写入 |
| 保存 | 同路径 PUT 仅接受 `{ section, content }`，校验章节白名单和字符串。Prisma 按 companyId Upsert，仅写目标列和对应修改时间，空串也保存。同一部分多窗口以最后写入为准，不读改写整份报告 |
| 交互 | [报告页](../apps/web/src/pages/CompanyDetail/ResearchReport/index.tsx) 按 CIK 隔离，一次读取后挂载五张独立卡片。各自持有已保存值、草稿、错误及请求锁。仅合并本次保存的章节，取消恢复原文，失败保留输入。切公司撤销未完成请求并拒绝迟到响应。纯文本安全渲染，保留空白及换行 |
| 更新边界 | 不依赖财务 revision、估值参数或 AI。切 Tab 保持挂载，刷新重新读取已保存内容。FULL 不写报告 |

验收使用隔离 PostgreSQL schema、HTTP 和前端测试，覆盖旧数据、并发首次保存、分区更新与清空、取消、失败、跨公司隔离、刷新恢复及财务更新互不覆盖。

## 12. 估值（Valuation）技术设计

**状态：第一模块 1A–1D 已验收，1E 已实现待验收（§12.15.1–6）。原第一阶段、2A 及 2B 三种增长模型已实现，模型三待验收。第三阶段参考数据已验收。4A 股权资本成本已验收，4B 债务资本成本已验收，4C 已验收，4D 已验收，第五阶段已验收，6A、6B 已验收，6C 已实现待验收。** 对应 [PRD-V2](PRD-V2.md) §7、§9.2 和 §10.1。已实现范围以 §12.15、§12.16、§12.5.1–9、§12.6、§12.7.2–5、§12.8 和 §12.9.1–5 为准，其余为设计方案。对象为一般非金融持续经营企业，美元名义现金流，FCFF 与 WACC 匹配。六个一级 Tab 的顺序不变。

### 12.1 重构边界与依赖

重建估值页面、参数、模型、计算流程及保存机制。V1 的五年 FCFF 外推、OCF 回退、行业 WACC 默认值、末年 FCFF 外推终值、七项默认调整和固定安全边际表均不作为 V2 的计算前提。保留经过核对的事实、来源、计算原语及测试样本。

| 现有位置 | 依赖与处理 |
|---|---|
| [公司服务](../apps/api/src/modules/company/company.service.ts)、[基期](../apps/api/src/modules/valuation/baseline.ts) | FULL 共用 Submissions、CompanyFacts 和原文补充结果。保留 `valuationBaseline`、`ValuationCache` 及其失败保护，先把 V2 所需事实读出，不把个人参数写进这里 |
| [估值控制器](../apps/api/src/modules/valuation/valuation.module.ts)、[年度 ROIC](../apps/api/src/modules/financials/annual-roic.ts) | 竞争优势仍从 `GET /api/companies/:ticker/valuation/quality` 读取 `annualRoic.results`。保留路径、单位、原因及期初资本快照 |
| [财务健康](../apps/api/src/modules/financials/health-ratios.ts)、[年度分析](../apps/api/src/modules/financials/annual-analysis.ts) | 利息保障倍数依赖缓存中的同期间利息事实，保留原输入和净债务政策。复用年度研发、营收增长和可比 CAGR，不改变其他模块的报表口径 |
| [申报缓存](../apps/api/src/modules/sec/sec-filings.service.ts)、[收入明细](../apps/api/src/modules/revenue/revenue.service.ts) | 复用已校验身份、hash、上下文与分部原表。管理层资本配置、DEF 14A、年度 AI、财务更新、研究报告及收藏均不依赖新估值写入 |
| [共享 DCF](../packages/shared/src/dcf.ts)、[旧估值页](../apps/web/src/pages/CompanyDetail/Valuation/index.tsx) | `ValuationFact` 仍被质量、营运资本和桥接契约引用。先保护共享类型及导出，再考虑退役专属 DCF、PE/PEG、旧安全边际组件、`simple-inputs` 和 `multiple-inputs` 等无调用方路径 |

```mermaid
flowchart TD
  F[财务快照] --> B[基期与会计调整]
  F --> H[十年历史报表指标]
  B --> A[调整后基期指标]
  H -.仅供参考.-> U[个人预测假设]
  U --> P[三选一预测]
  A --> P
  F --> S[各类实际在外股数]
  Q[手动股价及日期] --> E[股权市值 E]
  S --> E
  F --> D[融资债务与 Kd]
  R[宏观与行业参考] --> D
  R --> W[Beta、Ke 与 WACC]
  D --> W
  E --> W
  P --> T[稳定期与终值]
  W -->|沿用模式| T
  R -->|独立模式及长期假设| T
  P --> V[经营资产现值]
  W --> V
  T --> V
  V --> C[八项调整]
  D --> C
  C --> I[稀释与每股价值]
  S --> I
  I --> M[安全边际]
  Q --> M
```

页面顺序按 PRD，内部按依赖计算。宏观与行业参考可由个人采用值替代。图中每条路径单独判断完整性，缺 WACC 不影响现金流预测，缺历史再投资率不否定明确的未来假设。图中 E 始终来自手填价格和实际在外股数，不反向使用 DCF 内在价值。

### 12.2 数据契约与归一化

在 `packages/shared/src/valuation-v2/` 定义无框架依赖的契约及纯计算函数。后端负责事实选择、历史核准和单位归一化，前端调用同一套函数预览，保存时服务端用相同版本复算。禁止用展示文本反推计算值。

| 契约 | 关键字段与约束 |
|---|---|
| `Source` | `id, kind, cik, accession, form, filed, concept, context, start/end 或 asOf, unit, url`。原文补充保留文件 hash、表格/附注位置。外部参考保存提供方、工作表、列、版本日、观测日、获取时间及校验摘要。人工来源标明依据和日期 |
| `Fact<T>` | `value: T 或 null, status, reason, sourceIds[], policyVersion`。区分已核准、仅供参考、缓存缺字段、未取得披露、范围冲突、不适用、缺少计算条件。只有已审阅对应披露才标记未披露。合计保留输入引用及取数方式 |
| `Assumption<T>` | `reference, mode, manualValue, effectiveValue, basis`。自动、手动、确认无需调整和不适用互斥。手动值只改变本估值，取消覆盖恢复当前快照参考。未经核准的参考不自动成为采用值 |
| `ValuationInputs` | `base, adjustments, forecast, prices, targetClass, capital, stable, bridge, dilution, requiredMargin`。模型、Beta、Kd、D 和稀释方式使用带方法标识的互斥结构，非激活分支不参与计算 |
| `StepResult<T>` | `status, value, issues[]`。问题含字段路径、原因、阻断范围和提示级别。可计算、待输入、不适用、无效分别呈现。单步无效立即清空依赖结果，已保存快照另存不变 |
| `ValuationResult` | 调整对账、逐年预测、资本成本分解、稳定期、逐年折现、八项桥接、稀释分母、每股价值及两项安全边际结果。记录输入引用与公式版本 |

原始 USD、shares、百分数等保留源单位。计算层统一百万美元、百万股、美元/股和小数比率。`annualRoic` 已为小数，报表百分数、CAGR、DGS10 等按来源单位转换一次。拒绝空串转零、非有限数和跨币种直接相加。只在展示时舍入，百分比表头统一标注单位。`null` 不参与求和，真实零保留来源。假设可补足依赖，但不改变历史有效样本数。

### 12.3 基期、历史与原始事实

1. 按公司 CIK 和估值信息截止日选已申报的有效 10-K、10-Q，以及范围核准的修订版本。优先使用 [SEC CompanyFacts](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) 的合并 USD 事实。同期间多值冲突、维度冲突或重述范围不清时不跨版本拼接。原始 Inline XBRL 只补充同一申报下可定位的事实，检查 context、单位、符号、scale 和舍入精度。
2. 最新报告是完整财年时直接采用 FY。否则沿用 `FY + 当年累计 − 上年可比累计`，当期及比较期优先取同一份季报，核对起止日、财年边界和 52/53 周差异。不可将累计当独季。收入与 EBIT 任一不可用或期间不一致时共同回退至最近可核准完整财年，明示期间及原因。没有可靠基期时保留缺失，个人补入须明示完整期间和范围。
3. 额外调整的流量必须同基期，余额采用对应时点，绝不差分为 TTM。股数和价格另记各自时点。十年历史按真实完整财年对齐，保留空项。十年 CAGR 需十一年端点及连续可比区间，优先取财务分析已核准结果。平均值按单指标有效样本计算，显示样本数，零样本返回空。

以下标签除注明外均为 `us-gaap`，属于候选，不能仅按名称自动相加。

| 输入 | 标签及取数规则 |
|---|---|
| 收入、EBIT | `RevenueFromContractWithCustomerExcludingAssessedTax`、`Revenues`、`SalesRevenueNet` 取同范围备选项；`OperatingIncomeLoss`，不用税前利润加利息。收入正时 `Margin = EBIT / Revenue`。原版提供十年 EBIT 及有效平均，1B 改用 §12.15.2 的利润率参考，不自动取代基期 |
| 税 | `IncomeTaxExpenseBenefit` 与 [税前利润候选](../apps/api/src/modules/financials/annual-roic-inputs.ts) 中 `IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest` 等同期间匹配。税前利润正且比率在 [0,1] 内才作历史 NOPAT 参考 |
| 研发 | `ResearchAndDevelopmentExpense`，复用 `sources.annualAnalysis.expenses.researchAndDevelopment`。未单列、合并于其他费用或历史断档均不补零 |
| 租赁 | `OperatingLeaseCost`、`OperatingLeaseRightOfUseAsset`、`OperatingLeaseLiability` 或同范围 `Current` 与 `Noncurrent` 分项。查附注核实新增使用权资产、费用构成、利息与摊减，不能将租赁现金支付额直接当作折旧 |
| 资本支出、D&A | `PaymentsToAcquirePropertyPlantAndEquipment` 取正的现金支出。复用 [D&A](../apps/api/src/modules/financials/depreciation-amortization.ts)，优先 `DepreciationDepletionAndAmortization` 或 `DepreciationAndAmortization`，否则用完整互斥的 `Depreciation` 与 `AmortizationOfIntangibleAssets`。附注舍入保留精度声明，拒绝含 Other 的混合数 |
| 利息 | `InterestExpenseNonoperating`、`InterestExpense`，`InterestExpenseDebt` 仅在证明覆盖全部目标融资范围时用。按年保留同期间毛利息及来源，单独组装 TTM。不用现金付息、净额或历史平均利率替代 |

### 12.4 会计调整与历史再投资

#### 12.4.1 调整顺序和税务

三项独立开关默认关闭。先确定原始 EBIT 或用户正常化 EBIT，再加尚未包含的研发和租赁重分类。页面只接受重分类前的正常化利润。共享函数保留对历史已含调整输入的排重能力。区分历史有效税率、预测经营税率、可实现利息税盾率、稳定税率，均以 [0,1] 小数表示。

设正常化后、重分类前的经营利润为 `B`，税额为不含融资税盾的经营税。基准正利润默认按采用的经营税率计算，亏损不自动确认税收收益。若正常化已含某项调整，须还原可比税基或由用户确认经营税额。下列公式假定尚未重分类。

```text
X = 当期可资本化研发（1C 扣除已正常化加回的重叠部分） − 研发摊销
Y = 可重分类的经营租赁费用 − 同范围租赁折旧
Adjusted EBIT = B + X + Y
Adjusted NOPAT = Adjusted EBIT − OperatingTaxes
Adjusted Net CapEx = 同范围原 Net CapEx + X + 新增租赁资本投入 − 租赁折旧
FCFF = Adjusted NOPAT − Adjusted Net CapEx − ΔNWC
```

- **研发**。仅改变会计分类时沿用调整前经营税款。正税基且无其他差异时，按调整后 EBIT 乘税率得到的税额须减 `X × T`，等价于保留原税基。若跨亏损边界直接从原税基计算。实际税法扣除期不同且无法核实时用明确税额假设，不杜撰递延税。单独重分类必须使 NOPAT 和净再投资同增 X，基期 FCFF 不变。
- **经营租赁**。融资化时把可抵扣融资利息产生的税盾从经营税中剥离，仅在 Kd 税后化时体现一次。若原税款含该税盾，经营税加回可实现的利息税盾。1D 允许在 §12.15.4 的范围检查通过且用户确认适用时按 `Y × Tshield` 估算，用可利用率反映扣除限制。折旧税基、扣除或租赁激励不清时须确认不含融资税盾的税额，否则不能完成该税务调整。
- **预测**。以上为基期及历史调整对账。预测采用调整后经营利润口径下的有效经营税假设，增长模型的再投资已含相应投入，不再单独扣一轮研发、租赁或基期净资本支出。显性税率不机械继承报表税率。

#### 12.4.2 研发资产与经营租赁

研发按投入后下一年度开始、零残值、直线摊销。`L` 为正整数，`R(t)` 为当期完整十二个月投入。

```text
Amort(t) = Σ[i=1..L] R(t−i) / L
Asset(t) = Σ[i=0..L−1] R(t−i) × (1−i/L)
Asset(t) − Asset(t−1) = R(t) − Amort(t)
```

需要当期及前 L 个连续可比年度。TTM 以同一财季截止点向前滚动，不能叠加与 TTM 重叠的 FY。窗口不全时仅允许显式整组切至可核准 FY 或关闭该项，页面不再接收个人补录及资产对账值。投入资本两端分别加未摊销资产。若费用已包含会计资本化部分，只处理实际费用化余额。

经营租赁关闭时保留租金费用和原融资债务。以下为已实现的两层校验；当前参考预检及采用资格见 §12.15.4。

1. **第一阶段税前 EBIT**。[来源](../apps/api/src/modules/valuation/base-sources.ts)及[期间选择](../apps/api/src/modules/valuation/base-inputs.ts)复用估值补充缓存。以同基期 OperatingLeaseCost 为费用，OperatingLeasePayments 仅作付款参考。检查比较期重分类、短期租赁拆分及减值。优先使用原表专门标识且期间匹配的经营租赁使用权资产摊销或折旧，不以总 D&A 或资产余额差替代。
2. **缺少直接折旧时**，每个时点取同申报的 OperatingLeaseLiability（或核准的流动及非流动之和）与 OperatingLeaseWeightedAverageDiscountRatePercent（pure 小数）。不混用综合租赁利率或融资租赁利率。定义 Pᵢ = Dᵢ × rᵢ。五个连续季末齐备时估算 Y = Σ(Pᵢ₋₁ + Pᵢ)/8，四段各按一年四分之一。否则按匹配的全年或 TTM 首尾估算 Y = (P₀ + P₁)/2。估算折旧 = 费用 − Y。该近似忽略期内新增、终止的具体日期。期间错配、冲突、缺必要输入或 Y 超出 [0,费用] 时不发布。表中注明估算及来源。
3. **下游完整性**。共享计算返回 leaseStatus。disabled 保留原口径，unavailable 阻断启用后的合计，ebitOnly 仅核准税前结果（含实际折旧路径），可另算未核准的净投入参考，后两者不输出 effects。只有 reconciled 才能传递完整租赁影响。FCFF、ROIC、WACC 和股权桥接必须检查下表，不能把估算利息当成已实现的税盾或直接填充债务。

| 环节 | 必要对账 |
|---|---|
| 利润与税 | 只重分类对应租约的租金，排除不属于资本化范围的短期、可变及服务费用。确认折旧、融资利息和税务，不能用全部租金代替利息 |
| 再投资 | 新增租赁使用权投入减相关折旧。已计入 CapEx、非现金新增或 D&A 的部分先排重。期末减期初余额包含重估、终止、汇率等，不直接当新增 |
| 资本与债务 | 融资端期初、期末各加入尚未包含的经营租赁债务。已入表使用权资产仅作勾稽，不再叠加。同步更新 D、保障倍数利息、债务期限口径及桥接。若 D 为手动值，须确认已含所选租约 |
| 失败 | 金额不全或冲突时保留原事实及缺口。开启状态下阻断受影响结果，可关闭调整，不把部分调整发布为完整结果 |

#### 12.4.3 历史净资本支出（2A）

对应 [PRD-V2 §7.3.1](PRD-V2.md)。先按 §12.3 独立核对每个完整 FY 和当前基期，再对基期应用 §12.4.1–2。历史使用当时财报确认的资产、费用和融资分类，不追溯套用本次会计开关。

| 资产范围 | 投入与折旧匹配规则 |
|---|---|
| PP&E | 现金购买额按 §12.3。核对资本应付、非现金取得、租入资产和折旧明细，不能把现金付款和应计新增合计相加。若存在重大未解释的范围差，保留原始金额及原因 |
| 无形资产 | 候选 `PaymentsToAcquireIntangibleAssets` 及可核准的附注明细。匹配同范围摊销，排除已在综合投入中确认的部分。已资本化研发不得再次计入费用化研发调整 |
| 融资租赁 | 候选 `RightOfUseAssetObtainedInExchangeForFinanceLeaseLiability`。仅加入未在资本投入中计入的合格非现金取得额，核对变更、续租、重估与非新增部分。对应折旧已进 PP&E 或总 D&A 时不得再减。偿还本金、利息和负债净变化不代表新增资产 |
| 经营租赁 | 报表历史不主动融资化。基期开关开启时才按 §12.4.2 计增量，和融资租赁分开核对 |
| 企业收购 | 保留现金流原披露及已知影响。收购净付款、无形资产和金融投资混合项不能整体加入。重大收购导致摊销、营运资本或资本不可比又无法拆分时，标明受影响项，不扩展并购正常化模型 |

`Net CapEx = 经核准且互斥的资本投入合计 − 同资产范围 D&A`。直接总额与分项择一，保留各分项范围和排重依据。总 D&A 已含的摊销只扣一次。缺少必要分项与经证据确认不适用分开处理，负净额原样保留。

**独立参考路径**。保留 §12.15 现金 PP&E 减完整 D&A 的原始参考，1A 与 2A 按 §12.15.1 统一选择展示净额，不直接升级为正式净额。缺完整 D&A 时可另算 `ppeNetReference = 已核对的 PP&E 投入 − 对应 PP&E 折旧`，包括核实融资租赁是否在两侧同范围。仅有现金购置额与折旧标签不证明范围一致。未核清时仅展示分项。两种参考路径均不得回填正式净额、参与正式再投资率或作为 FCFF 输入。

#### 12.4.4 非现金营运资本与现金流核对（2A）

**余额法主算，现金流量表交叉核对。** 每个时点独立核准合并范围，按下列顺序处理。

1. 优先核对经营性应收（`AccountsReceivableNetCurrent`）、存货（`InventoryNet`）、经营预付和其他经营流动资产，减经营应付（`AccountsPayableCurrent`）、应计费用、递延收入（如 `ContractWithCustomerLiabilityCurrent`）及其他无息经营流动负债。备选为 `AssetsCurrent` 与 `LiabilitiesCurrent` 各自扣除可完整核实的排除项。两种路径互相勾稽，不相加；合计和子项不并用。混合的其他应收、预付及应计项目必须有范围依据。
2. 排除现金及等价物、证券及其他金融投资、短借和商业票据、一年内到期债务、融资租赁及已融资化的经营租赁负债。剔除单独处理的所得税、资本支出应付、收购付款和特殊索偿。分别记录排除依据；流动债务合计已含商业票据时不再扣一次。
3. 取区间首日前一日及末日两张快照。TTM 取上年对应财季末与本期末，不将时点余额按累计数拼接。并购并表、处置出表、汇兑折算、重分类及其他非现金变化按其对余额差的有符号贡献调整，已在可比期重述中消除的影响不重复扣减。

```text
NWC(t) = 非现金经营流动资产(t) − 无息经营流动负债(t)
余额差 = NWC(期末) − NWC(期初)
经营性 ΔNWC = 余额差 − 已核准的非经营及非现金变动净影响
现金流对照 = −Σ同范围经营资产负债变动的现金影响
核对差异 = 经营性 ΔNWC − 现金流对照
```

4. 复用[现金流项目](../apps/api/src/modules/financials/operating-working-capital.ts)的期间、方向和排重。应收及存货增加为占款，应付及递延收入增加为资金释放。只比对范围相同的项目；仅有应收、应付时只做局部核对。保留原始差额和解释，不用现金流小计覆盖余额。不得使用 V1 含营收增量 2% 的 `partialValue`，也不把 `identifiedCashImpact` 当成完整现金流。
5. 两端余额、调整范围均有依据且无重大未解释差异时才发布经营性变化量。无调整须有可核对的理由，不能用未取得数据代替零。现金流对照缺失时标明未能交叉验证；仍有重大未核实影响时只保留余额、原始差或已识别小计，正式变化量为空。

#### 12.4.5 历史再投资与资本效率（2A）

- `历史 T = Income Tax Expense / Pretax Income`，按 §12.3 核准。复用 [annualRoicHistory](../apps/api/src/modules/financials/annual-roic.ts) 中独立有效的 EBIT、T、NOPAT 及两端资本。缺债务不阻断损益。历史 `NOPAT = EBIT × (1 − T)`，保留一次性税项说明，不据此确认未来税收收益。
- `平均 IC = (期初 IC + 期末 IC) / 2`，`ROIC = NOPAT / 平均 IC`。严格沿用两端资本及适用性校验，不以期末或普通总债务代替缺失输入。Sales to Capital 只依赖匹配收入和正期末 IC，期初缺失不连带清空它。
- 必要经营现金留在经营资本内，桥接仅加可独立计价现金。首版不单列未来经营现金增量。模型一、二的预期总再投资率及模型三的资本效率须反映实际资金需求。若现金需求重大，标明历史非现金比率的局限，由用户调整预测假设，不自动加回全部现金。
- `Reinvestment = Net CapEx + ΔNWC`，`b = Reinvestment / NOPAT`。缺项只展示可用分项，NOPAT 非正时不推导 b。营收 YoY、3Y/5Y/10Y CAGR 沿用 §9 可比性规则，历史 `Sales/Capital = Revenue / 同期末正投入资本`，与未来增量效率分开。

| 资本回报 | 使用规则 |
|---|---|
| 历史报表 ROIC | §2 年度核准函数。合并权益加含融资租赁的融资债务，扣现金与核准流动投资，保留长期投资和商誉。采用期初期末平均资本，原值和缺失原因不变 |
| 本次调整后 ROIC | 两端分别取合并账面权益 + 核准账面融资债务 + 未含租赁负债 + 研发资产 − 已独立计价资产在资本中对应的账面额。只移除原先包含的部分，不从历史 IC 再减同项。用匹配的调整后 NOPAT 除以正的平均资本。不得用市场 D 替代历史账面债务，时点缺失只阻断该参考 |
| 预测回报 | 模型一为新增投资 ROIC，模型二为整体资本效率路径，稳定 ROIC 为长期增量假设。用户独立确认，不把历史有效平均或缺失当作预测值 |

**基期衔接**。按 §12.4.1 从未调整输入重新计算，不在上次结果上累加。仅调整正常化利润时重算经营税、NOPAT、再投资率和 ROIC，不改投入额、资本余额或销售资本比。研发调整 X 在原税款不变时使 NOPAT 与再投资同增 X，两端 IC 分别加入当时未摊销资产。租赁按 §12.4.2 对账，已选租赁重分类且税盾未核准时不能发布调整后 NOPAT，新增投入不明时不能发布调整后净额，债务范围不清时阻断对应资本。重分类影响流动负债时还须按同一范围重算两端 NWC，已剔除的租赁负债不再加减。各项同时开启时以调整后净额和经营性 ΔNWC 重算再投资，用调整后 NOPAT、两端 IC 与同期收入重算各比率。沿用 `leaseStatus` 及 `effects` 保护，不从 `ebitOnly` 推断完整调整。§12.15 的资本参考仍按历史现金口径，独立计价资产范围未核准时不标为最终估值资本。

**课程依据**（页码按项目内 PDF）。课程提供经济定义，申报核准、参考值隔离和下列时点选择为本项目规则。

| 公式或处理 | 达摩达兰课程 | 项目采用方式 |
|---|---|---|
| 经营租赁、研发重分类及经营税 | [第 7 讲](damodaran/session7.pdf) 第 5–7、8–11、12 页 | §12.4.1–2；已入表租赁不重复资本化，研发沿用实际税基 |
| 净资本支出、非现金 NWC 与变化 | [第 7 讲](damodaran/session7.pdf) 第 13–14 页 | 广义投入与折旧匹配；复杂收购仅保留范围提示 |
| 再投资额、再投资率和 ROIC | [第 8 讲](damodaran/session8.pdf) 第 6–7 页 | 历史税率作代理，资本统一取期初期末平均，不混用期初法 |
| 销售资本比 | [第 8 讲](damodaran/session8.pdf) 第 9、11 页 | 课件示例用于增量投资。历史收入除以期末 IC 是本项目的存量参考，不能直接视为增量假设 |

#### 12.4.6 2A 数据契约与实施顺序

沿用 [基期只读接口](../apps/api/src/modules/valuation/base-inputs.ts) `GET /api/companies/:cik/valuation-v2/inputs`。保留现有 `history` 和 `period.investment` 语义，追加可选 `reinvestment`。不调用 V1 估值页面接口，不新增专用表、接口或 AI 任务。

| 返回字段 | 约束 |
|---|---|
| `annual[]` | 最近十个完整 FY 的未调整记录，以 start、end 和 label 表达期间，外层附 currency、policyVersion，每项附申报编号。按实际期间关联，保留缺年，最多额外读取一端期初快照。不得用 TTM 或最近非空年填补 |
| `base`、`fiscalYear` | 当前基期及可用的备选 FY 原始输入。各自包含完整区间和两端余额。个人调整由共享函数在对应输入上派生，结果不写入 annual |
| 每期损益与投入 | `revenue, ebit, taxRate, nopat, cashCapex, intangible, financeLease, da, netCapex, netReference, ppeNetReference`。保留现金、无形、融资租赁等组成及已包含关系；参考值与正式字段分开 |
| 每期营运资本 | `openingNwc, closingNwc, balanceChange, nonCashEffects, cashFlowCheck, deltaNwc`。列明调整方向、原始证据、对照范围、未解决项及差异，缺失不生成虚假平衡项 |
| 每期派生结果 | `reinvestment, reinvestmentRate, openingCapital, closingCapital, averageCapital, roic, salesToCapital`。按 §12.2 逐项携带状态和原因。依赖参考项时只能形成独立标注的参考计算，不升级为核准值 |

1. **事实适配**。在 `apps/api/src/modules/valuation/historical-inputs.ts` 组合年度记录、[估值缓存](../apps/api/src/modules/valuation/baseline.ts)及现有核准函数。流量各段按期间、币种、申报与比较范围配对。某年收入版本冲突不应丢弃本可独立配对的 CapEx 和 D&A。存量按实际余额日匹配，后续申报比较列须在信息截止日前且口径一致。
2. **余额及核对**。在 `apps/api/src/modules/financials/non-cash-working-capital.ts` 复用现有现金流明细及随附的资产负债表快照。优先读取年度、季度 `sources`、`valuation_cache` 和已缓存原文。确需新增事实时在既有财务更新链路补充，沿用申报身份、原文 hash 和策略版本。旧缓存缺字段只影响相应指标，读取不触发刷新，失败不覆盖有效快照或冒充新期间。不开展债务历史补全专项。
3. **共享计算**。在 `packages/shared/src/valuation-v2/reinvestment.ts` 复用 [adjustBase](../packages/shared/src/valuation-v2/base.ts) 的增量、税基和状态。历史报表按原规则计算；本次估值从原始资本组件重建，不能在已扣全部现金的历史 IC 上再次扣除独立资产。金额按百万美元，比率用小数，销售资本比用倍数。必需项缺失仅阻断对应路径。
4. **展示**。在 `apps/web/src/pages/CompanyDetail/Valuation/HistoricalReinvestment/` 使用纵向 Card、紧凑横表和 Tooltip。分开显示十年 FY 与调整后基期，均值仅纳入同口径核准 FY，展示有效样本数。切公司隔离请求，revision 变化重读来源，切 FY/TTM 整组换算。不开新 Tab，不增加高级设置、人工补数或预测控件。

### 12.5 自由现金流预测（2B，三种模型已实现）

`t=0` 为已选基期，`t=1…n` 为随后连续的年度区间，n 为正整数，不固定五年。`T` 为显性经营税率。统一输出年度、适用的收入、利润率、增长分解、EBIT、经营税、NOPAT、再投资和 FCFF。模型未预测的项目留空。金额允许负值。

```text
NOPAT(t) = EBIT(t) − OperatingTaxes(t)
FCFF(t) = NOPAT(t) − Reinvestment(t)
```

| 模型 | 输入及递推 | 条件与时点 |
|---|---|---|
| 再投资驱动增长 | 固定 b、未来新增投资回报 r。`g = b × r`，`EBIT(t) = EBIT(t−1) × (1+g)`，`Reinvestment(t) = b × NOPAT(t)` | 基期经营利润、可比 NOPAT 和新增回报为正。第一年增长隐含基期已按 b 投入，不再扣一次基期投入。第 t 年扣款支持 t+1 年 |
| 新增投资增长 + 效率提升增长 | `r(t) = r0 + (target−r0) × min(t/m, 1)`，m 为过渡年限。`g(t) = b × r(t) + (r(t)−r(t−1))/r(t−1)`。按该 g 更新 EBIT，再投资同上 | r0、目标及路径均正，基期可盈利，固定税率。分别返回投资和效率贡献，允许下降。分母接近零提示敏感性，不任意截断或替换 |
| 营收与营业利润率 | 固定收入增速 h、目标利润率 M、过渡年限 m、增量销售资本比 k。`Revenue(t) = Revenue(t−1) × (1+h)`，`margin(t) = margin0 + (M−margin0) × min(t/m, 1)`，`EBIT(t) = Revenue(t) × margin(t)`，`Reinvestment(t) = ΔRevenue(t)/k` | 基期收入与 k 正，收入路径有效。以当年增收匹配当年新增资本的简化约定，不再叠加 b 或增长贡献。负增收隐含的资本回收须明确确认，未确认则该年再投资及下游缺失 |

模型一、二均按 §12.5.1 换算可比起点。前两种模型按恒定可比经营税率增长，`NOPAT(t) = EBIT(t) × (1−T)`。基期税款特殊时单列基期与首年税率变化。效率模型的增长分解对应 `NOPAT(t) = r(t) × IC(t−1)` 和 `IC(t−1) = IC(t−2) + b × NOPAT(t−1)`，不能声称使用平均资本的历史序列必然满足此等式。跨零、非正资本或收益率路径不适用时提示选择模型三，不自动换模型。

模型三允许亏损和转盈。默认 `OperatingTaxes(t) = max(EBIT(t), 0) × T`，提示未计税损抵扣，不设逐年税额输入。不自动产生负税收益，不开发税损结转引擎。固定预测参数与稳定阶段独立。末年投入影响稳定首年的经营能力，衔接检查见 §12.8。

#### 12.5.1 模型一 · 再投资驱动增长的计算口径

**课程核对。** 页码按本地 PDF。以下区分课程原理和本项目的离散年度约定。

| 依据 | 项目处理 |
|---|---|
| [第 7 讲](damodaran/session7.pdf) 第 2、12–14 页 | 从无杠杆税后经营利润扣除净资本支出和非现金营运资本增加。历史投入按 §12.4 核对，预测用总再投资率描述未来全部经营投入，不重复扣 CapEx、ΔNWC 或利息 |
| 第 7 讲第 5–7、11–13 页 | 保留租赁融资重分类及研发的税务对账。短期有效税率可供参考，长期税负可能向边际税率靠拢。固定显性经营税率是首版简化假设 |
| [第 8 讲](damodaran/session8.pdf) 第 5–8 页 | 新增投资贡献取再投资率乘新增回报。假定存量业务回报稳定，不加入效率提升项。课程允许按期初或平均资本衡量历史回报，本项目历史及调整后基期均沿用平均法 |
| 第 8 讲第 9 页 | 营业亏损或利润率大幅转型时，稳定回报假设缺乏基础，提示模型限制，不强制生成预测 |

**三种回报率。** 年度报表 ROIC 沿用 annualRoicHistory 的历史 NOPAT 与平均账面投入资本。调整后基期 ROIC 取 2A 的调整后 NOPAT 和调整后两端平均资本，保留其参考属性。预测 r 表示每新增一单位经营投入预期带来的下一年度增量税后经营利润，与未来税率同口径。只允许用户确定 r，不使用历史均值、星号参考或基期 ROIC 代填。

**先核对基期，再换算预测起点。** 将 E₀ 定义为当前调整后 EBIT，T₀ 为 2A 所用历史有效所得税率，T 为用户填写的未来有效经营税率。第一行直接读取 2A 结果，下式供对账。

```text
N₀ = E₀ − max(effects.taxBase, 0) × T₀ − effects.operatingTaxIncrease
基期隐含经营税率 τ₀ = 1 − N₀ / E₀
可比起点 P₀ = E₀ × (1 − T) = N₀ + E₀ × (τ₀ − T)
```

- 正常化改变重分类前税基。研发调整 X 不自动改变基期税款，租赁已核实的融资税盾只从经营收益中剔除一次。因此 τ₀ 可能不同于 T₀。只有 T 等于 τ₀ 时才可直接从原 N₀ 递推。T 表示每单位调整后 EBIT 的未来经营税负，已反映用户对研发扣除及租赁税务的判断，不含融资税盾。
- P₀ 只用于可比递推，不改写报表、基期或历史参考。若有差异，在预测起点旁显示 N₀、P₀ 及税负换算差额。首年相对实际基期的 NOPAT 变化为 `(P₀ − N₀) + P₀ × g`，只有后一项来自再投资增长。不得对 N₀ 再乘一次 (1 − T)，也不逐年重复追加基期调整额。
- 对账例：原税基 100、T₀ 为 25%、研发净调整 10、无租赁时，E₀ 为 110、N₀ 为 85。若未来 T 为 20%，P₀ 为 88。g 为 6% 时首年 NOPAT 为 93.28，较实际基期增加的 8.28 由税负换算 3 和经营增长 5.28 构成。

**年度递推。** 固定 n、b、r、T。P 为预测 NOPAT，I 为再投资额。以年末投入、次年开始贡献全年利润为约定，利润留存与回报不在同年循环求解。

```text
g = b × r
I₀* = P₀ × b                         只解释首年增长，不计入任何预测年现金流
t = 1…n
  Pₜ = Pₜ₋₁ × (1 + g) = Pₜ₋₁ + Iₜ₋₁ × r   首年用 I₀*
  Eₜ = Eₜ₋₁ × (1 + g)
  Taxₜ = Eₜ × T                        校验 Pₜ = Eₜ − Taxₜ
  Iₜ = Pₜ × b
  FCFFₜ = Pₜ − Iₜ
```

即使 2A 基期再投资率缺失或与 b 不同，首年也按假设的正常投入能力起算，提示这一假设，不声称企业已经完成 I₀*。末年仍扣 Iₙ，不自动延续 g 或生成第 n+1 年。以上恒等式要求显性期 T 固定。分阶段方案需分别处理上期投入比例、下一期实现回报和税率切换，简单把当年 b、r 相乘会错配时点。首版只用一组固定参数，不设计逐年输入、分段控件或额外参数数组。

#### 12.5.2 数据、校验及交互

**复用与边界。** 继续使用 §12.16 的只读响应。在 [BaseCards](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/index.tsx) 统一选择当前 FY 或 TTM，校验 CIK、起止日期及来源版本。复用 [adjustBase](../packages/shared/src/valuation-v2/base.ts) 和 [adjustedInvestment](../packages/shared/src/valuation-v2/reinvestment.ts)。由 BaseCards 计算一次调整后期间，传给 [HistoricalReinvestment](../apps/web/src/pages/CompanyDetail/Valuation/HistoricalReinvestment/index.tsx) 和 Forecast，不从已格式化单元格读数。十年 annual 及其 reference 不传给预测函数。

[forecastReinvestment](../packages/shared/src/valuation-v2/forecast.ts) 实现模型一纯函数，由 shared 入口导出。沿用 §12.2 单位、缺失与状态约定。无需新增接口、SEC 字段、数据库表、缓存写入、AI 或独立保存流程。

| 数据 | 最小契约与处理 |
|---|---|
| 基期 | 当前期间标识、调整后 EBIT、历史税率、调整后 NOPAT、调整状态与原因。资本及历史比率只提供提示，不参与递推 |
| 个人假设 | forecast 分支 `model: 'reinvestmentDriven'`，`years, reinvestmentRate, incrementalRoic, operatingTaxRate`。空值保留 null，百分数在输入边界转小数一次 |
| 结果 | 按 StepResult 语义返回状态、字段问题、g、P₀、税负差额和 rows。每行含 `yearIndex, growthRate, taxRate, ebit, operatingTax, nopat, reinvestmentRate, reinvestment, fcff`。无营收预测，不生成虚构列。金额百万美元，内部全精度 |
| 更新 | 同一公司修改输入、开关、切换 FY/TTM 或 revision 更新，保留个人参数并用匹配后的基期从第 1 年重算。切公司隔离草稿，拒绝旧响应。等待新期间、校验失败或清空必填项时清空旧行，不展示部分年度作为完整预测 |

| 条件 | 处理 |
|---|---|
| 缺匹配期间、有效基期税率、调整后 EBIT 或 NOPAT，或 effects 为空 | 阻断逐年表，指出待补条件。仅手填 EBIT 而无可靠经营税依据时，未来税率不能补写基期。租赁 ebitOnly 提示核准未完成，可关闭该项重新计算 |
| E₀、N₀ 或 P₀ 非正 | 模型不适用，不以负数连乘预测扭亏。正常化后满足条件可重新评估 |
| 资本为零、负数或缺失，历史或基期再投资率、ROIC 缺失 | 不强算对应无效比率。提示存量资本不能支持回报判断，独立正 r 假设仍可使用。若无法合理判断新增回报，不建议采用本模型 |
| n、r、T | n 须为正安全整数，r > 0，0 ≤ T < 100%。拒绝空值冒充零、非有限值及溢出。无永续增长约束，不截断 g |
| b | b < 0 属于资本回收，不适用。b = 0 时 g = 0、FCFF = NOPAT。b = 100% 时 FCFF 为零。b > 100% 提示额外融资需求，保留负 FCFF |
| 税率或新增回报变动 | r 已为税后回报，不再乘税后系数。T 改变时重算 P₀ 和全表，提醒复核 r，不静默修改用户假设 |

**前端。** [Forecast](../apps/web/src/pages/CompanyDetail/Valuation/Forecast/index.tsx) 已实现，接在 2A 后。使用一张 Ant Design Card、Select、公式文字、基期摘要、横向四列 InputNumber、只读 g 和七列 Table，顺序见 PRD §7.3.3。b、r 有效即可显示 g，其余条件齐备才出表。FY 按实际财年标签顺延，TTM 用第 1…n 年并说明从基期末次日起连续十二个月，避免误标自然财年。金额与百分数显示两位小数，窄屏横向滚动。未启用的模型选项不触发请求。

#### 12.5.3 五年复算及验收

合成例，金额为百万美元。基期无会计重分类，EBIT 125，基期和未来经营税率均为 20%，N₀ = P₀ = 100。n = 5，b = 40%，r = 15%，g = 6%。隐含首年之前投入 40，产生增量利润 6。首年投入 42.40，贡献第二年增量 6.36。

| 预测年份 | 经营利润增长率 | 所得税率 | NOPAT | 再投资率 | 再投资额 | FCFF |
|---|---:|---:|---:|---:|---:|---:|
| 第 1 年 | 6.00% | 20.00% | 106.00 | 40.00% | 42.40 | 63.60 |
| 第 2 年 | 6.00% | 20.00% | 112.36 | 40.00% | 44.94 | 67.42 |
| 第 3 年 | 6.00% | 20.00% | 119.10 | 40.00% | 47.64 | 71.46 |
| 第 4 年 | 6.00% | 20.00% | 126.25 | 40.00% | 50.50 | 75.75 |
| 第 5 年 | 6.00% | 20.00% | 133.82 | 40.00% | 53.53 | 80.29 |

- 共享计算测试用闭式 `P₀ × (1 + b × r)^t` 与逐年递推交叉核对。检查每年 EBIT 减税、投入回报时点、FCFF 与再投资之和、n=1、改变年限、边界值、非有限数和税率换算例。不得用展示值递推。
- 用 AAPL、GOOGL、MSFT、KO 的现有 FY/TTM 验证开关及请求隔离，覆盖研发与正常化同时开启、租赁税盾未核准、历史参考率缺失仍可独立预测。检查 2A 正式值、星号参考和均值不变，修改 T 不改变历史，修改 b 或 r 即时重算，模型切换占位不产生副作用。

**实施核验。** 公司级 BaseFinancials 保存四项输入的本地草稿，百分数只在传给计算函数前转换。公司切换按 CIK 重新挂载，同公司更新期间暂停预测，不借用旧结果。年份按四位年表示，预测末年超出 9999 时拒绝计算。结果不持久化。

[公式测试](../apps/web/tests/valuation-v2-forecast.test.ts) 复算五年样例及税负差额，[页面测试](../apps/web/tests/valuation-v2-layout.test.ts) 覆盖会计调整、FY/TTM 标签和刷新期间清空旧行。下表采用本地缓存的最新基期，三项调整关闭，四项个人参数与本节算例相同。金额为百万美元，仅用于复算，不是页面默认参数。

| 样本 | 基期末 | 2A NOPAT | 首年 FCFF | 第五年 FCFF |
|---|---|---:|---:|---:|
| AAPL | FY 2026-09-26 | 131,200.52 | 80,422.45 | 101,531.50 |
| GOOGL | TTM 2026-09-30 | 128,628.45 | 79,869.39 | 100,833.26 |
| MSFT | TTM 2026-09-30 | 131,069.43 | 83,031.58 | 104,825.46 |
| KO | TTM 2026-10-02 | 12,673.76 | 7,803.47 | 9,851.70 |

KO 缺历史再投资率仍可预测，开启缺数据的研发调整时停止预测。MSFT 的经营租赁仅核准税前调整，开启时不出预测。四家公司均不使用 2A 星号值代填。

#### 12.5.4 模型二 · 新增投资增长 + 效率提升增长（已实现）

**依据。** [第 8 讲](damodaran/session8.pdf) 第 5–6 页区分新增投资与现有资产效率，第 7 页说明资本时点与调整范围，第 8 页给出两项增长相加的公式及 8% → 10% 算例。[第 7 讲](damodaran/session7.pdf) 第 2、11–14 页对应 FCFF、研发税负、经营税和再投资，第 5–7 页对应租赁重分类。线性路径、固定税率、第一年投入假设及界面约束沿用本项目决策，不是对课程示例的强制参数。

**口径和时点。** 沿用 PRD §7.3.4 已有的同年同回报假设。Pₜ 为可比税后经营利润，Kₜ 为产生 Pₜ 的期初经营资本，Iₜ 为该年末再投资。rₜ 为 Pₜ / Kₜ。Kₜ 对应 §12.5 总览的 IC(t−1)。上年新增投入与本年其余存量资本都按 rₜ 产生当年税后利润，因此不再输入模型一的独立新增回报。若需区分两类回报，六项输入不足，本版不作推断。

2A 报表及调整后 ROIC 采用平均资本，只作对照。r₀ 对应预测税负和期初资本，用户需结合税率、正常化及资本范围确认，不能声称等于财报实测值。汇兑、重估等非投入性资本变动不单独外推。以下资本序列用于证明和测试，不写回历史或强制要求企业披露 K₀。

```text
P₀ = 调整后 EBIT₀ × (1 − T)       K₀ = P₀ / r₀      I₀* = b × P₀
K(t+1) = K(t) + I(t)              I(t) = b × P(t)   首次取 I₀*
P(t+1) − P(t) = r(t+1) × I(t) + [r(t+1) − r(t)] × K(t)
g(t+1) = b × r(t+1) + [r(t+1) − r(t)] / r(t)
1 + g(t+1) = [1 + b × r(t)] × r(t+1) / r(t)
```

第一项只计新增资本贡献，第二项只计原有资本的收益变化。不得再将两项各加一后相乘，也不得将资本法算出的利润差再加一遍。最后一行是等价校验式，其中乘数使用旧回报 r(t)，不能换成新回报。首年 I₀* 仅解释增长，首年现金流只扣 I₁。

**递推。** 以输出行 j = t+1 编号，j = 1…n。先保留上一年回报，再求当年回报。m 与 n 分离。

```text
rⱼ = j ≥ m 时直接取 r★，否则取 r₀ + (r★ − r₀) × j/m
aⱼ = b × rⱼ                           新增投资增长率
eⱼ = (rⱼ − rⱼ₋₁) / rⱼ₋₁              存量效率增长率
gⱼ = aⱼ + eⱼ
Pⱼ = Pⱼ₋₁ × (1 + gⱼ)                 EBITⱼ = EBITⱼ₋₁ × (1 + gⱼ)
Taxⱼ = EBITⱼ × T                     Pⱼ = EBITⱼ − Taxⱼ（校验）
Iⱼ = Pⱼ × b                          FCFFⱼ = Pⱼ − Iⱼ
```

按 §12.5.1 仅在起点处理税负差异。r₀、r★ 均为税后回报，不再乘税后系数。研发重分类保持原税款，租赁 ebitOnly 继续阻断，未来总再投资不另扣研发、租赁或营运资本。模型二不加入模型一的固定 g。效率变化只在过渡期贡献增长，末年总增速不自动外推。

#### 12.5.5 模型二 · 共享契约、组件与校验

[forecast.ts](../packages/shared/src/valuation-v2/forecast.ts) 的 forecastCashFlows 用 ForecastAssumptions 区分两种模型，共用税负换算和年度递推。forecastReinvestment 保留为模型一入口。[Forecast](../apps/web/src/pages/CompanyDetail/Valuation/Forecast/index.tsx) 通过 updateDraft 分开维护两组输入，切换只改变当前模型。

| 位置 | 复用与变化 |
|---|---|
| 基期 | 复用 [BaseCards](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/index.tsx) 已配对的 current 与 result。沿用 ForecastBase 的 end、ebit、taxRate、nopat、issue。current.metrics.roic 只供摘要显示，沿用缺失原因、范围和参考星号，不把 annual.reference 或历史资本送入预测 |
| 参数 | 用 model 区分 reinvestmentDriven 与 efficiency。后者使用 years、reinvestmentRate、initialRoic、targetRoic、transitionYears、operatingTaxRate，空值为 null。两分支各自保留草稿，初次为空，非激活分支不参与计算。优先展示基期 ROIC 供对照，用户输入即确认，不预填，不把 incrementalRoic 映射为初始值 |
| 计算 | 在 shared 内沿用模型一的基期、税负换算、合法性检查及年末现金流计算。保留 forecastReinvestment 签名和结果，模型二仅增加路径与增长分解。计算层使用小数比率、百万美元，展示时才保留两位小数 |
| 页面 | 启用原 Select 的 efficiency 项，三种模型均可切换。沿用同一 Card、公式区、基期摘要、InputNumber 横表和年份标注。按 PRD §7.3.4 顺序渲染六项输入和十列结果，窄屏横向滚动。移除该分支的固定增长率摘要，逐年展示增长。切换时按当前草稿重算，不复用上个模型的结果 |
| 隔离 | 同公司切 FY/TTM、修改调整或 revision 更新，沿用 §12.5.2 的失效和重算规则。切公司隔离两套草稿。无额外 API、持久化、财报刷新或 AI 请求 |

**统一输出约定。** 沿用 ForecastResult 的 status、issues、startingNopat、taxDifference、rows。模型一保留顶层固定 growthRate，模型二顶层为 null，逐行 growthRate 表示总增长。公共消费者只读取 ready 且年序连续、长度等于 n 的完整序列。

- CashFlowYear 定义公共输出，ForecastYear 收紧两项比率的类型，EfficiencyYear 扩展模型二。沿用 ForecastYear 的 yearIndex、growthRate、taxRate、ebit、operatingTax、nopat、reinvestmentRate、reinvestment、fcff。模型二行另有 roic、investmentGrowth 和 efficiencyGrowth，分别对应 rⱼ、aⱼ、eⱼ。不得用整体 ROIC 替代任一增长分项。
- 三模型的共同必需现金流字段为 yearIndex、taxRate、ebit、operatingTax、nopat、reinvestment、fcff。统一读取时允许不适用的 growthRate、reinvestmentRate 为 null，模型一、二保持数值类型。用分支类型保留各自专属字段，不用零填充不存在的列。模型三分支见 §12.5.8。

**参数与失败保护。** 复用模型一对 n、b、T、正利润、预测年份及溢出的检查。m 须为正安全整数，m > n 时保留原斜率并提示尚未到达目标。初始及目标均须为有限正数，初始为零、负数或路径跨零时停止，不取绝对值或人为加极小数。正但很小的分母用相对变化提示敏感性，特别是显示舍入为 0.00% 时保留真实精度说明。若已知资本非正，不能以此推算初始回报。只有用户具备独立正回报依据才适用。历史缺失与已输入非正回报分别处理。

允许 eⱼ 和 gⱼ 为负，不取绝对值。正回报且 b ≥ 0 时由恒等式可知 1 + gⱼ 必须为正。若数值溢出、舍入导致分母非正或该不变量失败，则清空整组行并提示输入异常。b = 0 时仍有效率贡献，b = 100% 时 FCFF 为零，b > 100% 时保留负 FCFF 和融资提示。所有比率只在界面转换一次。

#### 12.5.6 模型二 · 五年复算及独立验收

基期 EBIT 125，实际和未来经营税率均为 20%，P₀ = 100，b = 40%，r₀ = 15%，r★ = 25%，m = n = 5。金额单位为百万美元。ROIC 每年上升 2 个百分点，效率增长率按上年 ROIC 作分母。表中各列独立舍入。

| 预测年份 | ROIC | 新增投资增长率 | 效率提升增长率 | 总增长率 | 所得税率 | NOPAT | 再投资率 | 再投资额 | FCFF |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 第 1 年 | 17.00% | 6.80% | 13.33% | 20.13% | 20.00% | 120.13 | 40.00% | 48.05 | 72.08 |
| 第 2 年 | 19.00% | 7.60% | 11.76% | 19.36% | 20.00% | 143.40 | 40.00% | 57.36 | 86.04 |
| 第 3 年 | 21.00% | 8.40% | 10.53% | 18.93% | 20.00% | 170.54 | 40.00% | 68.21 | 102.32 |
| 第 4 年 | 23.00% | 9.20% | 9.52% | 18.72% | 20.00% | 202.47 | 40.00% | 80.99 | 121.48 |
| 第 5 年 | 25.00% | 10.00% | 8.70% | 18.70% | 20.00% | 240.32 | 40.00% | 96.13 | 144.19 |

首年校验：K₀ = 100 / 15% ≈ 666.67，I₀* = 40。新增利润为 40 × 17% = 6.80，原资本增益为 (100 / 15%) × 2% ≈ 13.33。两者合计约 20.13。另由 (100 / 15% + 40) × 17% 得到相同的首年 NOPAT。

| 独立场景 | 期望结果（未说明时沿用上例） |
|---|---|
| 第 8 讲第 8 页 | 8% → 10%，m = 1，b = 50%。投资贡献 5%，效率贡献 25%，总增长 30% |
| 下降至 10%，m = 5 | 首年 r = 14%，两项贡献 5.60%、−6.67%，总增长 −1.07%，FCFF 59.36。第 5 年 FCFF 51.54 |
| 提前达标，m = 2 | 第 2 年达到 25%，当年效率贡献 25%。第 3–5 年效率贡献均为零，总增长均为 10%，第 5 年 FCFF 152.37 |
| 目标不变，r★ = 15% | 任意合法 m 均有 e = 0、g = 6%。同 §12.5.3 模型一逐年比较 EBIT、税、NOPAT、投入及 FCFF，末年 FCFF 80.29 |
| 过渡超出预测，m = 7 | 第 5 年 r ≈ 22.14%，FCFF 125.04，不强制到 25% |

[共享计算回归](../apps/web/tests/valuation-v2-forecast.test.ts) 和 [页面回归](../apps/web/tests/valuation-v2-layout.test.ts) 已覆盖上述场景。用未舍入资本递推独立核对每年利润、两项增长之和及现金流守恒。覆盖 n = 1、m = 1、m = 0、初值为零或负、税率换算、研发与租赁状态、切换模型恢复个人参数、公司隔离及模型一全部回归。验证缺少历史 ROIC 但有独立正假设时可算，未填初始值时保持待输入。

**缓存复算。** 采用本节五年示例参数，三项会计调整关闭，以实际 EBIT 和 20% 未来经营税率确定可比起点。以下为测试结果（百万美元），页面不预填这些假设。

| 公司 | 最新基期末 | 第 1 年 FCFF | 第 5 年 FCFF |
|---|---|---:|---:|
| AAPL | FY 2026-09-26 | 91,145.45 | 182,331.42 |
| GOOGL | TTM 2026-09-30 | 90,518.64 | 181,077.53 |
| MSFT | TTM 2026-09-30 | 94,102.46 | 188,246.76 |
| KO | TTM 2026-10-02 | 8,843.93 | 17,691.79 |

核对上述基期与后三家备选 FY，分别测试关闭调整、三年研发资本化及开启经营租赁。可计算行按资本法复算，平坦路径与模型一逐年对照。KO 缺研发数据、MSFT 租赁只有税前结果等情况下不输出无效预测。历史 ROIC 缺失不阻断个人假设。

#### 12.5.7 模型三 · 营收与营业利润率预测（已实现）

**课程依据与时点。** 页码按本地 PDF。适用于营收已有正基数、利润率尚未稳定或利润跨零的企业。

| 依据 | 设计取舍 |
|---|---|
| [第 8 讲](damodaran/session8.pdf) 第 9–10 页 | 从收入路径、目标营业利润率和资本需求出发。Sirius Radio 示例的增速及利润率路径可变。本版固定增速和销售资本比，利润率按百分点线性过渡，属于简化假设。规模扩大后固定高增长可能高估收入 |
| 第 8 讲第 11 页 | 示例收入由 187 升至 562，增量 375 除以 1.50 得当年再投资 250，投入资本由 1,657 增至 1,907。按同年匹配，不把投入移至下一年。建设周期长或产能闲置时，实际投入与收入可能错期 |
| [第 7 讲](damodaran/session7.pdf) 第 2、12–14 页 | FCFF 从无杠杆 NOPAT 扣除全部净再投资。模型三以增收估算合计投入，替代逐项预测净资本支出及营运资本变化。固定有效经营税率、亏损税额下限以及收缩确认是本版约定 |
| 第 7 讲第 5–7、11 页 | 租赁融资重分类及研发资本化同时影响利润与资本，并须保留实际税务处理。沿用第一阶段及 2A 口径 |

**逐期计算。** S₀ 为同一基期营业收入，E₀ 为调整后 EBIT，M₀ = E₀ / S₀。六项输入按 PRD §7.3.5。对 t = 1…n 保留全精度，展示时才舍入。

```text
S(t) = S(t−1) × (1+h)
M(t) = M₀ + (M−M₀) × min(t/m, 1)
EBIT(t) = S(t) × M(t)
OperatingTaxes(t) = max(EBIT(t), 0) × T
NOPAT(t) = EBIT(t) − OperatingTaxes(t)
ΔS(t) = S(t) − S(t−1)
I(t) = ΔS(t) / k
FCFF(t) = NOPAT(t) − I(t)
```

- 第一年即过渡一步，t ≥ m 直接取目标 M。m > n 时只走到 n/m，不压缩过渡期。利润率改善只通过 EBIT 生效，不再加模型二的效率增长，也不从 NOPAT 反推增长率。
- 历史销售资本比是收入与期末正投入资本之比。未来 k 是单位新增经营资本能支持的新增收入，必须与未来收入币种及资产范围一致。两者仅在资本效率稳定等条件下可能接近。即使没有可用的历史资本，也可独立填写 k。
- h = 0 时增长性净投入为零，隐含维持性投入与折旧等净额相抵。若转型本身需要大量不伴随增收的投资，本模型可能低估需求。
- h < 0 时仅在有依据按同一 k 回收经营资本时采用负 I。库存或应收款回收、可变现产能可能释放现金，减值、闲置、不可撤销的租约本身不能证明现金流入。无法确认回收比例时不填零、不自动变现资产。

**税务与会计调整。** 基期保留 §12.5.1 的税基及经营税对账。模型三从收入与利润率直接构造未来 EBIT，无需除以 E₀ 或从基期 NOPAT 递推。基期有效税率仅供参考，不再叠加首年税差。

1. 正常化只改变起点。研发启用时 M 包含费用加回及研发摊销，k 覆盖新增研发净投入。保留基期实际扣除，不能把资本化增加的账面利润直接当作新增应税所得。
2. 租赁启用时 M 包含租赁重分类后的经营折旧，k 覆盖相应租赁净投入。租赁融资利息和融资税盾不进入未来经营收益。T 表示调整后正 EBIT 的预期有效经营税负，已考虑研发实际扣除等税会差异。不得逐年追加基期研发差额、租赁利息、税盾或再次扣减 2A 再投资。
3. EBIT ≤ 0 时经营税额为零，负 NOPAT 原值保留。首版不从会计亏损推定可抵扣税损，也不累积模拟税损。出现基期或预测亏损时提示转盈后可能高估现金税、低估 FCFF。精确抵扣需另核实各税区可用税损余额、形成年度、到期日、抵扣上限及未来应税所得，不能仅凭负 EBIT 推导。本版不增加相应输入。

#### 12.5.8 模型三 · 接入与输出契约（已实现）

- **来源。** `Valuation/BaseFinancials/index.tsx` 传递当前公司所选 FY 或 TTM 的期末、`adjustBase` 返回的 `revenue`、`adjusted`、`margin` 及调整状态。首年紧接基期的 12 个月，TTM 不冒充完整财年。`CompanyResearchSections` 经 `IntrinsicValuation` 透传已有公司年度数据，采用最近完整美元财年的营收同比和营业利润率（均为百分点），按实际起止日匹配销售资本比。历史销售资本比复用 `reinvestment.annual[].metrics.salesToCapital`。摘要仅列最近完整财年的参考值和期间，缺失留空，沿用 2A 来源，不重复请求或新建缓存。
- **分支。** 在 `packages/shared/src/valuation-v2/forecast.ts` 扩展 `ForecastAssumptions`。按 `model: 'revenue'` 先分派至独立收入递推函数，再由原路径处理模型一、二。基期只依赖有效期间、正收入、有限调整后 EBIT 和已核准的调整。`effects` 缺失、启用租赁却仅 `ebitOnly` 或 `unavailable` 时阻止完整预测，提示补齐或关闭调整。历史税率、NOPAT、ROIC、再投资率或投入资本单独缺失不触发前两种模型的正收益校验。
- **界面。** `apps/web/src/pages/CompanyDetail/Valuation/Forecast/index.tsx` 启用原下拉项，按 PRD 顺序动态展示公式、基期与历史摘要、横排输入和九列结果。沿用 InputNumber、横向滚动及税率 Tooltip。按公司和模型隔离草稿，切换时保留同公司各自输入，基期或参数变化即时重算，更新不覆盖个人参数。公司切换清除前一家结果。无新接口、持久化或 AI 调用。

| 字段 | 约束 |
|---|---|
| `years`, `transitionYears` | 独立正安全整数，预测末年不得超过 9999。过渡未完成时标明末年实际利润率 |
| `revenueGrowth`, `targetMargin`, `operatingTaxRate` | 页面百分数转小数一次。h > −1，M 可负、零或正，T ∈ [0,1)。不把亏损率截断至 −100% |
| `salesToCapital` | k 为有限正倍数，不除以 100。金额沿用百万美元 |

**统一结果。** 沿用 `ForecastResult` 状态与 `CashFlowYear`。通过可辨识的模型分支保留原两种行类型，新增 `RevenueYear`，含 `yearIndex, taxRate, ebit, operatingTax, nopat, reinvestment, fcff` 及 `revenueGrowth, revenue, revenueChange, operatingMargin`。行内 `growthRate`（经营利润增速）和 `reinvestmentRate` 均为 null，营收增速单独保存。顶层 `growthRate, startingNopat, taxDifference` 留空。只允许 `ready` 且有连续 n 行的完整结果进入下游。

- 缺输入为 `pending`，非法参数、溢出或预测收入失去正基数为 `invalid`，基期不可用为 `inapplicable`。均清除旧的可用结果并标明原因。
- 收缩时在原参数行旁提示一次「确认可按销售资本比释放资本」。确认前为 `pending`，正式 `rows=[]`，单独的 `previewRows` 仅展示经营路径，再投资和 FCFF 为 null。确认仅对本公司、本次基期、调整与参数组合有效。修改参数、变更基期或会计调整、重新加载数据或切换离开该模型后须重新确认，六项参数草稿仍按模型独立保留。无需逐年输入。

#### 12.5.9 模型三 · 算例与验收（设计基准）

题设单位为亿元，比例与倍数不随货币单位变化。S₀ = 100，M₀ = −5%，E₀ = −5，h = 20%，目标 M = 15%，m = n = 5，k = 2，T = 20%。每年提高 4 个百分点。

| 年 | 营业收入 | 利润率 | EBIT | 经营税额 | NOPAT | 再投资 | FCFF |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 120 | −1% | −1.2 | 0 | −1.2 | 10 | −11.2 |
| 2 | 144 | 3% | 4.32 | 0.864 | 3.456 | 12 | −8.544 |
| 3 | 172.8 | 7% | 12.096 | 2.4192 | 9.6768 | 14.4 | −4.7232 |
| 4 | 207.36 | 11% | 22.8096 | 4.56192 | 18.24768 | 17.28 | 0.96768 |
| 5 | 248.832 | 15% | 37.3248 | 7.46496 | 29.85984 | 20.736 | 9.12384 |

第 2 年经营转盈但再投资仍超过 NOPAT，第 4 年 FCFF 才转正。另验 §12.13.2 恰好经过零利润的算例。以下仍取 S₀ = 100、k = 2、T = 20%。

| 场景 | 预期 |
|---|---|
| 稳定盈利 | h = 10%，利润率恒为 20%，首年 NOPAT 17.6，再投资 5，FCFF 12.6 |
| 利润率下降 | h = 10%，20% 两年降至 10%，首年利润率 15%，FCFF 8.2 |
| 提前或延后达标 | −5% 两年升至 15%，依次为 5%、15%、15%。若改为十年过渡，第五年仅 5% |
| 零增长与收缩 | 利润率恒为 10%，h = 0 时 FCFF 8。h = −10% 时首年 NOPAT 7.2，确认前不输出 FCFF，确认后 I = −5、FCFF = 12.2 |
| 数据与调整 | 去掉历史参考，固定六项输入结果不变。缺收入、研发历史不足且启用、租赁仅核准 EBIT 时均不生成正式结果。调整生效只改变对应起点，不重复计税或扣投资 |
| 边界及回归 | 验证 k ≤ 0、h ≤ −100%、T 越界、非整数年限、数值溢出、切换公司和模型、撤销确认。原两模型算例和独立草稿保持不变 |

### 12.6 外部参考与手动股价

#### 12.6.1 第三阶段 · 宏观及行业参考数据（已实现）

对应 PRD-V2 §7.4、§9.2。只维护五个全局参考集。显式维护命令 → 官方文件或 API → 分集解析与校验 → 后端 JSON 原子发布 → 只读接口。第四阶段再结合企业资料和个人假设计算，不在本阶段选择公司的最终参数。旧行业 WACC、Ke 和 PE 文件不改动，不用旧行业 WACC 回填。

##### 12.6.1.1 官方来源与单位

**美元利率。** 后端维护进程仅从环境变量 `FRED_API_KEY` 读取密钥。遵循 [API Key 要求](https://fred.stlouisfed.org/docs/api/api_key.html) 和 [使用条款](https://fred.stlouisfed.org/docs/api/terms_of_use.html)。密钥不进前端、命令行参数、样本、日志、错误、缓存或响应。只记录无密钥的官方链接、系列及渠道，不透传请求 URL 或异常原文。

1. 有非空配置时调用 [官方 observations API](https://fred.stlouisfed.org/docs/api/fred/series_observations.html)，端点 `https://api.stlouisfed.org/fred/series/observations`，指定 `series_id=DGS10`、`file_type=json`、`units=lin`、`sort_order=desc` 和 `observation_end` 截止日。读取 `observations[].date/value`，跨休市日继续查找，必要时分页。检查 HTTP 状态和错误体。
2. 未配置则直接读 [DGS10 CSV](https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10) 的 `observation_date,DGS10`。API 超时、鉴权失败、限流或无有效结果时仅尝试一次 CSV，记录降级原因。尊重限流与退避，不重复轮询。两渠道不拼接，不因回退接受更旧观测。
3. 统一校验日期与有限数值，取不晚于截止日的最新可用观测。跳过空白、点号、空值，保留真实零，按百分数除以 100 一次。保留 [DGS10](https://fred.stlouisfed.org/series/DGS10) 观测日与来源，不将服务响应时间或实时版本字段冒充发布日期。

**Damodaran。** 从[官方数据中心](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacurrent.html)及以下工作簿读取，遵循[数据使用说明](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datahistory.html)。只允许已核实的 NYU HTTPS 主机及路径，重定向逐跳检查。使用现有 `xlsx` 读取真实数值、日期和已缓存的公式结果，不执行宏或外部公式。Excel 百分比数值已是小数，文本百分数另行转换，Beta 与覆盖倍数不缩放。缓存值缺失不得按零计算。

| 数据集 | 读取位置 | 必要核对 |
|---|---|---|
| 美国隐含 ERP | [ERPbymonth.xlsx](https://pages.stern.nyu.edu/~adamodar/pc/implprem/ERPbymonth.xlsx) → `Historical ERP` | 按 `Start of month` 排序，取最新已发布且 `T.Bond Rate` 与 `ERP (T12m)` 均有效的同一行。精确匹配列名，排除调整后无风险率、可持续派息及平滑列。缺最新行时标记滞后。月初日期不等于发布日期 |
| CRP | 在数据中心国家风险栏目发现带日期及不带日期的链接，核对 `ERPs by country` 的 `Date of update`、修订说明和版本 | 按数据日期、同日修订先后选择，固定文件名和页面排序均不可靠。仅取主表 `Country`、评级、`Rating-based Default Spread`、`Total Equity Risk Premium`、`Country Risk Premium`，后者为目标值。遇下一表头停止，排除 CDS 及其他方法。缺国家值标缺失，不把未知当零 |
| 美国行业 Beta | [betas.xls](https://pages.stern.nyu.edu/~adamodar/pc/datasets/betas.xls) → `Industry Averages` | 核实美国范围、更新日、行业唯一、样本数为正。保留 `Industry Name`、`Number of firms`、Beta、D/E、有效税率、现金占比、`Unlevered beta` 及 `Unlevered beta corrected for cash`。排除汇总和历史列。优先现金调整列，不自动混用或重复剔除现金 |
| 评级及利差 | [ratings.xls](https://pages.stern.nyu.edu/~adamodar/pc/ratings.xls) → `Start here Ratings sheet` | 按类别标题及表头定位三组区间，保存原始评级对、利差、上下界、比较符和原始位置。[说明页](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/ratings.html) 仅核对版本和重合数据，不能替代缺表的工作簿。分析日期仅到月时保留该精度，无法对应版本时标待核实 |

发现较新 CRP 文件但下载失败、内部日期冲突或修订先后不明时，保留旧集并报告原因，不把已知旧文件标为最新。按国家记录原表 CRP，包括美国自身的非零值。公司增量风险默认关闭，不从表值自动推导。行业候选复用 [SIC 映射](../packages/shared/src/simple-valuation.ts) 中的精确和近似字典，校验当前版本行业名，保留匹配依据，不调用旧全市场回退逻辑。行业选择、多业务权重、再加杠杆及用户确认由 4A 实现。

##### 12.6.1.2 评级分档

本次核对的工作簿中，D11 和 D12 分别用省略第四参数的 [VLOOKUP 近似查找](https://support.microsoft.com/en-us/excel/vlookup-function) 取同一行的评级和利差。C4 的 1、2、3 分别对应大型非金融企业（A19:D33）、较小或较高风险企业（A38:D52）、金融服务企业（F19:I33，长期利息保障倍数）。这些坐标只用于样本核对，解析按表意定位，不读取示例企业的结果。

- 原表展示的比较符及近似上限照存。实际匹配以工作簿公式为准，按同类升序下界取不大于输入值的最大下界，即区间左闭右开，恰好等于下一下界进入下一档。末档依工作簿近似查找延续至更高有限值。首档以下、非有限值或类别不明不匹配。不得先四舍五入或按显示上限制造小数空档。
- 校验类别完整、原始下界严格递增、上下界次序合理、利差非负且有限、评级和利差同档。拒绝重复、交叉重叠、无法解释的断档或查找语义改变。表结构或公式无法识别时保留上版并提示复核。
- 阶段三仅验证区间映射。阶段四由用户确认类别，优先合成评级，复核同期 EBIT 和利息费用。利息缺失或非正不推导评级。金融表独立隔离。实际评级手填时只查该版本明确对应的评级与利差，无法可靠对应时不猜档。

##### 12.6.1.3 文件、接口与失败保护

- **维护入口。** [维护脚本](../scripts/maintenance/update-valuation-references.cjs) 提供 `npm run update:references`，支持指定单集及全部，复用 [行业参考脚本](../scripts/maintenance/update-industry-wacc.cjs) 的下载、本地文件输入、表头日期检查、摘要及临时文件替换方式。无后台定时器，不接入单公司 FULL。显式维护时建议按美债发布日、ERP 月度、CRP 季度、Beta 和评级年度检查，允许主动检查修订。这是检查节奏，不保证来源按该周期发布。
- **存储。** 在后端持久数据目录 `apps/api/data/valuation-references/` 保存 `risk-free-rate.json`、`implied-erp.json`、`country-risk-premiums.json`、`industry-betas-us.json`、`rating-spreads.json`。各集独立，不按 CIK 复制，不新增表或迁移。维护端可写，API 只读同一持久目录。
- **共享契约。** [MacroReferences](../packages/shared/src/valuation-v2/references.ts) 定义第三阶段五个键 `riskFreeRate, impliedErp, countryRiskPremiums, industryBetas, ratingSpreads`，1C 增加独立的 `researchLives`（§12.15.3）。每集返回 `data`、`source`（公开链接、渠道、字段、单位）、`dataDate` 及精度、`publishedAt`、`revisedAt`、`fetchedAt`、`sourceSha256`、`schemaVersion`、`parserVersion`、`version`。未知发布或修订时间为 null。版本依据来源版本、内容摘要和解析契约确定，重复检查不改变有效数据身份。时间戳用 UTC，观测日期保留来源日历。
- **发布。** 同一集互斥，下载设超时、体积和文件完整性检查。校验后在同目录写临时文件，原子替换。拒绝日期倒退、未来观察、来源结构变化和异常缺行。同日修订保留新摘要和修订依据。失败不覆盖有效载荷或其时间，只单独更新最近尝试的 `checkedAt, lastError, fallbackReason` 等脱敏状态，写入同名 `.json.status` 文件。写入失败由维护命令报错。各集独立成功或失败。
- **读取。** [ReferencesController](../apps/api/src/modules/valuation/references/references.controller.ts) 提供 `GET /api/valuation-v2/references`，不接受密钥或公司标识。返回五集，分别标记 `ready / stale / missing`，更新错误与时效分开。超过检查周期、发现更新未能发布或维护失败时，旧值需确认后采用。首次失败、文件损坏或不支持的版本返回该集 `data: null` 和原因，不阻断其他集。普通读取不写盘、不触网。按估值日排除未来观测和已知未来发布，历史可见性不明时提示，当前快照不提供历史回测保证。

**实施说明。** [来源获取](../apps/api/src/modules/valuation/references/sources.ts) 与 [工作簿解析](../apps/api/src/modules/valuation/references/workbooks.ts) 仅在维护进程中执行。按工作簿分别处理 Excel 1900、1904 日期系统及月度表的文本日期。评级与利差核对工作簿查找公式和说明页两组重合数据，分析月份用月首日期和 `precision: month` 表示，不作为发布日期。国家表仅保留有主权评级的主表范围，另列的前沿市场估算不混入。

[缓存读取与发布](../apps/api/src/modules/valuation/references/cache.ts) 采用分集目录锁和同目录临时文件替换。相同版本保留首次发布的获取时间，最近检查时间独立更新。以 UTC 当日为截止日，只读接口提供当前快照，不按历史估值日补采。DGS10 超过一个周一至周五的工作日未更新、ERP 跨月、CRP 相隔至少三个月、行业和评级表相隔至少十二个月时标记 `stale`。此提示保守处理休市与发布滞后，不代表下载失败，另查 `lastError`。月度与季度均按日历月比较。无定时任务，不按公司刷新。

#### 12.6.2 股数、价格与股权市值（4A 共用输入）

- 从申报封面按 `dei:EntityCommonStockSharesOutstanding` 的实际统计日期和类别维度识别。以最新完整同日股类组为先，合计与分项勾稽后择一。无可靠封面时查 `us-gaap:CommonStockSharesOutstanding` 的实际期末事实并明示时点，不读旧 `references.shares` 的加权稀释回退。禁止将库存股、已发行总数或年度均股混进分母。
- `prices[classId] = { price, priceDate, currency: USD, kind: manual 或 estimate, basis }`。仅用户填写，价格正且有限，日期有效且不晚于估值日，股类键在公司内唯一。按股类记录 SEC 股数、来源日期、拆股调整因子及依据。价格与股数跨拆股时只调整一次至同基准，无法勾稽则不合并。不同日期的股数和价格分别展示，避免使用价格日之后才披露的股数冒充当时已知事实。
- `E = Σ(price_i × shares_i)`。需要所有适用类别同日、同币种的价格和有效股数，未上市类别可手填有依据的估计价。不得复制目标股价格补空，不因多代码同属一个 CIK 重复累计市值。缺价或缺股数则 E 缺失，不以账面权益、估值结果或稀释后股数替代。目标类别只引用 `prices[targetClass]`，不另设安全边际价格字段。
- 本期没有第三方股票行情适配器、报价接口、历史收益序列、行情密钥、自动 Regression Beta 或相应更新任务。手动 Beta 接受个人已取得的结果。后续才评估行情授权及五年月度总回报回归，详见 PRD §10.1。

**封面提取边界。** 在 [share-classes.ts](../apps/api/src/modules/valuation/share-classes.ts) 单独处理股数。复用 [申报缓存](../apps/api/src/modules/sec/sec-filings.service.ts)、[基期来源](../apps/api/src/modules/valuation/base-sources.ts) 的身份核对和 [Inline 数值及命名空间工具](../apps/api/src/modules/revenue/parser/facts.cjs)。普通 GET 仅读取已有清单、已校验原文及财务记录，不触发下载。

1. 按 CIK、accession、正式 10-K / 10-Q、主文档、原文 hash 验证文件。以估值日已公开为限，先比较实际统计日，再核对申报日和版本。统计日不得晚于申报日。报告期末、股数统计日与申报日分别保存。最新文件缺缓存时注明缺口，不把旧申报称为最新。
2. 原通用解析器排除带维度上下文，保持不变。专用路径只接受本公司瞬时事实和可核实的普通股类别维度，兼容发行人自定义成员。以展开的命名空间、股类成员及披露名称核对稳定类别键，不依赖前缀、ticker 或行序。核实实际单位为 shares，处理 scale、符号和精度，排除 nil、非正、重复或冲突事实。相同事实只计一次，原始股数除以 10⁶ 一次。
3. 同一申报同日成组，按披露精度核对总数和互斥分项。需要独立定价时必须保留每类股数，只有合计、类别缺失或日期混杂均不能按单类处理。退回期末实际股数仍须满足类别、币种及拆股基础要求。不能用旧值掩盖已知冲突。价格组统一为估值日或以前的同一交易日期，股数须在价格日已公开。拆股前后只折算股数到价格基准，记录因子方向及证据。无法确认时暂停 E。

### 12.7 公司资本成本

#### 12.7.1 融资债务和 Kd

从 [资产负债表输入](../apps/api/src/modules/financials/balance-sheet-inputs.ts)、[债务披露](../apps/api/src/modules/financials/debt-disclosure.ts) 和 [桥接参考](../apps/api/src/modules/valuation/equity-bridge-references.ts) 取得同一时点及申报范围的 `financingDebt`。先用已核准含融资租赁的完整合计，再用互斥完整分项，必要时以原表和附注勾稽。

- `ShortTermBorrowings`、`CommercialPaper`、`NotesAndLoansPayable` 可能包含彼此或到期债务。`LongTermDebtCurrent` 与 `LongTermDebtNoncurrent` 不能再次叠加长期债务总额。检查 `LongTermDebtAndCapitalLeaseObligations` 等含租赁范围，`FinanceLeaseLiability` 或完整流动、非流动分项只补尚未包含的部分。待售债务、重分类冲突继续待核准，不用 `totalDebt` 或总负债替代。
- 按 §12.4 选择经营租赁范围。利息、债务、期限和偿债覆盖倍数都应匹配。税前 Kd 代表当前边际融资成本，禁止以历史利息除账面债务推断。
- 4B 三条 Kd 路径及失效规则见 §12.7.3。下表为 4C 定价规则，输入核准与联动见 §12.7.4。

| D 方法 | 计算与限制 |
|---|---|
| 账面近似（默认） | 采用核准账面融资债务和已启用的增量租赁债务，注明近似。缺失时不自动切方法 |
| 综合债券折现 | 取同范围年度利息 I、账面本金 B、税前 k=Kd、加权平均剩余年限 m>0。`D = I × [1−(1+k)^(-m)]/k + B/(1+k)^m`。k=0 用 `I×m+B`。整数年与年末付息求和等价，小数年按同一年金因子连续延伸并注明近似，不取整为预测年限。须有期末余额和剩余期限，不能将发行期限当作剩余期限。期限缺失可人工填写 |
| 直接输入 | 手动确认非负市场债务金额、时点、来源与租赁范围。零值必须有无债务依据，不升级历史报表核准状态 |

#### 12.7.2 4A 股权资本成本与公共资本结构（已验收）

对应 PRD §7.4.1、§7.4.3。4A 只输出 Ke 及其依赖。§12.7.1 中 Kd、债券现值与直接市场债务输入不在本次实施。参考 [第 10 讲第 8、10 页](damodaran/session10.pdf)、[第 11 讲第 2–3、9 页](damodaran/session11.pdf) 和 [Damodaran 的 Bottom-up Beta 说明](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/TenQs/TenQsBottomupBetas.htm)。

##### 12.7.2.1 计算与顺序

```text
E_i = shares_i（百万股，同拆股基础）× price_i（美元/股）
E = Σ E_i（百万美元）
D_book = 已核准融资债务 + 已核准且尚未计入的经营租赁债务增量
D = 用户确认的 D_book（4A 账面近似）
L = D / E
βU = Σ(w_i × βU_i)                 Σ w_i = 1
βL = βU × [1 + (1 − Tshield) × L]   Bottom-up
βL = manualBeta                     手动
CRP_company = 开启时采用已确认的增量，否则为 0
Ke = Rf + βL × ERP + CRP_company
```

- **资本结构只有一份。** E 和 D 独立求值，均有效后求 L。E 必须为正，D 非负，全部数值有限。L 是债务权益比，不是债务资本权重。分部业务权重、各股类市值与债股融资权重分开。公共层不读取 Ke、DCF 估值、FCFF 预测结果或手动 Beta 反推资本。
- **债务与租赁。** 取估值日可用、同一申报已核准的最近资产负债表时点，不用期间均值。复用 [基期调整](../packages/shared/src/valuation-v2/base.ts) 的 `period.investment.closing`、`capital.ending.financingDebt`、`leaseStatus` 和 `effects`。展示切至历史 FY 时不得静默用更旧 D 代替最新资本结构。期间不一致时单独匹配最新时点，无法核对则标缺失。已含融资租赁不得再加。经营租赁关闭时无需增量，开启时要求同日、`reconciled`、原债务明确排除该部分且增量可核对。采用已调整余额或从原值加增量二选一，不同时使用。仅有 `ebitOnly`、未核准或范围冲突时不允许仅靠勾选通过。债务不以总负债、普通 Total Debt 或净债务代替。正常化和研发不改变融资债务。
- **税盾。** Tshield 为用户独立填写的可实际利用边际税盾率，范围 [0,1]，考虑亏损和扣除限制。真实零须明确输入。与 4B 税后 Kd 共享同一字段，不沿用历史税率、预测经营税率或行业税率。确认 D = 0 且 E 有效时直接取 βU，不要求税盾率。未知债务永远不进入该分支。
- **行业与权重。** 调用 [betaCandidate](../packages/shared/src/valuation-v2/references.ts) 获取候选，不自动批准。单行初始权重 100%，多行使用用户确认的业务价值权重。校验每行非负、有限、行业有效且已确认，按未舍入比例检查合计 1（仅容许浮点误差 1e−8），不缩放。若参考收入，限同一 FY、范围互斥、币种一致且抵销已解释的分项。按 `分项收入 / 核对后的同口径总额` 供参考，不把产品、地区、分部及合计交叉相加，不把负抵销当行业，不自动写入权重。
- **现金与杠杆。** 使用同批美国行业 `cashAdjusted` 直接代表不含现金的业务风险，不能再除以现金比例或去杠杆。仅在现金影响可忽略且用户明确确认时整组改用同版 `unlevered`，不得逐行混用。没有同口径组合则暂停或改用手动 Beta，不自行用公司 D/E 去行业杠杆。公司加杠杆假定债务 Beta 近似零，用总 E 和毛融资债务 D 近似经营资产的融资结构。大额非经营现金、投资或重大优先股可能使近似失真，提示复核，重大优先股使两类资本结构不适用时阻断相应路径。经营现金流排除的非经营现金留待桥接独立处理，不能在这里从 E 或 D 再扣一次。
- **CAPM。** 手动分支只要求有限的最终股权 Beta 及必要宏观采用值，跳过所有行业、杠杆和现金处理。Rf 与 ERP 必须同美元未调整国债基准，独立保留日期，利率按小数、Beta 按倍数。额外 CRP 默认关闭，启用只取用户明确确认的未覆盖风险，不自动套用国家表数值。关闭是明确排除，开启后未填仍为 null。校验结果有限，展示舍入不进入计算。

##### 12.7.2.2 数据契约与模块依赖

4A 实现采用以下只读输入与页面草稿。各字段均需区分有效、待确认、缺失与无效，来源引用不能只存一个日期。

| 数据与归属 | 契约与复用方式 |
|---|---|
| 公司只读输入 | `GET /api/companies/:cik/valuation-v2/inputs` 的 `BaseInputs.capitalInputs?` 含 `cik, sic, sicDate, filing, shareClasses, shareSource, debt, issues`。SIC 来自同一 CIK 的 Submissions 缓存，日期为获取日。缺失时人工选行业。债务使用最新正式申报同日同 accession 的 [valuationCapital](../apps/api/src/modules/financials/annual-roic.ts) 结果，缺失不回退旧期 |
| 股数与价格 | `shareClasses: ShareClass[]` 含类别键、标签、展开成员、上下文、原股数、百万股数、统计日、scale、精度及估计依据要求。申报日、报告期、accession、原文 hash 和 SEC 链接共用 `filing`。优先封面，缺标签才查同份申报期末值。不能确定的维度或冲突保留缺失。股价按类别手填美元，未识别上市代码的独立类别要求估计依据。跨拆股须明确提供股数倍数及依据，不自动推断拆股 |
| 全局参考 | [MacroReferences](../packages/shared/src/valuation-v2/references.ts) 经 `GET /api/valuation-v2/references` 一次读取所需集，保留字段、来源 URL、版本、观测日、修订及获取时间。各集独立，评级表失败不阻断 Ke。收入可引用 [现有收入明细](../apps/web/src/services/api.ts) 的已加载数据，不为本卡触发额外采集 |
| 个人草稿 | 当前 UTC 日期为估值日。保留宏观个人值、日期与依据、过期版本确认、国家参考和增量开关。两种方式分别保留手动 Beta 与业务行，行业确认绑定 SIC、数据版本、状态及现金口径。价格按股类维护，债务按公司、申报、范围和金额确认。独立税盾率按小数参与计算 |
| 公共输出 | [capital.ts](../packages/shared/src/valuation-v2/capital.ts) 的 `businessBeta`、`bookDebt`、`capitalStructure`、`costOfEquity` 返回 `equityByClass, equityValue, debtValue, debtEquity, taxShield, betaU, betaL, ke` 等，可独立缺失。来源随只读输入与草稿保留。手动模式 βU 不适用。未确认 D 只显示账面参考 |

在 [base-inputs.ts](../apps/api/src/modules/valuation/base-inputs.ts) 组合输入，在 [API 客户端](../apps/web/src/services/api.ts) 复用基期请求并增加全局参考读取。在 [CostOfCapital](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/index.tsx) 组织展示，估值页面公共层按 CIK 维护一份草稿及资本结构结果。不调用 V1 `capitalWacc()`，它要求 Kd 及权重，无法独立输出 Ke。4A 不新增路由、数据库表或保存入口，采用记录先留在草稿，按 §12.10 为后续版本化快照保留字段。

##### 12.7.2.3 交互、失效与后续边界

4A 已实现单张纵向 WACC Card，股价和账面债务输入已按 §12.7.4 移至公共区。沿用 Ant Design Select、InputNumber、Table、Switch 和 Tooltip。显示原值、采用值和各自日期，明细按需查看。参考值与人工输入分列，不重复展示历史表或增加高级设置。

| 触发条件 | 处理及阻断范围 |
|---|---|
| 参考集更新、过期或缺失 | `ready` 可直接引用，`stale` 须确认该版本，`missing` 不代零。允许有依据的个人 Rf、ERP、CRP 或手动 Beta。保留个人覆盖，恢复参考须重新校验时效。未知日期明示，排除估值日后才可用的事实，跨期提示不宣称同日 |
| 行业、权重或版本变化 | 重算 βU → βL → Ke。来源版本或 SIC 候选改变须复核相关行。无效时清空依赖结果并定位到行，保留股价、债务及手动分支 |
| 股价、股数、债务、租赁或税盾变化 | 按受影响字段重算 E、D、D/E → βL → Ke。债务确认绑定 CIK、时点、申报、金额及租赁范围，任一变化须重确认。股类变化不得按索引挪用旧价格。缺一类或价格不同日清空 E，保留可算的 βU。D 缺失只阻断依赖杠杆的路径 |
| 变更 Rf、ERP、CRP 或切换模式 | 宏观采用值变化重算相应 Ke，Rf 还影响评级法 Kd。缺值不隐藏有效 Beta。非激活分支的错误不参与运算。切 Tab 保留草稿，公司切换按 CIK 隔离，revision 更新取消或忽略过期响应，不覆盖个人采用值 |
| 后续接入 | 4A 只提供已确认账面近似。4C 已扩展公共层的 D 提供方式，D 变化沿同一依赖链重算，禁止回读 Ke 求 D。后续共用 Tshield、价格与 D，不复制输入。以下等式只说明最终依赖，4A 不输出债务成本、权重或 WACC |

```text
We = E/(D+E)    Wd = D/(D+E)
WACC = Ke × We + afterTaxKd × Wd
```

后续计算要求折现底数为正。已核准无债务时直接使用 Ke，不做缺失 Kd 乘零。

#### 12.7.3 4B 债务资本成本（已验收）

对应 PRD §7.4.2。独立于 Ke、增长预测和债务市值。参考 [Damodaran 合成评级说明](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/valquestions/syntrating.htm)、[评级工作簿](https://pages.stern.nyu.edu/~adamodar/pc/ratings.xls) 的 C4、F6–F8、D10–D13，以及[第 7 讲第 5–6 页](damodaran/session7.pdf)和[第 10 讲第 10 页](damodaran/session10.pdf)。复用其分档与利差方法，不复制工作簿的非正分母占位值或循环求解租赁债务。

##### 12.7.3.1 同期利息与会计调整

1. 在 [base-inputs.ts](../apps/api/src/modules/valuation/base-inputs.ts) 组合现有只读基期接口。主基期和备选完整财年分别扩展 `BasePeriod.interestExpense?`，复用 `BaseAmount` 的百万美元金额及 `BaseSource[]`，附 `status: verified | missing | conflict | scopeUnknown` 与原因。旧响应缺字段视为待补充。缺失或冲突仍保留可用证据，采用金额为 null。个人填写的 EBIT 没有对应申报时不得自动匹配。
2. 优先读取 [valuationBaseline](../apps/api/src/modules/valuation/baseline.ts) 已存的 `interest.items`，参考 [health-ratios.ts](../apps/api/src/modules/financials/health-ratios.ts) 的来源核对。合并、无维度 USD 的 `us-gaap:InterestExpenseNonoperating` 优先，其次为核实同范围的 `InterestExpense`。仅能证实覆盖全部相关费用时使用 `InterestExpenseDebt`。同范围相同值去重，冲突暂停。排除净利息、现金付息、未来付款承诺和单独的债项利息。缓存仅有窄口径或旧版缺项时，先查已验证的同期申报，必要时在既有显式财务更新中保留 CompanyFacts 候选事实。普通 GET 不补采，不变更财务健康模块。
3. 逐段匹配当前基期原始 EBIT 的 CIK、起止日、币种、申报类型、accession、申报日和合并范围。FY 仅用完整年度。TTM = 上一 FY + 本年 YTD − 上年同期 YTD，后两项来自同份 10-Q；三段须同标签同口径，逐项核对后以原始美元复算，再除以 10⁶ 一次。切换 FY 时另取匹配的年度段。拒绝缺段、冲突、非有限值和与缓存合计不符的结果，不用 FY 利息配 TTM EBIT。仅末段可比期天数不同且已通过基期匹配的 52/53 周财年无需年化。
4. 使用 [adjustBase](../packages/shared/src/valuation-v2/base.ts) 的 `adjusted` 作为非金融企业分子，正常化和研发调整不改变利息。以损益表已费用化的利息为基准，`InterestCostsCapitalized` 仅提示可能高估保障能力，`FinanceLeaseInterestExpense` 用于核对已包含部分，禁止整项叠加。无可靠总额时不以零加分项。

| 经营租赁状态 | 匹配利息 I 与合成路径 |
|---|---|
| disabled | I = 同期报表利息 |
| reconciled | 核实与 4A 债务一致、原利息未包含该增量后，I = 报表利息 + `effects.interestChange`，只计一次。不得以 Kd 反推租赁利息 |
| ebitOnly / unavailable / 范围冲突 | 保留报表参考，暂停正式合成路径。不得将缺失的 effects 当零。实际评级与 YTM 可独立计算，但不能解除后续租赁债务范围限制 |

##### 12.7.3.2 计算及异常边界

```text
ICR = eligibleEbit / I                         I > 0
band = ratingBand(ratingSpreads, ratingClass, ICR)
preTaxKd = Rf + confirmedSpread                合成或实际评级
preTaxKd = representativeYtm                   直接收益率
afterTaxKd = preTaxKd × (1 − Tshield)
```

- **合成评级**。参考 SIC、企业性质和可用的 4A 总股权市值。工作簿提示小型企业低于 50 亿美元（E < 5,000 百万美元），仅作参考，高风险企业可选 smaller。规模未知不默选 large。金融服务优先提示 financial，必须取得长期利息及按工作簿仅加回相应长期利息的盈利口径；缺任一项不套用普通 EBIT 或总利息。所有类别须用户确认。
- **分档与适用性**。用 [ratingBand](../packages/shared/src/valuation-v2/references.ts) 按 §12.6.1.2 的未舍入下界匹配，展示原始区间、评级和利差。I 缺失、非正或异常时不匹配，不能沿用工作簿的 100000 哨兵。EBIT ≤ 0 且 I 合格时可展示实际 ICR 和表内参考档，明确确认困境适用性后才可采用利差。无匹配档不得强行封顶或兜底。已可靠确认无融资债务时返回 notApplicable，缺债务余额本身不阻断评级。
- **实际评级**。手选机构、发行人或债项、长期评级及日期，记录依据。只接受同版适用表中可明确对应的评级符号，按机构精确匹配组合标签对应侧，禁止模糊匹配、跨档插值或把短期评级直接换成长评。同符号存在多种利差时须先明确适用表。两种评级路径均须确认利差，额外股权 CRP 不进入 Kd。
- **YTM**。仅接受有日期和依据的代表性长期普通美元债年化到期收益率，不取票面利率。无需 Rf、评级表或报表利息。手动来源日期不得晚于估值日。各路径拒绝非有限值，利差不得为负，年化成本须满足 1 + Kd > 0。
- **税盾**。Tshield 在 [0,1]，按可实际利用程度填写。缺失或越界仅阻断税后值，明确填 0 时税前税后相等。既不使用预测经营税率替代，也不重复扣减租赁税盾。利率使用小数，ICR 为倍数，仅展示时舍入。

##### 12.7.3.3 契约、交互与失效

[debt-cost.ts](../packages/shared/src/valuation-v2/debt-cost.ts) 中的 `debtCost` 统一返回 `DebtCostResult`，由 shared 入口导出。复用 §12.6.1 的全局只读接口及 §12.7.2 的草稿，不新增数据库表、独立 API、外部评级服务或 AI 任务。

| 契约 | 字段与规则 |
|---|---|
| 公共输入 | 当前公司与基期、调整结果、同期利息、4A 采用的 Rf、Tshield、可用 E 和已核准无债务状态、`MacroReferences.ratingSpreads`。不依赖 Beta 方法或 Ke 是否成功 |
| 页面草稿 | `method: synthetic（默认） / actual / ytm`。独立保存类别、困境确认、评级机构与对象、符号、日期、YTM 及依据。评级路径分别保存采用确认及其绑定的来源版本、类别、评级、利差和输入身份 |
| `DebtCostResult` | `method, status, issues, interestExpense, interestCoverage, ratingClass, rating, defaultSpread, preTaxKd, afterTaxKd, sources, assumptions`。状态为 ready、partial、pending、invalid 或 notApplicable。未使用字段为 null，参考档与采用利差分开。来源记录期间、申报、参考表行号与版本、数据日期和采用依据 |
| 下游 | 仅将有效的 `preTaxKd` 交给后续综合债券定价，将有效的 `afterTaxKd` 交给 WACC，不再乘一次税盾。缺失字段不消费，账面债务与租赁核准仍独立。4C 复用此输出 |

在 [CostOfCapital](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/index.tsx) 将现有 `shield` 输入移出 Bottom-up 条件区域，与 Rf 一并置于公共区，保持唯一来源。在 Ke 下方通过 Divider 加入 [DebtCost](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/DebtCost.tsx) 子组件，按 PRD §7.4.2 动态渲染一行参数及两项结果。提示显示缺口和可切换路径，不自动改变用户方式。

- Rf 改动仅重算依赖它的 Ke 和评级法 Kd。税盾变化重算适用的 βL、Ke 和税后 Kd，不改变评级、税前 Kd 或手动 Beta。选择方式只激活对应草稿，非活动路径错误不传播。
- 公司切换按 CIK 隔离，revision 变更忽略旧响应。基期、调整、利息、类别、评级或参考版本变化时重算相关步骤，失效确认不得沿用。评级表 stale 须确认版本，missing 阻断评级法，不阻断 YTM。Rf 失效保留评级和利差参考。切换与刷新不触发外部下载。

#### 12.7.4 4C 资本结构及最终 WACC（已实现，待验收）

对应 PRD §7.4.3–4。按 §12.7.1 三种方法确定同一份 D。参考 [Damodaran 综合债券估值](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/valquestions/mktvalofdebt.htm)及[第 10 讲第 10 页](damodaran/session10.pdf)。范围限于当期资本成本，输出供后续使用。

**债务数据及核准**

- 沿用 `GET /api/companies/:cik/valuation-v2/inputs` 和 `GET /api/valuation-v2/references`。在 [base-sources.ts](../apps/api/src/modules/valuation/base-sources.ts) 复用同一正式申报的 SEC 缓存与原表。通过现有 `baseSupplement` 增加可选债务参考，按报告日、申报、币种、单位、债务范围及维度区分，保留标签、原文链接、原始值和版本。旧缓存缺字段时仅提示相关参考不可用，正常显式更新时补充。无新增表、接口、行情或自动下载。
- `LongTermDebtFairValue` 对照附注确认是否含流动部分、短借和租赁。仅作为带范围的参考，不自动拼接、不写入 [financingDebt 归一化](../apps/api/src/modules/financials/debt-disclosure.ts)。B 由 [bookDebt](../packages/shared/src/valuation-v2/capital.ts) 核准，折现时以账面融资债务近似本金，面值差异单独提示。
- 期限优先取同范围直接披露，其次按完整、互斥的到期本金明细计算 `m = Σ(本金ᵢ × 截至债务基准日的剩余年数ᵢ) / Σ本金ᵢ`。分期偿本按各笔偿付日期加权，核对本金合计与面值，保留与账面值的调节依据。读取 `LongTermDebtMaturitiesRepaymentsOfPrincipal*`、发行人扩展及附注。财年余期与未来十二个月可能重叠。无明确到期日的区间、开放尾项、旧年报之后大额增发或缺短债明细均不得直接推算全债务期限。
- `FinanceLeaseWeightedAverageRemainingLeaseTerm1` 和 `OperatingLeaseWeightedAverageRemainingLeaseTerm1` 只代表各自组合，未折现租金含利息，不能作为本金。按 §12.4 对齐本金、利息和期限，仅补未包含的租赁。无法自动核准综合期限时允许手填并标明估计依据，不能以手填期限消除本金或利息冲突。
- 从 [interest-expense.ts](../apps/api/src/modules/valuation/interest-expense.ts) 和 [debt-cost.ts](../packages/shared/src/valuation-v2/debt-cost.ts) 复用同期 FY / TTM 利息及合格租赁增量，在 Kd 模式分支前独立形成 I。实际评级和 YTM 也能读取 I，缺 I 不阻断这两种 Kd。已含融资租赁利息不追加。不得用 k×B 反推 I。大额新增融资应提示历史票息代理偏差，明确范围不一致时停用折现。
- 折现要求 B>0、I≥0、m>0、有效税前 k 且 1+k>0，均为有限数。零息须有真实依据。按 §12.7.1 计算，k≠0 时用 `x = −m × log1p(k)`、`D = −I × expm1(x)/k + B × exp(x)` 避免近零精度损失。非有限或非正结果拒绝。手动法独立于 B、I、m，需确认完整范围、金额日期及依据，禁止用手填零绕过无债务核准。

**单向计算与交互**

在 [CostOfCapital](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/index.tsx) 统一持有草稿，将 [DebtCost](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/DebtCost.tsx) 内的 Kd 计算提升至父级，子组件负责输入及展示。共享层在 `packages/shared/src/valuation-v2/` 增加纯函数，复用 `capitalStructure` 的股类定价校验、`costOfEquity` 和 `debtCost`。先独立求 E，再求 D，不从 Ke、WACC 或未完成的 D 推断评级或无债务状态。

| 输入变化 | 计算顺序及失效范围 |
|---|---|
| 股类、股数、价格、拆股 | 先算 E，更新企业类别参考，必要时重新确认。不能以价格缺失阻断独立 Kd |
| 评级、YTM、Rf、利息或 EBIT | 重算受影响的税前及税后 Kd。只有折现法使用税前 Kd 求 D。Rf 同时影响 Ke |
| D 方式、B、m、个人金额或租赁范围 | 只校验激活草稿。D/E = D ÷ E，Bottom-up βL = βU × [1 + (1−Tshield) × D/E]，再算 Ke。手动 Beta 保持不变。两种模式均重算权重和贡献 |
| Tshield | 重算适用的 βL、Ke 和税后 Kd，不改税前 Kd 或 D。缺失不能代零 |
| 公司、基期、申报或版本 | 依 CIK 隔离，忽略旧 revision 响应。债务确认绑定来源、日期、金额及租赁范围。保留个人草稿，条件变化后使依赖确认和旧结果失效 |

在同一卡片 Ke、Kd 下依次放「资本结构及权重」「WACC 计算结果」。股类定价从 Bottom-up 分支移出，仅保留一份。D 下拉框切换账面确认、折现横表或手动金额及依据。展示 E、D、D/E、We、Wd 和加权贡献。Rf、税盾和价格不重复输入，显示日期及适用范围。仅保留当前页面草稿。

**输出及适用性**

```text
We = E/(E+D)                    Wd = D/(E+D)
equityContribution = Ke × We   debtContribution = afterTaxKd × Wd
WACC = equityContribution + debtContribution
```

共享 `WaccResult` 包含 `debtMethod: book | discounted | manual`、`status: ready | incomplete | review`、`issues` 和来源及个人假设引用。可空数值字段为 `equityValue, debtValue, debtEquity, equityWeight, debtWeight, betaL, ke, preTaxKd, afterTaxKd, taxShield, equityContribution, debtContribution, wacc`。金额为百万美元，利率与权重用小数，全精度运算后格式化。税盾在 4B 税后 Kd 中只扣一次。

- `ready` 要求 E>0、D≥0、有效 Ke、D>0 时有效税后 Kd，权重在 [0,1] 且合计为 1（容差 1e−8），结果有限且 1+WACC>0。确认无债务且 E、Ke 有效时直接返回 D/E=0、We=1、Wd=0、债务贡献=0、WACC=Ke，Kd 可空。
- `incomplete` 表示必要输入缺失或无效。债务未知、零利息及未填金额都不能进入无债务分支。保留可计算分项。
- `review` 优先于普通缺失。根据已有申报证据及人工核实识别重大优先股、未厘清的可转换工具、重复归属或其他超出两类资本模型的情况。提示金融企业适用限制。不按固定比例自动判定重要性，不把混合工具直接分给 E 或 D。只有 `ready` 可输出供下游采用的 WACC，其余状态 `wacc=null`。4D 按 §12.7.5 逐项核准后才可解除对应阻断。

#### 12.7.5 4D 优先股及可转换证券（已验收）

对应 PRD §7.4.5。沿用 §12.7.4 的两类资本路径。参考 [Damodaran 混合证券拆分及优先股成本，第 56 页](https://pages.stern.nyu.edu/~adamodar/pdfiles/eqnotes/valpacket1spr17pg2.pdf#page=56)。强制转换按权益成本计量、固定优先股 Beta 近似为零及转换权按 Ke 加权均为本项目简化假设，不代表精确证券定价。

**申报识别与数量核准**

由 [special-securities.ts](../apps/api/src/modules/valuation/special-securities.ts) 复用 [debt-references.ts](../apps/api/src/modules/valuation/debt-references.ts)、[share-classes.ts](../apps/api/src/modules/valuation/share-classes.ts) 和 [base-inputs.ts](../apps/api/src/modules/valuation/base-inputs.ts)。复用估值 inputs GET、申报缓存及显式更新，优先核对最新适用 10-K / 10-Q 封面、权益变动表、债务及股本附注。仅自动读取已缓存的相关 8-K（3.03 发行、8.01 季后融资）。424B5 仅供人工核查。GET 不补采，不新增表、行情服务或 AI。来源变更按 CIK、accession、原文 hash 和解析版本隔离。

1. 按发行主体和系列连接封面证券名称、`dei:TradingSymbol`、交易所、类别维度及附注。使用 `PreferredStockSharesOutstanding`、`PreferredStockValue`、`ConvertibleDebt*` 等作为线索。排除公司持有的外部证券、仅授权额度及未执行配售。仅有金额或名称不能确认分类。公开存托股与其底层优先股只建一个头寸，不混入普通股。
2. 优先使用截至报价日已公开的最近可靠在外量，按统计日核对发行、增配执行、回购、提前转换、注销、拆股及存托比例变化。发行量只作起点。缺精确余额时允许有依据地确认延用数量并标记估计；明确冲突、已知变动未对账时阻断。保留原文单位、scale、decimals、context 和原始数值。合并与系列核对时考虑舍入区间，不反推虚假精度。同申报同系列同事实重复出现只取一次，不叠加汇总与分项。
3. 统一记录每份存托股代表的底层股数 r>0。底层股数 = 存托份数 × r，底层每股股息 × r = 每份股息。市值和收益率各自使用同一种报价单位。债券按每百元面值报价时先换算整体金额并核对净价、应计利息、币种和日期，无法核对则要求有依据的完整市值。

**契约及组件**

| 位置 | 实际字段及责任 |
|---|---|
| `CapitalInputs.specialSecurities?` | 每系列见 [Security](../packages/shared/src/valuation-v2/securities.ts)，包括 id、ticker、title、kind、ratio、issued、outstanding、quantityDate、annualDividend、rate、liquidation、conversion、cappedCall、bondTerms、sources 和 issue。转换条款保留日期、对应股类、转换区间及原文片段。来源含链接、申报日和 hash。季后融资提示另存于 subsequentFinancing |
| `WaccInputs` | 一份 `priceDate`，普通股与证券按稳定 ID 保存独立价格、采用数量、估计依据及确认。另保留可转债纯债收益率与来源。适配 4A 时将公共日期传给现有各类报价校验，旧日期冲突要求重新确认。非报价型债务估值日独立 |
| `WaccResult` | 保留原普通股 E 和最终融资债务 D，扩展 `equityBase, preferredValue, mandatoryValue, conversionOptionValue, debtClaims, preferredClaims, totalCapital, securityResults[], estimated, warnings`。逐项返回采用数量、市值、纯债与权益分量、成本、权重、贡献、确认及来源。equityWeight 仅为普通股权重，另列混合权益分量；汇总权益权重不再累加一次。金额百万美元，数量百万报价单位，利率为小数 |
| 共享计算与前端 | 在 `packages/shared/src/valuation-v2/` 新增证券分解纯函数，接入 [capital.ts](../packages/shared/src/valuation-v2/capital.ts) 与 [wacc.ts](../packages/shared/src/valuation-v2/wacc.ts)。在 [CostOfCapital](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/index.tsx) 将多类价格日提至报价表上方，按 PRD 动态展示系列行、确认及实际权重。无特殊证券时不增加输入。保留现有人工风险标记，无批量放行开关 |

**计算顺序**

设 E 为当前普通股市值，Pᵢ 为永久优先股市值，M 为强制可转换优先股总市值。仅在完整核实某类不存在或不适用时省略该项。

- 永久优先股要求固定永续股息、正价格及可核实单位。Kpᵢ = 年度每单位股息 / 价格。浮息、欠息、重大赎回或其他非标准条款进入复核。
- 强制转换须核对转换义务和现金替代权。按市值并入权益成本组前单独确认，不能用名义股息率或当前收益率替代总回报。未确认时不输出 WACC。
- 对普通可转债 j，Vⱼ 是完整证券市值，yⱼ 是同币种、信用风险、期限匹配的非转换债年有效收益率。按实际剩余年数折现未转换合同现金流，应计口径一致。不得用含期权的 YTM 代替 yⱼ。先从 4C 账面本金、年度利息及期限明细或手动完整市值中移除已含的整券，按选定方式重算其余债务 Dother。不可从折现后的组合市值直接减账面本金。历史 ICR 不重复添加模拟票息。范围不能分离、特殊回售或复杂结算无法处理时停止拆分。

```text
Bⱼ = Σₜ (票息ⱼₜ + 偿本ⱼₜ) / (1+yⱼ)^t
Oⱼ = Vⱼ − Bⱼ                   要求 yⱼ > −1，0 < Bⱼ ≤ Vⱼ
D = Dother + ΣBⱼ               Q = E + M + ΣOⱼ
P = ΣPᵢ                        V = Q + D + P
βL ≈ βU × [1 + ((1−Tshield) × D + P) / Q]
Ke = Rf + βL × ERP + 已确认额外国家风险项
WACC = (Ke × Q + afterTaxKd × D + Σ Kpᵢ × Pᵢ) / V
DebtClaims = D + ΣOⱼ = Dother + ΣVⱼ
Preferred = P + M
```

- 普通股、强制转换、转换权、纯债及各永久优先股权重分别用 E、M、ΣOⱼ、D、Pᵢ 除以 V。展示 D/E 与加杠杆 D/Q 时明确分母。沿用低债务 Beta 假设，固定优先股风险不可忽略时须复核。手动 Beta 不二次加杠杆。4B 税后 Kd 只作用于 D 一次，优先股和转换权无税盾。确认 D=0 时省略债务及税盾项，但 P 仍参与计算。
- 改价或改变数量、存托比例、条款、转换状态、债务范围或税率后按分解 → Q、D、P → βL、Ke → 权重和贡献顺序重算。按 CIK、系列、申报版本、价格日和采用依据绑定确认。换日旧价须复核。来源冲突、未解决的特殊标记或负期权价值保持 review，不截零。普通缺参为 incomplete。旧缓存只有 special 标记时继续阻断。仅所有项已核准、E 和 V 为正、结果有限且权重守恒时可 ready，近似另标 estimated。已知季后重大融资须核对或明确确认采用较早口径，未解决重复计入风险不能靠确认绕过。
- 供 §12.9 使用的当前索偿权按 DebtClaims 和 Preferred 各扣一次。转换前不追加潜在转换股数，不再通过员工期权扣项扣同一转换权。实际转换后按同一时点更新在外股数与剩余索偿权。股息不扣 FCFF。封顶看涨期权记录成本、标的、封顶价及潜在影响，不以历史成本替代现值或重复扣除，不承诺净稀释精度。

### 12.8 终值及经营资产价值（第五阶段，已验收）

对应 [PRD-V2 §7.5–7.6](PRD-V2.md)。[第8讲第6、8–11页](damodaran/session8.pdf#page=6)用于核对显性增长与再投资。[第9讲第4–6页](damodaran/session9.pdf#page=4)说明永续价值时点、名义增长上限与成熟条件，[第7–8页](damodaran/session9.pdf#page=7)说明成熟企业风险、持续超额回报及 g/ROIC。固定显性折现率、暂停未完成过渡及非负 g 是本期产品限制。

#### 12.8.1 计算依赖与数据契约

[BaseFinancials](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/index.tsx) 已管理预测与资本成本草稿。通过 useProjection 和 prepareCapital 将 [Forecast](../apps/web/src/pages/CompanyDetail/Valuation/Forecast/index.tsx) 两条输入组装路径及 [CostOfCapital](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/index.tsx) 的计算结果提升到共同父级。按当前公司、期间、revision、会计调整、活动模型及采用参数派生同一份结果，分别传给原展示组件与同级 [TerminalValue](../apps/web/src/pages/CompanyDetail/Valuation/TerminalValue/index.tsx)。组件不从展示文本读数，也不通过异步回填传递结果。

- 复用 [forecastCashFlows](../packages/shared/src/valuation-v2/forecast.ts) 和 [calculateWacc](../packages/shared/src/valuation-v2/wacc.ts)，一次输入变更每条受影响链只算一次。预测时保留对应 `ForecastAssumptions` 与基期利润率，避免解析 issues 文案推断是否成熟。
- [terminal.ts](../packages/shared/src/valuation-v2/terminal.ts) 核对目标过渡与长期资本结构并计算 TV。[discount.ts](../packages/shared/src/valuation-v2/discount.ts) 的 prepareDiscount 复用显性折现行，修改稳定参数只重算稳定结果及汇总。operatingAssets 提供同一路径的直接调用。仅使用内存数据，不新增接口、表、缓存、下载或生成任务。
- 金额为百万美元，利率与权重为小数，年份从 1 开始。缺失用 null，保留真实零，显示前不舍入。结果保留 status、issue、estimated、公式版本 terminal-v1 和 inputs，可追溯上游报价日期、个人覆盖及特殊工具确认。ready、pending、invalid、review 分别表示可计算、缺参、输入无效、待核准。估算标记独立于状态。

| 共享契约 | 主要字段与职责 |
|---|---|
| StableAssumptions | growth、roic、operatingTaxRate、mode（independent / linked）、growthApproval（仅确认超 Rf 的增长假设）。独立草稿含 leveredBeta、preTaxKd、debtWeight、shieldOverride、按系列保存的 preferred（weight、kp）及 structureApproval |
| StableCapitalCost | linked、ke、preTaxKd、afterTaxKd、shieldRate、equityWeight、debtWeight、可选优先股分量、wacc。沿用模式引用原 WaccResult，不重算两类权重 |
| TerminalResult | last（含 yearIndex 及末年数据）、首年 ebit、nopat、rate、investment、fcff、terminalValue、cost 及状态提示 |
| DiscountYear | yearIndex、fcff、wacc、factor、presentValue。终值独立存储，避免重复进入 rows |
| OperatingAssetResult | rows、explicitPV、terminalPV、operatingAssetValue、terminalShare、terminal、各分段状态及共同输入标识 |

#### 12.8.2 长期资本结构与稳定 WACC

默认 independent。复用 [capital.ts](../packages/shared/src/valuation-v2/capital.ts) 的 CAPM 及 §12.7 的税后成本和权重规则。共享第四阶段采用的 Rf、ERP、额外国家风险项（关闭才取零）。稳定 Beta 是用户确认的有杠杆股权 Beta，不按 D/E 再加杠杆。税前 Kd 以美元同期限评级利差或当前 Kd 为参考，用户确认。经营税率 Ts 与税盾率 Tshield 分离，后者未覆盖时联动公共值。

```text
Kes = Rf + βLs × ERP + 额外国家风险项
KdAfterTax_s = Kds × (1 − Tshield)
We = 1 − Wd − ΣWpᵢ
WACCs = Kes × We + KdAfterTax_s × Wd + Σ(Kpᵢ × Wpᵢ)
```

- 检查有限数、0 ≤ Ts < 1、0 ≤ Tshield ≤ 1，沿用 4A/4B 的有效输入限制。各权重非负、We > 0、权重和误差 ≤ 1e−8。只有确认 Wd=0 才可省略债务成本与税盾。税盾仅作用于债务一次。沿用模式直接取当前 ready 且有限的 WACC，继承估算及限制。切换保留独立草稿，非活动草稿不参与运算。
- 复用 §12.7.5 的分类、转换日期、纯债/转换权及采用依据。独立模式有特殊工具时，按稳定期起点核对存续情况。用户确认届时已转换的权益计入目标权益，无需再次加入转换权。仍按权益近似的成分须经 4D 核准并明确确认。纯债只进 Wd 一次。存续永久优先股按系列采用确认的 Wp 和 Kp，Kp 参考每份固定年股息/同单位价格，不享受税盾。未确认去向、重叠、条款冲突或不适用时保持 review。不得用独立模式绕过当前资本核准发布经营资产价值。
- 仅在特殊工具存在时展示长期归属与必要权重。按申报身份、转换条款、稳定起点及采用范围绑定确认。改变年限或证券状态须重新核对。稳定参数不反写显性期。只因当前股价变化而独立长期假设仍有效时，重算折现，不改变独立 TV。

#### 12.8.3 成熟检查及稳定首年

只接受同一期且 ready 的正式预测，n 为正整数，恰有 n 条连续年度记录并有有限 EBIT 和 FCFF。FY / TTM 均按基期结束后每满十二个月为一年。禁止拼接其他模型、过期 revision 或模型三 previewRows。

| 模型 | 进入稳定阶段的检查 |
|---|---|
| 再投资驱动 | 不延续显性期的 b、增量回报或增长率。末年 FCFF 为负可继续，末年 EBIT 必须为正 |
| 新增投资与效率提升 | 比较末年 ROIC 和目标值。初始与目标不同且 m > n 时暂停 TV，不延续效率增长 |
| 营收与营业利润率 | 比较末年与目标利润率。起止不同且 m > n 同样暂停。达到目标后保持末年利润率。亏损未转盈不可进入稳定期 |

过渡检查采用未舍入值，起止相同不因 m > n 误阻断。提示当前值、目标值和剩余 m−n 年。保留预测及显性折现，不强行改目标或插年。基期会计调整须通过 §12.5 原有完整性门槛，稳定期以同范围末年 EBIT 起算，不再加回研发、租赁或重复计算末年投入。

```text
EBIT(n+1) = EBIT(n) × (1 + gs)
NOPAT(n+1) = EBIT(n+1) × (1 − Ts)
bs = gs / ROICs
Reinvestment(n+1) = NOPAT(n+1) × bs
FCFF(n+1) = NOPAT(n+1) − Reinvestment(n+1)
TV(n) = FCFF(n+1) / (WACCs − gs)
```

稳定 EBIT、NOPAT 和税后新增投资 ROICs 必须为正，0 ≤ gs ≤ ROICs 且 gs < WACCs。超同币种 Rf 需确认，绑定 g 和采用的 Rf。g=0 时 bs=0。g=ROICs 且分母有效时 bs=1、TV=0。不得将末年 NOPAT 按新税率重复征税。小正利差保留原精度，低于 0.5 个百分点时提示敏感性，不人为扩大分母。逐步检查有限值，不发布溢出结果。

#### 12.8.4 年末折现、局部状态与页面

```text
DF(t) = (1 + WACCe)^(−t)                    t = 1…n
PV(t) = FCFF(t) × DF(t)
explicitPV = Σ PV(t)
terminalPV = TV(n) × DF(n)
operatingAssetValue = explicitPV + terminalPV
terminalShare = terminalPV / operatingAssetValue   仅分母 > 0
```

显性期固定采用第四阶段 ready 的有限 WACCe > −1。折现因子必须为正且有限。第 n 年末 TV 与第 n 笔 FCFF 同时折现，稳定 WACC 只进 TV 分母。终值占比允许超过 100%，提示显性期净现值为负。拒绝非有限结果，禁止用部分合计替代经营资产价值。

| 变化或缺口 | 保留及失效规则 |
|---|---|
| 显性 WACC 不可用 | 保留预测和可独立核准的稳定结果及 TV。所有现值、总值及占比清空，沿用模式 TV 同时失效 |
| 稳定成本或 g 无效、过渡未完 | 保留可算的显性明细及合计。缺稳定成本时仍可展示条件完整的首年现金流。终值及依赖项置空 |
| 模型、年限、会计调整变化 | 重新检查完整序列、成熟条件及稳定起点，清除过期尾行。显性税率改变重取预测，稳定税率改变仅重算稳定首年及下游 |
| 公共参数或价格变化 | 按实际引用重算两阶段成本。仅稳定参数改变不重建显性折现行。公司切换、更新中及旧响应按 CIK、期间和 revision 隔离，不显示上一批结果 |

WACC 下方单张「终值及经营资产价值」Card，按 PRD §7.6 五区顺序用 Divider 和横向表格呈现。复用现有数字、比率格式化及状态提示。表尾终值行独立标明 n 年末，突出经营资产价值。无逐年 WACC 表单或股权调整。

### 12.9 估值调整、股份稀释、每股内在价值及安全边际（第六阶段设计）

#### 12.9.1 八项来源及计价范围

复用 [披露候选](../apps/api/src/modules/valuation/bridge-disclosures.ts) 的定位能力。八项在同一张表中按固定方向汇总，输入非负金额。每项保留参考额、估值采用额、来源和范围。先判断该项目是否已进入经营价值，再判定独立计价金额。合计与分项通过申报、上下文及组成来源排重，不按金额相等去重。无法自动判断时由用户明确采用或确认无需调整。未完成必要项目时不发布完整股权价值。

| 调整 | 方向 | 事实与采用约束 |
|---|---|---|
| Cash | 加 | `CashAndCashEquivalentsAtCarryingValue`，剔除必要经营及不可自由支配部分。不默认全额，不引入固定比例 |
| Marketable Securities | 加 | `MarketableSecuritiesCurrent`、`MarketableSecuritiesNoncurrent`、`ShortTermInvestments` 等按实际明细与合计勾稽。通用 `MarketableSecurities` 必须查流动性、限制及重叠范围 |
| Minority Holdings | 加 | `EquityMethodInvestments`、`OtherLongTermInvestments`、`LongTermInvestments` 为候选。确认对外非控制持股、分离混合资产及已预测收益，账面值仅作近似 |
| Other Non-operating Assets | 加 | 附注及用户有依据估计。闲置资产等逐项确认，经营资产、商誉不重复加回 |
| Debt | 减 | 按 §12.7.5 引用 DebtClaims，未拆分可转债时等于 D。融资租赁、选择融资化的经营租赁只包含一次 |
| Non-controlling Interests | 减 | `MinorityInterest` 及可赎回明细，仅在合并 FCFF 包含外部权益对应业务时扣。核对总额是否已含分项，不能与对外持股抵销 |
| Other Liabilities | 减 | `LossContingencyAccrualCarryingValueCurrent`、`AccruedIncomeTaxesNoncurrent`、养老金缺口等仅为候选。剔除已进经营税、NWC、债务或预测的负担，未确认税收利益不直接全额累加 |
| Preferred Equity | 减 | `PreferredStockValue`、`ConvertiblePreferredStockNonredeemableOrRedeemableIssuerOptionValue` 等与附注核对发行主体、清偿权和转换状态。已扣索偿对应转换股份不再进入分母 |

#### 12.9.2 SEC 候选与只读契约（6A，6B 补充激励）

沿用 [base-inputs.ts](../apps/api/src/modules/valuation/base-inputs.ts) 及 §12.10.1 的公司 inputs。6A 在 `BaseInputs` 增加可选 `adjustmentReferences`。后端不写入个人决定，不从 V1 取默认采用值。实际字段见[共享契约及计算函数](../packages/shared/src/valuation-v2/equity-adjustments.ts)。

```text
AdjustmentReferences = { cik, accession, asOf, filed, url, hash, version: "bridge-v1",
  rows: Record<cash | securities | holdings | otherAssets | debtClaims |
               nci | otherLiabilities | preferredClaims, AdjustmentRow> }
AdjustmentRow = { amount: number|null, components[], scopes[], issue?, conflict? }
AdjustmentFact = { tag, context, id, member, raw, scale, decimals, amount, scope }
```

- [提取器](../apps/api/src/modules/valuation/valuation-adjustments.ts) 复用第四阶段最新正式 10-K/Q 的已校验原文与解析树。按 SEC 申报身份、CIK、时点、USD、维度、scale 和 decimals 核实，统一返回百万美元。TTM 不累加资产负债表余额。合并余额以无维度事实为主，仅识别明确的投资类别和限制范围。精度不同的重复事实须在较粗精度舍入一致，才取精确值。
- 从已有 `valuationCache.data.bridgeDisclosures` 补充同申报、同期间且带唯一 USD 事实的 CompanyFacts 候选，不承接无来源的合成余额。旧缓存缺该段时仍可从已缓存原文读取。缺原文或解析失败则不发布此参考段，GET 不下载、不写回。FULL 仍走已有估值缓存及原文更新路径，不新增表或独立缓存。
- `scopes` 仅列组成参考额的项目。总额、受限子集和附注核对项可出现在 `components`，但不再求和。跨行同一范围阻断合计。长期混合投资需债券及权益明细完整勾稽，短期投资与通用证券并列时需核对现金小计。无法识别维度、受限范围或预测覆盖时不推定经济价值。其他资产仅给待售候选，其他负债的诉讼准备仅是待确认参考。第 5 行账面参考直接读取 `capitalInputs.debt.financingDebt`。
- 6B 已在同一 inputs 接口的 `capitalInputs.awards?` 返回激励参考，不改变 6A 金额契约。旧缓存无有效原文或缺少本字段时保留缺失，不阻断已核准的实际股数。

#### 12.9.3 采用值与普通股价值（6A）

沿用 §12.2 的参考与个人假设分离规则。每行以固定键绑定方向，内存草稿保存 `mode, amount?, basis?, confirmedAgainst`，派生参考、采用值、范围冲突和待复核状态。状态为待处理、待复核、无效或可用，另存估算标记。只有有限非负采用额可参与合计。

1. 联动行只读。取与经营价值同一轮的 `WaccResult.debtClaims = D + sec.options`、`preferredClaims = sec.preferred + sec.mandatory`。前者的 options 仅指可转债转换权，拆分后 D 已包含纯债、已移除原整券。后者包含权益近似的强制转换证券市值。不得再扣原券、经营租赁、合约本金或账面优先股。第四阶段未核准、跨期确认撤回或工具未分类时，不能根据空列表或中间零值确认无索偿权。保留封顶看涨条款和未计量风险，不用历史成本推断当前价值。
2. 一键采用只选当前未决且来源完整、范围已确认、无冲突或限制、经济计量适用的行。金额可得不代表可自动采用。账面代理、限制折价、经营必需部分和未预测义务由用户核实。存在限制时行内提示，明确处理依据后才可采用。无需调整须主动确认，金额记 0，保留判定原因。手动输入不可清除未解决的重复范围。取消选择恢复待处理。
3. 对接 [discount.ts](../packages/shared/src/valuation-v2/discount.ts) 的 `OperatingAssetResult`，仅接受同公司、同版本且有效的 `operatingAssetValue`。保留上游近似及风险标记。分别检查完整四行再求和，缺失时可显示另一组已算合计和上游结果，禁止以部分和发布普通股价值。

```text
A = cash + securities + holdings + otherAssets
L = debtClaims + nci + otherLiabilities + preferredClaims
FirmValue = operatingAssetValue + A
CommonEquity = FirmValue − L
```

#### 12.9.4 稀释与每股价值（6B）

[第 11 讲](damodaran/session11.pdf) 第 2–10 页讨论现金、交叉持股、合并少数权益及其他索偿权。第 3 行按我方拥有的权益价值加回，不直接加被投资企业全部资产。第 6 行按外部股东享有的经济价值扣减。用账面值近似需要个人确认。[第 12 讲](damodaran/session12.pdf) 第 8 页涉及投票权与控制权，项目不自动估算投票权溢价。须确认分红、清算等经济权利可等同分配，多股类无法确认时保留公司总价值，停止每股链路。

[第 13 讲](damodaran/session13.pdf) 第 9–11 页比较完全稀释、库存股及期权独立计价。课程中把行权收入计入分子的简化式为 `(V + ΣNᵢKᵢ)/(S + ΣNᵢ)`，有忽略时间价值等局限。项目优先保留扣除期权经济价值再除实际股数的途径，由用户提供有依据的价值。首版默认不额外调整是产品简化，不代表期权价值为零。

- 用 [capital.ts](../packages/shared/src/valuation-v2/capital.ts) 已核实的股类集，`S = Σ(sharesMillions × splitFactor)`。沿用第四阶段拆股依据，同口径无需拆股时因子为 1。按股类去重，所有股数有效且为正，存托凭证和底层股不能同时计数。禁用 EPS 分母。经济权利确认绑定股类与权利版本。
- 互斥契约 `none | adjustedShares(totalMillions, basis) | independentOption(valueMillions, basis)`。依次取 `(Vd,Sd) = (CommonEquity,S)、(CommonEquity,totalMillions)、(CommonEquity−valueMillions,S)`。总股数须 ≥ S，扣减额须 ≥ 0，均须有限并有依据。仅计算活动分支，禁止独立扣值后再扩大分母。每股内在价值 `I = Vd / Sd`，美元/股。
- 个人判断已授予未结算奖励中的净增量，排除已发行、已结算及重复包含的部分，核实服务条件、绩效、代扣及行权收入。未来常态股权薪酬继续进入经营成本，核对旧奖励剩余费用是否已纳入预测。不得把授予日价值、未摊费用直接当现时索偿权。独立期权法不能同时追加 RSU 股数，未覆盖的奖励标记限制。强制转换及已拆券对应股份均排除，未来转股假设不改变当前扣减法。若实际已转换，先更新第四阶段证券与实际股数并复核时点。

**6B 实现。** [激励提取](../apps/api/src/modules/valuation/employee-awards.ts) 复用第四阶段的正式定期报告缓存与解析树。最新季报没有可用余额时尝试最近已缓存的对应正式年报，整份引用并注明历史日期，不混合两期余额。只读 GET 不补采。每条记录保留 `cik, accession, asOf, filed, url, hash, context, tag, member, kind, sharesMillions, strike`。

- 核对 CIK、报告日 instant、US-GAAP 命名空间、股及 USD/股单位与 scale。标签公共前缀为 `ShareBasedCompensationArrangementByShareBasedPaymentAward`。取 `OptionsOutstandingNumber` 与同一上下文的 `OptionsOutstandingWeightedAverageExercisePrice`，不加可行权、预计归属等子集。取 `EquityInstrumentsOtherThanOptionsNonvestedNumber` 的无维度合计或单一 AwardTypeAxis 的已识别类别。去重并排除冲突、业绩上限、分批与中位情景。标签类别可能合并多种奖励，仅作参考。
- [共享计算](../packages/shared/src/valuation-v2/intrinsic-value.ts) 只接收 6A 未舍入金额、第四阶段实际普通股与报价及个人草稿。库存股近似为 `ΔS = N × max(0, 1 − K/P)`，确认后用 `S + ΔS`，不再加行权现金。该方法忽略期限、价格分布及归属风险。限单类、无未解决拆股差异且期权数、行权价、对应报价为正，报价不早于披露。价外参考增量为零，缺失仍为 null。多股类不猜测激励所属股类。
- [同卡稀释区](../apps/web/src/pages/CompanyDetail/Valuation/EquityValue/Dilution.tsx) 用 `DilutionInput` 保留当前方式、两套独立草稿、目标类和经济等权确认。确认绑定申报、股类、股数与拆股因子，人工估计另绑定激励披露，库存股采用额再绑定报价和价格日期。无效时保留草稿，清空依赖输出。仅改变等权目标类不改变股数和估值。上游普通股价值失效时绝不沿用旧每股值。不涉及快照写入。

#### 12.9.5 边际、联动与快照边界（6C，已实现待验收）

- `EquityValue/index.tsx` 只计算一次 `intrinsicValue`，稀释区与 [SafetyMargin](../apps/web/src/pages/CompanyDetail/Valuation/EquityValue/SafetyMargin.tsx) 共享同一结果。后者只维护本地百分数草稿，调用共享 `safetyMargin(I, price, targetPercent)`，返回有效报价、比例形式的隐含边际、美元参考价及目标越界标志。仅展示时把隐含边际乘 100。等待上游刷新时隐藏结果，切换 CIK 重建草稿。估值页末尾独立渲染六组固定问题。
- 读取第四阶段 `prices[targetClass]`、公共价格日和估算标志。报价需同口径、有限且为正。仅当 I 有限且 > 0 时，`impliedMargin = 1 − price / I`，负值原样展示。目标输入百分数 p，有限且 0 ≤ p < 100，`requiredMargin = p / 100`，`referencePrice = I × (1 − requiredMargin)`。复用 [targetBuyPrice](../packages/shared/src/margin-of-safety.ts) 时传百分数 p，不能再次除百。内部不提前舍入，仅显示时格式化。缺报价与缺目标各自阻断对应结果，若报价影响上游 WACC 则整条依赖链失效。非正 I 保留数学值，两个边际输出为空。无效股数、溢出或非有限结果一律 null 并附原因。
- 在 [BaseFinancials/index.tsx](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/index.tsx) 管理 `useProjection` 和 `prepareCapital`，稳定期草稿保留在终值组件，将 [TerminalValue](../apps/web/src/pages/CompanyDetail/Valuation/TerminalValue/index.tsx) 的 `prepareDiscount(input)(stable)` 结果共享给两张卡。复用同一 WACC 对象，禁止重新估计债务、从显示文本读数或缓存旧现值。第四阶段价格、税盾、债务或证券变化按依赖重算，显性或稳定 WACC 改变即重算经营资产价值。调整行变化只重算桥接及下游，稀释不回写权重，切等权目标类仅更新报价与边际，改目标仅重算参考价。
- `confirmedAgainst` 对应 CIK、事实版本、组成、范围及相关上游假设的指纹。FULL 或基期变更只使依赖发生变化的决定待复核，保留输入草稿但清空失效结果。纯折现率变化不撤销无关决策。切换公司隔离草稿并丢弃迟到响应。上游失败不回显旧公司或上次有效结果。
- 第七阶段按 §12.10.2 准备 `references.adjustments/awards`、`inputs.bridge/dilution/targetClass/requiredMargin`、`results.equity`。引用同一快照的股类、日期、价格组、资本结果、经营资产价值及公式版本。结果包含 A、L、FirmValue、CommonEquity、Vd、S、Sd、I、两项边际结果、状态、估算与原因。保留实际使用的事实、确认依据及冲突，不复制可编辑价格。第六阶段只在内存计算，不实现保存。

### 12.10 API、保存与更新

#### 12.10.1 接口与计划

复用公司解析与 CIK 隔离，服务端用稳定 `companyId` 关联。以下含已实现的基期、全局参考数据读取和计划新增的能力，均不改变 §4、§9 或 §10 的现有接口。

| 请求 | 数据与副作用 |
|---|---|
| `GET /api/companies/:cik/valuation-v2/inputs` | 返回 §12.15 的 BaseInputs 和 §12.16 的 reinvestment，4A 已增加 §12.7.2.2 的 capitalInputs，6A 已增加 §12.9.2 的可选 adjustmentReferences，后续按需扩展为只读组合 `company, financialRevision, checkedAt, baseCandidates, annual[], capitalSnapshots, shareClasses, segments, disclosures, issues`。优先复用现有财务读取函数，不在后端回调多个 HTTP 接口。缺失只标原因 |
| `GET /api/valuation-v2/references` | 按 §12.6.1.3 返回五个本地参考集（1C 另附可选 researchLives，见 §12.15.3）、版本、时效和失败状态。无报价或历史行情字段 |
| `GET /api/companies/:identifier/valuation-v2/snapshot` | 第七阶段计划。返回本公司已保存快照和 revision，尚未保存返回空。不同代码映射同一公司，恢复已存目标股类，不用当前 URL 静默替换 |
| `PUT /api/companies/:identifier/valuation-v2/snapshot` | 第七阶段计划。提交 `expectedRevision, schemaVersion, calculationVersion, sourceVersions, inputs, references`。核验身份、日期、单位、来源和有效分支，服务端按所提交且可验证的快照复算，返回落库版本及结果。技术结构错误拒绝；业务缺口可保存为未完成，不能标记完整 |

不提供股票报价、股价历史或自动回归路由。普通读取不启动 SEC 获取、FULL、第三方拉取或 AI。首版显式维护宏观及行业参考，财务资料沿用公司更新入口。公司数据缺失时保留可手动操作部分。

#### 12.10.2 独立持久化

拟在 [Prisma schema](../apps/api/prisma/schema.prisma) 增设 `CompanyValuation`，字段为 `id`、唯一 `companyId`（关联 `Company.id`，限制级联删除）、`revision`、`snapshot Json`、`createdAt`、`updatedAt`。一家公司一份当前估值，股类是快照上下文。第七阶段才通过独立迁移增加，不修改 `ValuationCache`、`OwnerEarningsEstimate` 和 `ResearchReport`。

```text
snapshot
  schemaVersion, calculationVersion, status, valuationDate
  identity    companyId, cik, targetClass
  sources     实际使用的原始事实、类别、日期、版本、来源和单位
  references  归一化值、缺失原因、采用的外部参考行及其发布时间
  inputs      模型、开关、个人覆盖、按股类的价格和日期、各项采用值
  results     各中间结果、年度序列、最终结果、未完成原因
```

1. 快照保存复算所需的事实和有效值，不能只存指向可变缓存的链接。只保存允许使用的必要参考行，不复制整份财报。引用旧快照时服务端核对同公司已存事实。若未保存的客观参考版本已经变化且无法重验，返回冲突并保留草稿，不偷偷替换为新值。
2. 首次创建依靠唯一约束，后续按 `companyId + expectedRevision` 在事务内条件更新并递增。并发冲突返回 409，不覆盖另一窗口。保存失败保留输入，上一次成功记录不变。未完成状态保存有效参数和局部结果，不存 NaN 或旧的依赖结果。
3. 打开时恢复保存当时的价格、日期、模型、公式版本和结果，单独显示参考是否更新。版本不支持时只读展示可识别的历史结果，需用户明确确认才能按新版复算，不重标原版本。版本号用于解释快照，不建立多版本历史管理。
4. FULL 复用同一批 SEC 资料，估值基础更新失败保留旧有效期间并暴露失败。外部参考按集更新。两者均不写个人快照。用户明确采用最新参考时重新核对期间、股类、拆股及覆盖冲突，保留手填值并提示重新确认错配项。重算只更新草稿，显式保存才落库。

### 12.11 前端和计算联动

沿用 [公司详情入口](../apps/web/src/pages/CompanyDetail/components/CompanyResearchSections.tsx)、[API 客户端](../apps/web/src/services/api.ts) 和 Ant Design。计划在 `apps/web/src/pages/CompanyDetail/Valuation/` 纵向组织 `BaseFinancials`、`HistoricalReinvestment`、`Forecast`、`CostOfCapital`、`TerminalValue`、`EquityValue` 及 PRD §7.9 的 `PersonalReflection`。复用金额格式化、表格、Tooltip 和加载反馈，不增加编辑器。估值说明文字仍由用户在研究报告独立记录。

第七阶段计划统一维护 `saved / draft / latestReferences`。下拉选择方法，会计调整使用独立开关。历史只展示当前步骤需要的十年参考及有效样本数。公式与明细使用实际采用值，核准范围和缺口按需查看。单一价格编辑点在资本结构，结果卡只读显示同一价格、日期及股类。第六阶段在终值卡后新增一张「估值调整及内在价值」卡，Divider 分隔三个区域。八行表列为调整项目、方向、财报参考值、实际采用值、状态及说明，行内按需编辑，Tooltip 放口径和依据，重大限制始终可见。下方两组紧凑横表展示股权与稀释、单价与边际。底部独立思考卡复用财务分析的单列样式及 PRD §7.9 六组文案。

| 变化 | 重算与保护 |
|---|---|
| 基期、正常化、研发、租赁 | 重算调整后基期，不改变十年历史报表值和样本数。后续阶段仅重算依赖该变化的预测、保障倍数、D、WACC 和价值链。已手填的预测假设不被参考平均值替代 |
| 年限、模型、增长假设 | 重建恰好 n 行，删除失效的尾年结果，联动稳定期和现值。保留非当前模型草稿但不使用 |
| 股价、日期、股类、实际股数 | 复核价格组，重算 E、权重、适用的杠杆 Beta、Ke、WACC 及全部现值和边际。手动 Beta 不被覆盖。仅更换目标类不重复添加股份 |
| Rf、利差、Kd、期限、D | 仅重算依赖的 Kd 分支及债券现值、杠杆、折现和桥接。直接 YTM 不受利差变化影响 |
| 稳定参数、独立桥接金额、稀释、要求边际 | 分别从稳定期、桥接、每股、参考价向下重算。调整股数不改变 E，要求边际不改变内在价值 |
| 公司、Tab、刷新 | 按公司和请求代次隔离响应，取消或忽略旧请求。切 Tab 保留草稿，离开未保存估值时提示。刷新恢复已保存版本，不静默自动保存。FULL 的 revision 只更新候选参考 |

### 12.12 数据基线与验证样本

以下为专项调研时的本地缓存基线，金额为百万美元，数值只用于回归对照。实际验收按申报身份和期间重新比对，不硬编码公司，不把现有缺口永久固定为预期。

| 公司 | 基期结束日、收入 / EBIT | 十年完整 FY | R&D / D&A 有值年数 | 期末资本 / ROIC 年数 | 当前已核准融资债务 |
|---|---|---|---|---|---:|
| AAPL | 2026-09-26 FY，478,834 / 158,063 | 2017–2026 | 10 / 10 | 7 / 6 | 81,567 |
| GOOGL | 2026-09-30 TTM，471,098 / 156,976 | 2016–2025 | 7 / 0 | 6 / 4 | 129,823 |
| MSFT | 2026-09-30 TTM，346,445 / 163,191 | 2017–2026 | 9 / 10 | 9 / 8 | 106,454 |
| KO | 2026-10-02 TTM，51,054 / 15,337 | 2016–2025 | 0 / 10 | 0 / 0 | 未核准 |

- 四家公司十年收入、EBIT、税率参考、NOPAT 和现金 CapEx 均有值。完整非现金 ΔNWC 均未核准，不能将部分小计改名。旧财务健康年度保障倍数覆盖依次为 0、1、1、1 年，不代表原始年报都缺利息。
- AAPL 检查独立利息缺口及非流动有价证券 80,213。GOOGL 检查 D&A 分拆、非上市证券及优先股，封面 A/B/C 分别 5,888、827、5,579 百万股，合计 12,294。仅用测试价格验证同日多股类，不能把单一价格当作全部类别的真实报价。
- MSFT 检查非自然财年、35,481 普通债务与 70,973 融资租赁合计及现金 CapEx 资产范围。KO 保留待售处置组债务冲突、通用证券标签和最新租赁资料缺口，核对封面 4,301.902335 百万股可独立于旧桥接缺失取得。地域收入不能自动当业务权重。
- 缺失要区分缓存版本、未提取、聚合接口无覆盖、原文未单列、范围冲突与公式不适用。输入可用但接口未输出或页面未展示属于契约或展示缺口。无可靠依据不宣称企业不存在该项目。

### 12.13 七阶段交付与验收

后端预计在 `apps/api/src/modules/valuation/` 内隔离 V2 读取、参考和保存服务。下表共享计算文件相对 `packages/shared/src/valuation-v2/`，前端分区见 §12.11。各阶段用固定输入或上一阶段的输出契约独立验证，测试用模拟值一律标明，不成为产品默认值。

| 阶段与范围 | 前置依赖 | 数据与预计模块 | 独立验收标准 | 阶段后仍需处理 |
|---|---|---|---|---|
| 1 基期与调整 | 已核准申报、年度与季度缓存 | `contracts`、`base`、`adjustments`、后端 inputs、BaseFinancials。先定快照字段和来源键 | 四家公司 FY/TTM 匹配，收入或 EBIT 无法配对时整体回退。1A–1E 见 §12.15.6。研发滚动、税款不变、租赁排重、两项并用、正常化排重、同季缺失与整组切换均有测试 | 研发历史断档、租赁折旧及新增资产无法普遍分拆 |
| 2A 历史再投资及投入资本 | 阶段 1 基期、期间、来源和调整状态 | §12.4.3–6 的财务适配、余额核对、共享计算与纵向展示 | 按 §12.13.1 独立复算，核对十年 FY、基期及参考隔离 | D&A、混合营运资本、资产范围和历史债务允许缺失 |
| 2B 三种预测（已实现，模型三待验收） | 阶段 1 基期、2A 参考与独立个人假设 | `forecast`、Forecast | 验证 n=1、变更年限、效率下降、亏损转盈、负 FCFF、资本回收及缺历史 ROIC 时使用个人假设 | 参考值不得自动采用 |
| 3 宏观与行业参考（已实现） | 阶段 1 来源及版本契约，可与阶段 2 并行 | `scripts/maintenance/`、本地参考 JSON、后端 references。仅 FRED 和 Damodaran | 按 §12.13.3 离线核对官方 API、CSV、工作簿及缓存，不依赖真实密钥 | 数据发布滞后、定义变化、企业风险敞口仍需判断 |
| 4A 股权资本成本（已验收） | 阶段 1 基期及阶段 3 参考，独立于预测模型 | 股类解析、公共资本结构、两种 Beta、Ke | §12.13.4 独立验收，不依赖 Kd、完整债务估值或 WACC | 多行业权重、未上市股类价格、适用税盾和账面债务近似须确认 |
| 4B 债务资本成本（已验收） | 阶段 1、3 和 4A 公共参数 | 同期利息、debt-cost、WACC 卡片内债务区域 | §12.13.5 三条路径独立验收 | 利息披露、金融企业口径、可利用税盾及代表性债券须核实 |
| 4C 资本结构及最终 WACC（已实现，待验收） | 阶段 1、3、4A 和 4B | §12.7.4 债务参考、共享计算及 CostOfCapital | §12.13.6 三种 D、权重及联动独立验收 | 期限、特殊资本结构及部分披露需核实，不扩大历史债务修复 |
| 4D 优先股及可转换证券（已验收） | 4A–4C 及发行披露 | §12.7.5 证券识别、分解、共用价格日及 WACC | §12.13.7 四家公司与独立算例 | 不处理复杂期权定价，不放行未核准工具 |
| 5 终值与经营资产（已验收） | 阶段 2B 预测序列、阶段 4 WACC 或固定样本 | `terminal`、`discount`、TerminalValue、OperatingAssetValue | §12.13.8 十二组算例、成熟检查、资本核准与折现保护 | 长期回报、稳定税率与首年衔接仍由个人判断 |
| 6A 八项调整与普通股价值（已验收） | 阶段 4、5 或冻结结果 | SEC 参考、equity-adjustments、EquityValue | §12.13.9 加减、排重、批量采用、缺项阻断 | 受限投资与非上市权益需判断 |
| 6B 稀释及每股价值（已验收） | 6A 或固定普通股价值、4A 股类 | 激励附注、intrinsic-value、同卡稀释区 | 三种方式互斥，股类确认及稀释敏感性 | 无自动期权定价及非等权分配 |
| 6C 边际与联动（已实现待验收） | 6B 或固定每股价值、4A 报价 | 同卡价格区、PersonalReflection、父层联动 | 五组结果、切换 WACC、价格与边际隔离、个人思考 | 假设仅在当前页面有效 |
| 7 保存恢复与整体迁移 | 阶段 1–6 契约冻结及跨模块依赖清单 | Prisma 独立迁移、snapshot 服务、页面草稿与保存、详情挂载、旧入口退役 | 同一快照往返一致，冲突不覆盖、保存失败保留、跨公司隔离、FULL 不覆盖。四家公司及原模块回归通过后才能退役 V1 页面 | 旧记录清理另行确认。股票行情接入与自动回归 Beta 仅列后续版本 |

#### 12.13.1 第二阶段 2A 独立验收

**合成算例，百万美元。** 假定资产范围均已核准。现金 PP&E 80、独立无形投入 12、未包含的新增融资租赁资产 8、完整 D&A 40，净投入为 60。期初 NWC 30、期末 52，其中并表增加 5、汇兑减少 1，经营性变化为 `52 − 30 − (5 − 1) = 18`。同范围现金影响应为 −18。EBIT 200、税率 25%、收入 900、期初/期末 IC 为 400/500，假定无其他独立计价差异。

| 情况 | NOPAT | 净资本支出 | 再投资 | 再投资率 | 平均 IC | ROIC | 销售资本比 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 报表口径 | 150 | 60 | 78 | 52.00% | 450 | 33.33% | 1.80 |
| 仅研发资本化，研发资产 20 → 30，税款不变 | 160 | 70 | 88 | 55.00% | 475 | 33.68% | 1.70 |

- 核对重分类前后 `NOPAT − 再投资` 均为 72。切换正常化只改变利润及相关税额。经营租赁分别测试只有 EBIT、缺新增投入、未核准税盾、债务已含及三开关同时启用；关闭后恢复原值，历史不变。
- 测试混合收购、重叠合计、缺期初、重大未解释余额差、单独 PP&E 参考、非正分母、真实零、负投入、超过 100%、空样本及百分比仅换算一次。缺期初 IC 时保留符合条件的期末销售资本比。验证 52/53 周、同季 TTM、旧缓存、公司切换及更新隔离。
- 以 §12.12 四家公司逐年核对来源及缺失原因。AAPL 不截断负参考净额；GOOGL 缺完整摊销时不以 PP&E 替代；MSFT 检查非自然财年、融资租赁新增与经营租赁分离；KO 检查混合付款和待售处置组债务。调研时 40 个 FY 的现金流缓存均为部分覆盖，不预设修复后覆盖率，不以样本金额编写生产判断。

#### 12.13.2 整体验收可复算样例与回归门槛

合成样本，单位同 §12.2。基期 EBIT 100，预测一年，经营税率 20%，b=50%，新增回报 10%。股数 10 百万，单一股类同日手动价 40，D=100，Rf=4%，ERP=6%，手动 Beta=1，无额外 CRP，YTM=5%，税盾率 20%。稳定增长 2%，稳定 ROIC 10%，稳定税率 20%，稳定 WACC 8%。除债务外七项明确确认无需调整，无额外稀释，要求边际 30%。

```text
EBIT1 = 105    NOPAT1 = 84    Reinvestment1 = 42    FCFF1 = 42
E = 400    Ke = 10%    KdAfterTax = 4%    WACCe = 8.8%
NOPAT2 = 85.68    FCFF2 = 68.544    TV1 = 1,142.4
OperatingAssetValue = (42 + 1,142.4) / 1.088
```

按未舍入现值扣除债务 100、除以 10 百万股后核对。以下仅为显示精度。

| 手动股价 | 经营资产价值 | 每股内在价值 | 参考价 | 隐含边际 |
|---:|---:|---:|---:|---:|
| 40 | 1,088.60 | 98.86 | 69.20 | 59.54% |
| 50 | 1,086.61 | 98.66 | 69.06 | 49.32% |

仅改股价为 50 时，E=500、显性 WACC=9%，独立稳定 WACC 仍为 8%，终值金额不变但现值及两项价格结果须重算。清空价格不得残留上次市值或隐含边际。

共享层做纯函数边界及单位测试，API 用离线申报、参考夹具及隔离数据库测试读取和并发保存，Web 验证联动、请求隔离和失败恢复。阶段七复测六个 Tab、竞争优势 ROIC、财务健康利息与净债务、管理层资本配置、年度 AI 缓存、研究报告及 FULL 的客观数据刷新。验证估值不生成 AI 任务、不发起股票行情请求。按阶段执行相关测试，整体交付执行 `npm test`、`npm run typecheck`、`npm run lint`、`npm run build:api` 和 `npm run build:web`。不以迁移或清除真实用户数据作为验收前提。

另外设置三组独立断言，避免单一样例掩盖时点错误。

- 研发 L=2，按从旧到新依次投入 20、40、60。当期摊销 30，资产从 50 增至 80。纯重分类且税款不变时，NOPAT 和再投资各增 30，FCFF 不变。
- 效率模型 b=40%，首年 ROIC 从 10% 降至 9%，投资贡献 3.6%，效率贡献 −10%，总增速 −6.4%。禁止先对两项各自复利再相乘。
- 模型三基期收入 100、利润率 −10%，两年转至 10%，收入年增 10%，k=2，税率 20%。首年 EBIT 与税额均为 0，FCFF 为 −5。第二年收入 121、NOPAT 9.68、再投资 5.5、FCFF 4.18。

#### 12.13.3 第三阶段独立验收

固定脱敏 JSON、CSV、数据中心链接及最小 Excel 夹具，模拟网络和时间，使用临时数据目录。以下日期、行数和数值只作版本样例，不写入生产选择逻辑。

| 场景 | 通过条件 |
|---|---|
| DGS10 | 有测试密钥时 API 成功不再请求 CSV。无配置直接 CSV。模拟 400、429、超时、空结果，验证一次降级及两路失败。跨休市日跳过空白与点号，排除截止日后观测，5.04 转为 0.0504。日志、异常、JSON、前端产物和接口不含测试密钥 |
| ERP | 2026 年 12 月样本选 T.Bond 4.96% 对应的 3.97%，不选调整列 4.19%。更换 DGS10 日期不改写月度 ERP 日期或数值 |
| CRP | 打乱固定 1 月版、4 月版、7 月版链接顺序，选 7 月 1 日数据并保留 7 月 9 日修订说明。中国取 0.87%，不取总 ERP 5.07% 或 CDS 法 0.61%。美国原值 0.22% 不自动作为额外公司风险 |
| Beta | 2026 年 1 月样本 94 个行业，Computers/Peripherals 保留 1.31 与 1.32，优先后者。检查精确、近似、无匹配、汇总行、重复行业及某列缺失 |
| 评级 | 大型非金融表 2.9999995 仍落 BBB、利差 1.11%，3 恰落 A−、0.89%。较小或较高风险表 4 落 BBB。测试各档下界、首尾、缺类、错误排序和公式变化，不按金融表回填普通企业 |
| 存储及接口 | 首次无缓存、部分成功、重启、重复维护、并发更新、下载截断、旧版倒退、损坏文件分别验证。失败保留旧日期与版本并提示，其他集可用。连续 GET、跨公司及 FULL 对五类源的下载次数均为零，个人假设不变。无需真实凭证、付费服务、AI、数据库迁移或公司 WACC 计算 |

**核对记录（2026-12-29）。** [离线回归](../apps/api/tests/valuation-references.spec.ts) 覆盖 API 分页、CSV 降级、工作簿日期与字段、评级边界、并发、版本回退及只读 GET。官方 API 返回的 DGS10 观测为 12 月 24 日 5.04%，ERP 为 12 月 3.97%，国家表为 7 月 1 日版、7 月 9 日修订，共 157 项。1 月 5 日美国行业表有 94 个行业，1 月评级表三类各 15 档。DGS10 和国家表触发时效提示，五集均成功写入。以上只作本次核对，不是运行时默认值。

#### 12.13.4 第四阶段 4A 独立验收

固定调研缓存，股数单位百万股，E、D 单位百万美元。以 2026-12-29 为示例估值及价格日，**股价、行业确认、业务权重、税盾率均为演示假设**。模拟确认 12 月 24 日 DGS10 5.04% 和 12 月 ERP 3.97%，采用 1 月 5 日行业表原始精度。Tshield = 21%，CRP 与经营租赁调整关闭，已核准的账面债务经用户确认。按实际申报身份做夹具，若资料更新则独立复算，禁止硬编码公司、日期或金额。

| 公司、申报与股数统计日 | 股数 × 假设单价 → E | D（期末）及 D/E | 行业确认 → βU / βL / Ke |
|---|---|---|---|
| [AAPL 10-K](https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm)，10-23 | 14,532.182 × 250 → 3,633,045.50 | 81,567（09-26），2.2451% | 3571 精确候选 Computers/Peripherals → 1.324587 / 1.348081 / 10.39% |
| [GOOGL 10-Q](https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm)，10-21 | A 5,888 × 300 + B 827 × 295（估计）+ C 5,579 × 298 → 3,672,907 | 129,823（09-30），3.5346% | 7370 近似候选 Computer Services → 0.961701 / 0.988555 / 8.96% |
| [MSFT 10-Q](https://www.sec.gov/Archives/edgar/data/789019/000119312526436133/msft-20260930.htm)，10-22 | 7,426.194552 × 400 → 2,970,477.8208 | 106,454（09-30），3.5837% | 7372 精确候选 Software (System & Application) → 1.248199 / 1.283538 / 10.14% |
| [KO 10-Q](https://www.sec.gov/Archives/edgar/data/21344/000162828026067844/ko-20261002.htm)，10-26 | 4,301.902335 × 70 → 301,133.16345 | 10-02 待售处置组范围未核准，D、D/E 缺失 | 2080 无匹配，手选 Beverage (Soft) → 0.575465 / — / — |

- **AAPL**：不用期末 14,532.259 替代封面。FY2026 产品及服务 355,533、123,301 对总收入 478,834 的占比约 74.25%、25.75%，不自动分配行业。
- **GOOGL**：核对 scale = 6、发行人自定义 C 类和同 CIK 别名。B 类缺估计依据、缺价或任一类异日，E 及杠杆结果留空。FY2025 三项业务合计 402,963，套期损益 −127，总收入 402,836，不能机械归一化。改为个人假设 Advertising 80%、Software (System & Application) 20%，βU ≈ 1.056048、βL ≈ 1.085536、Ke ≈ 9.35%。
- **MSFT**：35,481 普通债务已与 70,973 融资租赁合并，不再加一次。模拟经营租赁仅核准 EBIT 时阻断 D，完整且未重复时只加一次增量。关闭恢复原结果。
- **KO**：股数可独立于旧期末缺口取得，地域收入不作行业权重。切换手动 βL = 1.20，Ke = 9.804%，展示 9.80%。无需补债务或税盾率即可计算。
- **共同回归**：覆盖缺失及过期参考、个人覆盖和恢复、CRP 开关与防重复、未确认行业、负权重或合计不等于 100%、普通与现金调整列混用、拆股基准、真实零债务及未知债务、税盾率越界、非有限值和公司切换。用测试替身更换 D，验证 Bottom-up 自动联动而手动 Beta 不变。验证未覆盖全局缓存、无下载或付费调用，前三阶段结果不变。无需建设 4B、4C 即可执行。

**实施核对。** [回归测试](../apps/api/tests/valuation-v2-capital.spec.ts) 覆盖股数、股类定价、拆股、权重和资本结构联动。四家公司使用缓存与上述演示假设在浏览器复算。GOOGL 价格日期不一致和权重未配平时只清除依赖结果。KO 在 Bottom-up 下保留 βU，手动输入后可独立计算 Ke。行业及重大优先股适用性、跨拆股和未上市估值依据仍由用户核实，页面草稿不跨刷新保存。

#### 12.13.5 第四阶段 4B 独立验收

**实现范围。** [同期利息匹配](../apps/api/src/modules/valuation/interest-expense.ts) 读取估值缓存和[SEC 补充事实](../apps/api/src/modules/valuation/base-sources.ts)。常规显式更新通过现有 baseSupplement 保留候选。通用 InterestExpense 另需同期间原表独立利息费用行证明。InterestExpenseDebt 单独出现暂不核准。金融企业专用盈利与长期利息暂不具备，保留人工评级或 YTM。4B 不写入研究数据或新增存储。

以 §12.13.4 同批缓存为基准，金额为百万美元。三项会计调整关闭，模拟用户确认大型非金融企业、2026-01-01 评级表对应利差和 2026-12-24 的过期 Rf 5.04%，个人 Tshield = 21%。以下为调研复算预期，非实际机构评级或程序默认值。新版本按来源重算。

| 公司与基期 | EBIT | 同期利息 | ICR | 合成评级 / 利差 | 税前 / 税后 Kd |
|---|---:|---|---:|---|---|
| AAPL FY 2026-09-26 | 158,063 | 缺少可靠总额 | — | — | — / — |
| GOOGL TTM 2026-09-30 | 156,976 | 736 + 2,778 − 438 = 3,076 | 51.0325 | Aaa/AAA · 0.40% | 5.44% / 4.2976% |
| MSFT TTM 2026-09-30 | 163,191 | 3,051 + 870 − 698 = 3,223 | 50.6333 | Aaa/AAA · 0.40% | 5.44% / 4.2976% |
| KO TTM 2026-10-02 | 15,337 | 1,654 + 1,098 − 1,223 = 1,529 | 10.0307 | Aaa/AAA · 0.40% | 5.44% / 4.2976% |

- **AAPL**：未来利息承诺和票面利率不能补分母。用演示评级 A2/A、利差 0.78% 验证 5.82% / 4.5978%；再输入演示 YTM 6%，验证 6% / 4.74%，移除 Rf 和评级表仍成立。
- **GOOGL**：不加回已资本化利息。切 FY2025 后使用 129,039 / 736，恢复 TTM 时不得保留 FY 分母。正常化及研发调整仅改变分子。
- **MSFT**：融资租赁利息已含，不再追加。经营租赁仅有约 851.85 的 EBIT 估算时不得发布正式合成结果。另用已勾稽夹具验证分子、分母各加一次合格增量。
- **KO**：两个同值标签只取一次，融资债务余额未核准仍允许算 ICR。改选 smaller 并确认后应为 Aa2/AA、0.55%、5.59% / 4.4161%。
- **共同回归**：大型表 8.4999999 与 8.5 分属 AA 和 AAA。覆盖负利润、零或负利息、真实无债务、长期利息缺失、期间与申报冲突、过期版本、无映射评级、两种 Beta × 三种 Kd 切换、税盾唯一入口及清空、个人草稿隔离。4A 算例不变，不执行 4C。

**复算与页面验证。** 四家实际缓存的主基期结果与上表一致。GOOGL 三年研发资本化后 ICR 约 59.25，利息仍为 3,076。KO 切至 FY2025 后 ICR 为 8.3204，大型表对应 Aa2/AA，切换基期后需重新确认。AAPL 两种手动路径、MSFT 经营租赁阻断和公共参数联动均已验证。回归用例见[同期利息及 Kd](../apps/api/tests/valuation-v2-debt-cost.spec.ts)和[公共参数与六种组合](../apps/web/tests/valuation-v2-debt-cost.test.ts)。

#### 12.13.6 第四阶段 4C 独立验收（已实现，待验收）

复用 §12.13.4–5 的固定缓存、股数和演示价格。按 AAPL 250、GOOGL A/B/C 300/295/298、MSFT 400、KO 70 美元计算。采用各公司单行业现金调整 βU，KO 手选 Beverage (Soft)。Rf 5.04%、ERP 3.97%、额外 CRP 关闭、税盾 21%，确认参考版本，三项会计调整关闭。单位为百万美元。价格、YTM、手填期限及市值均为测试假设，不设为默认值。

| 样本 | E 与债务依据 | 独立验收预期 |
|---|---|---|
| AAPL FY 2026-09-26 | E=3,633,045.50，B=81,567。票据公允价值 64,000 仅作参考 | I 缺失，手填期限仍不能折现。账面法配演示 YTM 6%，税后 4.74%，We/Wd≈97.80%/2.20%，WACC≈10.27% |
| GOOGL 2026-09-30 | E=3,672,907，B=129,823，I=3,076。票据公允价值 114,900 | 不沿用旧年报期限或融资租赁 7.9 年。两类算术对照 We/Wd≈96.59%/3.41%、约 8.81%。强制可转换优先股未核准时必须为 review，正式 WACC 为空。缺 B 类估计依据时 E 也为空 |
| MSFT 2026-09-30 | E=2,970,477.8208，B=35,481+70,973，I=3,223。普通债务公允价值 29,300 | 账面法 We/Wd≈96.54%/3.46%，WACC≈9.93%。不套用融资租赁 13 年。手填综合 6.5 年、税前 Kd 5.44% 后 D≈92,702.60，D/E≈3.1208%，βL≈1.2790，Ke≈10.12%，Wd≈3.03%，WACC≈9.94%。租赁本金与利息各计一次 |
| KO 2026-10-02 | E=301,133.16345，I=1,529，待售组范围未核准。长期债务公允价值 35,398 | 账面及折现法缺 B，Kd 可算。模拟独立核实完整范围、手填 D=42,000，We/Wd≈87.76%/12.24%，WACC≈7.18%。切回账面法恢复缺失，原始债务仍为空 |

共同测试覆盖两种 Beta × 三种 Kd × 三种 D。验证零利率与近零利率、小数及非法期限、尾项和期间重叠、真实零债务与未知债务、税盾只扣一次、经营租赁仅完成 EBIT 时阻断、手动 Beta 不随 D 变化。校验未舍入权重、贡献之和、公司隔离、输入清空和旧缓存降级。回归 4A、4B 与三种 FCFF 模型，页面访问不触发下载或 AI 调用。验收不依赖第五阶段。

**实施核对。** [共享 WACC 计算与结果契约](../packages/shared/src/valuation-v2/wacc.ts)由现有 [CostOfCapital](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/index.tsx) 使用。`calculateWacc` 返回 `WaccResult`，其中 `inputs` 保留采用参数和申报引用，`cost` 保留 Kd 依据。只有 `ready` 且 WACC 非空可消费。页面草稿按 CIK 隔离，不跨刷新持久化。

- [债务参考](../apps/api/src/modules/valuation/debt-references.ts) 组合最新同一申报的补充事实与本地 Inline XBRL，保留 `capitalInputs.debtReferences`。直接期限只接受明确涵盖全部融资债务含融资租赁的综合期限。逐笔法要求相同债项上下文中的准确到期日与面值一一匹配，合计与 B 一致，按剩余天数 / 365.25 加权。启用增量经营租赁后不沿用原范围自动期限。四家公司均需个人估计综合期限。
- 本地 SEC 数据配合上表演示假设完成页面复算。AAPL 10.27%，MSFT 账面 9.93%、折现 9.94%，KO 手填完整市值后 7.18%，切回账面恢复缺失。GOOGL 识别到在外优先股，WACC 保持空白。已识别的正数优先股或可转换债务保守进入复核；未覆盖的混合资本由用户标记。未建设混合证券定价或重要性自动判断。
- 回归依据包括[债务参考与期限](../apps/api/tests/valuation-v2-debt-references.spec.ts)、[Kd 与三种债务估值](../apps/api/tests/valuation-v2-debt-cost.spec.ts)及[公共输入与展示](../apps/web/tests/valuation-v2-debt-cost.test.ts)。

#### 12.13.7 第四阶段 4D 独立验收（已验收）

**GOOGL，金额百万美元。** [FY2025 年报](https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm)仅授权、未发行。[发行完成公告](https://www.sec.gov/Archives/edgar/data/1652044/000119312526259830/d36818d8k.htm)确认 2026-06-05 每系列发行 167.5 + 25 = 192.5 百万份存托股。每份代表 1/20 股，两系列共 19.25 百万底层股。[Q3 季报](https://www.sec.gov/Archives/edgar/data/1652044/000165204426000084/goog-20260930.htm)的取整 19 百万股及重复事实不能相加或倒推精确份数。清算额 19,250、账面 18,023 和每份名义年股息 50 × 6.25% = 3.125 美元均不能代替报价或 Ke。

[Series A](https://www.sec.gov/Archives/edgar/data/1652044/000119312526257690/d159942d424b5.htm) 与 [Series B](https://www.sec.gov/Archives/edgar/data/1652044/000119312526257702/d152175d424b5.htm) 预计于 2029-05-15 前后强制转换。每底层股分别对应 2.2520–2.8160 股 Class A、2.2740–2.8420 股 Class C。保留 20 个交易日最终均价窗口、提前转换、反稀释及现金或股票付息条件。封顶看涨期权历史成本 1,011，初始封顶价分别为 532.6704、527.7974 美元，不以最大毛转换股数代替净稀释。

2026-12-24 同日历史收盘价仅用作验收输入，来源为 [GOOGL](https://finance.yahoo.com/quote/GOOGL/history/)、[GOOG](https://finance.yahoo.com/quote/GOOG/history/)、[GOOGM](https://finance.yahoo.com/quote/GOOGM/history/) 和 [GOOGN](https://finance.yahoo.com/quote/GOOGN/history/)。普通股沿用 10-21 封面数量，B 类假定与 A 同价。存托股假设自发行以来无数量变化。按 09-30 账面债务作明确确认的跨期对照，不直接加上 [11 月欧元债](https://www.sec.gov/Archives/edgar/data/1652044/000119312526449835/d174184d8k.htm)和[加元债](https://www.sec.gov/Archives/edgar/data/1652044/000119312526475973/d91615d8k.htm)。该情景不代表报价日精确资本结构。

```text
E = 5888 × 292.91 + 827 × 292.91 + 5579 × 289.20 = 3,580,337.45
M = 192.5 × 43.74 + 192.5 × 43.07 = 16,710.925
Q = 3,597,048.375    D = 129,823    V = 3,726,871.375
βL = 0.961700999 × (1 + 0.79 × D/Q) ≈ 0.989121
Ke = 5.04% + βL × 3.97% ≈ 8.9668%
WACC = (Ke × Q + 5.44% × 0.79 × D) / V ≈ 8.8042%
```

| 公司 | 回归通过条件 |
|---|---|
| GOOGL | 未确认数量、跨期假设或权益近似前不发布。确认后普通股、强制转换和债务权重约 96.0682%、0.4484%、3.4834%，显示约 8.80% 并标记估计。撤销确认、缺任一价格或变更报价日后旧结果失效。用 §12.13.6 原输入且未分类时仍为 review |
| AAPL | 沿用 §12.13.6 股价及 YTM，10.27%。不新增特殊行。利息缺失仍不能折现 |
| MSFT | 不将持有的外部优先股识别为自身融资。账面法 9.93%、6.5 年折现法 9.94%，融资租赁只计一次 |
| KO | 账面债务未核准仍为空。手填完整市值 42,000 后为 7.18%。切换公司无残留证券、报价或确认 |

独立夹具采用手动 Ke 对应的已加杠杆 Beta。E=800、D=100、P=100、Ke=10%、税后 Kd=4%、每股年息 3、价格 50 时 Kp=6%，WACC=9%。另测 Bottom-up 加杠杆中 P 不减税。可转债总市值 110、一年后付息 5 并还本 100、纯债收益率 5% 时 B=100、O=10，DebtClaims 增加 110，转换股份不增加。验证已含整券的原债务排重、负差额、到期转换、存托比例倒置和历史版本失效。以上均以契约断言验收，不依赖后续估值页面。

**实施核对**。使用本地申报与上述手动报价在浏览器复算，GOOGL 为 8.804163%（页面 8.80%，估计），撤销确认或换日后清空结果。AAPL 为 10.27%，MSFT 为 9.93% / 9.94%，KO 账面法缺失、手动法 7.18%。永久优先股及可转债用独立测试验证。

**自动化边界**。自动分类限发行人封面可识别的证券。只有单一优先股系列且在外股数事实精确、一致时才自动换算数量。GOOGM、GOOGN 分别以成交公告与季报勾稽后的发行量作候选，数量日期为核对报告期，发行日期看公告。后续回购、转换、未上市工具和复杂结算条款仍需人工核实。可转债按整券含息市值输入，缺少结构化本息时在 [Securities.tsx](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/Securities.tsx) 提供剩余本息日期、金额、纯债收益率及排重依据。按实际天数/365 折现。原债务无法排重时不输出 WACC。仅保留当前索偿权及相关条款，不推算净稀释。

#### 12.13.8 第五阶段独立验收（已验收）

**冻结输入。** 采用调研时四家公司缓存，三项会计调整关闭，金额为百万美元。测试可直接注入下表完整精度的显性 WACC（小数），集成测试再由 §12.13.6–7 同一版参考及手动报价重建。不得将演示值设为生产默认值。

| 公司 | 基期截止 | Revenue | EBIT | 显性 WACC | 第四阶段口径 |
|---|---|---:|---:|---:|---|
| AAPL | FY 2026-09-26 | 478834 | 158063 | 0.1026777416602176 | 账面法，YTM 6% |
| GOOGL | TTM 2026-09-30 | 471098 | 156976 | 0.08804162862254193 | §12.13.7 两系列权益近似，稳定期假设已完成转换 |
| MSFT | TTM 2026-09-30 | 346445 | 163191 | 0.09933663605693109 | 账面法，含融资租赁 |
| KO | TTM 2026-10-02 | 51054 | 15337 | 0.07175000603623799 | 手动债务市值 42000 |

三模型均预测 5 年，经营税率 20%。模型 1 再投资率 40%、新增 ROIC 15%。模型 2 再投资率 40%、ROIC 从 15% 线性过渡至 20%，过渡 5 年。模型 3 营收增长 6%、营业利润率从基期 EBIT/Revenue 线性过渡至 30%，过渡 5 年，销售资本比 2 倍。

稳定期统一 g=2.5%、ROICs=10%、Ts=25%。独立计算采用 Rf=5.04%（2026-12-24）、ERP=3.97%（2026-12-01）、额外 CRP 关闭、Beta=1、税前 Kd=5.44%、税盾率 21%、目标债务权重 20%、无存续优先股。应得 Ke=9.01%、税后 Kd=4.2976%、WACCs=8.06752%、bs=25%。

| 公司 | 模型 | EBIT₅ | FCFF₆ | TV₅ | 显性现值 | 终值现值 | 经营资产价值 | 终值占比 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| AAPL | 1 | 211523.95 | 121956.78 | 2190504.52 | 337512.35 | 1343696.27 | 1681208.63 | 79.92% |
| AAPL | 2 | 292815.97 | 168826.71 | 3032350.27 | 409503.67 | 1860100.14 | 2269603.81 | 81.96% |
| AAPL | 3 | 192236.37 | 110836.28 | 1990765.78 | 472267.92 | 1221172.81 | 1693440.74 | 72.11% |
| GOOGL | 1 | 210069.30 | 121118.08 | 2175440.41 | 348595.36 | 1426657.20 | 1775252.56 | 80.36% |
| GOOGL | 2 | 290802.27 | 167665.69 | 3011496.79 | 423687.33 | 1974944.27 | 2398631.60 | 82.34% |
| GOOGL | 3 | 189130.62 | 109045.62 | 1958603.15 | 485166.46 | 1284454.99 | 1769621.44 | 72.58% |
| MSFT | 1 | 218386.37 | 125913.39 | 2261570.53 | 351568.05 | 1408499.28 | 1760067.33 | 80.03% |
| MSFT | 2 | 302315.73 | 174303.91 | 3130728.09 | 426726.04 | 1949807.98 | 2376534.01 | 82.04% |
| MSFT | 3 | 139086.47 | 80192.04 | 1440354.80 | 417378.61 | 897048.61 | 1314427.23 | 68.25% |
| KO | 1 | 20524.37 | 11833.58 | 212546.69 | 35615.71 | 150309.65 | 185925.36 | 80.84% |
| KO | 2 | 28412.21 | 16381.41 | 294231.77 | 43372.91 | 208076.05 | 251448.96 | 82.75% |
| KO | 3 | 20496.53 | 11817.53 | 212258.44 | 52321.11 | 150105.81 | 202426.92 | 74.15% |

按未舍入值逐年核算，表中金额容差 0.01 百万美元，占比容差 0.01 个百分点。独立验证从 V₅=TV₅ 起，按 t=5…1 递推 V(t−1)=(V(t)+FCFF(t))/(1+WACCe)，V₀ 应与逐项求和一致。不得用表内舍入值生成下游预期。

**逐年检查点。** GOOGL 模型 1 按 6% 增长，五期 FCFF 分别为 79869.39、84661.55、89741.25、95125.72、100833.26。对应现值为 73406.56、71514.68、69671.56、67875.95、66126.61。第六年 EBIT=215321.03、NOPAT=161490.77、再投资=40372.69。切换沿用当前 WACC 后经营资产价值为 1608547.34，显性现值不变。

**边界及交互验收**

1. 复用 §12.13.2 一年期固定成本样本，显性 WACC 由 8.8% 改为 9%，独立 TV 仍为 1142.4，总值由 1088.60 变为 1086.61。仅测经营资产部分。
2. g=0、g=ROICs<WACCs 分别验证无再投资和零终值。g<0、g≥WACCs、g>ROICs、ROICs≤0、非法税率、非正末年 EBIT 或非有限输入不得发布终值。固定首年 NOPAT 且 ROICs=WACCs 时 TV=NOPAT/WACCs。超 Rf 未确认时阻断，修改 g 或 Rf 重新核实。
3. 模型 2 和 3 把过渡改为 8 年，暂停终值并保留 5 行预测及现值。延长至 8 年后恢复。起止相同不误阻断。模型 3 负增长未确认时禁止使用预览行。
4. GOOGL 模型 1 只将再投资率改为 110%，显性现值 −77439.20、终值现值 2287809.89，占比 103.50%。经营资产价值非正时占比为 null。
5. 撤销 GOOGL 证券确认、KO 切回未核准账面法，均清空正式折现结果。另测永久优先股存续且缺权重或 Kp 时不能按两类资本放行。仅缺当前报价且长期输入独立完整时保留 TV。切换公司、模型、模式、年限和 revision 验证无旧值残留，调用次数不因新增 Card 翻倍。

**实施核对。** 四家公司缓存配合上述个人演示输入，通过共享函数、反向递推及浏览器逐一核对，12 组经营资产价值均符合上表。GOOGL 模型 1 切换沿用模式为 1608547.34，撤销第四阶段证券确认后经营资产价值失效。浏览器中将模型 2、3 过渡期延长至 8 年，终值暂停，改回 5 年恢复。自动化算例见[估值联动测试](../apps/api/tests/valuation-v2-debt-cost.spec.ts)。长期证券归属及稳态假设仍由用户核实。第五阶段未实现股权桥接或保存恢复。

#### 12.13.9 第六阶段独立验收（6A、6B 已验收，6C 已实现待验收）

**统一条件。** 复用 §12.13.4–8 的 SEC 缓存、第四阶段资本与第五阶段模型一。测试假设仅供复算，不作产品默认、实时行情或投资结论。金额为百万美元，股数为百万股，价格为美元/股。基准组关闭会计调整，显性 5 年，年增长 40% × 15% = 6%，经营税率 20%，独立稳定 WACC 8.06752%。令 w 为下表显性 WACC，B 为基期 EBIT，直接复算经营资产价值 O。

```text
FCFF(t) = B × 1.06^t × 0.80 × 0.60
TV(5) = B × 1.06^5 × 1.025 × 0.75 × (1 − 0.025/0.10) / (0.0806752 − 0.025)
O = Σ[t=1..5] FCFF(t)/(1+w)^t + TV(5)/(1+w)^5
```

| 公司 | 余额日 / 2026 封面股数统计日 | B | w（小数） | 组成与个人采用依据 |
|---|---|---:|---:|---|
| AAPL | 09-26 / 10-23 | 158063 | 0.1026777416602176 | 证券 20417 + 长期 80213。债务 80111 + 融资租赁 1456，不另扣经营租赁 12912。未确认税收利益 22487 不直接视为新增支付义务 |
| GOOGL | 09-30 / 10-21 | 156976 | 0.08804162862254193 | 证券 208764 内含受限投资 75200，演示单独确认不折价。非上市持股 128169 + 7061 另计。采用附注核对的 NCI 6900，已含可赎回 825，不单凭 VIE 维度推定集团金额。假设诉讼 13807 未进入预测，按账面扣减 |
| MSFT | 09-30 / 10-22 | 163191 | 0.09933663605693109 | 短期投资 44228 加混合投资中的债券 10228，演示按附注舍入额排除供应商限制 4000 + 8600，须确认范围及估算。剩余持股 37808 − 10228。债务 35481 + 70973，融资租赁不再扣 |
| KO | 10-02 / 10-26 | 15337 | 0.07175000603623799 | 现金流量表含受限资金 14131 − 677 = 资产负债表现金 13454，采用后不再扣 677。短期投资 231 与证券 2910（560 + 46 + 2304）并列。权益法投资 20710 单列。未另采其他长期项目 368，待售组 6275 与 3003 不机械净加。债务市值 42000 为个人输入 |

**6A 输入。** 财报余额到采用额的选择均属演示判断。假设表内现金剩余可支配，相关投资未进入经营价值，持股、NCI 及债务账面近似已确认，表中 0 均为情景明确无需另调或上游核准无对应索偿，不能从披露缺失生成。统一演示价格日 2026-12-24，跨期假设沿用 §12.13.7，未做报价日资产负债表重建。GOOGL A/B/C 股数 5888 + 827 + 5579，按经济等权确认，价格 292.91 / 292.91（估计）/ 289.20。两系列按存托股 192.5 × (43.74 + 43.07) 计价，不再扣账面 18023，不追加转换股数或用封顶看涨成本冲减。

| 公司 | O | ＋现金 | ＋证券 | ＋持股 | ＋其他资产 | −债务索偿 | −NCI | −其他负债 | −优先索偿 | S | 目标类价格 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| AAPL | 1681208.62741 | 36305 | 100630 | 0 | 0 | 81567 | 0 | 0 | 0 | 14532.182 | 250 |
| GOOGL | 1775252.55641 | 56334 | 208764 | 135230 | 0 | 129823 | 6900 | 13807 | 16710.925 | 12294 | 292.91 |
| MSFT | 1760067.32893 | 20281 | 41856 | 27580 | 0 | 106454 | 0 | 0 | 0 | 7426.194552 | 400 |
| KO | 185925.35993 | 13454 | 3141 | 20710 | 0 | 42000 | 2161 | 0 | 0 | 4301.902335 | 70 |
| GOOGL页面 | 1761630.65 | 56334 | 208764 | 135230 | 0 | 129823 | 6900 | 13807 | 16710.925 | 12294 | 292.91 |

**6A–6C 预期。** 基准选择不额外稀释，目标边际手填 25%，GOOGL 选 A。中间不舍入，金额容差 0.01 百万美元，单价容差 0.00001 美元，边际容差 0.00001 个百分点。GOOGL 页面组只替换 O，其他输入沿用演示组。

| 公司 | A | L | FirmValue | CommonEquity | Vd | I | 隐含边际 | 目标参考价 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| AAPL | 136935.000 | 81567.000 | 1818143.62741 | 1736576.62741 | 1736576.62741 | 119.49868 | -109.20732% | 89.62401 |
| GOOGL | 400328.000 | 167240.925 | 2175580.55641 | 2008339.63141 | 2008339.63141 | 163.35933 | -79.30411% | 122.51950 |
| MSFT | 89717.000 | 106454.000 | 1849784.32893 | 1743330.32893 | 1743330.32893 | 234.75420 | -70.39099% | 176.06565 |
| KO | 37305.000 | 44161.000 | 223230.35993 | 179069.35993 | 179069.35993 | 41.62562 | -68.16566% | 31.21922 |
| GOOGL页面 | 400328.000 | 167240.925 | 2161958.65000 | 1994717.72500 | 1994717.72500 | 162.25132 | -80.52858% | 121.68849 |

**独立断言。**

- 6A 用固定 O 和第四阶段结果即可验收。移除 AAPL 长期项且范围未核实时不得把 20417 当全额。MSFT 限制与 GOOGL 混合持股未经确认不得批量采用。KO 检查证券总分、现金与待售范围。用合成拆券例验证纯债 90 已进 D，转换权 10 只使债务索偿增加 10。旧缓存未补充、真实 0、用户无需调整和确认失效四种状态分别断言。
- 6B 可直接注入 CommonEquity。仅作敏感性测试，假设 AAPL 142405 千股 RSU、GOOGL 284 百万股奖励、MSFT 06-30 的 78 百万股未归属奖励全部增发且不重叠，分别以 S 加 142.405、284、78 作为输入总数，每股为 118.33905、159.67082、232.31412。旧余额仅供测试，禁止自动套用。
- KO 2025-12-31 期权 27，平均行权价 55.74。个人按报价 70 估计增量 27 × max(0, 1 − 55.74/70) = 5.500285714，填总数 4307.402620714，应得 41.57247。该股数近似依赖价格，忽略期限、行权价分布及归属风险，区别于课程的行权收入法。PSU 2.620 与其他奖励 4.536 未计入本敏感性组。切独立扣值 500（纯假设），恢复 S，Vd = 178569.35993，每股 41.50939。切回默认恢复 41.62562。无效总数、重复激励、非等权股类不得输出误导性单价。
- 6C 可直接注入 I 验证负边际、0% 目标、空目标、100% 无效、非正 I、缺报价。GOOGL 换 C 类，基准与页面隐含边际分别为 −77.03304%、−78.24200%，目标价不变。核对单一价格入口、三个区域、六组固定问题和公司切换隔离。
- **GOOGL 实际页面回放。** 已知 O = 1761630.65，计算 (1761630.65 + 400328 − 167240.925) / 12294 = 162.25132，比基准低 1.10801 美元。未提供该次完整利率与预测输入，不从 O 反推用户 WACC。
- **真实计算链联动。** 另用基准组将稳定 WACC 切至沿用当前 8.804162862254193%，仅替换 TV 分母中的稳定折现率，应得 O = 1608547.33883、每股 149.79945。切回恢复 163.35933。撤销强制转换确认或使稳定 WACC ≤ g，应清除下游旧结果并保留有效草稿与显性预测。修改目标边际不得重算 WACC。

**6A 实施核对。** 使用本地 SEC 原文及第四、五阶段实际输入，四家公司均通过三种增长模型的浏览器联动检查。基准模型一的普通股股权价值见上表。AAPL 长短期证券合计 100630，税收利益 22487 仅作核对。GOOGL 的 6900 需合并附注支持，825 不另扣。MSFT 披露参考 54456，按演示判断扣除受限 12600 后个人采用 41856。KO 短期投资和证券合计 3141。页面补充组在第五阶段输出边界传入已知 O，按相同调整复算至 1994717.725，显示 1994717.73。仅验收至普通股价值，后续单价和边际仍为设计预期。

**6B 实施核对。** 四家公司三模型均通过浏览器切换与失效复测。按模型一，默认每股依次为 AAPL 119.50、GOOGL 163.36、MSFT 234.75、KO 41.63 美元。GOOGL A/B/C 各 5888、827、5579 百万股，等权确认后合计 12294，补充组普通股价值 1994717.73 对应 162.25 美元。按上述敏感性假设，前三家公司手动确认总股数后分别为 118.34、159.67、232.31 美元。KO 的 2025-12-31 附注另有 PSU 2.620 及限制股、RSU 和配股奖励合计 4.536 百万股，未加入期权增量。库存股确认后 41.57 美元，独立扣减 500 后 41.51 美元。MSFT 采用 2026-06-30 年报，其余两家采用 2026-09 月报告。以上激励未核准为报价日实际新增股数，演示金额均非默认值。

**6C 实施核对。** 用本地缓存、演示价格及上述假设跑通 4 × 3 组浏览器操作。下表为当前边际 / 25% 目标参考价（美元），默认不额外稀释。独立按原始精度折现、桥接再除股数，模型一与上表相符。

| 公司 | 再投资驱动 | 新增投资与效率变化 | 营收与利润率 |
|---|---:|---:|---:|
| AAPL | -109.21% / 89.62 | -56.26% / 119.99 | -107.74% / 90.26 |
| GOOGL A | -79.30% / 122.52 | -36.83% / 160.55 | -79.81% / 122.18 |
| MSFT | -70.39% / 176.07 | -25.88% / 238.32 | -128.91% / 131.06 |
| KO | -68.17% / 31.22 | -23.12% / 42.64 | -53.98% / 34.10 |

补充组固定 O = 1761630.65 独立复算，普通股价值 1994717.725，每股约 162.25132，A 类 -80.53% / 121.69。浏览器另测 GOOGL B 类估算标记、C 类 -77.03%、稳定 WACC 切换及撤销证券确认。切换等权目标类不改变资本权重。AAPL 改估值假设、稀释方式和调整行后逐项恢复，过渡未完成、清空必要参数均清除下游结果。MSFT 更改正常化或研发后需重新确认利差，租赁链路未核准时保留缺失。估算与历史参考限制继续适用，目标没有默认值或持久化。

**文件范围（6A–6C 已实施）。** 在 `apps/api/src/modules/valuation/` 扩展 `base-inputs.ts`，新增 `valuation-adjustments.ts` 适配上述候选。共享目录 `packages/shared/src/valuation-v2/` 扩展 `base.ts` 及导出，新增 `equity-adjustments.ts`、`intrinsic-value.ts` 纯函数。前端 §12.11 目录调整 `BaseFinancials/index.tsx`、`TerminalValue/index.tsx`，新增 `EquityValue/index.tsx` 和 `PersonalReflection.tsx`。沿用 CostOfCapital 唯一价格编辑点。API tests 增加 SEC 样本与公式 spec，web 测试覆盖行操作、实时联动和过期请求。各子阶段执行相关测试、类型检查、Lint 和构建。禁止修改前五阶段政策或提前增加快照写入。

### 12.14 待核准与后续边界

设计审核重点为研发税务差异、租赁估计的最低证据、重大优先股不适用边界、现金调整后行业 Beta 与总市值杠杆的近似，以及综合债券估计的期限依据。实施前按实际发布文件复核 ERP 列定义、评级表类别、发布时效和许可。无法核准时执行本节的缺失与人工采用规则。股票行情及 Regression Beta 自动计算无本期接口、采集、开发或验收依赖。历史记录不因 V1 页面退役自动删除。

### 12.15 第一阶段实现与验收基线

以下至 §12.15.1 前记录优化前实现和旧算例，用于解释差异。§12.15.1–5 已实现，§12.15.6 分批验收。保持其他阶段原有独立验收基线。

**净投入与资本余额**。基期接口在当前及备选 FY 各自的 `period.investment` 中保留以下输入，切换时整组使用。旧响应缺字段不影响 EBIT。

- 现金 PP&E 支出限定 `PaymentsToAcquirePropertyPlantAndEquipment`。FY 读取年度记录，TTM 采用估值缓存。按 EBIT 各段核对申报号、申报日、期间、USD 和金额。复用[完整 D&A 校验](../apps/api/src/modules/financials/depreciation-amortization.ts)，每段只接受完整总额或不重叠的折旧与无形资产摊销，累计比较段系数为 −1。保留来源和近似标识。
- `adjustBase` 返回 `netCapex`、`adjustedNetCapex`、`netCapexStatus`。研发只增加一次 X。经营租赁只取 `RightOfUseAssetObtainedInExchangeForOperatingLeaseLiability` 的同期非现金新增减 §12.4.2 摊销。现金 PP&E 不含该交换，增加投入时不再加一遍 ROU 余额。新增缺失时净额缺失，税前 EBIT 仍独立计算。原现金支出不保证覆盖无形投资和融资租赁，完整 D&A 也不能仅凭标签证明资产范围，故状态仅为 reference 或 missing。正式 FCFF 前须按 §12.4.3–5 排重核准，禁止直接采用参考值。
- [资本校验](../apps/api/src/modules/financials/annual-roic.ts)按基期首日前一天及最后一天精确选年度或季度快照，允许截至查询日核准的后续申报比较列，保留 accession。复用融资端投入资本及含融资租赁的融资债务校验，不要求税率可用。仅已核准的资产负债表及债务附注拆分路径且无经营租赁混入时允许增加经营租赁负债。原投入资本加对应研发资产及租赁负债，原债务只加租赁负债，使用权资产不叠加。共享结果 `capital.beginning/ending/average` 按两端独立计算，缺一端无平均值。仅保留计算结果，不展示、不回写。自动租赁调整仍阻断完整 effects，未核准税盾、融资范围等不得用于后续阶段。


- [基期接口](../apps/api/src/modules/valuation/base-inputs.ts) 接受十位 CIK，只读年度和季度记录、估值缓存和本地申报。返回 `BaseInputs { cik, kind, reason, period, history, research, lease }`。金额用百万美元，来源保留美元原值、标签、期间、申报号、申报日和 SEC 链接。Inline 事实另保留文件 hash 和 context。GET 不下载文件，不写库，不调用 AI。
- [常规估值基准更新](../apps/api/src/modules/valuation/baseline.ts) 随 CompanyFacts 保留可选的 `baseSupplement`。旧缓存可由[本地申报解析](../apps/api/src/modules/valuation/base-sources.ts)补充，限同申报、同日、无分部维度、USD 且可核对主体的事实。新增使用权投入参考 `RightOfUseAssetObtainedInExchangeForOperatingLeaseLiability`。同一事实冲突时留空，流动和非流动负债之和与直接总额冲突时不采用。优先取本次申报中的期初比较数，缺少时可查对应期初日原申报。
- 收入、EBIT 按 §12.3 配对，FY 或滚动期长度为 350–380 天。TTM 两个累计期须同一季报、各从财年首日开始，天数差不超过八天，复算须与缓存一致。无法配对则整体回退至可核准 FY。无可靠基期时可按完整期间手动补入合并收入及 EBIT。手动基期不冒充 SEC 事实。
- **研发事实。** [valuationSupplement](../apps/api/src/modules/valuation/baseline.ts) 从 SEC CompanyFacts 的 `us-gaap:ResearchAndDevelopmentExpense.units.USD` 读取正式 10-K、10-Q。核对 CIK，限制在估值基期截止日及对应申报日以内。常规更新和旧缓存定向补充使用同一提取函数。定向补充只写 `valuation_cache.data.baseSupplement` 中的研发事实，保留原始金额、币种、起止日、申报号、表单类型和 SEC 链接，不改变估值基准检查时间。GET 不补采。
- **年度匹配。** [assembleBase](../apps/api/src/modules/valuation/base-inputs.ts) 按年度 EBIT 的期间和申报身份匹配直接费用事实，兼容年度记录和同申报 Inline XBRL。冲突时留空。此处只重分类已费用化的研发支出，不将其作为利润表新增费用行，§9 的费用勾稽规则和年度记录不变。
- **独立研发窗口。** `history` 保持十个完整财年，`research` 按基期倒序最多十一点。由 `researchYears` 从相邻财年起始日前一天回推上一财年末。普通年度记录不足时仅从完整、连续、同币种的 10-K 研发事实补足期间，重复披露的起止日、金额须一致。无法确定期间时停止回推，不跳过缺年。摊销 L 年需当期及前 L 期都有效。
- **同季滚动。** 每期取上一 FY 加本年累计减上年同期累计。两项累计必须来自同一 10-Q、分别从对应财年首日开始，长度差不超过八天，滚动期为 350–380 天。按比较期末逐期回推，保留三项来源。Submissions 最近窗口过短时仅接受唯一匹配的正式 10-Q，排除同一申报中有更晚报告期的比较数据。不能用邻近 FY 替代 TTM。
- TTM 可用时，接口可同时返回 `fiscalYear`（最新完整财年已核准的 kind、period、reason、research、lease）。TTM 研发窗口不足且 FY 有当期研发，或 TTM 租赁调整不可用而 FY 可核准税前调整时，允许显式整组切换，切换时分别保留两套正常化输入。十年历史表始终采用完整财年。无可用基期时仍可补入同期间收入、EBIT，不能据此补造研发和租赁。
- [共享计算](../packages/shared/src/valuation-v2/base.ts) 的 `adjustBase` 保留税基、研发资产滚动、租赁勾稽及防重复校验。页面只提交开关、重分类前正常化利润及 1–10 年摊销期限，不传已含调整标志、逐年研发投入、手工对账或租赁估算。费用化研发当期和此前 L 期齐备后按 §12.4 计算，保留期初、期末资产。经营租赁按 §12.4.2 单独发布税前结果，不能凭一项费用推算完整调整。
- `effects` 保留税基、经营税加回额、净资本支出、两端投入资本、期末融资债务及利息变化。预测已接入，尚不持久化。公司或基期截止日改变重置草稿，按 revision 更新参考值。

**界面基线。** [估值入口](../apps/web/src/pages/CompanyDetail/Valuation/index.tsx) 的[基期组件](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/index.tsx) 当前为五区单卡，正常化直接填 EBIT、研发选年限、租赁自动路径仅支持税前调整，底部为差额和结果两组。保留[原布局测试](../apps/web/tests/valuation-v2-layout.test.ts)中仍适用的隔离与缺失断言。目标交互见 PRD-V2 §7.2。

本地样本（百万美元，关闭全部调整；历史覆盖按十个完整财年计）：

| 公司 | 基期截止 | 收入 | EBIT | 营业利润率 | 十年 EBIT 均值（均为 10 期） | 基期研发 / FY 覆盖 | 经营租赁费用 / 使用权资产 / 期末负债 |
|---|---|---:|---:|---:|---:|---|---|
| AAPL | FY 2026-09-26 | 478,834 | 158,063 | 33.01% | 101,947.6 | 45,765 / 10 | 2,100 / 11,636 / 12,912 |
| GOOGL | TTM 2026-09-30 | 471,098 | 156,976 | 33.32% | 63,215.1 | 74,463 / 10 | 3,708（冲突，禁用） / 20,273 / 20,508 |
| MSFT | TTM 2026-09-30 | 346,445 | 163,191 | 47.10% | 79,502.1 | 36,463 / 10 | 7,206 / 30,178 / 27,477 |
| KO | TTM 2026-10-02 | 51,054 | 15,337 | 30.04% | 10,092.9 | — / 0 | — / — / — |

定向补充后回读基期接口并核对结果表。以下仅开启研发资本化，采用三年摊销，单位为百万美元。连续点数包括当期，缺失占位不计入。未提前舍入。

| 公司 | 连续有效点数（前 → 后） | 当期摊销 | 期初研发资产 | 期末研发资产 | 研发调整额 | 调整后 EBIT |
|---|---:|---:|---:|---:|---:|---:|
| AAPL | 10 → 11 | 31,945 | 65,435 | 79,255 | 13,820 | 171,883 |
| GOOGL | 1 → 11 | 49,178.33 | 102,373.33 | 127,658 | 25,284.67 | 182,260.67 |
| MSFT | 1 → 11 | 30,237 | 62,428.67 | 68,654.67 | 6,226 | 169,417 |
| KO | 0 → 0 | — | — | — | — | — |

前三家公司 1–10 年摊销均可用，GOOGL 和 MSFT 无须切换 FY。KO 缺可核准的独立研发费用，开启时保留缺失并阻断调整后合计，关闭后不影响其他结果。

仅开启租赁调整复算（百万美元），四家均未核准完整下游影响。

| 样本 | 经营租赁付款 | 估算折旧 | EBIT 增量 | 调整后 EBIT | 依据或缺口 |
|---|---:|---:|---:|---:|---|
| MSFT TTM | 6,334 | 6,354.15 | 851.85 | 164,042.85 | 五个季末分四段 |
| KO FY2025 | 404 | 348.98 | 56.02 | 13,818.02 | TTM 缺项，整体切换 FY，费用 405，首尾负债及利率 1,213 × 3.7%、1,722 × 3.9% |
| AAPL FY2026 | 2,100 | — | — | — | 缺经营租赁专属利率 |
| GOOGL TTM | 3,674 | — | — | — | 上表 3,708 仅为原始拼接参考，比较期费用从 2,470 重列至 2,434，无法确认全年同范围 |

[回归测试](../apps/api/tests/valuation-v2-base.spec.ts) 以模拟数据验证跨期回退、资产对账、重复调整、税基及原始值保护。


基期净资本支出缓存复算（百万美元，研发三年，横杠表示无法核准当列必要输入）。仅列参考计算，未执行预测。

| 基期 | CapEx | D&A | 原始净额 | 只调研发 | 只调租赁 | 两项同时 |
|---|---:|---:|---:|---:|---:|---:|
| AAPL FY2026 | 9,041 | 13,423 | −4,382 | 9,438 | — | — |
| GOOGL TTM / FY2025 | 159,804 / 91,447 | — | — | — | — | — |
| MSFT TTM | 135,921 | 42,500 | 93,421 | 99,647 | 96,727.85 | 102,953.85 |
| MSFT FY2026 | 115,948 | 39,000 | 76,948 | 82,779 | 75,346.94 | 81,177.94 |
| KO TTM | 1,945 | 1,019 | 926 | — | — | — |
| KO FY2025 | 2,112 | 1,050 | 1,062 | — | 1,580.02 | — |

GOOGL 缺可核准完整 D&A。GOOGL、MSFT 的 TTM 期初短债组成不足，KO 涉及待售处置组债务范围，均不以 FY 余额代替。MSFT FY 两项同时开启后，期初、期末及平均投入资本分别为 422,324.33、561,414.33、491,869.33，期末融资债务为 128,813。


#### 12.15.1 1A · 基期、历史与净投入（已验收）

**依据与边界。** 达摩达兰第 7 讲第 4–14 页说明利润清理、租约、研发、税务与再投资，第 8 讲第 5–11 页说明再投资与回报率、收入与资本需求。下述星号、证据门槛、估算及状态是项目政策。收益持续性、行业年限和可用税盾需个人判断。以下字段名为拟议增量，不代表当前响应。

**接口与期间。** 沿用 `GET /api/companies/:cik/valuation-v2/inputs`、§12.3 的申报选择和 §12.15 的 FY/TTM 窗口。后端在当前与备选 FY 分别组装，按 CIK、起止日、申报版本、币种、单位、合并及资产范围配对。流量每段先核对再作 FY + 本年 YTD − 比较 YTD，余额只取对应时点。累计比较列优先同一申报，重列须能追溯到可比全年。只有收入、EBIT 基期不成立才自动整体回退，其他缺项局部留空。主动切 FY 必须整组切换，十年表仍只读 FY。

- 扩展 `BaseInputs.history[]`，按期间关联 `reinvestment.annual`，复用已返回收入、EBIT、研发及现金 PP&E，缺字段才补可选事实。以可选扩展兼容旧响应，统一 `value: number | null`（百万美元），继承现有来源及原因，保留原单位、缩放、标签、起止、accession、filed、原文定位及可用的 hash、context、decimals。财报/推导/估算/个人为来源性质，核准/参考/不可用为使用资格，两者不能互相替代。
- 顶部四列和折叠历史六列按 PRD §7.2.1。以最新完整 FY 为锚点，按实际财年端点建连续窗口，缺年占位，最新在前。各列独立算 `sum(valid)/n`，标 n/N，n=0 返回 null。利润率、研发率仅用当年正收入配对后平均。TTM 算式、原文入口和组成移入明细。
- [历史输入](../apps/api/src/modules/valuation/historical-inputs.ts)补齐基期、备选 FY 与历史的 `cashCapex, financeLease, intangible, da, netCapex, netReference, ppeNetReference` 及可查的分项折旧、摊销。保留 §12.4.3 正式核准条件。优先修复已披露且能同范围核实的分项映射和漏取，不把未披露、混合收购、范围冲突视为零。
- 将 [historicalReference](../packages/shared/src/valuation-v2/reinvestment.ts) 的净额分支抽成纯选择器，供历史展示、基期 `adjustBase` 与 `adjustedInvestment` 同用。`selectNetInvestment` 输出 `{display, scope}`，正式值保留在 `metrics.netCapex`，仅取 verified 原值。display 依序取下表首个合格值，按 scope 确定计入项避免重加。老响应缺扩展时仅保留可核实的旧现金参考，标明范围，不伪造组成。

| 顺序 / scope | 算式和门槛 |
|---|---|
| full | 互斥且完整的资本投入减同范围完整 D&A，直接合计与分项择一 |
| cash+finance / cash | 完整 D&A 可用且现金购置可靠，取现金 PP&E − D&A，再加已确认未计入的融资租赁新增。未核准新增时只显示原现金差额并说明未覆盖项；已知冲突影响差额本身则不显示。此路径不宣称资产范围完整 |
| ppe | 缺完整 D&A 时，取已勾稽的现金 PP&E + 独立融资租赁新增 − 同范围固定资产折旧。使用现成 ppeNetReference 时已含租赁，不再加。不能将缺少的无形摊销当零 |
| missing | 分项可查，净额为空。不得用参考补正式分母、均值、再投资率或预测输入 |

折叠「净资本支出计算明细」按所选路径展示全体可用分项、单位、来源、排除项和算式。调整后在同一底数上仅加一次 X 和租赁净投入，保持负值、范围及最弱资格。参考净额只进展示链，正式计算仍取 §12.4.3–5 的 metrics。

**1A 实施核对。** 复用现有 `history` 和按实际起止日匹配的年度 `metrics.cashCapex`，无需再复制十年金额。后端 `InvestmentPeriod.breakdown` 增加可选折旧、无形摊销，复用 D&A 的分项依据和同申报事实。Shared 在 `adjustBase` 匹配当前或备选 FY 的 `spending`，输出 netScope、调整前后净额及各自状态。2A 通过 `displayNet` 展示同口径调整后净额，历史净额缺失时读独立参考，正式 metrics 和均值不变。[折叠明细](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/Details.tsx) 展示计算方向、算式及范围，不再用金额悬浮显示原始标签。当前四家公司缓存已覆盖 §12.15.6 的 1A 输入，无需补采。

**后续仅在旧缓存缺项时定向补充。** 先只读盘点四家公司十年 FY、备选 FY、当前滚动三段，优先本地同申报 Inline 与已有 annual/valuation_cache。仅对缺项的 CIK、申报和字段补 `baseSupplement`，重点核 GOOGL FY2025、2026/2025 前九月的 PP&E 折旧及融资租赁新增，MSFT FY2026、2026/2025 年 7–9 月新增融资租赁，历史 FY 仅补缺漏的同范围组成。1D 另核五个时点的负债精度和利率。1C 已有连续 11 点不扩十年调整史。版本化输入、校验后局部合并，失败保留旧值与真实时间，不重建全站、不改年度公式。GET 不写入、不联网；本轮不执行补充。

#### 12.15.2 1B · 正常化与重大事项（已验收）

[基期组件](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/index.tsx) 复用 1A 比率摘要，关闭仍可展开事件表。沿用估值输入 GET，在当前及可选 FY 的 `period.normalization` 返回 `unit、filings、research、events[]`。前两项计数分别表示本地可查财报数和有有效研究块的申报数。缺少对象兼容旧响应，计数为零表示未覆盖，空列表仅表示未识别。事件含键、名称、期间描述、性质、可核实的确认区间或支付月、涉及金额、EBIT 及已拆出的营业外金额、科目、状态、证据及来源。仅核准项有方向。来源保留申报身份、链接、日期和可用的文档哈希或研究记录 ID。

[本地事项适配](../apps/api/src/modules/valuation/normalization-events.ts) 读取已缓存的合并美元 Inline XBRL、附注和成功研究块。仅为事项补读的季报不改变其他指标输入。可快捷采用的范围限于明确列出当季计提、一般及行政费用与营业外组成并可按披露精度勾稽的诉讼附注。结构化合计、余额、支付、研发拆分不明和研究线索仅展示。识别依赖本地覆盖、标签与披露写法，不做任意文本的自动归因。

[正常化区域](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/Normalization.tsx) 复用历史窗口及横表。[共享计算](../packages/shared/src/valuation-v2/normalization.ts) 校验事项来源签名和方式对应的交集确认，输出 B 与研发剔除额。公司或期间变化隔离草稿，FY 与 TTM 使用独立状态，改动输入需重核对应交集。已核准的管理费用不计入可剔除的研发上限。现有三种预测、合成评级和股权桥接继续消费原调整出口。

1. 读取同主体的 SEC 事实、10-K/10-Q 原文及已解析附注，复用已有成功发布的 Annual、Quarterly、Material Events 局部结果作线索。保留原生成身份、申报及证据链接，不请求生成，不恢复自动任务。仅有 AI 摘要、事件公告、未来估计或来源失效，只读展示，不推断 EBIT 或非经常性。
2. 按事件、确认期间、损益组成去重，合计与明细、季度与 YTD、不同申报重复披露不得叠加。核准基期内新增确认、营业科目、方向、金额、单位、版本后才允许快捷添加；跨期未拆、现金支付、负债余额及营业外金额不能直接采用。无候选仍能手工录入。
3. `normalization = {enabled, method, items[], margin, direct}`，三套草稿互斥生效。事项保留稳定 id、可选源键、名称、方向、非负金额、依据及可选链接。快捷添加仅预填，重复源键拒绝，改额另记个人依据。启用空清单待填写；非有限、负金额或未确认交集阻断相应调整。允许有限负利润率和负 EBIT。关闭取 B=原 EBIT，开启分别取原 EBIT + 加回 − 扣除、正收入 × 小数利润率、直接值。差额=B−原 EBIT。B 进入 §12.4.1 税基，正常化本身不生成资本投入。
4. 记录已确认的费用重叠额。利润率法和直接法存在已知重叠时也须核实基数，不能靠方式切换绕过。已在 B 剔除的租金不得再整笔重分类，不能分离同范围费用、折旧和负债时禁止两项同时采用。检查 §12.4.4 与 §12.9.3 中同一义务：历史费用加回与尚未支付的现存索偿可同时成立，但应计负债流转、经营现金流、未来 FCFF 和第七行其他负债只能承担同一未来支出一次。已付、已入预测或已在其他索偿中扣除的金额不得再扣；范围不明要求复核，不主动修改桥接金额。

#### 12.15.3 1C · 研发年限、资产滚动与排重（已验收）

- 沿用 §12.6.1.3 显式维护及只读参考入口，增加 `researchLives` 和独立全局 JSON。读取 [Damodaran R&DConv.xls](https://pages.stern.nyu.edu/~adamodar/pc/R&DConv.xls) 的 `Amortizable Lives Look-up Table`，按 `Industry Name / Amortization Period` 两列解析。本次核对 98 条数值记录，如 Internet、Computer Software & Svcs 为 3 年、Semiconductor 为 5 年、Drug 为 10 年。记录数仅作样本，不硬编码。这是工作簿参考假设，不是强制行业标准或个别公司判断。
- [解析入口](../apps/api/src/modules/valuation/references/workbooks.ts) 每行保留原名、年限、表名和行号。研发与 WACC 的行业控件各自直接展示工作簿英文原名，不维护本地中文映射。保留来源 URL、hash、抓取日期和版本，未给出数据日期时返回 null，按维护检查时间判断陈旧状态。表头漂移、同名冲突或无效年限不覆盖上版。SIC 经现有行业映射到原始行业键，唯一核实映射才标精确，近似标注匹配状态，未知留空。用户改行业仅改变参考，不回写映射或覆盖个人 L。无工作簿仍可选 1–10 年。
- [研发区](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/Research.tsx) 复用全局只读响应和 SIC，独立管理行业，不写入 WACC 参数。按 [researchCandidate](../packages/shared/src/valuation-v2/references.ts) 显式对照，3571 对应 Computer & Peripherals（5 年），7372 对应 Computer Software & Svcs（3 年）。7370 近似软件服务，也提示 Internet，均为 3 年。2080 近似 Beverage (Soft Drink)（3 年）。不做模糊匹配或市场兜底。
- 关闭显示研发与研发率，开启以横表选择行业和 L。按 §12.15 的 `ResearchAndDevelopmentExpense` 同季连续窗口复用 [researchRoll](../packages/shared/src/valuation-v2/base.ts) 算法。令 R₀ = 当期费用化研发 − 已正常化加回且确认属于当期研发的合计，扣减须在 [0,原额]，沿用来源键去重；其他期 Rᵢ 取对应原值。不能确认拆分时保留各项独立结果，不合并。不能把 Waymo 总金额默认全归研发。
- 在同一计算函数派生可折叠明细 `{period, original, excluded, eligible, amortization, remainingRatio, remainingAsset, sources}`。i=0…L，摊销为 i=0 时 0，否则 Rᵢ/L；未摊比例 max(0,1−i/L)，余额为 Rᵢ 乘该比例。保留本期刚摊完的第 L 批。合计金额列，比例不求和。期初 = Σᵢ₌₁…ᴸ Rᵢ × (1−(i−1)/L)，期末 = 期初 + R₀ − 摊销合计。前 L 期断档只使相应年限不可用，保留旧 FY 及整组切换能力。
- X = R₀ − 摊销合计。同额调整 EBIT 和净投入，期初、期末投入资本分别增加对应研发资产余额，不因会计重分类重算税款或再加税盾。相同 B 下 NOPAT 与再投资同增 X，完整基期 FCFF 不变。保留原始税务处理与实际扣除期的区别。仅重算当前基期的平均资本、ROIC、再投资率及收入/期末投入资本，缺必要项留空。十年历史始终标报表口径，调整后历史序列不在本轮。

#### 12.15.4 1D · 经营租赁预检、采用与下游一致性（已验收）

**先预检，再采用。** ASC 842 下经营租赁通常已确认使用权资产和负债，利润表仍含单一租赁费用。第 7 讲第 5–7 页的传统承诺折现不能再叠加到同一入表负债。保留 §12.4.2 专属利率近似，不使用当前 Kd，不重建合同。融资租赁已分列的资产、折旧、利息及本金各核对一次。

在 `BaseInputs.lease` 扩充可选 current、noncurrent、financeDebt、shortTerm、variable、remainingYears、points[].rounding、review 和来源。复用 §12.4.2 的费用、付款、实际折旧候选、减值检查、points、负债和新增。补 `OperatingLeaseLiabilityCurrent/Noncurrent`、`FinanceLeaseLiability`、`FinanceLeaseInterestExpense`、`OperatingLeaseWeightedAverageRemainingLeaseTerm1`、`ShortTermLeaseCost`、`VariableLeaseCost`。期限按实际 duration 单位转换。MSFT 流动部分需核实附注表行和维度，不能把同标签不同上下文相加。综合利率、综合期限、付款及未来承诺只在明细标明实际范围。

**精度与分类。** 同一主体、日期、申报、币种、维度和合并范围，先按 scale 恢复原币值。整数 decimals=d 的值 v 用披露区间 v ± 0.5 × 10^(−d)，INF 为点值；分项上下界分别相加，与总额区间相交且组成完整、无其他冲突时优先采用直接总额，记录舍入差。缺失精度先查同一 Inline 事实，仍未知只接受严格相等，不按固定百分比放宽。仅有可靠合计或完整分项时沿用原选择规则。费用重列必须分段同范围，排除未融资的短期、可变、服务、减值等，不能从已拆净的费用再次减。费用冲突不污染已核准的负债序列。

**共享预检输出。** `assessLease(data, rate) → {eligibility, method, interest, change, residual, ratios, checks, reasons, scopeKey, adoption, needsRate}`，与用户开关、最终 `leaseStatus` 分离。关闭也读预检，不把参考写进 effects。按以下规则展示，详见 PRD §7.2.2。

| eligibility | 核准条件与交互 |
|---|---|
| complete | 费用、折旧、融资及税务等全链路有直接或可验证依据，允许开启 |
| estimable | 全部范围通过，仅剩允许的估算假设待确认。提供一次采用确认，确认生效前保留关闭口径 |
| partial | 有独立可用披露或估算，但不足以采用。禁用并展示可用部分 |
| blocked | 存在影响核心范围的矛盾且不能形成可靠估算，禁用并定位冲突 |
| unnecessary | 同范围披露明确不存在需另行融资化的义务或已完整处理，禁用，不凭标签缺失判断 |
| missing | 无可靠披露，禁用并显示 — |

部分参考时不得显示混口径费用。检测到重列且仍能独立估算利息时归 partial；完全无证据归 missing，已证实无需处理才归 unnecessary。估算资格尚缺个人税盾输入时可直接定位公共入口，不能先应用再要求用户关闭。首次采用与确认原子生效，取消不改变估值。

**采用条件和公式。** 令 L 为可融资化费用，I 为融资利息，A 为对应摊销，J 为合格新增经营租赁资产，D₀、D₁ 为尚未包含的期初、期末经营租赁负债。先检查非负有限数与期间。实际折旧可用时 I=L−A，否则按 §12.4.2 用五个连续季末或首尾两点算 I，再取 A=L−I，要求 0≤I≤L。只有负债和专属利率时可单算 I 参考，不倒推缺失费用，不生成采用结果。重要性用 L/正收入、L/正 EBIT、D₁/(同日不含经营租赁的账面融资债务+D₁)，分母须正、范围须可靠，分别判断缺失。

- J 取同范围 `RightOfUseAssetObtainedInExchangeForOperatingLeaseLiability` 经核实的新增部分，排除重复的 CapEx、融资租赁、重估、终止和非新增变更。融资租赁新增由 1A 处理。核对摊销是否已进入 D&A；仅对未计入部分做增量。余额变化不替代 J。复核租赁付款、费用、变动和 NWC 差异，不强行调平；重大未解释差异影响范围时保留 partial。
- 将 [CostOfCapital](../apps/web/src/pages/CompanyDetail/Valuation/CostOfCapital/index.tsx) 的 `d.shield` 提升至估值页公共状态，保持 WACC 公共区唯一编辑入口，第一模块只读引用并可定位该输入。无需先算 Beta、Kd 或 WACC。输入百分数仅转一次为 [0,1] 小数，显式 0 有效。用户确认原经营税含对应利益、同一可利用率适用时，估算 S=I×Tshield；直接核准的可剥离税盾优先。不能确认则不采用，不拿历史有效税率替代。确认绑定公司、期间、申报版本、租约范围、方法和税盾值。
- 必须逐项通过费用、两端负债、折旧或利率、J、融资租赁及利息排重、税盾、两端流动负债在 NWC 中的剔除、资本及债务包含范围检查。不能仅因有税率或满足 L=A+I 就放行。FY 切换不改变 §12.7.2.1 最新资本结构时点，须另核当日同范围租赁余额，不能拿历史期末替代。沿用 `reconciled` 表达范围已对账，另传 `basis: verified | estimated`、采用依据及来源，估算标记穿透至最终结果，绝不提升原始事实等级。旧 ebitOnly 只可预览；未采用时下游收到 disabled。已采用后若关键证据失效，撤销采用并清除旧结果，明确提示已恢复关闭口径，重新核实才可再采用。

| 传递位置 | 关闭 | 开启并通过核准或确认估算 |
|---|---|---|
| 利润及税 | B 保留租金，研发按 1C | EBIT=B+X+I，利润率除以正收入；经营税=重分类前经营税+S，NOPAT 增量 I−S |
| 再投资与资本 | 不额外加入经营租赁投入或债务 | 未重复时净投入增 J−A，重算两端 NWC，融资性流动部分仅剔除一次。再投资=调整后正式净额+调整后 ΔNWC，FCFF=NOPAT−再投资；ΔNWC 不变时 FCFF 差=L−J−S。两端投入资本各加未含 D₀、D₁，不再加 ROU。按 §12.4.5 重算各比率 |
| 2B 与第五阶段 | 预测成本保留经营租金 | 三模型统一调整后利润、税基和资本范围，提示核对原预测假设；再投资率或销售资本比已覆盖的租赁不再扣。重算显性 FCFF、稳定首年、终值和经营资产价值 |
| 4A–4D | 原融资债务排除经营租赁，保留融资租赁 | 账面融资债务仅增 D₁，原利息仅增未含 I，重算保障倍数、评级与 Kd。折现法核对期限与利息，手动法重新确认范围。D/E → Beta → Ke、权重及税后 Kd → WACC，税盾不另加现值；手动 Beta、YTM 保持独立 |
| 6A–6C | 租金已进 FCFF，禁止再以其他负债扣同一义务 | 沿用第四阶段 debtClaims 及特殊证券拆分，已含租赁不再扣，重算普通股价值、每股价值和边际 |

若缺历史期初投入资本但租赁增量范围可独立核实，仅平均资本和依赖它的 ROIC 等缺失；缺原始正式净额仅影响正式再投资等路径。不绕过模型本身的必要条件，不以人工债务金额掩盖未核准的租约范围。

#### 12.15.5 1E · 统一结果与联动（已实现待验收）

[Comparison](../apps/web/src/pages/CompanyDetail/Valuation/BaseFinancials/Comparison.tsx) 按 PRD §7.2.3 直接使用 adjustBase 返回的未舍入结果，投影四行指标、前后值、变化、单位和参考标记。收入不变，EBIT、净额从原始底数和有效增量重建，利润率变化 = 100 × (调整后比率 − 调整前比率) 个百分点。仅两侧有效且范围可比时求差。未启用不需要对应输入，全部关闭时有效值相等、差为 0，双侧未知不作 0。缺失显示 —，负数保留，参考及估算标记随列传递，金额仅展示舍入。

- [估值页](../apps/web/src/pages/CompanyDetail/Valuation/index.tsx) 统一编排原始事实 → 范围选择及候选 → 正常化与交集 → 研发、租赁及税务 → 调整前后表与 2A → 预测和 WACC → 终值 → 6A–6C。公共税盾是上游输入，不能从后置结果读回。显示参考和展开操作不触发计算采用或下载。
- 按 CIK、FY/TTM、起止日隔离个人草稿。响应再核 revision、申报及源版本，忽略旧请求。切换方法保留非活动草稿，切公司不带入。来源、金额、范围或税盾变化须废止依赖它的旧确认，清除受影响的下游结果；无关参数保留。恢复同范围有效输入后重算，需要确认的不得自动重签。无可靠候选不阻断手动正常化，行业缺失不阻断个人 L，净额参考不得改变手动增长假设。无持久化改动。
- 单卡七区用 Divider、横表、Select、Switch 和默认收起的 Collapse。按 PRD 给出的标题组织历史表、净投入明细、重大事项、研发摊销表及租赁依据，详细租赁计算默认二次折叠。无虚线金额、悬浮字段堆叠、重复公式或常驻警告。只对当前需处理的问题突出提示。

- Details 与 Normalization 共用 historyRows，完整样本隐藏分数，财年显示 FY 标签，以日期识别行。事项计数按可添加资格及当前草稿来源键分组，不把草稿视为已生效。内在价值页面移除 SEC、研究及工作簿链接、来源列、行号、技术标识及版本悬浮。原契约和证据键仍用于核准、排重和过期保护，时间、财务限制与个人依据继续展示。

#### 12.15.6 优化批次及独立验收（1A–1D 已验收，1E 已实现待验收）

实现路径相对 `apps/api/src/modules/valuation/`、`packages/shared/src/valuation-v2/` 和 `apps/web/src/pages/CompanyDetail/Valuation/`。分批固定上一批输入契约，可用只读样本与离线夹具独立验收。金额均为百万美元，个人假设和测试输入不作默认值。

| 批次与依赖 | 预计修改范围 | 独立验收门槛 |
|---|---|---|
| 1A · 已实现，依赖现有基期和 2A | base-sources、base-inputs、historical-inputs、baseline，Shared base/reinvestment，BaseFinancials、HistoricalReinvestment | 四列、六列、三行均值与明细。十年倒序、年度比例先算后平均、样本空缺不补位、FY 整组回退。正式优先、负值、旧缓存、范围冲突、重复总分及融资租赁只加一次 |
| 1B · 已实现，依赖 1A 历史与申报来源 | base-inputs 及本地候选适配、Shared base、BaseFinancials | 三套草稿独立，关闭仍可查。无 AI 缓存仍可手输；同一确认额不得跨期重加。支付、余额、营业外项、6A 剩余索偿逐一核对 |
| 1C · 已实现，依赖 1A 窗口、1B 排重键、第三阶段维护 | references/{sources,workbooks,cache}、scripts/maintenance/update-valuation-references.cjs、Shared references/base、BaseFinancials | 精确/近似/无匹配、换行业、旧版回退、1–10 年切换、断档、资产滚动及税款不变。重叠未解不得合并 |
| 1D · 1A 范围、1B 事件、第四阶段公共输入 | base-sources、base-inputs，Shared base/reinvestment/capital/debt-cost/wacc，估值入口、BaseFinancials、CostOfCapital、Forecast | 六态、禁用、舍入区间、确认与撤回、利息及租赁排重。每次单独移除一项必需证据均不得进入完整路径；估算标记贯穿 6A |
| 1E · 1A–1D | 估值入口、BaseFinancials、既有 API/Shared/页面测试 | 四行四列、开关组合、跨公司及 revision 隔离，验证三模型、两种稳定 WACC、三种债务价值及股权桥接局部失效与恢复。没有额外网络采集或 AI |

**冻结样本与预期差异。** 原值见 §12.15，四家公司历史表参考率沿用 §12.16.1。先在同一申报与范围上独立复算，再用共享函数和页面比对。下表净额均为带星参考，不能回填正式值。

| 样本 | 1A 基期净额 | 1C 仅研发三年 | 1D 预检及组合 |
|---|---|---|---|
| AAPL FY2026 | 9,041−13,423=−4,382 | −4,382+13,820=9,438 | 负债 12,912，综合利率 3.6% 不替代专属利率，部分参考 |
| GOOGL TTM 2026-09 | 159,804+3,604−27,995=135,413，仅 PP&E，原为空 | 135,413+25,284.666…=160,697.67 | 负债 20,508，利息仅参考，不改变 EBIT |
| MSFT TTM 2026-09 | 135,921−42,500=93,421，另加已核准融资租赁 20,653 得 114,074 | 114,074+6,226=120,300 | 完整估算条件成立时仅租赁 117,380.85，两项合用 123,606.85。缺证据退回参考 |
| KO TTM 2026-10 | 1,945−1,019=926 | 缺研发，关闭保留 926 | TTM 无可靠披露。整组 FY2025 可见 1,062 和利息参考 56.02，不拼接 |

- **1A 实测。** 四家公司原净额、已有三年研发联动与上表一致，均属参考，正式净额仍缺。四家收入、EBIT、营业利润率、现金资本支出各 10/10，研发及研发率前三家各 10/10、KO 各 0/10。按当前、3 年、5 年、10 年顺序，营业利润率（%）为 AAPL 33.01 / 32.16 / 31.32 / 28.86，GOOGL 33.32 / 30.52 / 29.72 / 26.23，MSFT 47.10 / 45.68 / 44.18 / 39.55，KO 30.04 / 24.89 / 25.34 / 24.98。浏览器核对两组默认折叠、年度明细和研发切换。表中租赁新增路径仍待 1D 实施。
- **1B 实测（百万美元）。** Google PriceRunner 总额约 2,100，营业候选约 1,500；仅假设确认加回该项时 B≈158,476，不能加回总额。Android 5,200 属此前计提后的支付，不新增候选。Waymo 约 2,100 薪酬不自动全额冲减研发。若已加回金额中核准研发交集为 q，则 R₀=74,463−q，X 同减 q，B 增加已采用金额。重复来源、q 越界或未明时不合并。TTM 2025-10-01 至 2026-09-30，32% 得 150,751.36（差额 −6,224.64），直接填 160,000 得差额 +3,024。上述数字仅用于验收。
- **1B 覆盖及联动。** GOOGL 本地四份财报及 14 份有效研究申报合并为上述三项。AAPL 未识别，MSFT 的 582 为余额，KO 的 54 为营业费用合计、8 为和解费用线索，均未开放快捷添加。后三家公司当前基期未匹配有效研究块。浏览器四家公司 × 三模型切换至演示 32% 后重算，清空时下游失效，关闭后恢复基准。合成评级依据变化按既有规则重新确认利差。另验利润率法输入 30% 得 471,098×0.30=141,329.40，直接输入同额应等价。
- **1C 实测。** Google 三年历史投入合计 147,535，当期摊销 147,535/3=49,178.33，期初 102,373.33，本期投入 74,463，期末 127,658，X=25,284.67，EBIT=156,976+X=182,260.67，利润率 38.69%，较原始值增加 5.37 个百分点。均用未舍入值计算。调整后 NOPAT 153,913.12、限定范围净投入 160,697.67。另加回一般管理费用 1,500 后，X 不变，EBIT 183,760.67。期初投入资本不足，Google 正式 ROIC 仍缺失。
- AAPL、MSFT 三年 X 为 13,820、6,226，期末资产为 79,255、68,654.67。两者与 GOOGL 均可计算 1–10 年。KO 仅有行业年限，不能据此推定研发费用。浏览器四家公司 × 三模型核对调整、缺失阻断和关闭恢复，合成评级仍按原政策重新确认。
- **1D 实测。** 估值 inputs 只读组合本地资料，BaseFinancials/Lease 展示「经营租赁计算明细」，不渲染原始字段或来源交互。Shared lease-assessment 独立预检。当前自动核准只覆盖能验证无其他变动、资产范围分离、两端经营租赁流动部分明确为零等严格情形。缺少对账证据不假定差额为零。实际折旧及直接税盾需单独证据，不能由估算升级。切换口径后重新核对债务范围及合成评级。
- **真实缓存。** 四家公司三种预测模型在关闭口径下通过浏览器回归。AAPL 经营租赁负债 12,912，融资租赁 1,456，费用 2,100，无专属利率及独立新增。KO 当前 TTM 缺失，FY2025 独立参考负债 1,722、费用 405、利息 56.02。GOOGL、AAPL、MSFT 为 partial，KO 当前为 missing。无真实样本通过完整采用。模拟补足核准依据后，浏览器验证公共税盾率定位、确认采用、税盾变更后恢复关闭口径。
- **1D Google。** 3,209+12,744=15,953 与直接合计 15,954 在原表百万美元舍入区间相交，采用总额；另验区间不交须拒绝。依次用负债 15,205、15,954、16,161、18,037、20,508 和利率 3.6%、3.6%、3.7%、3.8%、4.0%，按 §12.4.2 得 635.38925。前九月比较数 2,470 改为 2,434，差 36 单列短租，全年仍未同口径重列，不能采用 3,708 或把 3,672 当净费用。
- **1D MSFT。** 五个季末负债 22,733、22,865、22,238、21,925、27,477，利率 3.6%、3.6%、3.6%、3.7%、4.1%。I=851.851375，L=6,968+1,894−1,656=7,206，A=6,354.148625，J=4,555+6,523−1,417=9,661，净增 3,306.851375。原债 106,454 已含融资租赁 70,973，加入经营租赁后 133,931；原利息 3,223 已含融资租赁利息 2,770，调整后 4,074.851375。EBIT=164,042.851375，期末资本=512,454+27,477=539,931。经确认的模拟税盾率 21% 得 S≈178.89，NOPAT 增约 672.96。实际负债变化 4,744 与 J−(6,334−I) 相差约 565.15，保留勾稽差异，不能凭算例认定已核准。用范围齐备夹具验证正向采用，真实缓存缺口如实保留。
- **1E 浏览器复核。** GOOGL TTM 收入 471,098。关闭、仅 PriceRunner、仅研发三年、两者同时开启的 EBIT 分别为 156,976、158,476、182,260.67、183,760.67，利润率为 33.32%、33.64%、38.69%、39.01%。仅研发时 EBIT 与限定净投入各增 25,284.67，利润率提高 5.37 个百分点，净投入由 135,413* 变为 160,697.67*。未选年限时依赖结果清空，关闭后恢复。
- **1E 回归。** 保留 §12.13.8 四家公司 × 三模型及 §12.13.9 同参数回归。全部关闭时原始与调整后四行相等（缺失仍缺失），仅参考展示变化不改变 DCF。默认不额外调整稀释的示例每股 AAPL 119.49868、GOOGL 163.35933、MSFT 234.75420、KO 41.62562 美元，GOOGL 页面算例 162.25132。开关正反切换、漏填、真实零、负值、清空公共税盾、切 FY/TTM、重选股类均检查结果失效和恢复。运行前后端回归、类型检查、Lint、Build 及浏览器交互验收。

### 12.16 第二阶段 2A 实现与核验

- [基期接口](../apps/api/src/modules/valuation/base-inputs.ts) 同一次读取最多 11 条年度记录，第 11 条仅用于支持期初等计算。沿用年度 ROIC 的完整财年筛选及实际期间配对。复用 [补充事实](../apps/api/src/modules/valuation/base-sources.ts) 的 CompanyFacts 白名单及本地 Inline XBRL，GET 不下载、不回写。TTM 税额、税前利润须逐段匹配 EBIT 的 FY、当期累计及同期累计。
- [历史输入](../apps/api/src/modules/valuation/historical-inputs.ts) 区分现金 PP&E 净额参考、缺完整 D&A 时的 PP&E 单独参考与正式净额。正式路径要求独立无形投入、新增融资租赁、现金 PP&E 和完整 D&A 齐备，同申报同期间，不接受冲突金额、已识别的未拆分收购、待核资本应付及舍入估计。暂不从附注自动判定未单列项目为零或不适用。
- [非现金营运资本](../apps/api/src/modules/financials/non-cash-working-capital.ts) 用两端共同项目计算可比小计。截止日前同一余额日的其他版本期末数仅供参考。完整路径需两端流动合计与经营项及排除项勾稽、同范围现金流反号核对并排除未解决事项。reconcileNwc 可扣除有申报依据的有符号净影响。现有缓存没有独立核准的非零并购、汇兑、重分类分解，不能反推调平。仅在完整且勾稽无差时认定净影响为零。
- [共享计算](../packages/shared/src/valuation-v2/reinvestment.ts) 在历史输入上派生基期结果。正常化重算正税基，研发重分类不增加税款。租赁仅完成 EBIT 时保留可独立确认的资本参考，阻止依赖税盾或未核清负债范围的指标。基期资本及其比率仍属参考，独立计价资产尚未最终核准。历史不随开关改写。
- [页面](../apps/web/src/pages/CompanyDetail/Valuation/HistoricalReinvestment/index.tsx) 复用基期请求与草稿，按起止日校验选择。reinvestment-v1 使用百万美元、十进制比率及倍数。verified 进入历史均值，reference 加星，missing 与 inapplicable 显示横杠，悬停查看口径与缺失原因。旧响应缺整个扩展时保留原 Card。

本地缓存只读核验，数字为最近十个完整 FY 中有值的年数。余额差均为可比小计。D&A 包含已标注舍入的附注数据，参考值不纳入核准均值。

| 公司 | 最新基期截止日 | NOPAT | D&A | 新增融资租赁 | PP&E 单独参考 | NWC 余额差参考 | ROIC | 销售资本比 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| AAPL | FY 2026-09-26 | 10 | 10 | 0 | 0 | 10 | 6 | 7 |
| GOOGL | TTM 2026-09-30 | 10 | 0 | 4 | 4 | 10 | 4 | 6 |
| MSFT | TTM 2026-09-30 | 10 | 10 | 8 | 0 | 10 | 8 | 9 |
| KO | TTM 2026-10-02 | 10 | 10 | 0 | 0 | 0 | 0 | 0 |

40 个 FY 及上述基期均缺完整同范围净资本支出和已核准的经营性 ΔNWC，正式再投资额与正式再投资率保留缺失。未取得可靠的独立无形投入，混合流动项目、资本应付等未核清。GOOGL TTM 的 PP&E 参考为 159,804 + 3,604 − 27,995 = 135,413，不能替代正式净额。KO 未取得可独立配对的应付分项。覆盖反映现有缓存，不据此断言企业没有披露。§12.13.1 的正向计算用合成样本独立验证。

#### 12.16.1 历史再投资参考口径

在原只读响应的 `reinvestment.annual[]` 增加可选 `reference`，含 `netCapex、deltaNwc、reinvestment、reinvestmentRate` 四个 InvestmentFact。该组再投资参考仅历史 FY 生成，基期与备选 FY 不携带。1A 仅共享净投入选择器，不扩展历史再投资参考率的使用范围。正式 `metrics`、计算政策及持久缓存不变。

1. [参考净投入](../packages/shared/src/valuation-v2/reinvestment.ts) 先取正式净额。缺正式净额时，用现金口径净额加同申报独立核实的新增融资租赁资产。未核准新增额时保留现金范围并说明限制。完整 D&A 不可得时仅接受已有 PP&E 配对结果，其中融资租赁已包含，不再增加。
2. [参考营运资本投入](../apps/api/src/modules/financials/non-cash-working-capital.ts) 取年度同公司、期间、申报、USD 的全部 INCLUDED 项目现金影响之和的相反数。要求独立应收与应付，项目分类唯一，来源完整，无冲突。正式现金流核对只取匹配范围时，不能直接用该子集代替参考投入。未拆分项附名称及可用现金影响。同项目列示余额变化减现金投入的差，范围不同时说明不可直接比较。不上调或反推平衡项，不含 V1 经营现金增量。
3. `reference.reinvestment = reference.netCapex + reference.deltaNwc`，除以正的报表 NOPAT 得参考率。分项缺失不求和，保留负数、零与超过 100% 的结果。仅在历史表对应正式值 missing 时读取参考字段。有效参考值标星，Tooltip 保留计算组成和缺口。历史均值与样本数只读核准的 metrics，不混算不同参考范围，不传入预测。
4. 验收使用 [计算测试](../apps/api/tests/valuation-v2-reinvestment.spec.ts) 和 [渲染测试](../apps/web/tests/valuation-v2-layout.test.ts) 检查融资租赁只加一次、应付缺口、重复分项、非正分母、星号和均值隔离。

| 缓存样本 | 可展示参考率的 FY | 最新 FY | 参考净投入 | 参考营运资本投入 | 参考再投资额 | 参考率 |
|---|---|---|---:|---:|---:|---:|
| AAPL | 2017–2026 | 2026 | −4,382 | 7,444 | 3,062 | 2.33% |
| GOOGL | 2022–2025 | 2025 | 71,917（PP&E） | 5,452 | 77,369 | 72.05% |
| MSFT | 2017–2026 | 2026 | 101,556（含新增融资租赁 24,608） | −1,431 | 100,125 | 80.02% |
| KO | 无 | 2025 | 1,062 | — | — | — |

金额单位为百万美元。MSFT FY2026 余额差与参考现金投入相差 −10,241，D&A 含舍入值。KO 应付与应计负债合并披露，不能仅凭应收与存货计算参考率。各年度的资产和营运资本范围可能不同。
