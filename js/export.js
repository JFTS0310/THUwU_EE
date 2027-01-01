// 把課表畫成圖片：直接用 canvas 畫，手機和電腦下載的圖一模一樣
import { DAYS, PERIOD_INDEX } from './config.js';
import { blocksOf, creditSummary, layoutDay, visibleRange } from './schedule.js';
import { occupiedRows, rowPlan } from './timetable.js';

const FONT = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
const COLORS = {
    required: ['#3d5a78', '#ffffff'],
    elective: ['#cfdbe7', '#1d2733'],
    general: ['#d3e1d5', '#1f3327'],
    sport: ['#eddfbd', '#40320d'],
    language: ['#e2d5e4', '#3a2740'],
    defense: ['#dcdcd6', '#33332c'],
};
const SIZE = { gap: 14, lunch: 40, period: 92 };
const TIME_WIDTH = 96;
const DAY_WIDTH = 232;
const HEAD = 52;
const MARGIN = 40;
const TITLE = 76;

export function drawTimetable(courses, settings, semester, scale = 2) {
    const { days, periods } = visibleRange(courses, settings);
    const { tracks, line } = rowPlan(periods, occupiedRows(courses));
    const tops = [];
    let height = MARGIN + TITLE + HEAD;
    for (const track of tracks) {
        tops.push(height);
        height += SIZE[track];
    }
    const untimed = courses.filter(course => !course.segments.length);
    const footer = untimed.length ? 44 : 0;
    const width = MARGIN * 2 + TIME_WIDTH + DAY_WIDTH * days.length;

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = (height + footer + MARGIN) * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height + footer + MARGIN);
    ctx.textBaseline = 'middle';

    const text = (value, x, y, size, color, { weight = 400, align = 'left', max } = {}) => {
        ctx.font = `${weight} ${size}px ${FONT}`;
        ctx.fillStyle = color;
        ctx.textAlign = align;
        ctx.fillText(max ? fit(ctx, value, max) : value, x, y);
    };

    text(`${semester} 課表`, MARGIN, MARGIN + 20, 30, '#1d2733', { weight: 700 });
    text(`${creditSummary(courses).total} 學分，${courses.length} 門課`, width - MARGIN, MARGIN + 22, 18, '#55616f', { align: 'right' });

    const left = MARGIN + TIME_WIDTH;
    days.forEach((day, index) => {
        text(`星期${DAYS[day - 1]}`, left + DAY_WIDTH * (index + 0.5), MARGIN + TITLE + HEAD / 2 - 4, 18, '#1d2733', { weight: 700, align: 'center' });
    });
    for (const period of periods) {
        const row = line[PERIOD_INDEX[period.id]];
        const top = tops[row];
        const tall = SIZE[tracks[row]];
        ctx.fillStyle = tracks[row] === 'lunch' ? '#f5f7f9' : '#ebf0f4';
        days.forEach((_, index) => ctx.fillRect(left + DAY_WIDTH * index + 2, top + 2, DAY_WIDTH - 4, tall - 4));
        const middle = top + tall / 2;
        text(period.id, MARGIN + 18, middle, 20, '#1d2733', { weight: 700, align: 'center' });
        if (tall > 60) {
            text(period.start, MARGIN + 42, middle - 9, 13, '#55616f');
            text(period.end, MARGIN + 42, middle + 9, 13, '#55616f');
        } else {
            text(period.start, MARGIN + 42, middle, 13, '#55616f');
        }
    }

    const all = courses.flatMap(course => blocksOf(course).map(block => ({ ...block, course })));
    days.forEach((day, index) => {
        for (const block of layoutDay(all.filter(item => item.day === day))) {
            const laneWidth = (DAY_WIDTH - 4) / block.lanes;
            const x = left + DAY_WIDTH * index + 2 + laneWidth * block.lane;
            const y = tops[line[block.from]] + 2;
            const boxWidth = laneWidth - (block.lanes > 1 ? 2 : 0);
            const boxHeight = tops[line[block.to]] + SIZE[tracks[line[block.to]]] - 2 - y;
            const [background, ink] = COLORS[block.course.type];
            ctx.fillStyle = background;
            ctx.beginPath();
            ctx.roundRect(x, y, boxWidth, boxHeight, 6);
            ctx.fill();
            drawLabel(ctx, block, x + 12, y, boxWidth - 20, boxHeight, ink, text);
        }
    });

    if (untimed.length) {
        text(`時間另訂：${untimed.map(course => course.name).join('、')}`, MARGIN, height + 30, 16, '#55616f', { max: width - MARGIN * 2 });
    }
    return canvas;
}

function drawLabel(ctx, { course, room }, x, y, width, height, ink, text) {
    ctx.font = `700 19px ${FONT}`;
    const details = [course.teacher, room].filter(Boolean);
    const maxLines = Math.max(1, Math.min(3, Math.floor((height - 14 - details.length * 20) / 24)));
    const names = wrap(ctx, course.name, width, maxLines);
    // 和畫面一樣字靠上，只有一節的才置中
    const space = height - names.length * 24 - details.length * 20;
    let cursor = y + Math.min(space / 2, 14) + 12;
    for (const name of names) {
        text(name, x, cursor, 19, ink, { weight: 700 });
        cursor += 24;
    }
    for (const detail of details) {
        text(detail, x, cursor - 1, 15, ink, { max: width });
        cursor += 20;
    }
}

export function fit(ctx, value, width) {
    if (ctx.measureText(value).width <= width) return value;
    let text = value;
    while (text && ctx.measureText(`${text}…`).width > width) text = text.slice(0, -1);
    return `${text}…`;
}

export function wrap(ctx, value, width, maxLines) {
    const lines = [];
    let current = '';
    // 英文單字不拆開；左括號跟著後面的字，右括號和標點跟著前面的字
    const units = value.match(/[（(〈《「]*(?:[A-Za-z0-9.,'&-]+|[^\sA-Za-z0-9])[）)〉》」、，：:。/]*\s*|\s+/gu) || [];
    for (const unit of units) {
        if (current && ctx.measureText(current + unit.trimEnd()).width > width) {
            lines.push(current.trimEnd());
            current = '';
        }
        current += unit;
    }
    if (current) lines.push(current.trimEnd());
    if (lines.length > maxLines) {
        lines[maxLines - 1] = fit(ctx, lines.slice(maxLines - 1).join(''), width);
        lines.length = maxLines;
    }
    return lines.map(item => fit(ctx, item, width));
}
