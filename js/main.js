import { EARLY_SITE, GRADES, REVIEW_TAGS, SCHOOL_SITE, TYPES } from './config.js';
import { $, confirmDialog, el, fill, icon, openDialog, saveFile, toast } from './dom.js';
import { classTree, hasFilter, loadGrading, loadSemester, loadSemesters, requiredFor, reviewKey, searchCourses } from './data.js';
import { creditSummary, findConflicts, roomsOf, slotText, timeText } from './schedule.js';
import { fromLegacy, restore, selectedIds, setBlocked, setReview, setSelected, setSemester, setSetting, snapshot, store, whenSaved } from './store.js';
import { readShare, shareUrl } from './share.js';
import { renderTimetable } from './timetable.js';
import { drawTimetable } from './export.js';
import { saveToCloud, signIn, signOut, startCloud } from './cloud.js';

const PAGE = 60;

// undefined：登入功能還沒載入；null：沒登入
let currentUser;

const app = {
    semester: null,
    data: null,
    shared: readShare(location.search),
    tab: 'find',
    preview: null,
    shown: PAGE,
    filter: emptyFilter(),
};

function emptyFilter() {
    return { text: '', dept: '', grade: '', type: '', free: false, slots: new Set(), tags: {} };
}

// ---------- 選課 ----------

const currentIds = () => (app.shared ? app.shared.ids : selectedIds(app.semester));
const currentCourses = () => currentIds().map(id => app.data.byId.get(id)).filter(Boolean);

function toggleCourse(course) {
    const ids = selectedIds(app.semester);
    const chosen = ids.includes(course.id);
    setSelected(app.semester, chosen ? ids.filter(id => id !== course.id) : [...ids, course.id]);
    app.preview = null;
    render();
    if (chosen) {
        toast(`已移除 ${course.name}`, { action: '復原', onAction: () => { setSelected(app.semester, ids); render(); } });
        return;
    }
    const clash = findConflicts(currentCourses()).get(course.id);
    toast(clash ? `已加入 ${course.name}，和${clash.map(other => other.name).join('、')}衝堂` : `已加入 ${course.name}`);
}

function toggleSlot(slot) {
    const { slots } = app.filter;
    if (!slots.delete(slot)) slots.add(slot);
    app.shown = PAGE;
    if (slots.size) app.tab = 'find';
    renderFilters();
    render();
    if (isNarrow() && slots.has(slot)) setView('find');
}

// ---------- 上方工具列 ----------

function renderHeader() {
    const courses = currentCourses();
    const sum = creditSummary(courses);
    const parts = [['必修', sum.required], ['選修', sum.elective], ['通識', sum.general], ['其他', sum.other]].filter(([, value]) => value);
    fill($('#credits'),
        el('b', {}, `${sum.total} 學分`),
        el('span', {}, parts.map(([name, value]) => el('span', {}, `${name} ${value}`))),
    );
    $('#tab-mine').textContent = courses.length ? `已選 ${courses.length}` : '已選';
    $('#updated').textContent = `${app.data.semester} 課程資料更新於 ${app.data.updated}${app.data.early ? '（學校還沒公布教室和人數，課程可能會再調整）' : ''}`;
}

function setView(view) {
    document.body.dataset.view = view;
    if (view !== 'board') app.tab = view;
    renderTabs();
}

function renderTabs() {
    for (const name of ['find', 'mine']) {
        const active = app.tab === name;
        $(`#tab-${name}`).setAttribute('aria-selected', String(active));
        $(`#panel-${name}`).hidden = !active;
    }
    document.querySelectorAll('.dock button').forEach(button => {
        button.setAttribute('aria-current', String(button.dataset.view === document.body.dataset.view));
    });
}

function renderMenu() {
    const option = (key, label, invert = false) => el('label.option', {},
        el('input', {
            type: 'checkbox',
            checked: Boolean(store.settings[key]) !== invert,
            onchange: event => { setSetting(key, event.target.checked !== invert); applyTheme(); render(); },
        }), label);
    const action = (label, handler, kind = '') => el('button', {
        type: 'button',
        className: kind,
        onclick: () => { $('#menu').hidePopover(); handler(); },
    }, label);
    fill($('#menu'),
        option('hideWeekend', '顯示週末', true),
        option('trimTimetable', '顯示第 A 節和晚上的節次', true),
        el('label.option', {}, el('input', {
            type: 'checkbox',
            checked: isDark(),
            onchange: event => { setSetting('darkMode', event.target.checked); applyTheme(); },
        }), '深色模式'),
        isNarrow() && currentUser !== undefined && el('div.menu-account', {}, accountButton()),
        el('hr'),
        action('加入班上的必修課', openClassWizard),
        action('封鎖名單', openBlockList),
        action('匯出備份', exportBackup),
        action('匯入備份', importBackup),
        el('hr'),
        action('清空這學期的課表', clearTimetable, 'danger'),
    );
}

const isNarrow = () => matchMedia('(max-width: 860px)').matches;
const isDark = () => store.settings.darkMode ?? matchMedia('(prefers-color-scheme: dark)').matches;

function applyTheme() {
    document.documentElement.dataset.theme = isDark() ? 'dark' : 'light';
}

// ---------- 找課 ----------

function renderFilters() {
    const { filter, data } = app;
    const update = (key, value) => { filter[key] = value; app.shown = PAGE; renderResults(); };
    const select = (key, label, options) => {
        const node = el('select', { 'aria-label': label, onchange: event => update(key, event.target.value) }, el('option', { value: '' }, label), options);
        node.value = filter[key];
        return node;
    };
    const tagRules = Object.values(filter.tags).filter(Boolean).length;

    fill($('#filters'),
        el('div.search', {}, icon('search'), el('input', {
            type: 'search',
            value: filter.text,
            placeholder: '課名、老師、課號、教室',
            'aria-label': '搜尋課程',
            autocomplete: 'off',
            oninput: event => update('text', event.target.value),
        })),
        select('dept', '全部開課單位', data.colleges.map(([name, codes]) => el('optgroup', { label: name },
            codes.map(code => el('option', { value: code }, data.depts[code]))))),
        el('div.pair', {},
            select('grade', '全部年級', Object.entries(GRADES).map(([value, label]) => el('option', { value }, label))),
            select('type', '全部類別', Object.entries(TYPES).map(([value, label]) => el('option', { value }, label)))),
        el('label.option', {}, el('input', { type: 'checkbox', checked: filter.free, onchange: event => update('free', event.target.checked) }), '只看不衝堂的課'),
        filter.slots.size > 0 && el('div.chips', {}, [...filter.slots].map(slot => el('button.chip', {
            type: 'button',
            'aria-label': `取消${slotText(slot)}`,
            onclick: () => toggleSlot(slot),
        }, slotText(slot), icon('close')))),
        el('details', { open: tagRules > 0 }, el('summary', {}, tagRules ? `用我的標籤篩選（${tagRules}）` : '用我的標籤篩選'),
            el('div.tag-rules', {}, REVIEW_TAGS.map(tag => {
                const rule = el('select', { 'aria-label': tag, onchange: event => { filter.tags[tag] = event.target.value; app.shown = PAGE; renderResults(); } },
                    el('option', { value: '' }, '不限'), el('option', { value: 'include' }, '只看'), el('option', { value: 'exclude' }, '不看'));
                rule.value = filter.tags[tag] || '';
                return el('label', {}, tag, rule);
            }))),
    );
}

function renderResults() {
    const root = $('#results');
    const { filter, data } = app;
    if (!hasFilter(filter)) {
        fill(root, el('p.empty', {}, '輸入課名或老師，或選一個開課單位。想找某個時段的課，直接點課表上的空格。'));
        return;
    }
    const selected = currentCourses();
    const { courses, stopped } = searchCourses(data, filter, { selected, blocked: store.blocked, reviews: store.reviews });
    const nodes = [el('p.count', {}, `${courses.length} 門課`, stopped > 0 && `，另有 ${stopped} 門已停開`)];
    if (!courses.length) {
        nodes.push(el('p.empty', {}, filter.free ? '沒有符合又不衝堂的課。取消「只看不衝堂的課」可以看到更多。' : '沒有符合的課。少選幾個條件，或檢查有沒有打錯字。'));
    }
    const chosen = new Set(selected.map(course => course.id));
    let dept = null;
    for (const course of courses.slice(0, app.shown)) {
        if (course.dept !== dept) {
            dept = course.dept;
            nodes.push(el('h3', {}, course.deptName));
        }
        nodes.push(courseRow(course, { selected, chosen: chosen.has(course.id) }));
    }
    if (courses.length > app.shown) {
        const more = el('button.more', { type: 'button', onclick: showMore }, `再顯示 ${Math.min(PAGE, courses.length - app.shown)} 門`);
        nodes.push(more);
        new IntersectionObserver((entries, observer) => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            observer.disconnect();
            showMore();
        }, { root, rootMargin: '300px' }).observe(more);
    }
    fill(root, ...nodes);
}

function showMore() {
    const top = $('#results').scrollTop;
    app.shown += PAGE;
    renderResults();
    $('#results').scrollTop = top;
}

function courseRow(course, { selected, chosen, note }) {
    const review = store.reviews[reviewKey(course)];
    const clash = chosen ? [] : selected.filter(other => other.slots.some(slot => course.slots.includes(slot)));
    const left = course.limit === undefined || course.now === undefined ? null : course.limit - course.now;
    const setPreview = value => { app.preview = value; renderBoard(); };
    return el('article.course', {
        className: `course ${chosen ? 'chosen' : ''}`,
        onmouseenter: () => !chosen && setPreview(course),
        onmouseleave: () => app.preview && setPreview(null),
    },
    el('div', {},
        el('button.name', { type: 'button', onclick: () => openCourse(course) }, course.name),
        el('p', {}, el('span', {}, course.teacher || '老師未定'), el('span', {}, timeText(course)), el('span', {}, roomsOf(course).join('、'))),
        el('p.facts', {},
            el(`span.type.${course.type}`, {}, course.req === 2 ? '必選修' : TYPES[course.type]),
            el('span', {}, `${course.credit} 學分`),
            el('span', {}, course.class),
            course.eng && el('span', {}, '英語授課'),
            left !== null && (left > 0 ? el('span', {}, `餘 ${left}`) : el('span.warn', {}, '額滿')),
            review?.rating > 0 && el('span', {}, `★ ${review.rating}`),
            (review?.tags || []).map(tag => el('span', {}, tag))),
        note && el('p.warn', {}, note),
        clash.length > 0 && el('p.warn', {}, `和${clash.map(other => other.name).join('、')}衝堂`)),
    !app.shared && el('button.square', {
        type: 'button',
        className: chosen ? 'square chosen' : 'square',
        'aria-label': `${chosen ? '移除' : '加入'} ${course.name}`,
        onclick: () => toggleCourse(course),
    }, icon(chosen ? 'close' : 'plus')));
}

// ---------- 已選 ----------

function renderMine() {
    const root = $('#panel-mine');
    const courses = currentCourses();
    const missing = currentIds().filter(id => !app.data.byId.has(id));
    if (!courses.length && !missing.length) {
        fill(root,
            el('p.empty', {}, `${app.semester} 還沒有選課。`),
            el('button', { type: 'button', onclick: openClassWizard }, '加入班上的必修課'),
        );
        return;
    }
    const conflicts = findConflicts(courses);
    const row = course => {
        const others = conflicts.get(course.id);
        const notes = [course.stop && `已於 ${course.stop} 停開`, others && `和${others.map(other => other.name).join('、')}衝堂`].filter(Boolean);
        return courseRow(course, { selected: [], chosen: true, note: notes.join('；') });
    };
    const troubled = courses.filter(course => conflicts.has(course.id) || course.stop);
    const fine = courses.filter(course => !troubled.includes(course));
    fill(root,
        ...missing.map(id => el('div.course.missing', {}, el('div', {}, el('b', {}, `課號 ${id}`), el('p.warn', {}, '學校的課表裡已經沒有這門課')),
            !app.shared && el('button.square', {
                type: 'button',
                'aria-label': `移除課號 ${id}`,
                onclick: () => { setSelected(app.semester, selectedIds(app.semester).filter(other => other !== id)); render(); },
            }, icon('close')))),
        ...(troubled.length ? [el('h3', {}, '需要處理'), ...troubled.map(row)] : []),
        ...(fine.length ? [el('h3', {}, troubled.length ? '其他課' : '這學期的課'), ...fine.map(row)] : []),
    );
}

// ---------- 課表 ----------

function renderBoard() {
    const courses = currentCourses();
    renderTimetable($('#timetable'), {
        courses,
        settings: store.settings,
        picked: app.filter.slots,
        preview: app.preview,
        onSlot: app.shared ? null : toggleSlot,
        onCourse: openCourse,
    });
    const untimed = courses.filter(course => !course.segments.length);
    $('#untimed').hidden = !untimed.length;
    fill($('#untimed'), '時間另訂：', ...untimed.map(course => el('button.link', { type: 'button', onclick: () => openCourse(course) }, course.name)));
}

function render() {
    renderHeader();
    renderBoard();
    renderResults();
    renderMine();
    renderTabs();
    renderBanner();
}

function renderBanner() {
    const banner = $('#banner');
    banner.hidden = !app.shared;
    if (!app.shared) return;
    fill(banner,
        el('span', {}, `你正在看別人分享的 ${app.semester} 課表`),
        el('button.primary', { type: 'button', onclick: importShared }, '存成我的課表'),
        el('button', { type: 'button', onclick: leaveShared }, '看我自己的課表'),
    );
}

async function importShared() {
    const mine = selectedIds(app.semester);
    if (mine.length && !await confirmDialog('取代現在的課表？', `你的 ${app.semester} 課表有 ${mine.length} 門課，會換成這份分享的課表。`, '取代')) return;
    setSelected(app.semester, app.shared.ids);
    leaveShared();
    toast('已存成你的課表');
}

function leaveShared() {
    app.shared = null;
    history.replaceState(null, '', location.pathname);
    render();
}

// ---------- 課程說明 ----------

function openCourse(course) {
    const chosen = selectedIds(app.semester).includes(course.id);
    const blocked = { courses: store.blocked.courses.includes(course.id), teachers: store.blocked.teachers.includes(course.teacher) };
    const fact = (label, value) => value && [el('dt', {}, label), el('dd', {}, value)];
    const grading = el('div', {}, el('p.muted', {}, '載入中'));
    loadGrading(app.semester).then(all => {
        const items = all[course.id];
        fill(grading, items?.length
            ? el('table.grading', {}, items.map(([name, scale]) => el('tr', {}, el('td', {}, name),
                el('td.meter', {}, el('i', { style: { width: `${Math.min(100, parseFloat(scale) || 0)}%` } })), el('td', {}, `${scale}%`))))
            : el('p.muted', {}, items ? '老師還沒填。' : '還沒有這門課的評分資料，請到學校網頁查看。'));
    }).catch(() => fill(grading, el('p.muted', {}, '評分方式載入失敗，請到學校網頁查看。')));

    const block = (kind, value, label) => el('button', {
        type: 'button',
        onclick: event => {
            blocked[kind] = !blocked[kind];
            setBlocked(kind, value, blocked[kind]);
            event.target.textContent = `${blocked[kind] ? '取消封鎖' : '封鎖'}${label}`;
            toast(blocked[kind] ? `已封鎖，搜尋時不會再出現` : '已取消封鎖');
            renderResults();
        },
    }, `${blocked[kind] ? '取消封鎖' : '封鎖'}${label}`);

    const body = el('div.detail', {},
        course.stop && el('p.notice', {}, `這門課已於 ${course.stop} 停開。`),
        el('div', {},
            el('dl', {},
                fact('課號', course.id),
                fact('類別', `${course.req === 2 ? '必選修' : TYPES[course.type]}，${course.credit} 學分`),
                fact('老師', course.teacher && el('span', {}, course.teacher, ' ', el('a', {
                    href: `https://www.dcard.tw/search?query=${encodeURIComponent(course.teacher)}`, target: '_blank', rel: 'noopener',
                }, '搜尋 Dcard'))),
                fact('時間', timeText(course)),
                fact('教室', roomsOf(course).join('、')),
                fact('開課單位', course.deptName),
                fact('修課班級', course.class),
                course.limit !== undefined && fact('人數', `上限 ${course.limit}，已選 ${course.now ?? 0}（${app.data.updated.slice(5, 10).replace('-', '/')} 的資料）`),
                fact('備註', course.note)),
            el('h3', {}, '評分方式'), grading,
            el('p', {}, el('a', { href: `${app.data.early ? EARLY_SITE : `${SCHOOL_SITE}/view`}/${app.semester.replace('-', '/')}/${course.id}`, target: '_blank', rel: 'noopener' }, '在學校網頁看授課大綱'))),
        reviewForm(course),
        el('div.blocks', {}, block('courses', course.id, '這門課'), course.teacher && block('teachers', course.teacher, '這位老師')));

    openDialog({
        title: course.name,
        body,
        className: 'course-dialog',
        buttons: app.shared ? [] : [{ label: chosen ? '從課表移除' : '加入課表', value: 'toggle', kind: chosen ? 'danger' : 'primary' }],
    }).then(result => result === 'toggle' && toggleCourse(course));
}

function reviewForm(course) {
    const key = reviewKey(course);
    const saved = store.reviews[key];
    const review = { rating: saved?.rating || 0, tags: [...(saved?.tags || [])], note: saved?.note || '', semester: saved?.semester || app.semester };
    const status = el('span.muted', { role: 'status' });
    let timer;
    const save = () => {
        setReview(key, { ...review, tags: [...review.tags] });
        status.textContent = '已儲存';
        renderResults();
        renderMine();
    };
    const stars = el('div.stars', { role: 'group', 'aria-label': '評分' });
    const drawStars = () => fill(stars, ...[1, 2, 3, 4, 5].map(value => el('button', {
        type: 'button',
        className: value <= review.rating ? 'on' : '',
        'aria-label': `${value} 顆星`,
        'aria-pressed': String(value === review.rating),
        onclick: () => { review.rating = review.rating === value ? 0 : value; drawStars(); save(); },
    }, '★')));
    drawStars();
    return el('section.review', {},
        el('h3', {}, '我的筆記', ' ', status),
        saved?.semester && saved.semester !== app.semester && el('p.muted', {}, `這是 ${saved.semester} 寫的`),
        stars,
        el('div.chips', {}, REVIEW_TAGS.map(tag => el('button.chip', {
            type: 'button',
            'aria-pressed': String(review.tags.includes(tag)),
            onclick: event => {
                review.tags = review.tags.includes(tag) ? review.tags.filter(other => other !== tag) : [...review.tags, tag];
                event.currentTarget.setAttribute('aria-pressed', String(review.tags.includes(tag)));
                save();
            },
        }, tag))),
        el('textarea', {
            rows: 4,
            value: review.note,
            placeholder: '這門課的心得或提醒，會自動儲存',
            'aria-label': '筆記',
            oninput: event => {
                review.note = event.target.value;
                status.textContent = '';
                clearTimeout(timer);
                timer = setTimeout(save, 500);
            },
            onblur: () => { if (timer) { clearTimeout(timer); timer = null; save(); } },
        }));
}

// ---------- 選單裡的功能 ----------

async function openClassWizard() {
    const tree = classTree(app.data);
    const remembered = (localStorage.getItem('thuwu.class') || '').split('|');
    const dept = el('select', {}, Object.keys(tree).map(name => el('option', { value: name }, name)));
    const group = el('select');
    const list = el('div.wizard-list');
    const drawList = () => {
        const chosen = new Set(selectedIds(app.semester));
        const courses = requiredFor(app.data, dept.value, group.value);
        fill(list, ...courses.map(course => el('label.option', {},
            el('input', { type: 'checkbox', value: course.id, checked: true, disabled: chosen.has(course.id) }),
            el('span', {}, course.name, el('small', {}, `${course.teacher || ''} ${timeText(course)}${chosen.has(course.id) ? '（已在課表）' : ''}`)))));
    };
    const drawGroups = () => {
        fill(group, ...tree[dept.value].map(name => el('option', { value: name }, `${name[0]} 年級${name[1] ? ` ${name[1]} 班` : ''}`)));
        drawList();
    };
    dept.addEventListener('change', drawGroups);
    group.addEventListener('change', drawList);
    if (tree[remembered[0]]) dept.value = remembered[0];
    drawGroups();
    if (tree[dept.value].includes(remembered[1])) { group.value = remembered[1]; drawList(); }

    const ids = await openDialog({
        title: '加入班上的必修課',
        body: el('div', {}, el('div.pair', {}, dept, group), list, el('p.muted', {}, '英文、體育、通識是分開選的，請自己用「找課」加入。')),
        className: 'small',
        buttons: [{ label: '取消', value: null }, {
            label: '加入勾選的課', kind: 'primary', value: () => [...list.querySelectorAll('input:checked:not(:disabled)')].map(input => input.value),
        }],
    });
    if (!ids) return;
    localStorage.setItem('thuwu.class', `${dept.value}|${group.value}`);
    if (!ids.length) { toast('沒有新的課要加入'); return; }
    const before = selectedIds(app.semester);
    setSelected(app.semester, [...before, ...ids]);
    render();
    toast(`已加入 ${ids.length} 門必修課`, { action: '復原', onAction: () => { setSelected(app.semester, before); render(); } });
}

function openBlockList() {
    const body = el('div');
    const draw = () => {
        const section = (title, kind, label) => [el('h3', {}, title), store.blocked[kind].length
            ? el('div.chips', {}, store.blocked[kind].map(value => el('button.chip', {
                type: 'button',
                'aria-label': `取消封鎖 ${label(value)}`,
                onclick: () => { setBlocked(kind, value, false); draw(); renderResults(); },
            }, label(value), icon('close'))))
            : el('p.muted', {}, '沒有')];
        fill(body,
            ...section('老師', 'teachers', value => value),
            ...section('課程', 'courses', value => `${value} ${app.data.byId.get(value)?.name || ''}`.trim()),
        );
    };
    draw();
    openDialog({ title: '封鎖名單', body, className: 'small' });
}

function exportBackup() {
    const name = `thuwu-backup-${new Date().toLocaleDateString('sv')}.json`;
    saveFile(name, new Blob([JSON.stringify({ ...snapshot(), timestamp: new Date().toISOString() }, null, 2)], { type: 'application/json' }));
    toast(`已匯出 ${name}`);
}

function importBackup() {
    el('input', {
        type: 'file',
        accept: '.json,application/json',
        onchange: async event => {
            try {
                restore(JSON.parse(await event.target.files[0].text()));
                render();
                toast('已匯入備份');
            } catch (error) {
                toast(`匯入失敗：${error instanceof SyntaxError ? '這不是備份檔' : error.message}`, { error: true });
            }
        },
    }).click();
}

function clearTimetable() {
    const before = selectedIds(app.semester);
    if (!before.length) { toast('課表已經是空的'); return; }
    setSelected(app.semester, []);
    render();
    toast(`已清空 ${app.semester} 的 ${before.length} 門課`, { action: '復原', onAction: () => { setSelected(app.semester, before); render(); } });
}

async function copyLink() {
    const ids = currentIds();
    if (!ids.length) { toast('課表還是空的，先加幾門課再分享'); return; }
    const link = shareUrl(app.semester, ids);
    try {
        await navigator.clipboard.writeText(link);
        toast('已複製分享連結');
    } catch {
        openDialog({ title: '分享連結', body: el('input', { value: link, readOnly: true, onfocus: event => event.target.select() }), className: 'small' });
    }
}

function download() {
    const courses = currentCourses();
    if (!courses.length) { toast('課表還是空的，先加幾門課再下載'); return; }
    drawTimetable(courses, store.settings, app.semester).toBlob(blob => {
        saveFile(`課表_${app.semester}.png`, blob);
        toast('已下載課表圖片');
    });
}

// ---------- 登入 ----------

function renderAccount(user) {
    currentUser = user;
    fill($('#account'), accountButton());
}

function accountButton() {
    const user = currentUser;
    return user
        ? el('button', {
            type: 'button',
            className: 'account',
            title: '登出',
            onclick: async () => { if (await confirmDialog('登出？', '課表會留在這台裝置上，只是不再同步。', '登出')) signOut(); },
        }, user.photoURL && el('img', { src: user.photoURL, alt: '', referrerPolicy: 'no-referrer' }), el('span', { id: 'sync-status' }))
        : el('button', {
            type: 'button',
            onclick: () => signIn().catch(error => {
                if (!/popup-closed|cancelled-popup/.test(error.code)) toast(`登入失敗：${error.code || error.message}`, { error: true });
            }),
        }, 'Google 登入同步');
}

/**
 * 登入後決定用哪一份：這台有還沒上傳的修改就用這台的，不然用雲端的。
 * cloud 是 undefined 代表讀取失敗，這時不能上傳，免得蓋掉雲端。
 */
function mergeCloud(user, cloud) {
    renderAccount(user);
    if (!user || cloud === undefined) return;
    const local = snapshot();
    const known = localStorage.getItem('thuwu.syncedUser') === user.uid;
    const pending = known && localStorage.getItem('thuwu.pending') === '1';
    localStorage.setItem('thuwu.syncedUser', user.uid);

    if (cloud?.selections && !pending) {
        restore(cloud, { silent: true, replace: known });
        const replaced = Object.entries(local.selections).some(([semester, ids]) => ids.length && [...ids].sort().join() !== [...selectedIds(semester)].sort().join());
        if (!known && replaced) {
            toast('已換成雲端的課表', { action: '改用這台原本的', onAction: () => { restore(local); render(); } });
        }
    } else if (cloud && !cloud.selections) {
        // 從舊版升級：這台有課表就以這台為準，因為舊版的雲端會留著已經刪掉的課
        const hasLocal = Object.values(local.selections).some(ids => ids.length);
        restore({ userReviews: cloud.userReviews || {}, blockedData: cloud.blockedData, selections: hasLocal ? {} : fromLegacy(cloud.selectedCourse) }, { silent: true });
    }
    if (!known || pending || !cloud?.selections) saveToCloud(snapshot);
    render();
}

// ---------- 啟動 ----------

async function switchSemester(id) {
    $('#semester').disabled = true;
    try {
        const data = await loadSemester(id);
        app.data = data;
        app.semester = id;
        app.filter = emptyFilter();
        app.preview = null;
        app.shown = PAGE;
        if (!app.shared) setSemester(id);
        renderFilters();
        render();
    } catch (error) {
        console.error(error);
        toast(`${id} 的課程資料載入失敗，請檢查網路後重新整理。`, { error: true });
    }
    $('#semester').value = app.semester || id;
    $('#semester').disabled = false;
}

function bindEvents() {
    $('#copy-link').append(icon('link'), el('span', {}, '分享'));
    $('#download').append(icon('download'), el('span', {}, '下載圖片'));
    $('#more').append(icon('more'));
    $('#copy-link').addEventListener('click', copyLink);
    $('#download').addEventListener('click', download);
    $('#menu').addEventListener('beforetoggle', event => event.newState === 'open' && renderMenu());
    $('#filters').addEventListener('submit', event => event.preventDefault());
    $('#tab-find').addEventListener('click', () => { app.tab = 'find'; renderTabs(); });
    $('#tab-mine').addEventListener('click', () => { app.tab = 'mine'; renderTabs(); });
    const dock = { board: ['grid', '課表'], find: ['search', '找課'], mine: ['list', '已選'] };
    document.querySelectorAll('.dock button').forEach(button => {
        button.append(icon(dock[button.dataset.view][0]), dock[button.dataset.view][1]);
        button.addEventListener('click', () => setView(button.dataset.view));
    });
    $('#semester').addEventListener('change', event => {
        if (app.shared) leaveShared();
        switchSemester(event.target.value);
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
    whenSaved(() => {
        localStorage.setItem('thuwu.pending', '1');
        saveToCloud(snapshot);
    });
}

async function start() {
    applyTheme();
    bindEvents();
    let semesters;
    try {
        semesters = await loadSemesters();
    } catch (error) {
        console.error(error);
        fill($('#results'), el('p.empty', {}, '課程資料載入失敗，請檢查網路後重新整理。'));
        return;
    }
    const names = { 1: '上學期', 2: '下學期', 3: '暑期', 4: '暑期' };
    fill($('#semester'), ...semesters.map(({ id }) => el('option', { value: id }, `${id} ${names[id.split('-')[1]]}`)));

    const known = id => semesters.some(semester => semester.id === id);
    const newest = semesters[0].id;
    let target = known(store.semester) ? store.semester : newest;
    if (app.shared) {
        if (known(app.shared.semester)) target = app.shared.semester;
        else { toast(`沒有 ${app.shared.semester} 的課程資料`, { error: true }); app.shared = null; }
    }
    await switchSemester(target);

    // 新學期第一次出現時提醒一次
    const seen = localStorage.getItem('thuwu.newest');
    localStorage.setItem('thuwu.newest', newest);
    if (seen && seen !== newest && target !== newest) {
        toast(`${newest} 的課程已經公布`, { action: '切換過去', onAction: () => switchSemester(newest) });
    }

    startCloud({
        onUser: mergeCloud,
        onStatus: text => { const node = $('#sync-status'); if (node) node.textContent = text; },
    }).catch(error => console.warn('雲端同步無法使用', error));
}

start();
