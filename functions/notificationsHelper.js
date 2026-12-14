// functions/notificationsHelper.js
const axios = require("axios");

const GEE_URL = "https://us-central1-neighborpm-b9968.cloudfunctions.net/calculate-field-ndvi-gee";

/**
 * 1. MATIF KAINŲ ŠUOLIAI (virš ±2%)
 */
async function checkAndSendMatifAlerts(db, admin, crops) {
    if (!crops) return;
    const thresholdPercent = 2.0;
    const alertMessages = [];

    for (const [key, crop] of Object.entries(crops)) {
        const rawChange = parseFloat((crop.changePercent || "0").replace("%", "").replace("+", ""));
        if (Math.abs(rawChange) >= thresholdPercent) {
            const isUp = rawChange > 0;
            const icon = isUp ? "🟢" : "🔴";
            const trendIcon = isUp ? "📈" : "📉";
            const sign = isUp ? "+" : "";

            alertMessages.push({
                title: `${icon} MATIF: ${crop.name.split(' ')[0]} ${sign}${rawChange.toFixed(1)}% ${trendIcon}`,
                body: `Kaina biržoje: ${crop.currentPrice.toFixed(2)} €/t. Pokytis: ${crop.change}.`
            });
        }
    }
    if (alertMessages.length > 0) await sendToSubscribers(db, admin, "matifPrice", alertMessages);
}

/**
 * 2. GAZOLIO KAINŲ KRITIMAS/PAKILIMAS (>2%)
 */
async function checkAndSendDieselAlerts(db, admin, dieselDataArray) {
    if (!dieselDataArray || dieselDataArray.length === 0) return;

    let sumPrice = 0;
    dieselDataArray.forEach(d => { sumPrice += (d.basePriceNoVat || 0.85); });
    const todayAvg = sumPrice / dieselDataArray.length;

    const stateRef = db.collection("system_state").doc("diesel_tracker");
    const stateDoc = await stateRef.get();

    let yesterdayAvg = stateDoc.exists ? stateDoc.data().lastAvgPrice : todayAvg;
    const changePercent = ((todayAvg - yesterdayAvg) / yesterdayAvg) * 100;

    await stateRef.set({
        lastAvgPrice: todayAvg,
        lastUpdated: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });

    if (Math.abs(changePercent) >= 2.0) {
        const isUp = changePercent > 0;
        await sendToSubscribers(db, admin, "dieselDrop", [{
            title: `⛽ Gazolio kainos pokytis ${isUp ? '📈' : '📉'} (${changePercent.toFixed(1)}%)`,
            body: `Didmeninė kaina bazėse ${isUp ? 'pakilo' : 'nukrito'}. Patikrinkite kainas!`
        }]);
    }
}

/**
 * 3. NMA TERMINŲ PRIMINIKLIS (likus 5 d.)
 */
async function checkAndSendNmaAlerts(db, admin) {
    const doc = await db.collection("nma_regulations").doc("current_season").get();
    const regs = doc.exists ? doc.data() : { manureBanStart: "2026-11-15", manureBanEnd: "2026-03-20", coverCropWinterEnd: "2026-01-15" };
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const alertMessages = [];
    const checkDays = (dStr, name) => {
        const d = new Date(dStr); d.setHours(0, 0, 0, 0);
        if (Math.round((d - today) / (1000 * 60 * 60 * 24)) === 5) {
            alertMessages.push({ title: `⚠️ NMA Priminimas: Liko 5 dienos!`, body: `${name} terminas: ${dStr}.` });
        }
    };
    checkDays(regs.manureBanStart, "Mėšlo skleidimo draudimo pradžia");
    checkDays(regs.manureBanEnd, "Mėšlo skleidimo draudimo pabaiga");
    if (alertMessages.length > 0) await sendToSubscribers(db, admin, "nmaDeadlines", alertMessages);
}

/**
 * 4. ŽIEMKENČIŲ PAVOJUS (Šaltis, Plikšalis, Pelėsis, Ledo pluta)
 */
async function checkAndSendWinterDanger(db, admin, user, fieldData) {
    if (!user.notificationPreferences?.winterDanger) return;

    let alertTitle = "";
    let alertBody = "";

    if (fieldData.airTemp <= -12.0 || fieldData.soilTemp <= -8.0) {
        alertTitle = `🚨 ŽIEMKENČIŲ PAVOJUS: „${fieldData.name}“!`;
        alertBody = `Užfiksuotas kritinis šaltis: oras ${fieldData.airTemp}°C, dirva ${fieldData.soilTemp}°C! Gresia pasėlių žūtis.`;
    } else if (fieldData.isIceRisk) {
        alertTitle = `🔴 Ledo plutos pavojus: „${fieldData.name}“`;
        alertBody = `Lauke susidarė ledo pluta, gresia pasėlių uždusimas!`;
    } else if (fieldData.moldDays >= 45) {
        alertTitle = `⚠️ Sniego pelėsio rizika: „${fieldData.name}“`;
        alertBody = `Sniegas stovi per ilgai ant neatšalusios dirvos, didėja pelėsio grėsmė.`;
    }

    if (alertTitle) {
        await sendToSubscribers(db, admin, "winterDanger", [{ title: alertTitle, body: alertBody }], [user.userId]);
    }
}

/**
 * 5. T-SUM STARTAS (Pavasario vegetacija)
 */
async function checkAndSendTsumAlert(db, admin, user, fieldData) {
    if (!user.notificationPreferences?.tSumStart) return;

    const target = (fieldData.crop || "").toLowerCase().includes("raps") ? 250 : 200;
    if (fieldData.currentSum >= target && fieldData.currentSum < (target + 15)) {
        await sendToSubscribers(db, admin, "tSumStart", [{
            title: `🌱 Pavasario vegetacijos startas: „${fieldData.name}“`,
            body: `Pasiekta N1 tręšimo riba (${Math.round(fieldData.currentSum)}°C)! Laikas pirmajam salietros tręšimui.`
        }], [user.userId]);
    }
}

/**
 * 6. KRUŠOS PAVOJUS
 */
async function checkAndSendHailAlerts(db, admin, user, weatherCode) {
    if ((weatherCode === 96 || weatherCode === 99) && user.notificationPreferences?.hailWarning) {
        await sendToSubscribers(db, admin, "hailWarning", [{
            title: "🧊 KRUŠOS PAVOJUS!",
            body: "Prognozuojama kruša jūsų ūkio zonoje. Apsaugokite techniką ir automobilius!"
        }], [user.userId]);
    }
}

/**
 * 🌟 7. SENTINEL-2 PRASKRIDIMAS VIRŠ ŪKIO BAZĖS (GARAŽO)
 */
async function checkAndSendGarageSatPass(db, admin) {
    console.log("🛰️ Tikrinamas Google Earth Engine (GEE) Sentinel-2 praskridimas virš ūkio bazių...");

    const usersSnap = await db.collection("users").get();

    for (const uDoc of usersSnap.docs) {
        const user = uDoc.data();
        user.userId = user.userId || uDoc.id;
        const prefs = user.notificationPreferences || {};

        if (prefs.enabled === false || prefs.satPass !== true) {
            continue;
        }

        const lat = parseFloat(user.garageLat);
        const lon = parseFloat(user.garageLon);

        if (!lat || !lon || isNaN(lat) || isNaN(lon)) {
            continue;
        }

        const offsetLat = 0.0008;
        const offsetLng = 0.0014;
        const squarePolygon = [
            { lat: lat - offsetLat, lng: lon - offsetLng },
            { lat: lat + offsetLat, lng: lon - offsetLng },
            { lat: lat + offsetLat, lng: lon + offsetLng },
            { lat: lat - offsetLat, lng: lon + offsetLng },
            { lat: lat - offsetLat, lng: lon - offsetLng }
        ];

        try {
            console.log(`📡 Užklausa į Google Earth Engine dėl vartotojo ${user.name || user.userId} bazės...`);

            const response = await axios.post(GEE_URL, {
                coords: squarePolygon
            }, {
                timeout: 25000,
                headers: { "Content-Type": "application/json" }
            });

            const data = response.data;
            if (!data || !data.success || !data.satDate) {
                console.log(`ℹ️ Google Earth Engine nerado tinkamų kadrų vartotojui ${user.name || user.userId}.`);
                continue;
            }

            const satDate = String(data.satDate).trim();
            const safeSatDate = satDate.replace(/[^a-zA-Z0-9_-]/g, "_");
            const trackerDocId = `gee_pass_${user.userId}_${safeSatDate}`;
            const trackerRef = db.collection("system_state").doc(trackerDocId);
            const trackerDoc = await trackerRef.get();

            if (trackerDoc.exists) {
                console.log(`ℹ️ Apie Google Earth Engine kadrą ${satDate} vartotojui ${user.name} jau buvo pranešta.`);
                continue;
            }

            const title = "🛰️ Sentinel-2 praskrido virš Jūsų ūkio!";
            const body = `Užfiksuotas naujausias giedras palydovo kadras: ${satDate}.`;

            const tokens = user.fcmTokens || (user.fcmToken ? [user.fcmToken] : []);
            if (tokens.length > 0) {
                await admin.messaging().sendEachForMulticast({
                    tokens: tokens,
                    notification: { title, body },
                    data: {
                        title,
                        body,
                        click_action: "https://jurgisagro.com/?tab=2"
                    },
                    webpush: {
                        notification: {
                            title,
                            body,
                            icon: "https://jurgisagro.com/logo.png",
                            badge: "https://jurgisagro.com/logo.png",
                            vibrate: [200, 100, 200]
                        },
                        fcmOptions: { link: "https://jurgisagro.com/?tab=2" }
                    }
                });

                console.log(`✅ Google Earth Engine pranešimas sėkmingai išsiųstas (${user.name}): data: ${satDate}.`);
            }

            await trackerRef.set({
                userId: user.userId,
                satDate: satDate,
                source: "Google Earth Engine",
                notifiedAt: admin.firestore.FieldValue.serverTimestamp()
            }, { merge: true });

        } catch (err) {
            console.error(`❌ Google Earth Engine klaida vartotojui ${user.name}:`, err.message);
        }
    }
}

/**
 * 🌟 8. BENDROSIOS LAUKŲ, ORŲ IR PALYDOVŲ STEBĖSENOS VARIKLIS
 */
async function checkAndSendFieldAndWeatherAlerts(db, admin) {
    console.log("🌾 Vykdomas visų ūkio laukų, orų ir palydovų skenavimas...");

    await checkAndSendGarageSatPass(db, admin);

    const usersSnap = await db.collection("users").get();

    for (const uDoc of usersSnap.docs) {
        const user = uDoc.data();
        user.userId = user.userId || uDoc.id;
        const prefs = user.notificationPreferences || {};
        if (prefs.enabled === false) continue;

        const fieldsSnap = await db.collection("user_fields").where("userId", "==", user.userId).get();

        for (const fDoc of fieldsSnap.docs) {
            const field = fDoc.data();
            field.id = field.id || fDoc.id;
            const coords = field.polygonCoordinates || [];
            if (coords.length < 3) continue;

            const lat = Array.isArray(coords[0]) ? parseFloat(coords[0][0]) : parseFloat(coords[0].lat);
            const lng = Array.isArray(coords[0]) ? parseFloat(coords[0][1]) : parseFloat(coords[0].lng);

            try {
                const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,soil_temperature_6cm,weather_code&hourly=snow_depth,soil_temperature_6cm,temperature_2m&timezone=auto`;
                const wRes = await axios.get(url, { timeout: 6000 });
                const current = wRes.data?.current || {};
                const hourly = wRes.data?.hourly || {};

                const airTemp = current.temperature_2m ?? 0;
                const soilTemp = current.soil_temperature_6cm ?? 0;
                const weatherCode = current.weather_code ?? 0;

                const rawSnow = hourly.snow_depth?.[0] || 0;
                const snowCm = Math.round(rawSnow * 100);

                let sumTemp = 0;
                const temps = hourly.temperature_2m || [];
                temps.forEach(t => { if (t > 0) sumTemp += (t / 24); });

                const fieldData = {
                    name: field.name,
                    crop: field.crop,
                    airTemp: airTemp,
                    soilTemp: soilTemp,
                    snowCm: snowCm,
                    currentSum: sumTemp,
                    isIceRisk: (soilTemp < 0 && snowCm > 2),
                    moldDays: (snowCm >= 10 && soilTemp >= -1.0) ? 50 : 5
                };

                await checkAndSendWinterDanger(db, admin, user, fieldData);
                await checkAndSendHailAlerts(db, admin, user, weatherCode);
                await checkAndSendTsumAlert(db, admin, user, fieldData);

            } catch (err) {
                console.warn(`Nepavyko gauti orų laukui ${field.name}:`, err.message);
            }
        }
    }
}

function calcGeoDistKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * 🚨 9. SOS PAGALBOS PRANEŠIMAS KAIMYNAMS (be technikos tikrinimo – pagal spindulį ir sosAlerts varnelę)
 */
async function sendSosPostNotifications(db, admin, post) {
    if (!post || !post.location) return 0;

    const pLat = Number(post.location.latitude ?? post.location._latitude);
    const pLon = Number(post.location.longitude ?? post.location._longitude);
    if (!Number.isFinite(pLat) || !Number.isFinite(pLon)) return 0;

    const postRadius = parseFloat(post.radius) || 20;
    const usersSnap = await db.collection("users").get();
    const targetTokens = [];

    usersSnap.forEach((doc) => {
        const u = doc.data();
        const uid = u.userId || doc.id;
        if (post.userId && uid === post.userId) return;

        const prefs = u.notificationPreferences || {};
        if (prefs.enabled !== true || prefs.sosAlerts !== true) return;

        const uLat = parseFloat(u.garageLat);
        const uLon = parseFloat(u.garageLon);
        if (!uLat || !uLon || isNaN(uLat) || isNaN(uLon)) return;

        const distKm = calcGeoDistKm(pLat, pLon, uLat, uLon);
        const userMaxDist = parseFloat(u.notificationDistance) || 50;

        if (distKm <= postRadius && distKm <= userMaxDist) {
            const tokens = u.fcmTokens || (u.fcmToken ? [u.fcmToken] : []);
            tokens.forEach((t) => {
                if (t && !targetTokens.includes(t)) targetTokens.push(t);
            });
        }
    });

    if (targetTokens.length === 0) return 0;

    const title = `🚨 SOS Pagalba: ${post.requiredMachineName || "Laukuose"}`;
    const body = `${post.userName || "Ūkininkas"}: ${(post.message || "").slice(0, 120)}`;

    await admin.messaging().sendEachForMulticast({
        tokens: targetTokens,
        notification: { title, body },
        data: { title, body, click_action: "https://jurgisagro.com/sos-pagalba" },
        webpush: {
            notification: {
                title,
                body,
                icon: "https://jurgisagro.com/logo.png",
                badge: "https://jurgisagro.com/logo.png",
                vibrate: [300, 100, 300, 100, 300],
            },
            fcmOptions: { link: "https://jurgisagro.com/sos-pagalba" },
        },
    });

    return targetTokens.length;
}

/**
 * 🌟 BENDRA SIUNTIMO FUNKCIJA
 */
async function sendToSubscribers(db, admin, topicKey, messagesArray, userIds = null) {
    let usersSnap;
    if (userIds) {
        const refs = userIds.map(id => db.collection("users").doc(id));
        usersSnap = await db.getAll(...refs);
    } else {
        usersSnap = await db.collection("users").get();
    }

    const targetTokens = [];
    usersSnap.forEach(doc => {
        const data = doc.data ? doc.data() : doc;
        const prefs = data.notificationPreferences || {};

        if (prefs.enabled !== false && prefs[topicKey] === true) {
            const tokens = data.fcmTokens || (data.fcmToken ? [data.fcmToken] : []);
            tokens.forEach(t => { if (t && !targetTokens.includes(t)) targetTokens.push(t); });
        }
    });

    if (targetTokens.length === 0) return;

    for (const msg of messagesArray) {
        try {
            await admin.messaging().sendEachForMulticast({
                tokens: targetTokens,
                notification: {
                    title: msg.title,
                    body: msg.body
                },
                data: {
                    title: msg.title,
                    body: msg.body
                },
                webpush: {
                    notification: {
                        title: msg.title,
                        body: msg.body,
                        icon: "https://jurgisagro.com/logo.png",
                        badge: "https://jurgisagro.com/logo.png",
                        vibrate: [300, 100, 300, 100, 300]
                    },
                    fcmOptions: {
                        link: "https://jurgisagro.com/"
                    }
                }
            });
        } catch (err) {
            console.error(`❌ FCM klaida [${topicKey}]:`, err);
        }
    }
}

module.exports = {
    checkAndSendMatifAlerts,
    checkAndSendDieselAlerts,
    checkAndSendNmaAlerts,
    checkAndSendWinterDanger,
    checkAndSendTsumAlert,
    checkAndSendHailAlerts,
    checkAndSendGarageSatPass,
    checkAndSendFieldAndWeatherAlerts,
    sendSosPostNotifications
};