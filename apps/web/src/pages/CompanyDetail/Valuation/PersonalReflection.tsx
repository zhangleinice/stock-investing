import { Card, Space, Typography } from 'antd';
const prompts = [
  {
    title: '基期及会计调整',
    questions: [
      '当前营业利润能否代表正常经营能力？',
      '哪些一次性收入或费用需要剔除？',
      '研发资本化和经营租赁调整是否合理？',
    ],
  },
  {
    title: '未来增长假设',
    questions: [
      '未来增长主要来自哪里？',
      '再投资率与新增投资回报率有哪些现实依据？',
      '市场空间能否支持预测增长？',
      '管理层能否持续有效地配置资本？',
    ],
  },
  {
    title: '折现率及资本结构',
    questions: [
      '所选行业与 Beta 是否合适？',
      '折现率是否充分反映经营风险与财务风险？',
      '当前资本结构能否长期维持？',
    ],
  },
  {
    title: '终值及长期竞争优势',
    questions: [
      '企业进入稳定期后还有哪些竞争优势？',
      '永续增长率和稳定期 ROIC 是否合理？',
      '终值现值占经营资产价值的比例是否过高？',
      '估值结果是否过度依赖长期假设？',
    ],
  },
  {
    title: '估值调整及股份稀释',
    questions: [
      '哪些现金与金融投资可以独立计价？',
      '是否遗漏资产或潜在负债，或重复计价？',
      '员工股权激励和特殊证券的影响是否已充分考虑？',
    ],
  },
  {
    title: '安全边际及估值可信度',
    questions: [
      '哪些假设对估值影响最大？',
      '如果经营表现低于预期，当前估值是否仍然合理？',
      '还有哪些重要的不确定性？',
      '我要求的安全边际能否覆盖这些不确定性？',
    ],
  },
];
export function PersonalReflection() {
  return (
    <Card title="个人思考">
      <Space orientation="vertical" size={16} className="full-width">
        {prompts.map(({ title, questions }) => (
          <Typography key={title}>
            <Typography.Title level={5}>{title}</Typography.Title>
            <ol style={{ margin: 0 }}>
              {questions.map((question) => (
                <li key={question}>{question}</li>
              ))}
            </ol>
          </Typography>
        ))}
      </Space>
    </Card>
  );
}
