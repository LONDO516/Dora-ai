import express from "express";
import rateLimit from "express-rate-limit";
import admin from "firebase-admin";
import { GoogleGenAI } from "@google/genai";
import crypto from "node:crypto";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));
app.use(express.static("public"));

const PORT = Number(process.env.PORT || 3000);
const DAILY_CREDITS = 10;
const CREDIT_COST = 3;
const MAX_GENERATIONS = 3;
const GLOBAL_DAILY_LIMIT = 100;
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

if (!process.env.GEMINI_API_KEY) {
  console.warn("PERINGATAN: GEMINI_API_KEY belum diatur.");
}
if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
  throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON belum diatur.");
}

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();
const auth = admin.auth();
const FieldValue = admin.firestore.FieldValue;
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Terlalu banyak permintaan. Coba lagi sebentar." }
});
app.use("/api/", apiLimiter);

function todayWIB() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Silakan login dahulu." });
    }
    const decoded = await auth.verifyIdToken(header.slice(7), true);
    if (decoded.firebase?.sign_in_provider === "anonymous") {
      return res.status(403).json({ error: "Login Google atau email diperlukan." });
    }
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: "Sesi login tidak valid. Login kembali." });
  }
}

function requireAdmin(req, res, next) {
  if (req.user.admin !== true) {
    return res.status(403).json({ error: "Akses khusus admin." });
  }
  next();
}

async function ensureUser(decoded) {
  const ref = db.collection("users").doc(decoded.uid);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      tx.create(ref, {
        uid: decoded.uid,
        name: decoded.name || "Pengguna DORA",
        email: decoded.email || "",
        plan: "free",
        dailyCredits: DAILY_CREDITS,
        usedCredits: 0,
        dailyGenerations: 0,
        maxGenerations: MAX_GENERATIONS,
        quotaDate: todayWIB(),
        disabled: false,
        createdAt: FieldValue.serverTimestamp()
      });
    } else {
      const data = snap.data();
      const updates = {};
      if (!data.email && decoded.email) updates.email = decoded.email;
      if (!data.name && decoded.name) updates.name = decoded.name;
      if (Object.keys(updates).length) tx.update(ref, updates);
    }
  });
  return ref;
}

async function checkAccount(uid) {
  const snap = await db.collection("users").doc(uid).get();
  if (snap.exists && snap.data().disabled) {
    const error = new Error("ACCOUNT_DISABLED");
    throw error;
  }
}

async function reserveQuota(uid) {
  const date = todayWIB();
  const userRef = db.collection("users").doc(uid);
  const globalRef = db.collection("usage").doc(date);
  const requestId = crypto.randomUUID();
  const requestRef = db.collection("generations").doc(requestId);

  await db.runTransaction(async tx => {
    const userSnap = await tx.get(userRef);
    const globalSnap = await tx.get(globalRef);
    if (!userSnap.exists) throw new Error("USER_NOT_FOUND");

    const user = userSnap.data();
    if (user.disabled) throw new Error("ACCOUNT_DISABLED");

    const sameDay = user.quotaDate === date;
    const credits = Number(user.dailyCredits ?? DAILY_CREDITS);
    const used = sameDay ? Number(user.usedCredits || 0) : 0;
    const generations = sameDay ? Number(user.dailyGenerations || 0) : 0;
    const max = Number(user.maxGenerations ?? MAX_GENERATIONS);
    const globalUsed = globalSnap.exists ? Number(globalSnap.data().count || 0) : 0;

    if (credits - used < CREDIT_COST) throw new Error("NO_CREDITS");
    if (generations >= max) throw new Error("DAILY_LIMIT");
    if (globalUsed >= GLOBAL_DAILY_LIMIT) throw new Error("GLOBAL_LIMIT");

    tx.set(userRef, {
      quotaDate: date,
      usedCredits: used + CREDIT_COST,
      dailyGenerations: generations + 1
    }, { merge: true });

    tx.set(globalRef, {
      date,
      count: globalUsed + 1,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    tx.create(requestRef, {
      uid,
      status: "reserved",
      credits: CREDIT_COST,
      date,
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { requestId, userRef, globalRef, requestRef };
}

async function refundQuota(reservation) {
  await db.runTransaction(async tx => {
    const requestSnap = await tx.get(reservation.requestRef);
    if (!requestSnap.exists || requestSnap.data().status !== "reserved") return;

    const request = requestSnap.data();
    const userSnap = await tx.get(reservation.userRef);
    const globalSnap = await tx.get(reservation.globalRef);

    if (userSnap.exists && userSnap.data().quotaDate === request.date) {
      const user = userSnap.data();
      tx.update(reservation.userRef, {
        usedCredits: Math.max(0, Number(user.usedCredits || 0) - CREDIT_COST),
        dailyGenerations: Math.max(0, Number(user.dailyGenerations || 0) - 1)
      });
    }
    if (globalSnap.exists) {
      tx.update(reservation.globalRef, {
        count: Math.max(0, Number(globalSnap.data().count || 0) - 1)
      });
    }
    tx.update(reservation.requestRef, {
      status: "refunded",
      refundedAt: FieldValue.serverTimestamp()
    });
  });
}

app.get("/api/me", requireAuth, async (req, res) => {
  try {
    const ref = await ensureUser(req.user);
    const snap = await ref.get();
    const user = snap.data();
    if (user.disabled) return res.status(403).json({ error: "Akun dinonaktifkan." });

    const sameDay = user.quotaDate === todayWIB();
    const used = sameDay ? Number(user.usedCredits || 0) : 0;
    const generations = sameDay ? Number(user.dailyGenerations || 0) : 0;
    const credits = Number(user.dailyCredits ?? DAILY_CREDITS);
    const max = Number(user.maxGenerations ?? MAX_GENERATIONS);

    res.json({
      uid: req.user.uid,
      name: user.name,
      email: user.email,
      role: req.user.admin === true ? "admin" : "user",
      plan: user.plan || "free",
      creditsRemaining: Math.max(0, credits - used),
      dailyCredits: credits,
      generationsRemaining: Math.max(0, max - generations),
      maxGenerations: max
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Gagal membaca profil." });
  }
});

app.post("/api/create", requireAuth, async (req, res) => {
  let reservation;
  try {
    const idea = String(req.body.idea || "").trim();
    if (!idea || idea.length > 2000) {
      return res.status(400).json({ error: "Ide wajib diisi, maksimal 2.000 karakter." });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: "Gemini API belum dikonfigurasi." });
    }

    await ensureUser(req.user);
    await checkAccount(req.user.uid);
    reservation = await reserveQuota(req.user.uid);

    const response = await ai.models.generateContent({
      model: MODEL,
      contents: `Kamu adalah DORA AI, asisten pembuat video profesional.
Berdasarkan ide pengguna: ${idea}

Buat hasil dalam bahasa Indonesia:
1. Judul video.
2. Ringkasan cerita.
3. Naskah narasi.
4. Prompt video profesional dalam bahasa Inggris.
5. Lima adegan dengan visual, aksi, dan gerakan kamera.
6. Saran musik dan efek suara.
Jangan mengklaim video MP4 sudah dibuat. Ini adalah konsep dan storyboard.`
    });

    const result = response.text || "DORA AI tidak menerima hasil teks.";
    await db.runTransaction(async tx => {
      const snap = await tx.get(reservation.requestRef);
      if (snap.exists && snap.data().status === "reserved") {
        tx.update(reservation.requestRef, {
          status: "completed",
          result,
          completedAt: FieldValue.serverTimestamp()
        });
      }
    });

    const userSnap = await reservation.userRef.get();
    const user = userSnap.data();
    const sameDay = user.quotaDate === todayWIB();
    const used = sameDay ? Number(user.usedCredits || 0) : 0;
    res.json({
      success: true,
      result,
      creditsRemaining: Math.max(0, Number(user.dailyCredits ?? DAILY_CREDITS) - used),
      generationsRemaining: sameDay
        ? Math.max(0, Number(user.maxGenerations ?? MAX_GENERATIONS) - Number(user.dailyGenerations || 0))
        : MAX_GENERATIONS
    });
  } catch (error) {
    if (reservation) {
      try { await refundQuota(reservation); }
      catch (refundError) { console.error("Refund gagal:", refundError); }
    }
    const known = {
      ACCOUNT_DISABLED: [403, "Akun dinonaktifkan."],
      USER_NOT_FOUND: [404, "Profil pengguna tidak ditemukan."],
      NO_CREDITS: [429, "Kredit harian habis."],
      DAILY_LIMIT: [429, "Batas generasi harian tercapai."],
      GLOBAL_LIMIT: [429, "Kuota global DORA AI hari ini habis."]
    };
    const item = known[error.message];
    console.error("Create error:", error);
    res.status(item ? item[0] : 500).json({
      error: item ? item[1] : "DORA AI mengalami masalah. Coba lagi nanti."
    });
  }
});

app.get("/api/admin/stats", requireAuth, requireAdmin, async (req, res) => {
  try {
    const [users, usage] = await Promise.all([
      db.collection("users").count().get(),
      db.collection("usage").doc(todayWIB()).get()
    ]);
    res.json({
      totalUsers: users.data().count,
      generationsToday: usage.exists ? Number(usage.data().count || 0) : 0,
      globalDailyLimit: GLOBAL_DAILY_LIMIT
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Gagal memuat statistik." });
  }
});

app.post("/api/admin/quota", requireAuth, requireAdmin, async (req, res) => {
  try {
    const uid = String(req.body.uid || "").trim();
    const credits = Number(req.body.credits);
    if (!uid || !Number.isInteger(credits) || credits < 0 || credits > 100) {
      return res.status(400).json({ error: "UID atau kredit tidak valid (0–100)." });
    }
    await db.collection("users").doc(uid).update({ dailyCredits: credits });
    res.json({ success: true, dailyCredits: credits });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Gagal mengubah kuota." });
  }
});

app.post("/api/admin/disable", requireAuth, requireAdmin, async (req, res) => {
  try {
    const uid = String(req.body.uid || "").trim();
    const disabled = req.body.disabled;
    if (!uid || typeof disabled !== "boolean") {
      return res.status(400).json({ error: "Data tidak valid." });
    }
    await db.collection("users").doc(uid).update({ disabled });
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Gagal mengubah status akun." });
  }
});

app.get("/health", (_req, res) => res.json({ status: "DORA AI online" }));

app.listen(PORT, "0.0.0.0", () => {
  console.log(`DORA AI berjalan di port ${PORT}; model=${MODEL}`);
});
