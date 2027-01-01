// 課表的計算：不碰畫面，方便測試
import { DAYS, PERIODS, PERIOD_INDEX } from './config.js';

/**
 * 「四/1,2,五/6,7[HT007] 二/3[H103]」→ [{ day: 4, periods: ['1','2'], room: 'HT007' }, …]
 * 用逗號接在一起的時段共用後面的教室，用空白隔開的各有各的教室。
 */
export function parseTime(text) {
    const segments = [];
    let waiting = [];
    for (const match of (text || '').matchAll(/([一二三四五六日])\/([0-9A-Z,]+)(?:\[([^\]]*)\])?/g)) {
        const periods = match[2].split(',').filter(period => period in PERIOD_INDEX);
        const segment = { day: DAYS.indexOf(match[1]) + 1, periods, room: match[3] || '' };
        segments.push(segment);
        waiting.push(segment);
        if (segment.room) waiting.forEach(item => { item.room = segment.room; });
        if (segment.room || !match[2].endsWith(',')) waiting = [];
    }
    return segments.sort((a, b) => a.day - b.day);
}

export const slotsOf = course => course.segments.flatMap(({ day, periods }) => periods.map(period => `${day}-${period}`));

/** 把連續的節次併成一塊：[{ day, from, to, room }]，from、to 是 PERIODS 的索引 */
export function blocksOf(course) {
    const blocks = [];
    for (const { day, periods, room } of course.segments) {
        const indexes = periods.map(period => PERIOD_INDEX[period]).sort((a, b) => a - b);
        for (const index of indexes) {
            const last = blocks[blocks.length - 1];
            if (last && last.day === day && last.room === room && last.to === index - 1) last.to = index;
            else blocks.push({ day, from: index, to: index, room });
        }
    }
    return blocks;
}

/** 同一天重疊的課並排：每塊加上 lane（第幾欄）與 lanes（共幾欄） */
export function layoutDay(blocks) {
    const sorted = [...blocks].sort((a, b) => a.from - b.from || b.to - a.to);
    let cluster = [];
    let clusterEnd = -1;
    const close = () => {
        const lanes = Math.max(...cluster.map(block => block.lane)) + 1;
        cluster.forEach(block => { block.lanes = lanes; });
    };
    for (const block of sorted) {
        if (cluster.length && block.from > clusterEnd) {
            close();
            cluster = [];
            clusterEnd = -1;
        }
        const busy = new Set(cluster.filter(other => other.to >= block.from).map(other => other.lane));
        block.lane = 0;
        while (busy.has(block.lane)) block.lane += 1;
        cluster.push(block);
        clusterEnd = Math.max(clusterEnd, block.to);
    }
    if (cluster.length) close();
    return sorted;
}

/** 每門課和哪些課衝堂：Map(id → [course]) */
export function findConflicts(courses) {
    const bySlot = new Map();
    for (const course of courses) {
        for (const slot of slotsOf(course)) {
            if (!bySlot.has(slot)) bySlot.set(slot, []);
            bySlot.get(slot).push(course);
        }
    }
    const conflicts = new Map();
    for (const group of bySlot.values()) {
        for (const course of group) {
            for (const other of group) {
                if (other.id === course.id) continue;
                if (!conflicts.has(course.id)) conflicts.set(course.id, new Set());
                conflicts.get(course.id).add(other);
            }
        }
    }
    return new Map([...conflicts].map(([id, others]) => [id, [...others]]));
}

/** 撞在一起的課分成一堆一堆：[{ courses, slots }]，slots 是重疊的時段 */
export function conflictGroups(courses) {
    const conflicts = findConflicts(courses);
    const seen = new Set();
    const groups = [];
    for (const course of courses) {
        if (seen.has(course.id) || !conflicts.has(course.id)) continue;
        const group = [];
        const queue = [course];
        seen.add(course.id);
        while (queue.length) {
            const current = queue.shift();
            group.push(current);
            for (const other of conflicts.get(current.id)) {
                if (!seen.has(other.id)) { seen.add(other.id); queue.push(other); }
            }
        }
        const counts = new Map();
        for (const slot of group.flatMap(slotsOf)) counts.set(slot, (counts.get(slot) || 0) + 1);
        groups.push({ courses: group, slots: [...counts].filter(([, count]) => count > 1).map(([slot]) => slot).sort(bySlot) });
    }
    return groups;
}

const bySlot = (a, b) => {
    const [[dayA, periodA], [dayB, periodB]] = [a.split('-'), b.split('-')];
    return dayA - dayB || PERIOD_INDEX[periodA] - PERIOD_INDEX[periodB];
};

/** 時段寫成「三 6,7,8　五 3」 */
export function slotsText(slots) {
    return slotsByDay(slots).map(([day, items]) => `${DAYS[day - 1]} ${items.map(slot => slot.split('-')[1]).join(',')}`).join('　');
}

/** ['5-3', '3-6', '3-7'] → [['3', ['3-6', '3-7']], ['5', ['5-3']]] */
export function slotsByDay(slots) {
    const days = new Map();
    for (const slot of [...slots].sort(bySlot)) {
        const day = slot.split('-')[0];
        days.set(day, [...(days.get(day) || []), slot]);
    }
    return [...days];
}

export function timeText(course) {
    if (!course.segments.length) return '時間另訂';
    return course.segments.map(({ day, periods }) => `${DAYS[day - 1]} ${periods.join(',')}`).join('　');
}

export const roomsOf = course => [...new Set(course.segments.map(segment => segment.room).filter(Boolean))];

export function slotText(slot) {
    const [day, period] = slot.split('-');
    return `星期${DAYS[day - 1]}第 ${period} 節`;
}

export function creditSummary(courses) {
    const sum = list => list.reduce((total, course) => total + course.credit, 0);
    const pick = type => sum(courses.filter(course => course.type === type));
    const required = pick('required');
    const elective = pick('elective');
    const general = pick('general');
    const total = sum(courses);
    return { total, required, elective, general, other: total - required - elective - general };
}

/** 要顯示哪些天、哪些節：預設收起週末和早晚，但有課的一定顯示 */
export function visibleRange(courses, settings) {
    const blocks = courses.flatMap(blocksOf);
    const days = [1, 2, 3, 4, 5, 6, 7].filter(day => day <= 5 || !settings.hideWeekend || blocks.some(block => block.day === day));
    const first = Math.min(...blocks.map(block => block.from), PERIOD_INDEX['1']);
    const last = Math.max(...blocks.map(block => block.to), PERIOD_INDEX['9']);
    const periods = PERIODS.filter((period, index) => !period.extra || !settings.trimTimetable || (index >= first && index <= last));
    return { days, periods };
}
