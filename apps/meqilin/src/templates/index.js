// 案例类型 = 模块组合。新组合（比如"捐卵但准妈妈自己怀"）只要在这里加一行。
import { caseModules as m, CASE_STAGES, DONOR_STAGES, donorOnboarding, eggCycle, spermCycle } from './modules.js';

const caseTemplate = (key, name, modules, settings) => ({
  key, name, portal: 'ivf', subject: 'case',
  definition: { stages: CASE_STAGES, settings, steps: modules.flatMap((k) => m[k]) },
});

const SPERM = { key: 'sperm_source', label: '精子来源', options: { partner: '伴侣', donor: '捐精' } };
const COUNTRY = { key: 'country', label: '国家', options: { US: '美国', MX: '墨西哥' } };

export const TEMPLATES = [
  caseTemplate('freeze', '冻卵', ['consult', 'mom_tests', 'consents', 'retrieval', 'freezing', 'closing'], [COUNTRY]),
  caseTemplate('own_egg_surrogacy', '自卵 + 代孕',
    ['consult', 'mom_tests', 'dad_tests', 'consents', 'retrieval', 'sperm_ready', 'embryo', 'surrogacy', 'transfer', 'birth', 'closing_trust', 'closing'],
    [SPERM, COUNTRY]),
  caseTemplate('donor_egg_surrogacy', '捐卵 + 代孕',
    ['consult', 'dad_tests', 'consents', 'donor_egg', 'sperm_ready', 'embryo', 'surrogacy', 'transfer', 'birth', 'closing_trust', 'closing'],
    [SPERM, COUNTRY]),
  { key: 'donor_onboarding', name: '捐献者建档', portal: 'donor', subject: 'donor',
    definition: { stages: DONOR_STAGES, settings: [], steps: donorOnboarding } },
  { key: 'egg_cycle', name: '捐卵周期', portal: 'donor', subject: 'donor_cycle',
    definition: { stages: DONOR_STAGES, settings: [
      { key: 'match_target', label: '匹配对象', options: { ip: 'IP 客户', bank: '蛋库' } },
      { key: 'travel', label: '需要出行', options: { yes: '是', no: '否' } },
    ], steps: eggCycle } },
  { key: 'sperm_cycle', name: '捐精周期', portal: 'donor', subject: 'donor_cycle',
    definition: { stages: DONOR_STAGES, settings: [], steps: spermCycle } },
];
