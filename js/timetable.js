// 課表的畫面
import { DAYS, PERIOD_INDEX } from './config.js';
import { el } from './dom.js';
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

const TRACK_SIZE = { gap: '10px', lunch: 'minmax(26px, .5fr)', period: 'minmax(var(--row), 1fr)' };

export function renderTimetable(root, { courses, settings, picked, preview, onSlot, onCourse }) {
    const { days, periods } = visibleRange(courses, settings);
    const { tracks, line } = rowPlan(periods, occupiedRows(courses));
    const column = Object.fromEntries(days.map((day, index) => [day, index + 2]));
    const nodes = [el('div.corner')];

    days.forEach(day => nodes.push(el('div.day', { style: { 'grid-column': column[day] } }, `星期${DAYS[day - 1]}`)));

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
            nodes.push(blockNode(block, { column, line, clash: conflicts.has(block.course.id) && block.lanes > 1, onCourse }));
        }
    }
    if (preview) {
        for (const block of blocksOf(preview)) {
            if (!(block.day in column) || !(block.from in line) || !(block.to in line)) continue;
            nodes.push(blockNode({ ...block, course: preview, lane: 0, lanes: 1 }, { column, line, ghost: true }));
        }
    }

    root.style.setProperty('--days', days.length);
    root.style.gridTemplateRows = `auto ${tracks.map(track => TRACK_SIZE[track]).join(' ')}`;
    root.replaceChildren(...nodes);
}

function blockNode({ course, day, from, to, room, lane, lanes }, { column, line, clash, ghost, onCourse }) {
    const classes = ['block', course.type, clash && 'clash', ghost && 'ghost', to === from && 'single', lanes > 1 && 'shared'].filter(Boolean);
    return el(ghost ? 'div' : 'button', {
        type: ghost ? undefined : 'button',
        className: classes.join(' '),
        title: ghost ? undefined : `${course.name} ${course.teacher || ''} ${room}`.trim(),
        style: {
            'grid-column': column[day],
            'grid-row': `${line[from] + 2} / ${line[to] + 3}`,
            '--lane': lane,
            '--lanes': lanes,
        },
        onclick: onCourse && (() => onCourse(course)),
    }, el('strong', {}, course.name), el('span', {}, course.teacher), room && el('em', {}, room));
}
