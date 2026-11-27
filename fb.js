// One Firebase connection for the whole app (Shelf and Recipes share it).
import { firebaseConfig } from "./config.js";
const FB = "https://www.gstatic.com/firebasejs/10.14.1/";
const { initializeApp } = await import(FB + "firebase-app.js");
export const A = await import(FB + "firebase-auth.js");
export const F = await import(FB + "firebase-firestore.js");
const fbApp = initializeApp(firebaseConfig);
export const auth = A.getAuth(fbApp);
export const db = F.initializeFirestore(fbApp, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
