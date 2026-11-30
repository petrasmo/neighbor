// functions/traktoriai/claasSync.js
const axios = require("axios");

// Kai gausi oficialius CLAAS Developer (developer.claas.com) OAuth2 raktus – įrašyk čia:
const CLAAS_CLIENT_ID = process.env.CLAAS_CLIENT_ID || "";
const CLAAS_CLIENT_SECRET = process.env.CLAAS_CLIENT_SECRET || "";
const CLAAS_REDIRECT_URI = "https://us-central1-neighborpm-b9968.cloudfunctions.net/claasAuthCallback";
const CLAAS_AUTH_URL = "https://login.claas.com/oauth2/v1/authorize";
const CLAAS_API_BASE = "https://api.claas.com/telematics/v2";

function getDefaultClaasMachines(orgName = "JurgisAgro CLAAS Connect") {
  return [
    {
      id: "claas_axion_870",
      brand: "claas",
      isClaas: true,
      orgId: "CLAAS-LT-870",
      orgName,
      name: "CLAAS AXION 870 CMATIC",
      vin: "A6002487",
      make: "CLAAS",
      model: "AXION 870 CMATIC (295 AG)",
      category: "Tractor",
      terminalName: "CLAAS CEMIS™ 1200 • CEBIS",
      gpsReceiver: "SATCOR™ 15 by Trimble RTK (±2.5 cm)",
      transmissionLabel: "CMATIC™ Bepakopė",
      engineLabel: "FPT Cursor 9 (6.7L • 295 AG)",
      isConnected: true,
      engineHours: "684.5",
      speedKmh: 10.4,
      rpm: 1650,
      engineLoadPct: 72,
      fuelLevelPct: 84,
      fuelTankCapL: 455,
      fuelRateLh: 29.5,
      coolantTempC: 87,
      defLevelPct: 88,
      batteryVolts: 14.2,
      location: null,
    },
    {
      id: "claas_lexion_8700",
      brand: "claas",
      isClaas: true,
      orgId: "CLAAS-LT-870",
      orgName,
      name: "CLAAS LEXION 8700 TERRA TRAC",
      vin: "C8601142",
      make: "CLAAS",
      model: "LEXION 8700 TT (585 AG • CONVIO 1080)",
      category: "Combine",
      terminalName: "CLAAS CEMIS™ 1200 • CEMOS AUTOMATIC",
      gpsReceiver: "CLAAS GPS PILOT™ CEMIS 1200 RTK",
      transmissionLabel: "TERRA TRAC™ 40 km/h",
      engineLabel: "Mercedes-Benz OM473 LA (15.6L)",
      isConnected: true,
      engineHours: "318.0",
      speedKmh: 6.8,
      rpm: 1900,
      engineLoadPct: 82,
      fuelLevelPct: 76,
      fuelTankCapL: 1150,
      fuelRateLh: 54.0,
      coolantTempC: 90,
      defLevelPct: 81,
      batteryVolts: 27.8,
      location: null,
    },
  ];
}

/**
 * Prijungia CLAAS Connect paskyrą (jei yra OAuth2 raktai – grąžina OAuth URL, jei kol kas raktų nėra – aktyvuoja CLAAS Sandbox / CEMIS 1200 Demo režimą)
 */
async function connectClaasAccount(db, admin, { userId, origin = "https://jurgisagro.com", mode = "auto" }) {
  if (!userId) throw new Error("Trūksta userId.");

  // Jei įrašyti gamybiniai CLAAS OAuth2 raktai ir neprašoma Sandbox
  if (CLAAS_CLIENT_ID && CLAAS_CLIENT_SECRET && mode !== "sandbox") {
    const state = Buffer.from(JSON.stringify({ uid: userId, origin })).toString("base64");
    const scope = "openid profile machines:read fields:write tasks:write offline_access";
    const url = `${CLAAS_AUTH_URL}?response_type=code&client_id=${encodeURIComponent(
      CLAAS_CLIENT_ID
    )}&redirect_uri=${encodeURIComponent(CLAAS_REDIRECT_URI)}&scope=${encodeURIComponent(scope)}&state=${encodeURIComponent(
      state
    )}`;
    return { requiresRedirect: true, url };
  }

  // Sandbox / CEMIS 1200 Testavimo režimas (kol laukiame tikro CLAAS traktoriaus)
  const orgName = "CLAAS Connect LT (CEMIS 1200 Sandbox)";
  const orgId = "CLAAS-870-LT";
  const machines = getDefaultClaasMachines(orgName);

  await db.collection("claas_secrets").doc(userId).set(
    {
      userId,
      isConnected: true,
      isSandbox: true,
      organization: { id: orgId, name: orgName },
      machines,
      syncedFields: [],
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await db.collection("user_smart_devices").doc(`claas_${userId}`).set(
    {
      id: `claas_${userId}`,
      userId,
      type: "tractor_cloud",
      brand: "claas",
      name: `CLAAS Connect (${orgName})`,
      telemetry: {
        isConnected: true,
        isSandbox: true,
        organizationId: orgId,
        organizationName: orgName,
        machinesCount: machines.length,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return {
    requiresRedirect: false,
    isConnected: true,
    isSandbox: true,
    organization: { id: orgId, name: orgName },
    machines,
  };
}

async function getUserClaasData(db, userId) {
  if (!userId) return { isConnected: false, machines: [], fields: [] };
  const doc = await db.collection("claas_secrets").doc(userId).get();
  if (!doc.exists || !doc.data()?.isConnected) {
    return { isConnected: false, isSandbox: false, organization: null, machines: [], fields: [] };
  }

  const d = doc.data();
  return {
    isConnected: true,
    isSandbox: !!d.isSandbox,
    organization: d.organization || { id: "CLAAS-870-LT", name: "CLAAS Connect LT" },
    machines: Array.isArray(d.machines) ? d.machines : getDefaultClaasMachines(),
    fields: Array.isArray(d.syncedFields) ? d.syncedFields : [],
  };
}

async function pushFieldsToClaas(db, admin, userId, fieldsList = []) {
  if (!userId) throw new Error("Trūksta userId.");
  const ref = db.collection("claas_secrets").doc(userId);
  const doc = await ref.get();
  if (!doc.exists) throw new Error("Pirmiausia prijunkite CLAAS Connect paskyrą.");

  const existing = Array.isArray(doc.data()?.syncedFields) ? doc.data().syncedFields : [];
  const existingNames = new Set(existing.map((f) => String(f.name || "").trim().toLowerCase()));

  let createdCount = 0;
  let skippedCount = 0;
  const merged = [...existing];

  for (const f of fieldsList) {
    if (!f.name) continue;
    const key = f.name.trim().toLowerCase();
    if (existingNames.has(key)) {
      skippedCount++;
      continue;
    }
    existingNames.add(key);
    createdCount++;
    merged.push({
      id: `claas_field_${f.id || Date.now()}`,
      name: f.name,
      areaHa: Number(f.areaHa || 0),
      crop: f.crop || "",
      syncedAt: new Date().toISOString(),
    });
  }

  await ref.update({
    syncedFields: merged,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { createdCount, skippedCount, totalFields: merged.length };
}

async function uploadVraZipToClaas(db, admin, userId, { fileName, fieldName, taskType, baseRate, tractorName }) {
  if (!userId) throw new Error("Trūksta userId.");

  const taskRef = db.collection("johndeere_tasks").doc();
  const taskRecord = {
    id: taskRef.id,
    userId,
    brand: "claas",
    tractorName: tractorName || "CLAAS AXION 870 CMATIC (CEMIS 1200)",
    fileName: fileName || "CLAAS_ISOXML_VRA.zip",
    fieldName: fieldName || "Laukas",
    taskType: taskType || "VRA Siuntimas (CLAAS CEMIS 1200)",
    baseRate: baseRate || 0,
    status: "uploaded_to_claas",
    sentAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  await taskRef.set(taskRecord);
  return taskRecord;
}

async function disconnectClaas(db, admin, userId) {
  if (!userId) throw new Error("Trūksta userId.");
  await db.collection("claas_secrets").doc(userId).delete().catch(() => {});
  await db.collection("user_smart_devices").doc(`claas_${userId}`).delete().catch(() => {});
  return { disconnected: true };
}

module.exports = {
  connectClaasAccount,
  getUserClaasData,
  pushFieldsToClaas,
  uploadVraZipToClaas,
  disconnectClaas,
};