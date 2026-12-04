import admin from "firebase-admin";

if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON || !process.env.DORA_ADMIN_EMAIL) {
  throw new Error("Atur FIREBASE_SERVICE_ACCOUNT_JSON dan DORA_ADMIN_EMAIL.");
}

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });

const user = await admin.auth().getUserByEmail(process.env.DORA_ADMIN_EMAIL);
await admin.auth().setCustomUserClaims(user.uid, { admin: true });

console.log(`Hak admin diberikan kepada ${user.email}. Logout lalu login kembali.`);
process.exit(0);
