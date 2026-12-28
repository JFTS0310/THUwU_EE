// Google 登入與雲端同步（Firebase），載入失敗時網站照常可用
import { FIREBASE } from './config.js';

const url = name => `https://www.gstatic.com/firebasejs/${FIREBASE.version}/firebase-${name}.js`;

let auth;
let db;
let sdk;
let user = null;
let ready = false;
let timer;

/** onUser(user, cloudData) 在登入、登出時呼叫，讀不到雲端時 cloudData 是 undefined；onStatus(文字) 回報同步狀態 */
export async function startCloud({ onUser, onStatus }) {
    const [app, authSdk, storeSdk] = await Promise.all([import(url('app')), import(url('auth')), import(url('firestore'))]);
    sdk = { ...authSdk, ...storeSdk, onStatus };
    const instance = app.initializeApp(FIREBASE.options);
    auth = authSdk.getAuth(instance);
    db = storeSdk.getFirestore(instance);
    authSdk.onAuthStateChanged(auth, async current => {
        user = current;
        ready = false;
        if (!user) {
            onUser(null, null);
            return;
        }
        try {
            const document = await sdk.getDoc(sdk.doc(db, 'users', user.uid));
            ready = true;
            onUser(user, document.exists() ? document.data() : null);
            onStatus('已同步');
        } catch (error) {
            console.error(error);
            onUser(user, undefined);
            onStatus('讀不到雲端');
        }
    });
}

export const signIn = () => sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider());
export const signOut = () => sdk.signOut(auth);

export function saveToCloud(snapshot) {
    if (!user || !ready) return;
    sdk.onStatus('同步中');
    clearTimeout(timer);
    timer = setTimeout(async () => {
        try {
            const data = { ...snapshot(), lastUpdate: new Date() };
            // mergeFields 會整欄換掉。舊版用 merge，刪掉的課會一直留在雲端
            await sdk.setDoc(sdk.doc(db, 'users', user.uid), data, { mergeFields: Object.keys(data) });
            localStorage.removeItem('thuwu.pending');
            sdk.onStatus('已同步');
        } catch (error) {
            console.error(error);
            sdk.onStatus('同步失敗');
        }
    }, 800);
}
