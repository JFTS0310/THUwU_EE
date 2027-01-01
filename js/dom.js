// 畫面小工具：建元素、提示、確認視窗

/** el('button.primary', { onclick }, '文字')；文字一律當純文字，不會被當成 HTML */
export function el(selector, props = {}, ...children) {
    const [tag, ...classes] = selector.split('.');
    const node = document.createElement(tag || 'div');
    if (classes.length) node.className = classes.join(' ');
    for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue;
        if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
        else if (key === 'style') Object.entries(value).forEach(([name, item]) => node.style.setProperty(name, item));
        else if (key in node && !['list', 'form'].includes(key)) node[key] = value;
        else node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...visible(children));
    return node;
}

/** 換掉整個內容；null、false 會略過，方便寫「條件 && 元素」 */
export const fill = (node, ...children) => node.replaceChildren(...visible(children));

const visible = children => children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false && child !== '');

export const $ = (selector, root = document) => root.querySelector(selector);

const ICONS = {
    plus: 'M12 5v14M5 12h14',
    close: 'M6 6l12 12M18 6L6 18',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    search: 'M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13zM15.5 15.5L20 20',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.700l1-1',
    download: 'M12 4v11M7 10.500l5 5 5-5M5 20h14',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    chevron: 'M7 10l5 5 5-5',
    out: 'M9 6h9v9M18 6L7 17',
    grid: 'M4 5h16v15H4zM4 10h16M10 10v10',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
};

export function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
}

let toastTimer;

export function toast(message, { action, onAction, error = false } = {}) {
    let box = $('#toast');
    if (!box) {
        box = el('div', { id: 'toast', role: 'status', popover: 'manual' });
        document.body.append(box);
    }
    clearTimeout(toastTimer);
    const hide = () => box.hidePopover();
    box.className = error ? 'is-error' : '';
    box.replaceChildren(el('span', {}, message));
    if (action) box.append(el('button', { type: 'button', onclick: () => { hide(); onAction(); } }, action));
    // 重新開一次才會疊在對話框上面
    if (box.matches(':popover-open')) hide();
    box.showPopover();
    toastTimer = setTimeout(hide, action ? 7000 : 3500);
}

/** 開一個對話框，回傳按下的按鈕值；按 Esc 或點外面回傳 null */
export function openDialog({ title, summary, body, buttons = [], className = '' }) {
    return new Promise(resolve => {
        let result = null;
        const dialog = el('dialog', { className });
        const finish = value => { result = value; dialog.close(); };
        dialog.append(
            el('header', {}, el('div', {}, el('h2', {}, title), summary),
                el('button.ghost.square', { type: 'button', 'aria-label': '關閉', onclick: () => finish(null) }, icon('close'))),
            el('div.dialog-body', {}, body),
        );
        if (buttons.length) {
            dialog.append(el('footer', {}, buttons.map(({ label, value, kind = '' }) => el('button', {
                type: 'button',
                className: kind,
                onclick: () => finish(typeof value === 'function' ? value() : value),
            }, label))));
        }
        dialog.addEventListener('click', event => { if (event.target === dialog) finish(null); });
        dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
        document.body.append(dialog);
        dialog.showModal();
    });
}

export const confirmDialog = (title, message, label, kind = 'primary') => openDialog({
    title,
    body: el('p', {}, message),
    className: 'small',
    buttons: [{ label: '取消', value: false }, { label, value: true, kind }],
});

export function saveFile(name, blob) {
    const url = URL.createObjectURL(blob);
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}
