// 課表的畫面
import { DAYS, PERIOD_INDEX } from './config.js';
import { el, icon } from './dom.js';
import { blocksOf, findConflicts, layoutDay, slotText, visibleRange } from './schedule.js';

/** 每節一列，20 分鐘的長下課另外插一條空隙，課表看起來就跟一天的節奏一樣 */
export function rowPlan(periods, occupied) {
    const tracks = [];
    const line = {};
    periods.forEach((period, index) => {
        if (period.breakBefore && index > 0) tracks.push('gap');
        line[PERIOD_INDEX[period.id]] = tracks.length;
        tracks.push(period.lunch && !occupied.has(PERIOD_INDEX[period.id]) ? 'lunch' : 'period');
        if (period.breakAfter && index < periods.length - 1) tracks.push('gap');
    });
    return { tracks, line };
}

export function occupiedRows(courses) {
    return new Set(courses.flatMap(blocksOf).flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, i) => from + i)));
}

const TRACK_SIZE = { gap: 'var(--rest)', lunch: 'minmax(var(--lunch), .5fr)', period: 'minmax(var(--row), 1fr)' };

/** preview：滑過去的那門課；leaving：換班時會被換掉的那班，先變淡；suggest：課表還空著時，先用虛線畫出班上的必修課 */
export function renderTimetable(root, { courses, settings, picked, preview, leaving, suggest = [], onSlot, onDay, onCourse, onRemove }) {
    const drawn = [...courses, ...suggest];
    const { days, periods } = visibleRange(drawn, settings);
    const { tracks, line } = rowPlan(periods, occupiedRows(drawn));
    const column = Object.fromEntries(days.map((day, index) => [day, index + 2]));
    const nodes = [el('div.corner')];

    const busy = new Set(courses.flatMap(course => course.slots));
    days.forEach(day => {
        const free = periods.map(period => `${day}-${period.id}`).filter(slot => !busy.has(slot));
        nodes.push(el('button.day', {
            type: 'button',
            title: `找星期${DAYS[day - 1]}的課`,
            disabled: !onDay || !free.length,
            style: { 'grid-column': column[day] },
            onclick: () => onDay(free),
        }, `星期${DAYS[day - 1]}`));
    });

    for (const period of periods) {
        const row = line[PERIOD_INDEX[period.id]] + 2;
        const lunch = tracks[row - 2] === 'lunch';
        nodes.push(el(lunch ? 'div.time.lunch' : 'div.time', { style: { 'grid-row': row } },
            el('b', {}, period.id), el('span', {}, period.start, el('i', {}, period.end))));
        for (const day of days) {
            const slot = `${day}-${period.id}`;
            const classes = ['slot', lunch && 'lunch', day > 5 && 'weekend', picked.has(slot) && 'picked'].filter(Boolean);
            nodes.push(el('button', {
                type: 'button',
                className: classes.join(' '),
                title: `找${slotText(slot)}的課`,
                'aria-label': `找${slotText(slot)}的課`,
                'aria-pressed': String(picked.has(slot)),
                disabled: !onSlot,
                style: { 'grid-column': column[day], 'grid-row': row },
                onclick: () => onSlot(slot),
            }));
        }
    }

    const conflicts = findConflicts(courses);
    const all = courses.flatMap(course => blocksOf(course).map(block => ({ ...block, course })));
    for (const day of days) {
        for (const block of layoutDay(all.filter(item => item.day === day))) {
            nodes.push(blockNode(block, { column, line, clash: conflicts.has(block.course.id) && block.lanes > 1, leaving: block.course === leaving, onCourse, onRemove }));
        }
    }
    const ghosts = (preview ? [preview] : suggest).flatMap(course => blocksOf(course).map(block => ({ ...block, course })))
        .filter(block => block.day in column && block.from in line && block.to in line);
    for (const day of days) {
        for (const block of layoutDay(ghosts.filter(item => item.day === day))) {
            const clash = !suggest.includes(block.course) && courses.some(course => course !== leaving && course.slots.some(slot => block.course.slots.includes(slot)));
            nodes.push(blockNode(block, { column, line, ghost: true, clash }));
        }
    }

    root.style.setProperty('--days', days.length);
    root.style.gridTemplateRows = `auto ${tracks.map(track => TRACK_SIZE[track]).join(' ')}`;
    root.replaceChildren(...nodes);
}

function blockNode({ course, day, from, to, room, lane, lanes }, { column, line, clash, ghost, leaving, onCourse, onRemove }) {
    const classes = ['block', course.type, clash && 'clash', ghost && 'ghost', leaving && 'leaving', to === from && 'single', lanes > 1 && 'shared'].filter(Boolean);
    const text = [el('strong', {}, course.name), el('span', {}, course.teacher), room && el('em', {}, room)];
    return el('div', {
        className: classes.join(' '),
        'data-id': course.id,
        style: {
            'grid-column': column[day],
            'grid-row': `${line[from] + 2} / ${line[to] + 3}`,
            '--lane': lane,
            '--lanes': lanes,
        },
    },
    ghost ? el('div.block-text', {}, text) : el('button.block-text', {
        type: 'button',
        title: `${course.name} ${course.teacher || ''} ${room}`.trim(),
        onclick: () => onCourse(course),
    }, text),
    !ghost && onRemove && el('button.block-remove', { type: 'button', title: '移除', 'aria-label': `移除 ${course.name}`, onclick: () => onRemove(course) }, icon('close')));
}
