
import { initializeApp } from 'firebase/app';
import { browserLocalPersistence, browserSessionPersistence, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth';
import { initializeFirestore, memoryLocalCache, memoryLruGarbageCollector, persistentLocalCache, persistentSingleTabManager } from 'firebase/firestore';

const liveConfig = {
  apiKey: "AIzaSyCyfBxORQy_csaM8QF0XPLe6QULz_YMZu0",
  authDomain: "attendance-pro-a9257.firebaseapp.com",
  projectId: "attendance-pro-a9257",
  storageBucket: "attendance-pro-a9257.firebasestorage.app",
  messagingSenderId: "77825011533",
  appId: "1:77825011533:web:5f2e37c4e1ff53302f5104",
};

// A test site sets VITE_FIREBASE_CONFIG in Vercel to its own Firebase project.
// The live site leaves it empty. A broken value stops the app instead of reaching live data.
const testConfig = (import.meta as any).env?.VITE_FIREBASE_CONFIG?.trim();
export const isTestSite = Boolean(testConfig);
// Reads the block exactly as Firebase shows it: apiKey: "...", projectId: "..."
const readConfig = (text: string) =>
  Object.fromEntries([...text.matchAll(/["']?(\w+)["']?\s*:\s*["']([^"']*)["']/g)].map((m) => [m[1], m[2]])) as typeof liveConfig;
export const firebaseConfig: typeof liveConfig = testConfig ? readConfig(testConfig) : liveConfig;
if (isTestSite && (!firebaseConfig.projectId || firebaseConfig.projectId === liveConfig.projectId)) {
  throw new Error('This test site must use its own Firebase project.');
}

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// ✅ THESE TWO EXPORTS ARE REQUIRED
// getAuth() would also load Google's pop-up sign-in helper, and on phones it holds back the whole app until that
// has arrived. Nobody signs in with a pop-up here. The order below is the one getAuth() uses, so people stay signed in.
export const auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
});
// Every browser on an iPhone or iPad, and Safari on a Mac, can stop answering for ever when Firestore keeps its copy on
// the device and the page loads again (firebase-js-sdk issue 10469). There the copy is kept in memory instead.
// Elsewhere the first tab keeps the copy and later tabs use memory. Sharing one copy made one tab ask the database for all
// of them, with its own sign-in, so signing in as someone else in a second tab was refused.
const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
const appleBrowser = /AppleWebKit/.test(ua) && !/Chrome\/|Chromium\/|Android/.test(ua);
export const db = initializeFirestore(app, {
  localCache: appleBrowser ? memoryLocalCache({ garbageCollector: memoryLruGarbageCollector() }) : persistentLocalCache({
    tabManager: persistentSingleTabManager(undefined)
  })
});

