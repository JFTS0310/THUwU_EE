import { blocksOf, conflictGroups, creditSummary, findConflicts, layoutDay, parseTime, slotsOf, slotsText, timeText, visibleRange } from '../js/schedule.js';
import { KINDS } from '../js/config.js';
import { clashesWith, classTree, findDepts, groupCourses, normalize, prepare, kindsFromGrading, kindsOf, requiredClasses, requiredFor, searchCourses, typeOf, notesFor } from '../js/data.js';
import { decodeLegacy, readShare } from '../js/share.js';
import { fromLegacy } from '../js/store.js';

const results = [];

async function test(name, run) {
    try {
        await run();
        results.push({ name });
    } catch (error) {
        results.push({ name, error });
    }
}

function same(actual, expected, label = '') {
    const [a, b] = [actual, expected].map(value => JSON.stringify(value));
    if (a !== b) throw new Error(`${label}\n得到 ${a}\n應為 ${b}`);
}

const make = (id, time, extra = {}) => ({ id, name: id, credit: 3, type: 'elective', segments: parseTime(time), ...extra });

await test('逗號相連的兩天共用後面的教室', () => {
    same(parseTime('四/1,2,五/6,7[HT007]'), [
        { day: 4, periods: ['1', '2'], room: 'HT007' },
        { day: 5, periods: ['6', '7'], room: 'HT007' },
    ]);
});

await test('空白隔開的兩天各有教室，並照星期排序', () => {
    same(parseTime('五/3[H103] 二/6,7[H104]'), [
        { day: 2, periods: ['6', '7'], room: 'H104' },
        { day: 5, periods: ['3'], room: 'H103' },
    ]);
    same(timeText(make('x', '五/3[H103] 二/6,7[H104]')), '二 6,7　五 3');
});

await test('晚上的節次不會變成第 1 節', () => {
    same(slotsOf(make('x', '二/10,11,12[M146]')), ['2-10', '2-11', '2-12']);
    same(slotsOf(make('x', '二/A,1,B')), ['2-A', '2-1', '2-B']);
});

await test('連續的節次併成一塊，中間隔開就分開', () => {
    same(blocksOf(make('x', '一/2,3,4,7[H1]')).map(({ from, to }) => [from, to]), [[2, 4], [8, 8]]);
    same(blocksOf(make('x', '一/4,B,5')).length, 1);
});

await test('重疊的課並排，沒重疊的佔滿', () => {
    const blocks = layoutDay([{ from: 1, to: 3 }, { from: 2, to: 2 }, { from: 3, to: 4 }, { from: 6, to: 6 }]);
    same(blocks.map(({ lane, lanes }) => [lane, lanes]), [[0, 2], [1, 2], [1, 2], [0, 1]]);
});

await test('衝堂要兩邊都列出來', () => {
    const conflicts = findConflicts([make('A', '一/1,2'), make('B', '一/2,3'), make('C', '二/2')]);
    same([...conflicts].map(([id, others]) => [id, others.map(other => other.id)]), [['A', ['B']], ['B', ['A']]]);
});

await test('撞在一起的課分成同一堆，列出重疊的時段', () => {
    const groups = conflictGroups([make('A', '一/1,2'), make('B', '一/2,3'), make('C', '一/3'), make('D', '二/2'), make('E', '五/10,11'), make('F', '五/11')]);
    same(groups.map(({ courses, slots }) => [courses.map(course => course.id).join(''), slotsText(slots)]), [['ABC', '一 2,3'], ['EF', '五 11']]);
});

await test('同一門課的別班不算衝堂', () => {
    const section = (id, name, dept) => ({ id, name, dept, slots: ['1-2'] });
    const mine = [section('1', '電子學', '360'), section('2', '通識', 'S1')];
    same(clashesWith(section('3', '電子學', '360'), mine).map(course => course.id), ['2']);
});

await test('有晚上或週末的課時自動展開', () => {
    const settings = { hideWeekend: true, trimTimetable: true };
    same(visibleRange([], settings).periods.length, 10);
    const range = visibleRange([make('x', '六/11')], settings);
    same([range.days.length, range.periods.at(-1).id], [6, '11']);
});

await test('學分統計', () => {
    const sum = creditSummary([make('A', '', { type: 'required' }), make('B', '', { credit: 0.5 }), make('C', '', { type: 'sport', credit: 1 })]);
    same(sum, { total: 4.5, required: 3, elective: 0.5, general: 0, other: 1 });
});

await test('分享連結：新格式和舊格式', () => {
    same(readShare('?s=115-1&c=0001.1099'), { semester: '115-1', ids: ['0001', '1099'] });
    const legacy = BigInt('000110992345').toString(36);
    same(readShare(`?share=${legacy}`), { semester: '115-1', ids: ['0001', '1099', '2345'] });
    same(decodeLegacy(BigInt('1099').toString(36)), ['1099']);
    same(readShare('?s=115-1&c=<script>'), null);
});

await test('舊版選課資料轉換', () => {
    same(fromLegacy({ 1099: true, '0001': true }), { '115-1': ['0001', '1099'] });
    same(fromLegacy(null), {});
});

await test('搜尋時全形半形、臺台通用', () => {
    same(normalize('電子學（Ⅱ）臺灣'), '電子學(ii)台灣');
});

await test('同名的課收成一組，課名符合的排前面', () => {
    const course = (id, name, dept) => ({ id, name, dept });
    const list = [course('1', '數位電子學', 'A'), course('2', '音樂', 'B'), course('3', '電子學', 'C'), course('4', '電子學', 'C')];
    const ids = groups => groups.map(group => group.courses.map(item => item.id).join('+'));
    same(ids(groupCourses(list, '電子學')), ['3+4', '1', '2']);
    same(ids(groupCourses(list)), ['1', '2', '3+4']);
    const tied = [course('1', '電子學實驗', 'A'), course('2', '電子學(一)', 'B'), course('3', '電子學(二)', 'C')];
    same(ids(groupCourses(tied, '電子學', 'C')), ['3', '2', '1']);
});

await test('開課單位可以打簡稱', () => {
    const data = { depts: { 1: '資訊工程學系', 2: '資訊管理學系', 3: '中國文學系' }, colleges: [['工', ['1']], ['管', ['2']], ['文', ['3']]] };
    same(findDepts(data, '資工'), [['工', ['1']]]);
    same(findDepts(data, '中文'), [['文', ['3']]]);
    same(findDepts(data, '').length, 3);
});

await test('共同課程看單位分類', () => {
    same(typeOf({ dept: 'S10', req: 1 }, '體育室'), 'sport');
    same(typeOf({ dept: '360', req: 1 }, '電機工程學系'), 'required');
    same(typeOf({ dept: '360', req: 2 }, '電機工程學系'), 'elective');
});

await test('必修班級：還沒正式公布的學期，開放加修的年級不算', () => {
    const classes = (name, early) => requiredClasses({ type: 'required', class: name }, early).map(pair => pair.join('')).join(' ');
    same(classes('電機系1A'), '電機系1A');
    same(classes('資工系1,2'), '');
    same(classes('資工系2A '), '資工系2A');
    same(classes('電機系2B,3', true), '電機系2B');
    same(classes('化材系2A,2B', true), '化材系2A 化材系2B');
    same(classes('生科系1,生科系生醫組1,2', true), '生科系1 生科系生醫組1');
    same(['電機碩2', '電機系3,4,電機碩1,2', '共必修3,4', '企管系2,會計系2', ''].map(name => classes(name, true)), ['', '', '', '', '']);
});

await test('通識老師的整理：看領域和老師，不看課名', async () => {
    const notes = { teachers: { 甲: { areas: ['自然'] }, 乙: { areas: ['社會'] }, 丙: { areas: [] } } };
    const pick = (dept, teacher) => notesFor({ dept, teacher }, notes).map(note => note.name + (note.other ? '*' : '')).join(' ');
    same(pick('S02', '甲'), '甲');
    same(pick('S02', '乙/甲/丁'), '甲 乙*');
    same(pick('S01', '丙'), '丙');
    same(pick('360', '甲'), '');
    same(pick('S02', undefined), '');
    const { teachers } = await (await fetch('../course-data/teacher-notes.json')).json();
    for (const [name, note] of Object.entries(teachers)) {
        same([name, note.text.length > 10, note.courses.length > 0, note.posts.length > 0 && note.posts.every(id => /^\d+$/.test(id))], [name, true, true, true]);
    }
});

await test('通識的分類：評分項目', () => {
    const kinds = text => kindsFromGrading(text.split('|').map(name => [name, '10'])).sort().join(' ');
    same(kinds('出席率|期中考試|期末考試'), '考試 點名');
    same(kinds('期中|期末|平時'), '考試');
    same(kinds('期中、期末測驗|學期書面報告'), '書面報告 考試');
    same(kinds('期末團體分組報告'), '上台報告');
    same(kinds('期中個人心得報告'), '書面報告');
    same(kinds('期中報告或期中考'), '書面報告 考試');
    same(kinds('出席音樂會與心得報告'), '書面報告');
    same(kinds('平時考核|第 17 與 18 週的學生自主實作|彈性學習週： 身體力行報告|學生自主實作表現評量'), '');
    same(kinds('期末自主學習報告'), '書面報告');
    same(kinds('學習反思⼼得'), '書面報告');
    same(kinds('2期中成績—對我影響對深的繪本30%|課堂討論與發表'), '');
    same(kinds('期中考30% ；期末考30% ；平時成績(出席、小考、小組討論) 35% ；學生自主實作5%'), '考試 點名');
    same(kinds('midterm presentaion|Final exam and project|Particiipation'), '上台報告 考試');
    same(kinds('Mid-term|Class attendance rate|term paper|Oral Presentation'), '上台報告 書面報告 考試 點名');
});

await test('通識的分類：整理和評分方式合起來', async () => {
    const notes = { teachers: { 甲: { areas: ['自然'], kinds: ['書面報告', '點名'] }, 乙: { areas: [], kinds: [] } } };
    const kinds = (dept, teacher, ...items) => kindsOf({ dept, teacher }, notes, items.map(name => [name, '50']));
    same(kinds('S02', '甲', '期中考'), ['書面報告', '考試', '點名']);
    same(kinds('S02', '甲'), ['書面報告', '點名']);
    same(kinds('S03', '甲', '期中考'), ['考試', '點名']);
    same(kinds('S03', '甲'), ['書面報告', '點名']);
    same(kinds('S02', '丙'), null);
    same(kinds('S02', '乙'), null);
    same(kinds('S02', '丙', '平時'), []);
    const { teachers } = await (await fetch('../course-data/teacher-notes.json')).json();
    same(Object.values(teachers).flatMap(note => note.kinds).filter(kind => !KINDS.includes(kind)), []);
});

const { semesters } = await (await fetch('../course-data/index.json')).json();
for (const { id, count } of semesters) {
    const data = prepare(await (await fetch(`../course-data/${id.replace('-', '')}.json`)).json());

    await test(`${id}：每門課的時間都讀得懂`, () => {
        same(data.list.length, count);
        for (const course of data.list) {
            const time = course.time || '';
            const rebuilt = (time.match(/[一二三四五六日]\/[0-9A-Z,]+/g) || [])
                .flatMap(part => part.slice(2).split(',').filter(Boolean).map(period => `${'一二三四五六日'.indexOf(part[0]) + 1}-${period}`));
            same([...course.slots].sort(), rebuilt.sort(), `${course.id} ${time}`);
            const leftover = time.replace(/[一二三四五六日]\/[0-9A-Z,]+(\[[^\]]*\])?/g, '').replace(/[\s,]/g, '');
            same(leftover, '', `${course.id} ${time}`);
        }
    });

    await test(`${id}：搜尋、篩選、班級必修`, () => {
        const context = { selected: [], blocked: { teachers: [], courses: [] }, reviews: {} };
        const base = { text: '', dept: '', grade: '', type: '', free: false, slots: new Set(), tags: {}, without: new Set() };
        same(searchCourses(data, base, context).courses.length, 0);
        const all = searchCourses(data, { ...base, dept: '360' }, context);
        same(all.courses.length + all.stopped, data.list.filter(course => course.dept === '360').length);
        const picked = all.courses.find(course => course.slots.length);
        const free = searchCourses(data, { ...base, dept: '360', free: true }, { ...context, selected: [picked] }).courses;
        same(free.filter(course => course !== picked && course.slots.some(slot => picked.slots.includes(slot))).length, 0);
        same(free.includes(picked), true);
        const blocked = searchCourses(data, { ...base, dept: '360' }, { ...context, blocked: { teachers: [picked.teacher], courses: [] } }).courses;
        same(blocked.some(course => course.teacher === picked.teacher), false);
        same(classTree(data)['電機系'].includes('1A'), true);
        same(requiredFor(data, '電機系', '1A').every(course => /^電機系1(A|,|$)/.test(course.class)), true);
    });
}

const failed = results.filter(result => result.error);
document.querySelector('#summary').textContent = failed.length ? `${failed.length} 項沒過` : `${results.length} 項全部通過`;
for (const { name, error } of results) {
    const item = document.createElement('li');
    item.textContent = error ? `${name}：${error.message}` : name;
    if (error) item.className = 'bad';
    document.querySelector('#list').append(item);
}
window.testResult = { total: results.length, failed: failed.map(({ name, error }) => `${name}：${error.message}`) };
