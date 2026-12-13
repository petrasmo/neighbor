// functions/traktoriai/jurgisGpsSync.js

const JURGIS_GPS_DOMAIN = "gps.jurgisagro.com";
const JURGIS_GPS_PORT = 5027;

const OPERATOR_APN_MAP = {
  jurgisagro_1nce: "iot.1nce.net",
  tele2: "internet.tele2.lt",
  telia: "omnitel",
  bite: "banga",
};

function formatVilniusYMD(msOrDate = Date.now()) {
  const d = new Date(msOrDate);
  if (isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Vilnius",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${day}`;
}

function addDaysYMD(ymdStr, daysToAdd) {
  const base = new Date(`${ymdStr}T12:00:00Z`);
  if (isNaN(base.getTime())) return formatVilniusYMD(Date.now() + daysToAdd * 86400000);
  base.setUTCDate(base.getUTCDate() + Number(daysToAdd || 0));
  return base.toISOString().slice(0, 10);
}

async function verifyIsAdmin(db, userId) {
  if (!userId) throw new Error("Trūksta userId.");
  const adminDoc = await db.collection("users").doc(userId).get();
  const aData = adminDoc.exists ? adminDoc.data() : {};
  if (aData.role !== "admin" && aData.email !== "petrasmo@gmail.com") {
    throw new Error("Prieiga tik administratoriams.");
  }
  return true;
}

function normalizeLtPhone(raw) {
  let digits = String(raw || "").replace(/[^0-9]/g, "");
  if (!digits) return "";
  if ((digits.startsWith("86") || digits.startsWith("06")) && digits.length === 9) {
    digits = "370" + digits.slice(1);
  } else if (digits.startsWith("6") && digits.length === 8) {
    digits = "370" + digits;
  }
  return digits;
}

function buildTeltonikaSmsCommands({ simOperator = "jurgisagro_1nce", wiringMode = "2wire" }) {
  const apn = OPERATOR_APN_MAP[simOperator] || "iot.1nce.net";
  const ignParams =
    wiringMode === "3wire"
      ? "101:1;50000:2;50170:2"
      : "101:4;104:12800;105:12600;50170:2";

  const timingParams =
    simOperator === "jurgisagro_1nce"
      ? "10000:600;10005:600;10050:15;10055:15"
      : "10000:30;10005:30;10050:5;10055:5";

  return {
    smsCommand: `  setparam 2001:${apn};2004:${JURGIS_GPS_DOMAIN};2005:${JURGIS_GPS_PORT};2006:0;${ignParams};1000:2;${timingParams}`,
    resetCommand: "  cpureset",
  };
}

function calcStepMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function appendTrackPointToStorage(admin, imei, { nowMs, lat, lng, speedKmh, stepDistKm, stepHours }) {
  try {
    const bucket = admin.storage().bucket();
    const dt = new Date(nowMs);
    const todayStr = formatVilniusYMD(nowMs);
    const monthStr = todayStr.slice(0, 7);
    const filePath = `tractor_tracks/${imei}/${monthStr}.json`;
    const file = bucket.file(filePath);

    let monthData = { imei, month: monthStr, daysSummary: {}, points: [] };
    const [exists] = await file.exists();
    if (exists) {
      try {
        const [content] = await file.download();
        const parsed = JSON.parse(content.toString("utf-8"));
        if (parsed) monthData = parsed;
      } catch (e) {}
    }

    if (!monthData.daysSummary) monthData.daysSummary = {};
    if (!Array.isArray(monthData.points)) monthData.points = [];

    if (!monthData.daysSummary[todayStr]) {
      monthData.daysSummary[todayStr] = { distanceKm: 0, engineHours: 0, pointsCount: 0 };
    }
    const daySum = monthData.daysSummary[todayStr];
    daySum.distanceKm = parseFloat((Number(daySum.distanceKm || 0) + stepDistKm).toFixed(2));
    daySum.engineHours = parseFloat((Number(daySum.engineHours || 0) + stepHours).toFixed(3));
    daySum.pointsCount = Number(daySum.pointsCount || 0) + 1;

    monthData.points.push([
      Math.floor(nowMs / 1000),
      Number(lat.toFixed(6)),
      Number(lng.toFixed(6)),
      Number(speedKmh.toFixed(1)),
    ]);

    if (monthData.points.length > 25000) monthData.points = monthData.points.slice(-25000);
    monthData.updatedAt = dt.toISOString();

    await file.save(JSON.stringify(monthData), { contentType: "application/json", resumable: false });

    if (daySum.pointsCount === 1) {
      cleanupOldTracksInStorage(bucket, imei, nowMs).catch(() => {});
    }
  } catch (err) {
    console.warn(`⚠️ Storage įrašymo įspėjimas (${imei}):`, err.message);
  }
}

async function cleanupOldTracksInStorage(bucket, imei, nowMs) {
  const cutoffDate = new Date(nowMs - 90 * 24 * 3600 * 1000);
  const cutoffMonthStr = cutoffDate.toISOString().slice(0, 7);
  const [files] = await bucket.getFiles({ prefix: `tractor_tracks/${imei}/` });
  for (const f of files) {
    const fileName = f.name.split("/").pop().replace(".json", "");
    if (fileName < cutoffMonthStr) {
      try {
        const [content] = await f.download();
        const parsed = JSON.parse(content.toString("utf-8"));
        if (parsed && Array.isArray(parsed.points) && parsed.points.length > 0) {
          parsed.points = [];
          parsed.trimmedAfter90Days = true;
          await f.save(JSON.stringify(parsed), { contentType: "application/json", resumable: false });
        }
      } catch (e) {}
    }
  }
}

async function getAdminGpsUsersList(db, adminUserId, searchQuery = "") {
  await verifyIsAdmin(db, adminUserId);
  const q = String(searchQuery || "").trim().toLowerCase();
  if (q.length < 3) return [];

  const snap = await db.collection("users").get();
  const list = [];
  snap.forEach((doc) => {
    const u = doc.data();
    const email = String(u.email || "");
    const name = String(u.name || "Ūkininkas");
    if (email.toLowerCase().includes(q) || name.toLowerCase().includes(q)) {
      list.push({
        uid: doc.id,
        name,
        email,
        phone: u.phone || "",
        region: u.garageRegion || "",
      });
    }
  });

  list.sort((a, b) => a.email.localeCompare(b.email));
  return list.slice(0, 15);
}

async function getAdminAllGpsDevices(db, adminUserId) {
  await verifyIsAdmin(db, adminUserId);

  const snap = await db
    .collection("user_smart_devices")
    .where("type", "==", "jurgis_tractor")
    .get();

  const missingOwnerUids = new Set();
  const rawList = [];

  snap.forEach((doc) => {
    const d = doc.data();
    rawList.push({ ...d, id: d.id || doc.id });
    if (!d.ownerEmail && d.userId) missingOwnerUids.add(d.userId);
  });

  const usersMap = {};
  if (missingOwnerUids.size > 0) {
    await Promise.all(
      Array.from(missingOwnerUids).map(async (uid) => {
        try {
          const uDoc = await db.collection("users").doc(uid).get();
          if (uDoc.exists) usersMap[uid] = uDoc.data();
        } catch (e) {}
      })
    );
  }

  const devices = rawList.map((d) => {
    const uFallback = usersMap[d.userId] || {};
    const cmds = buildTeltonikaSmsCommands({
      simOperator: d.simOperator || "jurgisagro_1nce",
      wiringMode: d.wiringMode || "2wire",
    });
    const cleanPhone = normalizeLtPhone(d.simPhone);

    return {
      id: d.id,
      userId: d.userId,
      ownerEmail: d.ownerEmail || uFallback.email || "",
      ownerName: d.ownerName || uFallback.name || "Ūkininkas",
      ownerPhone: d.ownerPhone || uFallback.phone || "",
      packageType: d.packageType === "track_rtk" ? "track_rtk" : "track",
      rtkChipId: d.rtkChipId || null,
      imei: d.imei || "",
      name: d.name || "Traktorius",
      model: d.model || "",
      category: d.category || "Tractor",
      wiringMode: d.wiringMode || "2wire",
      simOperator: d.simOperator || "jurgisagro_1nce",
      simPhoneFormatted: cleanPhone ? `+${cleanPhone}` : "",
      smsCommand: cmds.smsCommand,
      resetCommand: cmds.resetCommand,
      deliveryConfirmed: d.deliveryConfirmed !== false,
      licenseStatus: d.licenseStatus || (d.deliveryConfirmed === false ? "pending_delivery" : "active"),
      shippedAt: d.shippedAt || null,
      activatedAt: d.activatedAt || null,
      licenseValidUntil: d.licenseValidUntil || null,
      adminNote: d.adminNote || "",
      updatedAtSec: d.updatedAt?.seconds || 0,
    };
  });

  devices.sort((a, b) => (b.updatedAtSec || 0) - (a.updatedAtSec || 0));
  return devices;
}

async function updateAdminGpsLicense(db, admin, body) {
  const { userId, docId, action, packageType, rtkChipId, licenseValidUntil, adminNote, simPhone, simOperator } = body || {};
  await verifyIsAdmin(db, userId);
  if (!docId || !action) throw new Error("Trūksta docId arba action.");

  const ref = db.collection("user_smart_devices").doc(docId);
  const doc = await ref.get();
  if (!doc.exists) throw new Error("Komplektas nerastas.");

  const cur = doc.data();
  const todayStr = formatVilniusYMD(Date.now());

  if (action === "delete") {
    await ref.delete();
    return { deleted: true };
  }

  if (action === "extend_1y") {
    const baseDate = cur.licenseValidUntil && cur.licenseValidUntil > todayStr ? cur.licenseValidUntil : todayStr;
    const newValidUntil = addDaysYMD(baseDate, 365);
    await ref.update({
      deliveryConfirmed: true,
      licenseStatus: "active",
      activatedAt: cur.activatedAt || todayStr,
      licenseValidUntil: newValidUntil,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return { extended: true, licenseValidUntil: newValidUntil };
  }

  if (action === "toggle_suspend") {
    const nextStatus = cur.licenseStatus === "suspended" ? "active" : "suspended";
    await ref.update({
      licenseStatus: nextStatus,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return { licenseStatus: nextStatus };
  }

  if (action === "edit") {
    const updatePayload = {
      packageType: packageType === "track_rtk" ? "track_rtk" : "track",
      rtkChipId: rtkChipId ? String(rtkChipId).trim().toUpperCase() : null,
      adminNote: String(adminNote || "").trim(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (simPhone !== undefined) {
      const cleanPhone = normalizeLtPhone(simPhone);
      updatePayload.simPhone = cleanPhone || null;
    }
    if (simOperator) {
      updatePayload.simOperator = simOperator;
    }
    if (licenseValidUntil !== undefined) {
      updatePayload.licenseValidUntil = licenseValidUntil || null;
      if (licenseValidUntil && cur.licenseStatus === "pending_delivery") {
        updatePayload.deliveryConfirmed = true;
        updatePayload.licenseStatus = "active";
        updatePayload.activatedAt = cur.activatedAt || todayStr;
      }
    }
    await ref.update(updatePayload);
    return { updated: true };
  }

  throw new Error("Nežinomas veiksmas: " + action);
}

async function registerJurgisGpsTracker(db, admin, body) {
  const {
    userId,
    targetUserId,
    assignedByAdmin = false,
    ownerEmail = "",
    ownerName = "",
    ownerPhone = "",
    packageType = "track",
    rtkChipId = null,
    adminNote = "",
    name,
    model,
    category,
    imei,
    engineHours,
    simPhone,
    simOperator = "jurgisagro_1nce",
    wiringMode = "2wire",
  } = body || {};

  const ownerUid = assignedByAdmin && targetUserId ? targetUserId : userId;
  if (!ownerUid || !imei || !name) {
    throw new Error("Nurodykite ūkininką, traktoriaus pavadinimą ir trekerio IMEI kodą.");
  }

  if (assignedByAdmin) {
    await verifyIsAdmin(db, userId);
  }

  const cleanImei = String(imei).trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const cleanPhone = normalizeLtPhone(simPhone);
  const cleanRtkId = rtkChipId ? String(rtkChipId).trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : null;
  const docId = `jurgisgps_${cleanImei}`;
  const isComb = category === "combine";
  const todayStr = formatVilniusYMD(Date.now());

  const payload = {
    id: docId,
    userId: ownerUid,
    ownerEmail: String(ownerEmail || "").trim(),
    ownerName: String(ownerName || "").trim(),
    ownerPhone: String(ownerPhone || "").trim(),
    type: "jurgis_tractor",
    brand: "jurgis_gps",
    packageType: packageType === "track_rtk" ? "track_rtk" : "track",
    rtkChipId: cleanRtkId,
    imei: cleanImei,
    assignedByAdmin: !!assignedByAdmin,
    deliveryConfirmed: assignedByAdmin ? false : true,
    licenseStatus: assignedByAdmin ? "pending_delivery" : "active",
    shippedAt: todayStr,
    activatedAt: assignedByAdmin ? null : todayStr,
    licenseValidUntil: assignedByAdmin ? null : addDaysYMD(todayStr, 365),
    adminNote: String(adminNote || "").trim(),
    wiringMode,
    simPhone: cleanPhone || null,
    simOperator,
    name: String(name).trim(),
    model: String(model || (isComb ? "Javų kombainas" : "Traktorius")).trim(),
    category: isComb ? "Combine" : "Tractor",
    icon: isComb ? "🌾" : "🚜",
    telemetry: {
      isConnected: true,
      vin: `IMEI-${cleanImei}`,
      engineHours: Number(engineHours || 0),
      distanceKm: 0,
      speedKmh: 0,
      rpm: 0,
      batteryVolts: 12.6,
      fuelLevelPct: 75,
      isWorking: false,
      location: null,
      lastPingAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  await db.collection("user_smart_devices").doc(docId).set(payload, { merge: true });

  const cmds = buildTeltonikaSmsCommands({ simOperator, wiringMode });
  return {
    ...payload,
    ...cmds,
    simPhoneFormatted: cleanPhone ? `+${cleanPhone}` : "",
  };
}

async function confirmJurgisGpsDelivery(db, admin, userId, docId) {
  if (!userId || !docId) throw new Error("Trūksta duomenų.");
  const ref = db.collection("user_smart_devices").doc(docId);
  const doc = await ref.get();
  if (!doc.exists || doc.data().userId !== userId) {
    throw new Error("Trekeris nerastas arba nepriklauso šiai paskyrai.");
  }

  const cur = doc.data();
  const todayStr = formatVilniusYMD(Date.now());
  const validUntil = cur.licenseValidUntil || addDaysYMD(todayStr, 365);

  await ref.update({
    deliveryConfirmed: true,
    licenseStatus: "active",
    activatedAt: cur.activatedAt || todayStr,
    licenseValidUntil: validUntil,
    confirmedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { confirmed: true, activatedAt: todayStr, licenseValidUntil: validUntil };
}

async function deleteJurgisGpsTracker(db, userId, docId) {
  const ref = db.collection("user_smart_devices").doc(docId);
  const doc = await ref.get();
  if (doc.exists && doc.data().userId === userId) {
    await ref.delete();
  }
  return { deleted: true };
}

async function handleJurgisGpsWebhook(db, admin, req) {
  const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
  const query = req.query || {};

  const rawPackets = Array.isArray(body) ? body : [body];
  let updatedCount = 0;

  for (const pkt of rawPackets) {
    const imei = String(pkt.imei || pkt.ident || pkt.device_id || query.id || query.imei || "")
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "");

    if (!imei) continue;

    const docId = `jurgisgps_${imei}`;
    const devRef = db.collection("user_smart_devices").doc(docId);
    const devDoc = await devRef.get();
    if (!devDoc.exists) continue;

    const prev = devDoc.data();
    const prevTel = prev.telemetry || {};
    const prevLoc = prevTel.location || null;

    let rawLat = Number(pkt.lat ?? pkt["position.latitude"] ?? pkt.position?.latitude ?? query.lat);
    let rawLng = Number(pkt.lng ?? pkt.lon ?? pkt["position.longitude"] ?? pkt.position?.longitude ?? query.lon);
    const hasFreshGps = Number.isFinite(rawLat) && Number.isFinite(rawLng) && !(rawLat === 0 && rawLng === 0);

    const lat = hasFreshGps ? rawLat : (prevLoc?.lat ?? null);
    const lng = hasFreshGps ? rawLng : (prevLoc?.lng ?? null);

    const speedKmh = hasFreshGps
      ? Number(pkt.speedKmh ?? pkt["position.speed"] ?? pkt.position?.speed ?? query.speed ?? 0)
      : 0;
    const heading = hasFreshGps
      ? Number(pkt.heading ?? pkt["position.direction"] ?? pkt.position?.direction ?? query.bearing ?? (prevLoc?.heading || 0))
      : (prevLoc?.heading || 0);

    const rawExtVolts = pkt.voltageV ?? pkt["external.powersource.voltage"];
    const hasExtVolts = rawExtVolts !== undefined && rawExtVolts !== null;
    const voltageV = hasExtVolts ? Number(rawExtVolts) : Number(prevTel.batteryVolts || 12.6);

    const din1Off = pkt["din.1"] === false || pkt["din.1"] === 0 || pkt["din"] === 0;
    const din1On = pkt["din.1"] === true || pkt["din.1"] === 1 || pkt["din"] === 1;
    const powerCut = hasExtVolts && voltageV >= 0 && voltageV < 6.0;
    const is2WireMode = prev.wiringMode === "2wire";

    let ignition = !!prevTel.isWorking;
    if (powerCut || din1Off) {
      ignition = false;
    } else if (din1On || pkt.ignition === true || pkt["engine.ignition.status"] === true || speedKmh > 0.5) {
      ignition = true;
    } else if (is2WireMode && hasExtVolts && voltageV >= 12.8) {
      ignition = true;
    } else if (is2WireMode && hasExtVolts && voltageV <= 12.55) {
      ignition = false;
    } else if (pkt.ignition === false || pkt["engine.ignition.status"] === false) {
      ignition = false;
    }

    const prevTrail = prevLoc?.trail || [];
    const lastPt = prevTrail[prevTrail.length - 1];

    const stepMeters = (hasFreshGps && lastPt) ? calcStepMeters(lastPt[0], lastPt[1], lat, lng) : 0;
    const moved = hasFreshGps && (!lastPt || stepMeters >= 3.0);
    const nowMs = Date.now();
    const prevMs = prev.lastIgnitionTimestampMs || nowMs;
    const elapsedMs = Math.max(0, nowMs - prevMs);

    const stepHours = ignition && elapsedMs > 0 && elapsedMs < 30 * 60 * 1000 ? elapsedMs / 3600000 : 0;
    const stepDistKm = moved && stepMeters < 5000 ? stepMeters / 1000 : 0;

    const newHours = parseFloat((Number(prevTel.engineHours || 0) + stepHours).toFixed(3));
    const newDistKm = parseFloat((Number(prevTel.distanceKm || 0) + stepDistKm).toFixed(2));

    const newTrail = (moved && lat && lng) ? [...prevTrail.slice(-34), [lat, lng]] : prevTrail;
    if (newTrail.length === 0 && lat && lng) newTrail.push([lat, lng]);

    const updatedLocation = (lat && lng)
      ? {
          lat,
          lng,
          heading: Math.round(heading),
          timestamp: new Date(nowMs).toISOString(),
          trail: newTrail,
        }
      : prevLoc;

    await devRef.set(
      {
        lastIgnitionTimestampMs: nowMs,
        telemetry: {
          ...prevTel,
          isConnected: true,
          isWorking: ignition,
          speedKmh: parseFloat(speedKmh.toFixed(1)),
          rpm: ignition ? (speedKmh > 2 ? 1750 : 850) : 0,
          batteryVolts: parseFloat(voltageV.toFixed(1)),
          engineHours: newHours,
          distanceKm: newDistKm,
          location: updatedLocation,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (moved && lat && lng) {
      await appendTrackPointToStorage(admin, imei, { nowMs, lat, lng, speedKmh, stepDistKm, stepHours });
    }

    updatedCount++;
  }

  return { success: true, updatedCount };
}

async function getUserJurgisGpsMachines(db, userId) {
  if (!userId) return [];
  const snap = await db
    .collection("user_smart_devices")
    .where("userId", "==", userId)
    .where("type", "==", "jurgis_tractor")
    .get();

  const list = [];
  snap.forEach((doc) => {
    const d = doc.data();
    const tel = d.telemetry || {};
    list.push({
      id: d.id,
      imei: d.imei,
      isJurgisGps: true,
      packageType: d.packageType === "track_rtk" ? "track_rtk" : "track",
      rtkChipId: d.rtkChipId || null,
      licenseStatus: d.licenseStatus || (d.deliveryConfirmed === false ? "pending_delivery" : "active"),
      licenseValidUntil: d.licenseValidUntil || null,
      assignedByAdmin: !!d.assignedByAdmin,
      deliveryConfirmed: d.deliveryConfirmed !== false,
      wiringMode: d.wiringMode || "2wire",
      name: d.name || "Traktorius",
      vin: `IMEI: ${d.imei}`,
      make: "JurgisAgro GPS",
      model: d.model || "Traktorius",
      category: d.category || "Tractor",
      isConnected: true,
      isWorking: !!tel.isWorking,
      engineHours: Number(tel.engineHours || 0).toFixed(1),
      distanceKm: Number(tel.distanceKm || 0).toFixed(1),
      speedKmh: Number(tel.speedKmh || 0),
      rpm: Number(tel.rpm || 0),
      batteryVolts: Number(tel.batteryVolts || 12.6),
      location: tel.location || null,
    });
  });
  return list;
}

async function getJurgisGpsTrackHistory(admin, imei, monthStr = null, dateStr = null) {
  if (!imei) throw new Error("Trūksta IMEI kodo.");
  const cleanImei = String(imei).trim().replace(/[^a-zA-Z0-9_-]/g, "");

  const todayStr = formatVilniusYMD(Date.now());
  const targetDate = dateStr || todayStr;
  const targetMonth = monthStr || targetDate.slice(0, 7);

  let monthData = { imei: cleanImei, month: targetMonth, daysSummary: {}, points: [] };

  try {
    const bucket = admin.storage().bucket();
    const filePath = `tractor_tracks/${cleanImei}/${targetMonth}.json`;
    const file = bucket.file(filePath);

    const [exists] = await file.exists();
    if (exists) {
      const [content] = await file.download();
      const parsed = JSON.parse(content.toString("utf-8"));
      if (parsed) monthData = parsed;
    }
  } catch (storageErr) {
    console.warn("Storage nuskaitymo įspėjimas:", storageErr.message);
  }

  const allPoints = Array.isArray(monthData.points) ? monthData.points : [];
  let filteredPoints = allPoints;

  if (dateStr) {
    filteredPoints = allPoints.filter((pt) => {
      if (!Array.isArray(pt) || !pt[0]) return false;
      return formatVilniusYMD(pt[0] * 1000) === dateStr;
    });
  }

  const daysSummary = monthData.daysSummary || {};

  if (filteredPoints.length === 0) {
    try {
      const devDoc = await admin.firestore().collection("user_smart_devices").doc(`jurgisgps_${cleanImei}`).get();
      if (devDoc.exists) {
        const d = devDoc.data();
        const tel = d.telemetry || {};
        const loc = tel.location || null;
        const trail = Array.isArray(loc?.trail) ? loc.trail : [];
        const lastPingDate = loc?.timestamp ? formatVilniusYMD(loc.timestamp) : todayStr;

        if (trail.length > 0 && (!dateStr || dateStr === lastPingDate || dateStr === todayStr)) {
          const baseSec = loc?.timestamp
            ? Math.floor(new Date(loc.timestamp).getTime() / 1000)
            : Math.floor(Date.now() / 1000);
          const startSec = baseSec - trail.length * 15;

          filteredPoints = trail.map((coords, idx) => [
            startSec + idx * 15,
            Number(coords[0]),
            Number(coords[1]),
            idx === trail.length - 1 ? Number(tel.speedKmh || 0) : 12.0,
          ]);

          if (!daysSummary[targetDate]) {
            daysSummary[targetDate] = {
              distanceKm: Number(tel.distanceKm || 0),
              engineHours: Number(tel.engineHours || 0),
              pointsCount: filteredPoints.length,
            };
          }
        }
      }
    } catch (fsErr) {
      console.warn("Firestore fallback įspėjimas:", fsErr.message);
    }
  }

  return {
    imei: cleanImei,
    month: targetMonth,
    selectedDate: targetDate,
    availableDays: Object.keys(daysSummary).sort().reverse(),
    daysSummary,
    points: filteredPoints,
  };
}

module.exports = {
  getAdminGpsUsersList,
  getAdminAllGpsDevices,
  updateAdminGpsLicense,
  registerJurgisGpsTracker,
  confirmJurgisGpsDelivery,
  deleteJurgisGpsTracker,
  handleJurgisGpsWebhook,
  getUserJurgisGpsMachines,
  getJurgisGpsTrackHistory,
};