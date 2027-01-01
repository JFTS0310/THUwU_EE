// 讀課程資料、搜尋
import { GENERAL_AREAS } from './config.js';
import { parseTime, slotsOf } from './schedule.js';

const cache = new Map();

async function getJson(path) {
    const response = await fetch(`course-data/${path}`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${path}：HTTP ${response.status}`);
    return response.json();
}

export const loadSemesters = async () => (await getJson('index.json')).semesters;

export async function loadSemester(id) {
    if (!cache.has(id)) {
        const raw = await getJson(`${id.replace('-', '')}.json`);
        cache.set(id, prepare(raw));
    }
    return cache.get(id);
}

const gradingCache = new Map();

export function loadGrading(id) {
    if (!gradingCache.has(id)) {
        const request = getJson(`${id.replace('-', '')}.grading.json`).then(raw => raw.grading);
        request.catch(() => gradingCache.delete(id));
        gradingCache.set(id, request);
    }
    return gradingCache.get(id);
}

let notesRequest;

/** 通識老師的 AI 簡單整理，格式見 teacher-notes.json */
export function loadTeacherNotes() {
    notesRequest ??= getJson('teacher-notes.json');
    notesRequest.catch(() => { notesRequest = undefined; });
    return notesRequest;
}

/** 這門通識課的老師有哪些整理；不同領域的標 other 排後面。areas 空的是舊制領域或看不出領域，不標 */
export function notesFor(course, notes) {
    const area = GENERAL_AREAS[course.dept];
    if (!area) return [];
    return (course.teacher || '').split('/').filter(name => Object.hasOwn(notes.teachers, name))
        .map(name => ({ name, ...notes.teachers[name] }))
        .map(note => ({ ...note, other: note.areas.length > 0 && !note.areas.includes(area) }))
        .sort((a, b) => a.other - b.other);
}

export function prepare(raw) {
    const deptOrder = new Map(raw.colleges.flatMap(([, codes]) => codes).map((code, index) => [code, index]));
    const list = raw.courses.map(item => {
        const deptName = raw.depts[item.dept] || '其他單位';
        const course = { ...item, deptName, segments: parseTime(item.time), type: typeOf(item, deptName) };
        course.slots = slotsOf(course);
        course.haystack = normalize([item.id, item.name, item.en, item.teacher, item.class, (item.class || '').replaceAll('系', ''), item.time].join(' '));
        return course;
    });
    list.sort((a, b) => (deptOrder.get(a.dept) ?? 999) - (deptOrder.get(b.dept) ?? 999) || a.id.localeCompare(b.id));
    return { ...raw, list, byId: new Map(list.map(course => [course.id, course])) };
}

/** S 開頭是全校共同課程，看單位名稱分類；其他照學校標的必選修 */
export function typeOf(course, deptName) {
    if (/^S/.test(course.dept || '')) {
        if (/體育/.test(deptName)) return 'sport';
        if (/國防|軍訓/.test(deptName)) return 'defense';
        if (/通識|思維/.test(deptName)) return 'general';
        if (/英文|外國語|日文/.test(deptName)) return 'language';
    }
    return course.req === 1 ? 'required' : 'elective';
}

/** 全形轉半形、臺／台通用，Ⅰ 會變成 I */
export function normalize(text) {
    return (text || '').normalize('NFKC').toLowerCase().replaceAll('臺', '台').replace(/[〈《「【]/g, '(').replace(/[〉》」】]/g, ')');
}

/** 找開課單位：打「資工」也找得到「資訊工程學系」，字照順序出現就算 */
export function findDepts(data, text) {
    const query = [...normalize(text).replace(/\s+/g, '')];
    const loose = name => {
        let from = 0;
        return query.every(char => { from = name.indexOf(char, from) + 1; return from > 0; });
    };
    return data.colleges
        .map(([college, codes]) => [college, codes.filter(code => loose(normalize(data.depts[code])))])
        .filter(([, codes]) => codes.length);
}

export const sameCourse = (a, b) => a.dept === b.dept && a.name === b.name;

/** 和已選的哪些課衝堂；同一門課的別班不算，因為會是「換過去」不是兩班都修 */
export const clashesWith = (course, selected) => selected
    .filter(other => other.id !== course.id && !sameCourse(other, course) && other.slots.some(slot => course.slots.includes(slot)));

export const reviewKey = course => `${course.name}|${course.teacher}`;

export function hasFilter(filter) {
    return Boolean(filter.text.trim() || filter.dept || filter.grade || filter.type || filter.slots.size
        || Object.values(filter.tags).some(Boolean));
}

/** 回傳 { courses, stopped }，stopped 是符合條件但已停開的數量 */
export function searchCourses(data, filter, { selected, blocked, reviews }) {
    if (!hasFilter(filter)) return { courses: [], stopped: 0 };
    const words = normalize(filter.text).split(/\s+/).filter(Boolean);
    const chosen = new Set(selected.map(course => course.id));
    const tagRules = Object.entries(filter.tags).filter(([, rule]) => rule);
    let stopped = 0;

    const courses = data.list.filter(course => {
        if (blocked.courses.includes(course.id) || blocked.teachers.includes(course.teacher)) return false;
        if (filter.dept && course.dept !== filter.dept) return false;
        if (filter.type && course.type !== filter.type) return false;
        if (filter.grade && course.grades && !course.grades.includes(filter.grade)) return false;
        if (filter.slots.size && !course.slots.some(slot => filter.slots.has(slot))) return false;
        if (!words.every(word => course.haystack.includes(word))) return false;
        if (filter.free && !chosen.has(course.id) && clashesWith(course, selected).length) return false;
        if (tagRules.length) {
            const tags = reviews[reviewKey(course)]?.tags || [];
            if (!tagRules.every(([tag, rule]) => (rule === 'include') === tags.includes(tag))) return false;
        }
        if (course.stop) {
            stopped += 1;
            return false;
        }
        return true;
    });
    return { courses, stopped };
}

/**
 * 同單位、同名的課收成一組：[{ key, name, courses }]。
 * 有打字時照符合程度排：課名相同（括號不算）→ 課名開頭 → 課名裡有 → 老師、班級、教室；一樣的話自己系（home）在前。
 * 沒打字就自己系在前，其他維持單位的順序。
 */
export function groupCourses(courses, text = '', home = '') {
    const groups = new Map();
    for (const course of courses) {
        const key = `${course.dept}|${course.name}`;
        if (!groups.has(key)) groups.set(key, { key, name: course.name, courses: [] });
        groups.get(key).courses.push(course);
    }
    const words = normalize(text).split(/\s+/).filter(Boolean);
    const rank = ({ name, courses: [{ dept }] }) => {
        const target = normalize(name);
        const match = [target.replace(/\(.*?\)/g, '') === words[0], target.startsWith(words[0]), words.some(word => target.includes(word)), true].indexOf(true);
        return match * 2 + (dept === home ? 0 : 1);
    };
    const list = [...groups.values()];
    if (!words.length) return [...list.filter(group => group.courses[0].dept === home), ...list.filter(group => group.courses[0].dept !== home)];
    return list.map(group => [rank(group), group]).sort((a, b) => a[0] - b[0]).map(([, group]) => group);
}

/**
 * 這門必修是開給哪些班的：「電機系1A」→ [['電機系', '1A']]
 * 還沒正式公布的學期會把開放加修的年級也寫進來：「電機系2B,3」是 2B 的必修，大三只是可以修，所以只算第一個年級；
 * 「生科系1,生科系生醫組1,2」是同系的兩組，各自算。
 */
export function requiredClasses(course, early) {
    const text = course.class || '';
    if (course.type !== 'required' || course.stop || (!early && text.includes(','))) return [];
    const found = [];
    let first = '';
    let dept = '';
    let grade = '';
    for (const part of text.split(',').map(item => item.trim())) {
        const match = /^([^\d,()（）碩博專共]*)(\d)([A-Z甲乙丙]?)$/.exec(part);
        if (!match) return [];
        if (match[1]) [dept, grade] = [match[1], match[2]];
        first ||= dept;
        if (!first || !dept.startsWith(first)) return [];
        if (match[2] === grade) found.push([dept, match[2] + match[3]]);
    }
    return found;
}

/** 有必修課的班級：{ 電機系: ['1A', '1B', '2A', …] } */
export function classTree(data) {
    const tree = {};
    for (const course of data.list) {
        for (const [dept, [grade, section]] of requiredClasses(course, data.early)) {
            (tree[dept] ??= {})[grade] ??= new Set();
            if (section) tree[dept][grade].add(section);
        }
    }
    return Object.fromEntries(Object.entries(tree).sort(([a], [b]) => a.localeCompare(b, 'zh-Hant')).map(([dept, grades]) => [
        dept,
        Object.entries(grades).flatMap(([grade, sections]) => (sections.size ? [...sections].sort().map(section => grade + section) : [grade])),
    ]));
}

/** 電機系1A 的必修 = 開給「電機系1A」和「電機系1」的必修 */
export function requiredFor(data, dept, group) {
    return data.list.filter(course => requiredClasses(course, data.early)
        .some(([name, target]) => name === dept && (target === group || target === group[0])));
}
