import { initializeApp } from "https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "SALIN_API_KEY_DARI_FIREBASE",
  authDomain: "dora-ai-5eece.firebaseapp.com",
  projectId: "dora-ai-5eece",
  appId: "SALIN_APP_ID_DARI_FIREBASE"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export async function loginGoogle() {
  return signInWithPopup(auth, googleProvider);
}
export async function registerEmail(email, password) {
  return createUserWithEmailAndPassword(auth, email, password);
}
export async function loginEmail(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}
export async function logout() {
  return signOut(auth);
}
export async function apiFetch(path, options = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("Silakan login dahulu.");
  const token = await user.getIdToken();
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Permintaan gagal.");
  return data;
}
