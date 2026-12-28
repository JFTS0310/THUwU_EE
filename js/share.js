// 分享連結
import { LEGACY_SEMESTER } from './config.js';

export function shareUrl(semester, ids) {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('s', semester);
    url.searchParams.set('c', ids.join('.'));
    return url.href;
}

export function readShare(search) {
    const params = new URLSearchParams(search);
    const ids = (params.get('c') || '').split('.').filter(id => /^\d{4}$/.test(id));
    if (ids.length && /^\d{2,3}-\d$/.test(params.get('s') || '')) return { semester: params.get('s'), ids };
    const legacy = params.get('share');
    if (legacy && /^[0-9a-z]+$/i.test(legacy)) return { semester: LEGACY_SEMESTER, ids: decodeLegacy(legacy) };
    return null;
}

/** 舊連結把課號接成一個大整數再轉 36 進位，開頭的 0 會不見，要補回來 */
export function decodeLegacy(key) {
    let value = 0n;
    for (const char of key.toLowerCase()) value = value * 36n + BigInt(parseInt(char, 36));
    const digits = value.toString();
    return digits.padStart(Math.ceil(digits.length / 4) * 4, '0').match(/\d{4}/g);
}
