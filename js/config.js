export const PERIODS = [
    { id: 'A', start: '07:10', end: '08:00', extra: true },
    { id: '1', start: '08:10', end: '09:00' },
    { id: '2', start: '09:10', end: '10:00', breakAfter: true },
    { id: '3', start: '10:20', end: '11:10' },
    { id: '4', start: '11:20', end: '12:10' },
    { id: 'B', start: '12:10', end: '13:00', lunch: true },
    { id: '5', start: '13:10', end: '14:00' },
    { id: '6', start: '14:10', end: '15:00', breakAfter: true },
    { id: '7', start: '15:20', end: '16:10' },
    { id: '8', start: '16:20', end: '17:10' },
    { id: '9', start: '17:20', end: '18:10' },
    { id: '10', start: '18:20', end: '19:10', extra: true, breakBefore: true },
    { id: '11', start: '19:20', end: '20:10', extra: true },
    { id: '12', start: '20:20', end: '21:10', extra: true },
    { id: '13', start: '21:20', end: '22:10', extra: true },
];

export const PERIOD_INDEX = Object.fromEntries(PERIODS.map((period, index) => [period.id, index]));

export const DAYS = ['一', '二', '三', '四', '五', '六', '日'];

export const TYPES = {
    required: '必修',
    elective: '選修',
    general: '通識',
    sport: '體育',
    language: '外語',
    defense: '國防',
};

export const GRADES = { 1: '一年級', 2: '二年級', 3: '三年級', 4: '四年級', 5: '五年級', M: '碩博士班' };

export const REVIEW_TAGS = ['考試', '點名', '分組', '書面報告', '上台報告', '互動式', '禁電子產品', '筆記評分', '實地參訪'];

// 通識課的四個分類，找課時可以把不要的刪掉
export const KINDS = ['上台報告', '書面報告', '考試', '點名'];

// 舊版網站只有 115-1，沒有記學期的舊資料都算這個學期
export const LEGACY_SEMESTER = '115-1';

// 通識改版過，課名都換了，所以老師評價用「領域＋老師」對，不看課名
export const GENERAL_AREAS = { S01: '人文', S02: '自然', S03: '社會', S47: '永續實踐', S48: 'AI 思維', S49: 'AI 思維' };

export const SCHOOL_SITE = 'https://course.thu.edu.tw';

// 課程資訊網還沒公布的學期（資料裡標 early），授課大綱先看這裡
export const EARLY_SITE = 'https://desc.ithu.tw';

// Firebase 的網頁金鑰本來就是公開的，權限由 Firestore 規則控管
export const FIREBASE = {
    version: '12.7.0',
    options: {
        apiKey: 'AIzaSyBnq229MlVplzXrNMWe9ArSn3e3LKhap00',
        authDomain: 'thu-ee-2e68d.firebaseapp.com',
        projectId: 'thu-ee-2e68d',
        storageBucket: 'thu-ee-2e68d.firebasestorage.app',
        messagingSenderId: '689191907568',
        appId: '1:689191907568:web:3dc3414c74c09a971c5235',
    },
};
