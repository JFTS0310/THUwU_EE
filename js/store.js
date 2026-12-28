// 使用者資料：存在瀏覽器裡，登入後另外同步到雲端
import { LEGACY_SEMESTER } from './config.js';

const KEYS = { selections: 'thuwu.selections', reviews: 'userReviews_v2', blocked: 'blockedData', settings: 'timetableConfig', semester: 'selectedSemester' };

function read(key, fallback) {
    try {
        return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
        return fallback;
    }
}

const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** 舊版存成 { 課號: true }，而且沒有分學期 */
export function fromLegacy(selectedCourse) {
    const ids = isObject(selectedCourse) ? Object.keys(selectedCourse).filter(id => /^\d{4}$/.test(id)) : [];
    return ids.length ? { [LEGACY_SEMESTER]: ids.sort() } : {};
}

function cleanSelections(value) {
    if (!isObject(value)) return {};
    return Object.fromEntries(Object.entries(value)
        .filter(([semester, ids]) => /^\d{2,3}-\d$/.test(semester) && Array.isArray(ids))
        .map(([semester, ids]) => [semester, [...new Set(ids.map(String))]]));
}

const cleanBlocked = value => ({
    teachers: Array.isArray(value?.teachers) ? value.teachers : [],
    courses: Array.isArray(value?.courses) ? value.courses : [],
});

export const store = {
    selections: cleanSelections(read(KEYS.selections, null) ?? fromLegacy(read('selectedCourse', null))),
    reviews: isObject(read(KEYS.reviews, {})) ? read(KEYS.reviews, {}) : {},
    blocked: cleanBlocked(read(KEYS.blocked, {})),
    settings: { hideWeekend: true, trimTimetable: true, ...read(KEYS.settings, {}) },
    semester: localStorage.getItem(KEYS.semester),
};

let onSave = () => {};
export const whenSaved = callback => { onSave = callback; };

function persist() {
    write(KEYS.selections, store.selections);
    write(KEYS.reviews, store.reviews);
    write(KEYS.blocked, store.blocked);
}

function save() {
    persist();
    onSave();
}

export const selectedIds = semester => store.selections[semester] || [];

export function setSelected(semester, ids) {
    store.selections = { ...store.selections, [semester]: [...new Set(ids)] };
    save();
}

export function setSemester(semester) {
    store.semester = semester;
    localStorage.setItem(KEYS.semester, semester);
}

export function setSetting(key, value) {
    store.settings[key] = value;
    write(KEYS.settings, store.settings);
}

export function setReview(key, review) {
    if (review.rating || review.tags.length || review.note) store.reviews[key] = review;
    else delete store.reviews[key];
    save();
}

export function setBlocked(kind, value, blocked) {
    const list = store.blocked[kind].filter(item => item !== value);
    store.blocked = { ...store.blocked, [kind]: blocked ? [...list, value] : list };
    save();
}

export const snapshot = () => structuredClone({ selections: store.selections, userReviews: store.reviews, blockedData: store.blocked });

/** 匯入備份檔或雲端資料，新舊格式都看得懂；replace 是整份換掉，否則只覆蓋有帶到的部分 */
export function restore(data, { silent = false, replace = false } = {}) {
    if (!isObject(data)) throw new Error('格式不對');
    const selections = data.selections ? cleanSelections(data.selections) : fromLegacy(data.selectedCourse);
    if (!Object.keys(selections).length && !data.userReviews && !data.blockedData) throw new Error('裡面沒有課表資料');
    store.selections = replace ? selections : { ...store.selections, ...selections };
    if (isObject(data.userReviews)) store.reviews = replace ? data.userReviews : { ...store.reviews, ...data.userReviews };
    if (data.blockedData) store.blocked = cleanBlocked(data.blockedData);
    if (silent) persist();
    else save();
}
