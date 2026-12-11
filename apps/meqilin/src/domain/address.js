// 地址验证。
// 1. 本地规则（public/js/intl.js checkAddress）：必填项、州 / 省是否存在、邮编格式、美国邮编和州是否对得上。
// 2. 配了 GOOGLE_MAPS_API_KEY 时再调 Google Address Validation API，确认地址真实存在，并给出标准写法。
//    Google 这个接口只支持部分国家（美国、加拿大、墨西哥、英国、澳大利亚、日本等；不含中国大陆），其余只做本地校验。
import { config } from '../config.js';
import { checkAddress, formatAddress } from '../../public/js/intl.js';

const GOOGLE_REGIONS = new Set(['US', 'CA', 'MX', 'GB', 'AU', 'NZ', 'JP', 'SG', 'MY', 'DE', 'FR', 'ES', 'BR', 'AR', 'CO', 'PR', 'HK', 'TW']);

/** 返回 { ok, provider, errors, warnings, addr, formatted, suggestion } */
export async function validateAddress(input) {
  const { addr, errors, warnings } = checkAddress(input, { required: true });
  const base = { provider: 'local', errors, warnings, addr, formatted: addr ? formatAddress(addr) : '' };
  if (errors.length || !addr) return { ok: false, ...base };
  if (!config.address.googleKey || !GOOGLE_REGIONS.has(addr.country)) {
    return { ok: true, ...base, note: config.address.googleKey ? '这个国家只做格式校验' : '只做了格式校验（没配地址验证服务）' };
  }
  try {
    const r = await fetch(`https://addressvalidation.googleapis.com/v1:validateAddress?key=${encodeURIComponent(config.address.googleKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ address: { regionCode: addr.country, postalCode: addr.postal, administrativeArea: addr.state, locality: addr.city,
        addressLines: [addr.line1, addr.line2].filter(Boolean) } }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const { result } = await r.json();
    const v = result?.verdict || {};
    const pa = result?.address?.postalAddress || {};
    const lines = pa.addressLines || [];
    const suggestion = { country: pa.regionCode || addr.country, line1: lines[0] || addr.line1, line2: lines.slice(1).join(', ') || addr.line2,
      city: pa.locality || addr.city, state: pa.administrativeArea || addr.state, postal: pa.postalCode || addr.postal };
    const changed = ['line1', 'city', 'state', 'postal'].some((k) => String(suggestion[k] || '').toLowerCase() !== String(addr[k] || '').toLowerCase());
    const confirmed = v.addressComplete && !v.hasUnconfirmedComponents;
    if (!v.addressComplete) warnings.push('地址不完整：验证服务找不到完整的门牌地址，请补全');
    else if (v.hasUnconfirmedComponents) warnings.push('地址里有部分信息没法确认（比如门牌号或单元号），请和对方核对');
    return { ok: true, provider: 'google', confirmed: Boolean(confirmed), errors, warnings, addr,
      formatted: result?.address?.formattedAddress || base.formatted, suggestion: changed ? suggestion : null };
  } catch (e) {
    return { ok: true, ...base, warnings: [...warnings, `地址验证服务暂时连不上（${e.message}），只做了格式校验`] };
  }
}
