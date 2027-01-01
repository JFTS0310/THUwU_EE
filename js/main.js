import { DAYS, EARLY_SITE, GENERAL_AREAS, GRADES, KINDS, REVIEW_TAGS, SCHOOL_SITE, TYPES } from './config.js';
import { $, confirmDialog, el, fill, icon, openDialog, saveFile, toast } from './dom.js';
import { clashesWith, classTree, findDepts, groupCourses, hasFilter, loadGrading, loadKinds, loadSemester, loadSemesters, loadTeacherNotes, notesFor, normalize, requiredFor, reviewKey, sameCourse, searchCourses } from './data.js';
import { conflictGroups, creditSummary, findConflicts, roomsOf, slotsByDay, slotsText, timeText, visibleRange } from './schedule.js';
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
    suggest: [],
    // 使用者自己展開或收起的同名課
    folds: new Map(),
    shown: PAGE,
    filter: emptyFilter(),
};

function emptyFilter() {
    return { text: '', dept: '', grade: '', type: '', free: false, slots: new Set(), tags: {}, without: new Set() };
}

// ---------- 選課 ----------

const currentIds = () => (app.shared ? app.shared.ids : selectedIds(app.semester));
const currentCourses = () => currentIds().map(id => app.data.byId.get(id)).filter(Boolean);

/** 改課表並跳提示，按「復原」就回到原本 */
function changeCourses(ids, message) {
    const semester = app.semester;
    const before = selectedIds(semester);
    setSelected(semester, ids);
    app.preview = null;
    render();
    toast(message, { action: '復原', onAction: () => { setSelected(semester, before); render(); } });
}

function toggleCourse(course) {
    const ids = selectedIds(app.semester);
    if (ids.includes(course.id)) {
        changeCourses(ids.filter(id => id !== course.id), `已移除 ${course.name}`);
        return;
    }
    const clash = findConflicts([...currentCourses(), course]).get(course.id);
    // 這幾節已經排了課，不用再留著當條件
    if (course.slots.some(slot => app.filter.slots.has(slot))) {
        course.slots.forEach(slot => app.filter.slots.delete(slot));
        if (!app.filter.slots.size) app.filter.free = Boolean(app.filter.freeBefore);
        renderFilters();
    }
    changeCourses([...ids, course.id], clash ? `已加入 ${course.name}，和${clash.map(other => other.name).join('、')}衝堂` : `已加入 ${course.name}`);
}

/** 同一門課換成別班，位置不動，已選清單的順序才不會跳 */
function swapCourse(from, to) {
    changeCourses(selectedIds(app.semester).map(id => (id === from.id ? to.id : id)), `${to.name} 已從 ${from.teacher || from.id} 換成 ${to.teacher || to.id}`);
}

const siblingsOf = course => app.data.list.filter(other => other.id !== course.id && sameCourse(other, course) && !other.stop);

/** 到「找課」列出這門課的所有班 */
function showSections(course, free = false) {
    app.filter = { ...emptyFilter(), text: course.name, dept: course.dept, free, swapFrom: course.id };
    app.folds.set(`${course.dept}|${course.name}`, true);
    app.shown = PAGE;
    app.tab = 'find';
    renderFilters();
    render();
    $('#results').scrollTop = 0;
    if (isNarrow()) setView('find');
}

function toggleSlot(slot) {
    pickSlots(slots => { if (!slots.delete(slot)) slots.add(slot); });
}

/** 點星期幾：選那天所有空著的節次，再點一次取消 */
function toggleDay(slots) {
    pickSlots(picked => {
        const all = slots.every(slot => picked.has(slot));
        slots.forEach(slot => (all ? picked.delete(slot) : picked.add(slot)));
    });
}

/** 點空格是想找排得進去的課，所以第一次選時段就自動勾「不衝堂」，全部取消後還原 */
function pickSlots(change) {
    const { filter } = app;
    const before = filter.slots.size;
    change(filter.slots);
    if (!before && filter.slots.size) { filter.freeBefore = filter.free; filter.free = true; }
    if (before && !filter.slots.size) filter.free = Boolean(filter.freeBefore);
    app.shown = PAGE;
    if (filter.slots.size) app.tab = 'find';
    renderFilters();
    render();
    if (isNarrow() && filter.slots.size > before) setView('find');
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
    const clashes = conflictGroups(courses);
    $('.dock [data-view="mine"]').dataset.badge = clashes.length ? '衝堂' : courses.length || '';
    $('#clashes').hidden = !clashes.length;
    $('#clashes').textContent = `${clashes.length} 處衝堂`;
    $('#clashes').title = clashes.map(group => `${slotsText(group.slots)}：${group.courses.map(course => course.name).join('、')}`).join('\n');
    $('#tab-mine').textContent = courses.length ? `已選 ${courses.length}` : '已選';
    $('#updated').textContent = `${app.data.semester} 課程資料更新於 ${app.data.updated}${app.data.early ? '（學校還沒公布教室和人數，課程可能會再調整）' : ''}`;
}

function setView(view) {
    document.body.dataset.view = view;
    if (view !== 'find' && app.preview) { app.preview = null; renderBoard(); }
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
    const update = (key, value) => { filter[key] = value; filtersChanged(); };
    const select = (key, label, options) => {
        const node = el('select.pill', {
            'aria-label': label,
            onchange: event => {
                if (key === 'type') filter.without.clear();
                update(key, event.target.value);
                renderFilters();
            },
        }, el('option', { value: '' }, label), Object.entries(options).map(([value, name]) => el('option', { value }, name)));
        node.value = filter[key];
        node.classList.toggle('on', Boolean(filter[key]));
        return node;
    };
    const tagRules = Object.values(filter.tags).filter(Boolean).length;
    const hasTags = tagRules > 0 || Object.values(store.reviews).some(review => review.tags?.length);

    fill($('#filters'),
        el('div.search', {}, icon('search'), el('input', {
            type: 'search',
            value: filter.text,
            placeholder: '課名、老師、課號、教室',
            title: '按 / 可以直接跳到這裡',
            'aria-label': '搜尋課程',
            autocomplete: 'off',
            enterKeyHint: 'search',
            oninput: event => update('text', event.target.value),
        })),
        el('div.pills', {},
            el('button.pill', { type: 'button', id: 'dept-button', className: filter.dept ? 'pill on' : 'pill', popovertarget: 'depts' },
                filter.dept ? data.depts[filter.dept] : '開課單位', icon('chevron')),
            select('grade', '年級', GRADES),
            select('type', '類別', TYPES),
            el('button.pill', {
                type: 'button',
                className: filter.free ? 'pill on' : 'pill',
                'aria-pressed': String(filter.free),
                title: '只看不衝堂的課',
                onclick: () => { update('free', !filter.free); renderFilters(); },
            }, '不衝堂'),
            slotsByDay(filter.slots).map(([day, slots]) => el('button.pill.on', {
                type: 'button',
                'aria-label': `取消星期${DAYS[day - 1]}的時段`,
                onclick: () => pickSlots(picked => slots.forEach(slot => picked.delete(slot))),
            }, slots.length > 7 ? `星期${DAYS[day - 1]}` : slotsText(slots), icon('close')))),
        filter.type === 'general' && el('div.without', {},
            el('p', {}, '不要的點一下刪掉', el('small', {}, '分組報告算上台；沒提到的會留著')),
            el('div.chips', {}, KINDS.map(kind => el('button.chip', {
                type: 'button',
                'aria-pressed': String(filter.without.has(kind)),
                'aria-label': `刪掉有${kind}的課`,
                onclick: event => {
                    if (!filter.without.delete(kind)) filter.without.add(kind);
                    event.currentTarget.setAttribute('aria-pressed', String(filter.without.has(kind)));
                    filtersChanged();
                },
            }, kind)))),
        hasTags && el('details', { open: tagRules > 0 }, el('summary', {}, tagRules ? `用我的標籤篩選（${tagRules}）` : '用我的標籤篩選'),
            el('div.tag-rules', {}, REVIEW_TAGS.map(tag => {
                const rule = el('select', { 'aria-label': tag, onchange: event => { filter.tags[tag] = event.target.value; filtersChanged(); } },
                    el('option', { value: '' }, '不限'), el('option', { value: 'include' }, '只看'), el('option', { value: 'exclude' }, '不看'));
                rule.value = filter.tags[tag] || '';
                return el('label', {}, tag, rule);
            }))),
    );
    if (filter.type === 'general' && !data.kindsReady) {
        loadKinds(data).then(() => app.data === data && keepPlace($('#results'), renderResults))
            .catch(() => toast('課程分類載入失敗，請重新整理再試'));
    }
}

function filtersChanged() {
    app.shown = PAGE;
    // 清單換掉之後，滑鼠底下的課不見了，不會再收到離開的通知
    if (app.preview) { app.preview = null; renderBoard(); }
    renderResults();
    $('#results').scrollTop = 0;
}

function clearFilters() {
    app.filter = emptyFilter();
    app.folds.clear();
    renderFilters();
    render();
}

/** 自己系的單位代碼，從班上的必修課看出來 */
const homeDept = () => requiredFor(app.data, ...savedClass())[0]?.dept || '';

/** 開課單位有九十個，打字找比較快；打簡稱也可以 */
function renderDepts() {
    const { data, filter } = app;
    const box = $('#depts');
    const anchor = $('#dept-button').getBoundingClientRect();
    const column = $('#filters').getBoundingClientRect();
    Object.assign(box.style, { left: `${column.left + 8}px`, top: `${anchor.bottom + 4}px`, width: `${column.width - 16}px`, maxHeight: `${innerHeight - anchor.bottom - 16}px` });
    const pick = code => { box.hidePopover(); filter.dept = code; renderFilters(); filtersChanged(); };
    const item = (code, name = data.depts[code]) => el('button', { type: 'button', 'aria-current': String(filter.dept === code), onclick: () => pick(code) }, name);
    const list = el('div.depts-list');
    const draw = text => {
        const home = !text && homeDept();
        fill(list,
            !text && filter.dept && item('', '全部開課單位'),
            home && [el('h3', {}, '我的系'), item(home)],
            findDepts(data, text).map(([college, codes]) => [el('h3', {}, college), codes.map(code => item(code))]));
        if (!list.childElementCount) fill(list, el('p.empty', {}, '沒有這個單位'));
    };
    draw('');
    fill(box, el('div.search', {}, icon('search'), el('input', {
        type: 'search',
        placeholder: '打字找，例如「資工」',
        'aria-label': '找開課單位',
        autocomplete: 'off',
        autofocus: true,
        oninput: event => draw(event.target.value.trim()),
        onkeydown: event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); $('button', list)?.click(); } },
    })), list);
    list.scrollTop = 0;
}

function renderResults() {
    const root = $('#results');
    const { filter, data } = app;
    if (!hasFilter(filter)) {
        renderShortcuts(root);
        return;
    }
    const selected = currentCourses();
    const { courses, stopped } = searchCourses(data, filter, { selected, blocked: store.blocked, reviews: store.reviews });
    const nodes = [el('p.count', {}, el('span', {}, `${courses.length} 門課`, stopped > 0 && `，另有 ${stopped} 門已停開`),
        el('button.link', { type: 'button', onclick: clearFilters }, '清除條件'))];
    if (!courses.length) {
        nodes.push(el('p.empty', {}, filter.free ? '沒有符合又不衝堂的課。取消「只看不衝堂的課」可以看到更多。' : '沒有符合的課。少選幾個條件，或檢查有沒有打錯字。'));
    }
    const chosen = new Set(selected.map(course => course.id));
    const groups = groupCourses(courses, filter.text, homeDept());
    const byDept = !filter.text.trim() && new Set(courses.map(course => course.dept)).size > 1;
    const few = groups.length === 1 || courses.length <= 8;
    let dept = null;
    for (const group of groups.slice(0, app.shown)) {
        const [first] = group.courses;
        if (byDept && first.dept !== dept) {
            dept = first.dept;
            nodes.push(el('h3', {}, first.deptName));
        }
        nodes.push(group.courses.length === 1
            ? courseRow(first, { selected, chosen: chosen.has(first.id) })
            : courseGroup(group, { selected, chosen, autoOpen: few || normalize(group.name) === normalize(filter.text.trim()) }));
    }
    if (groups.length > app.shown) {
        const more = el('button.more', { type: 'button', onclick: showMore }, '顯示更多');
        nodes.push(more);
        new IntersectionObserver((entries, observer) => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            observer.disconnect();
            showMore();
        }, { root, rootMargin: '300px' }).observe(more);
    }
    fill(root, ...nodes);
}

/** 還沒輸入條件時，先給幾個常用的入口 */
function renderShortcuts(root) {
    const { data } = app;
    const selected = currentCourses();
    const [dept, group] = savedClass();
    const required = requiredFor(data, dept, group);
    const entries = Object.entries({ general: '通識', language: '外語', sport: '體育', defense: '國防' }).map(([type, label]) => [label, { type }]);
    if (required.length) entries.unshift([`${dept} ${group[0]} 年級的選修`, { type: 'elective', dept: required[0].dept, grade: group[0] }]);
    fill(root,
        el('h3', {}, '常找的課'),
        el('div.shortcuts', {}, entries.map(([label, picks]) => {
            const filter = { ...emptyFilter(), ...picks, free: true };
            const { courses } = searchCourses(data, filter, { selected, blocked: store.blocked, reviews: store.reviews });
            return courses.length > 0 && el('button', {
                type: 'button',
                onclick: () => { app.filter = filter; app.shown = PAGE; renderFilters(); render(); },
            }, label, el('small', {}, `${courses.length} 門${selected.length ? '不衝堂' : ''}`));
        })),
        el('p.empty', {}, '要找某個時段的課，直接點課表上的空格。'),
    );
}

function showMore() {
    app.shown += PAGE;
    keepPlace($('#results'), renderResults);
}

/** 同名的課：先看一行摘要，展開再選老師和時間；排得進去的班放前面 */
function courseGroup({ key, name, courses }, { selected, chosen, autoOpen }) {
    const [first] = courses;
    const mine = courses.filter(course => chosen.has(course.id));
    const others = courses.filter(course => !chosen.has(course.id));
    // 已經選了其中一班，其他班可以「換過去」，也可以兩班都加（例如助教）；選了兩班以上時，換的是從課表點進來的那班
    const from = app.shared ? null : mine.find(course => course.id === app.filter.swapFrom) || (mine.length === 1 ? mine[0] : null);
    const fits = others.filter(course => !clashesWith(course, selected).length);
    const clashing = others.filter(course => !fits.includes(course));
    const open = app.folds.get(key) ?? autoOpen;
    const rows = list => list.map(course => courseRow(course, { selected, chosen: chosen.has(course.id), from: chosen.has(course.id) ? null : from, several: mine.length > 1, compact: true }));
    const credits = [...new Set(courses.map(course => course.credit))];
    return el('section.group', {},
        el('button.group-head', {
            type: 'button',
            'data-key': key,
            'aria-expanded': String(open),
            onclick: () => { app.folds.set(key, !open); keepPlace($('#results'), renderResults); },
        },
        el('span.group-name', {}, el('b', {}, name), el('small', {},
            el(`span.type.${first.type}`, {}, typeLabel(first)),
            credits.length === 1 && el('span', {}, `${credits[0]} 學分`),
            mine.length > 0 && el('span.mine', {}, `已選 ${mine.map(course => course.teacher || course.id).join('、')}`),
            selected.length > 0 && clashing.length > 0 && el('span', {}, fits.length ? `${fits.length} 班不衝堂` : '全部衝堂'))),
        el('span.group-count', {}, `${courses.length} 班`), icon('chevron')),
        open && el('div.group-body', {},
            rows(mine), rows(fits),
            clashing.length > 0 && fits.length + mine.length > 0 && el('p.divider', {}, `和課表衝堂的 ${clashing.length} 班`),
            rows(clashing)));
}

const typeLabel = course => (course.req === 2 ? '必選修' : TYPES[course.type]);

/** 滑過清單裡已選的課，課表上同一門課加框 */
function lightUp(course, on) {
    document.querySelectorAll(`.block[data-id="${course.id}"]`).forEach(block => block.classList.toggle('lit', on));
}

/** 重畫清單後，捲動位置和鍵盤焦點都留在原本的地方 */
function keepPlace(root, draw) {
    const top = root.scrollTop;
    const focused = root.contains(document.activeElement) && document.activeElement.dataset.key;
    draw();
    root.scrollTop = top;
    if (focused) [...root.querySelectorAll('[data-key]')].find(node => node.dataset.key === focused)?.focus({ preventScroll: true });
}

/** compact：放在同名的那一組裡，課名、類別、學分已經寫在標題，只列老師和時間 */
function courseRow(course, { selected, chosen, note, from, several = false, compact = false }) {
    const review = store.reviews[reviewKey(course)];
    const clash = chosen ? [] : clashesWith(course, selected);
    const left = course.limit === undefined || course.now === undefined ? null : course.limit - course.now;
    // 同一門課的別班也在這個時段：換過去沒事，兩班都加就會衝堂
    const twin = chosen ? [] : selected.filter(other => other.id !== course.id && sameCourse(other, course) && other.slots.some(slot => course.slots.includes(slot)));
    const setPreview = (value, leaving = null) => { app.preview = value; app.leaving = leaving; renderBoard(); };
    const teacher = course.teacher || '老師未定';
    return el('article.course', {
        className: `course ${chosen ? 'chosen' : ''} ${compact ? 'compact' : ''}`,
        // 手機沒有滑過去這件事，點這一列的空白處也能預覽
        onclick: event => !chosen && !event.target.closest('button') && setPreview(course),
        onmouseenter: () => (chosen ? lightUp(course, true) : setPreview(course)),
        onmouseleave: () => (chosen ? lightUp(course, false) : app.preview && setPreview(null)),
    },
    el('div', {},
        !compact && el('button.name', { type: 'button', onclick: () => openCourse(course) }, course.name),
        el('p', {},
            compact ? el('button.name', { type: 'button', onclick: () => openCourse(course) }, teacher) : el('span', {}, teacher),
            el('span', {}, timeText(course)), el('span', {}, roomsOf(course).join('、'))),
        el('p.facts', {},
            !compact && el(`span.type.${course.type}`, {}, typeLabel(course)),
            !compact && el('span', {}, `${course.credit} 學分`),
            el('span', {}, course.class),
            course.eng && el('span', {}, '英語授課'),
            left !== null && el('span', {}, left > 0 ? `餘 ${left}` : '額滿'),
            review?.rating > 0 && el('span', {}, `★ ${review.rating}`),
            [...new Set([...(review?.tags || []), ...(course.kinds || [])])].map(tag => el('span', {}, tag)),
            course.kinds === null && el('span', {}, '評分方式不明')),
        note && el('p.warn', {}, note),
        clash.length > 0 && el('p.warn', {}, `和${clash.map(other => other.name).join('、')}衝堂`),
        twin.length > 0 && el('p.muted', {}, `和已選的 ${twin.map(other => other.teacher || other.id).join('、')} 同時段`)),
    from && el('button.swap', {
        type: 'button',
        'data-key': `swap-${course.id}`,
        title: `從 ${from.teacher || from.id} 換成 ${teacher}`,
        'aria-label': `從 ${from.teacher || from.id} 換成 ${teacher}`,
        onmouseenter: () => setPreview(course, from),
        onmouseleave: () => app.preview && setPreview(course),
        onclick: () => swapCourse(from, course),
    }, several ? `換掉${from.teacher || from.id}` : '換'),
    !app.shared && el('button.square', {
        type: 'button',
        className: chosen ? 'square chosen' : 'square',
        'data-key': course.id,
        title: from ? '這班也加入' : undefined,
        'aria-label': `${chosen ? '移除' : from ? '也加入' : '加入'} ${course.name} ${teacher}`,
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
    const clashes = conflictGroups(courses);
    const troubled = new Set([...clashes.flatMap(group => group.courses), ...courses.filter(course => course.stop)]);
    const fine = courses.filter(course => !troubled.has(course));
    const stopped = courses.filter(course => course.stop && !clashes.some(group => group.courses.includes(course)));
    fill(root,
        missing.map(id => el('div.course.missing', {}, el('div', {}, el('b', {}, `課號 ${id}`), el('p.warn', {}, '學校的課表裡已經沒有這門課')),
            !app.shared && el('button.square', {
                type: 'button',
                'aria-label': `移除課號 ${id}`,
                onclick: () => changeCourses(selectedIds(app.semester).filter(other => other !== id), `已移除課號 ${id}`),
            }, icon('close')))),
        clashes.map(group => clashCard(group, courses)),
        stopped.map(course => courseRow(course, { selected: [], chosen: true, note: `已於 ${course.stop} 停開` })),
        fine.length > 0 && troubled.size > 0 && el('h3', {}, '其他課'),
        fine.map(course => courseRow(course, { selected: [], chosen: true })),
    );
}

/** 撞在一起的課放同一張卡，每門都能直接換班或移除 */
function clashCard({ courses, slots }, selected) {
    return el('section.clash-card', {},
        el('h3', {}, `${slotsText(slots)} 衝堂`),
        courses.map(course => {
            const fits = app.shared ? [] : siblingsOf(course).filter(other => !selected.includes(other) && !clashesWith(other, selected).length);
            return el('div.clash-item', {},
                el('div', {},
                    el('button.name', { type: 'button', onclick: () => openCourse(course) }, course.name),
                    el('p', {}, el('span', {}, course.teacher || '老師未定'), el('span', {}, timeText(course)), course.stop && el('span.warn', {}, `已於 ${course.stop} 停開`))),
                fits.length > 0 && el('button', { type: 'button', onclick: () => showSections(course, true) }, `換班（${fits.length}）`),
                !app.shared && el('button', { type: 'button', 'aria-label': `移除 ${course.name}`, onclick: () => toggleCourse(course) }, '移除'));
        }));
}

// ---------- 課表 ----------

function renderBoard() {
    const courses = currentCourses();
    renderTimetable($('#timetable'), {
        courses,
        settings: store.settings,
        picked: app.filter.slots,
        preview: app.preview,
        leaving: app.preview && app.leaving,
        suggest: app.suggest,
        onSlot: app.shared ? null : toggleSlot,
        onDay: app.shared ? null : toggleDay,
        onCourse: openCourse,
        onRemove: app.shared ? null : toggleCourse,
    });
    // 預覽的課有晚上、週末等沒顯示的時段，就用文字說
    const { days, periods } = visibleRange([...courses, ...app.suggest], store.settings);
    const hidden = app.preview?.slots.filter(slot => !days.includes(Number(slot.split('-')[0])) || !periods.some(period => period.id === slot.split('-')[1])) || [];
    $('#offgrid').hidden = !app.preview || (app.preview.slots.length > 0 && !hidden.length);
    $('#offgrid').textContent = hidden.length ? `${slotsText(hidden)} 沒有顯示在課表上，加入後就會出現` : '這門課的時間另訂';

    const untimed = courses.filter(course => !course.segments.length);
    $('#untimed').hidden = !untimed.length;
    fill($('#untimed'), '時間另訂：', ...untimed.map(course => el('button.link', { type: 'button', onclick: () => openCourse(course) }, course.name)));
}

/** 課表還空著時，在課表上方直接選班級加入必修課 */
function renderStarter() {
    const root = $('#starter');
    if (app.shared || selectedIds(app.semester).length) {
        root.hidden = true;
        root.dataset.semester = '';
        app.suggest = [];
        return;
    }
    if (root.dataset.semester === app.semester) return;
    root.dataset.semester = app.semester;
    root.hidden = false;
    const add = el('button.primary', { type: 'button', onclick: () => addRequired(app.suggest.map(course => course.id)) });
    const hint = el('small');
    const update = courses => {
        app.suggest = courses;
        add.disabled = !courses.length;
        add.textContent = courses.length ? `加入這 ${courses.length} 門` : '加入必修課';
        hint.textContent = courses.length ? '虛線是這個班的必修，按「加入」就會放進課表' : '選好班級，會先在課表上畫出來給你看';
    };
    const picker = classPicker(courses => { update(courses); renderBoard(); renderResults(); });
    update(picker.courses());
    fill(root, el('p', {}, el('b', {}, '先加入班上的必修課'), hint), picker.dept, picker.group, add);
}

function render() {
    renderHeader();
    renderStarter();
    renderBoard();
    keepPlace($('#results'), renderResults);
    keepPlace($('#panel-mine'), renderMine);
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
    const siblings = siblingsOf(course).filter(other => !chosen || !selectedIds(app.semester).includes(other.id));
    // 已經選了同一門課的別班
    const current = chosen ? null : siblings.find(other => selectedIds(app.semester).includes(other.id));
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

    const notes = GENERAL_AREAS[course.dept] && el('div.notes', {}, el('p.muted', {}, '載入中'));
    if (notes) {
        loadTeacherNotes().then(all => {
            const found = notesFor(course, all);
            fill(notes, ...found.map(note => el('div', {},
                el('p', {}, note.text),
                el('p.muted', {}, `${note.name}，評的是「${note.courses.join('」「')}」${note.other ? `（${note.areas.join('、')}領域，和這門課不同）` : ''}`,
                    note.posts.map((id, index) => el('a', { href: `https://www.dcard.tw/f/thu/p/${id}`, target: '_blank', rel: 'noopener' }, `貼文 ${index + 1}`))))),
            el('p.muted', {}, found.length ? 'AI 讀 Dcard 的貼文和留言整理，是學生的個人意見，有些是好幾年前的，課名和評分方式可能已經不同。' : '還沒有整理到這位老師的評價。'));
        }).catch(() => fill(notes, el('p.muted', {}, '載入失敗，請稍後再試。')));
    }

    const kinds = GENERAL_AREAS[course.dept] && el('p');
    if (kinds) {
        loadKinds(app.data).then(() => course.kinds?.length && fill(kinds,
            el('b', {}, `這門課有${course.kinds.join('、')}`), el('span.muted', {}, '（看貼文和這學期的授課大綱）'))).catch(() => {});
    }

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

    const clash = chosen || app.shared ? [] : clashesWith(course, currentCourses());
    const out = (label, href) => el('a.button', { href, target: '_blank', rel: 'noopener' }, label, icon('out'));
    const body = el('div.detail', {},
        course.stop && el('p.notice', {}, `這門課已於 ${course.stop} 停開。`),
        clash.length > 0 && el('p.notice', {}, `和課表上的${clash.map(other => `${other.name}（${timeText(other)}）`).join('、')}衝堂。`),
        el('div', {},
            el('h3', {}, '評分方式'), grading,
            notes && [el('h3', {}, 'AI 簡單整理'), kinds, notes],
            el('h3', {}, '課程資料'),
            el('dl', {},
                fact('課號', course.id),
                fact('修課班級', course.class),
                fact('開課單位', course.deptName),
                fact('教室', roomsOf(course).join('、')),
                course.limit !== undefined && fact('人數', `上限 ${course.limit}，已選 ${course.now ?? 0}（${app.data.updated.slice(5, 10).replace('-', '/')} 的資料）`),
                fact('備註', course.note)),
            el('div.links', {},
                out('授課大綱', `${app.data.early ? EARLY_SITE : `${SCHOOL_SITE}/view`}/${app.semester.replace('-', '/')}/${course.id}`),
                course.teacher && out('Dcard 評價', `https://www.dcard.tw/search?query=${encodeURIComponent(course.teacher)}`))),
        reviewForm(course),
        el('div.blocks', {}, block('courses', course.id, '這門課'), course.teacher && block('teachers', course.teacher, '這位老師')));

    openDialog({
        title: course.name,
        summary: el('p.summary', {},
            el(`span.type.${course.type}`, {}, typeLabel(course)),
            [`${course.credit} 學分`, course.teacher || '老師未定', timeText(course)].map(text => el('span', {}, text))),
        body,
        className: 'course-dialog',
        buttons: app.shared ? [] : current ? [
            { label: '這班也加入', value: 'toggle' },
            { label: `從 ${current.teacher || current.id} 換成這班`, value: 'swap', kind: 'primary' },
        ] : [
            siblings.length > 0 && { label: `${chosen ? '換班別' : '看其他班'}（${siblings.length}）`, value: 'sections' },
            { label: chosen ? '從課表移除' : '加入課表', value: 'toggle', kind: chosen ? 'danger' : 'primary' },
        ].filter(Boolean),
    }).then(result => {
        if (result === 'toggle') toggleCourse(course);
        if (result === 'swap') swapCourse(current, course);
        if (result === 'sections') showSections(course);
    });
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

const savedClass = () => (localStorage.getItem('thuwu.class') || '|').split('|');

/** 選系、選班的兩個選單；選了就記住，下次直接帶出來 */
function classPicker(onChange) {
    const tree = classTree(app.data);
    const [savedDept, savedGroup] = savedClass();
    const dept = el('select', { 'aria-label': '系所' }, el('option', { value: '' }, '選你的系'), Object.keys(tree).map(name => el('option', { value: name }, name)));
    const group = el('select', { 'aria-label': '班級' });
    const courses = () => (dept.value ? requiredFor(app.data, dept.value, group.value) : []);
    const drawGroups = () => {
        const groups = tree[dept.value] || [];
        group.disabled = !groups.length;
        fill(group, ...(groups.length ? groups.map(name => el('option', { value: name }, `${name[0]} 年級${name[1] ? ` ${name[1]} 班` : ''}`)) : [el('option', { value: '' }, '班級')]));
    };
    const changed = () => {
        if (dept.value) localStorage.setItem('thuwu.class', `${dept.value}|${group.value}`);
        onChange(courses());
    };
    dept.value = savedDept in tree ? savedDept : '';
    drawGroups();
    if (tree[dept.value]?.includes(savedGroup)) group.value = savedGroup;
    dept.addEventListener('change', () => { drawGroups(); changed(); });
    group.addEventListener('change', changed);
    return { dept, group, courses };
}

function addRequired(ids) {
    changeCourses([...selectedIds(app.semester), ...ids], `已加入 ${ids.length} 門必修課`);
}

async function openClassWizard() {
    const list = el('div.wizard-list');
    const drawList = courses => {
        const chosen = new Set(selectedIds(app.semester));
        fill(list, ...courses.map(course => el('label.option', {},
            el('input', { type: 'checkbox', value: course.id, checked: true, disabled: chosen.has(course.id) }),
            el('span', {}, course.name, el('small', {}, `${course.teacher || ''} ${timeText(course)}${chosen.has(course.id) ? '（已在課表）' : ''}`)))));
    };
    const picker = classPicker(drawList);
    drawList(picker.courses());

    const ids = await openDialog({
        title: '加入班上的必修課',
        body: el('div', {}, el('div.pair', {}, picker.dept, picker.group), list, el('p.muted', {}, '英文、體育、通識是分開選的，請自己用「找課」加入。')),
        className: 'small',
        buttons: [{ label: '取消', value: null }, {
            label: '加入勾選的課', kind: 'primary', value: () => [...list.querySelectorAll('input:checked:not(:disabled)')].map(input => input.value),
        }],
    });
    if (!ids) return;
    if (ids.length) addRequired(ids);
    else toast('沒有新的課要加入');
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
    changeCourses([], `已清空 ${app.semester} 的 ${before.length} 門課`);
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
    $('#clashes').addEventListener('click', () => { setView('mine'); $('#panel-mine').scrollTop = 0; });
    $('#copy-link').addEventListener('click', copyLink);
    $('#download').addEventListener('click', download);
    $('#menu').addEventListener('beforetoggle', event => event.newState === 'open' && renderMenu());
    $('#depts').addEventListener('beforetoggle', event => event.newState === 'open' && renderDepts());
    $('#filters').addEventListener('submit', event => { event.preventDefault(); if (isNarrow()) document.activeElement.blur(); });
    // 手機打字時鍵盤佔掉半個畫面，先把小課表收起來；晚一點才放回去，免得正要點的按鈕移位
    $('#filters').addEventListener('focusin', event => event.target.type === 'search' && document.body.classList.add('typing'));
    $('#filters').addEventListener('focusout', () => setTimeout(() => {
        if (document.activeElement?.type !== 'search') document.body.classList.remove('typing');
    }, 250));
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
    document.addEventListener('keydown', event => {
        if (event.key !== '/' || event.ctrlKey || event.metaKey || event.target.closest('input, textarea, select, dialog')) return;
        event.preventDefault();
        if (isNarrow()) setView('find');
        app.tab = 'find';
        renderTabs();
        $('#filters input').select();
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
