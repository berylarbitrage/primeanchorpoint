// 国家（ISO 代码）、美国州、电话格式。
export const COUNTRIES = [
  ['US', 'United States'], ['CA', 'Canada'], ['MX', 'Mexico'], ['GB', 'United Kingdom'], ['IE', 'Ireland'], ['AU', 'Australia'], ['NZ', 'New Zealand'],
  ['DE', 'Germany'], ['FR', 'France'], ['ES', 'Spain'], ['IT', 'Italy'], ['PT', 'Portugal'], ['NL', 'Netherlands'], ['BE', 'Belgium'], ['CH', 'Switzerland'],
  ['AT', 'Austria'], ['SE', 'Sweden'], ['NO', 'Norway'], ['DK', 'Denmark'], ['FI', 'Finland'], ['PL', 'Poland'], ['CZ', 'Czechia'], ['GR', 'Greece'],
  ['UA', 'Ukraine'], ['GE', 'Georgia'], ['TR', 'Türkiye'], ['IL', 'Israel'], ['AE', 'United Arab Emirates'], ['ZA', 'South Africa'], ['NG', 'Nigeria'],
  ['KE', 'Kenya'], ['IN', 'India'], ['CN', 'China'], ['HK', 'Hong Kong'], ['TW', 'Taiwan'], ['JP', 'Japan'], ['KR', 'South Korea'], ['SG', 'Singapore'],
  ['MY', 'Malaysia'], ['TH', 'Thailand'], ['VN', 'Vietnam'], ['PH', 'Philippines'], ['ID', 'Indonesia'], ['BR', 'Brazil'], ['AR', 'Argentina'],
  ['CO', 'Colombia'], ['CL', 'Chile'], ['PE', 'Peru'],
];
export const COUNTRY_NAME = Object.fromEntries(COUNTRIES);

export const US_STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine',
  MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico',
};

/** 电话：美国 10 位（NANP 规则）→ "+1 415 555 0100"；其他国家 "+" 加 7–15 位数字。不合格返回 null */
export function normalizePhone(raw, country = 'US') {
  const s = String(raw || '').trim();
  if (!s) return null;
  let d = s.replace(/\D/g, '');
  if (country === 'US' && !s.startsWith('+')) {
    if (d.length === 11 && d[0] === '1') d = d.slice(1);
    if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(d)) return null;
    return `+1 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
  }
  if (d.length === 11 && d[0] === '1' && /^1[2-9]\d{2}[2-9]\d{6}$/.test(d)) return `+1 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  if (!/^\d{7,15}$/.test(d)) return null;
  return `+${d}`;
}

export const placeOf = (a) => (a.country === 'US' ? [a.state, a.zip].filter(Boolean).join(' ') : [a.city, a.region, COUNTRY_NAME[a.country] || a.country].filter(Boolean).join(', '));
export const heightText = (inches) => (inches ? `${Math.floor(inches / 12)}'${inches % 12}"` : '');
