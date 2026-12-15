// functions/notificationsHelper.js
const axios = require("axios");

const GEE_URL = "https://us-central1-neighborpm-b9968.cloudfunctions.net/calculate-field-ndvi-gee";

function isWinterCrop(cropName) {
    const c = (cropName || "").toLowerCase().trim();
    if (!c) return false;
    if (c.includes("vasarin")) return false;
    return (
        c.includes("žiemin") ||
        c.includes("ziemin") ||
        c.includes("rugiai") ||
        c.includes("kvietrug") ||
        c === "rapsai" ||
        c === "rapsas"
    );
}

function getTodayVilniusStr() {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Vilnius",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(new Date());
    const obj = {};
    parts.forEach(p => { obj[p.type] = p.value; });
    return `${obj.year}-${obj.month}-${obj.day}`;
}

/**
 * Tikra 60 dienų Open-Meteo analizė (ta pati logika kaip ir portalo radare)
 */
async function analyzeFieldWeather60d(lat, lng, weatherCache) {
    const key = `${lat.toFixed(2)}_${lng.toFixed(2)}`;
    if (weatherCache[key]) return weatherCache[key];

    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,soil_temperature_0cm,soil_temperature_6cm,snow_depth,weather_code&hourly=temperature_2m,rain,snow_depth,soil_temperature_0cm,soil_temperature_6cm&past_days=60&forecast_days=1&timezone=Europe%2FVilnius`;
    const wRes = await axios.get(url, { timeout: 10000 });
    const data = wRes.data || {};
    const current = data.current || {};
    const hourly = data.hourly || {};

    const currentTimeStr = current.time || "";
    const times = hourly.time || [];
    const temps = hourly.temperature_2m || [];
    const rains = hourly.rain || [];
    const snows = hourly.snow_depth || [];
    const soil0s = hourly.soil_temperature_0cm || [];
    const soil6s = hourly.soil_temperature_6cm || [];

    const dailyMap = new Map();
    let latestValidSnowM = null;

    for (let i = 0; i < times.length; i++) {
        const t = times[i];
        if (currentTimeStr && t > currentTimeStr) break;

        const dayKey = t.slice(0, 10);
        if (!dailyMap.has(dayKey)) {
            dailyMap.set(dayKey, {
                date: dayKey,
                snowSumCm: 0,
                snowCount: 0,
                maxSnowCm: 0,
                soil6Sum: 0,
                soil6Count: 0,
                soil0Sum: 0,
                soil0Count: 0,
                airSum: 0,
                airCount: 0,
                maxAirTemp: -999,
                minAirTemp: 999,
                rainSum: 0
            });
        }

        const d = dailyMap.get(dayKey);

        const snowM = snows[i];
        if (typeof snowM === "number" && !Number.isNaN(snowM)) {
            const sCm = Math.max(0, snowM * 100);
            d.snowSumCm += sCm;
            d.snowCount++;
            if (sCm > d.maxSnowCm) d.maxSnowCm = sCm;
            latestValidSnowM = snowM;
        }

        const s6 = soil6s[i];
        if (typeof s6 === "number" && !Number.isNaN(s6)) {
            d.soil6Sum += s6;
            d.soil6Count++;
        }

        const s0 = soil0s[i];
        if (typeof s0 === "number" && !Number.isNaN(s0)) {
            d.soil0Sum += s0;
            d.soil0Count++;
        }

        const air = temps[i];
        if (typeof air === "number" && !Number.isNaN(air)) {
            d.airSum += air;
            d.airCount++;
            if (air > d.maxAirTemp) d.maxAirTemp = air;
            if (air < d.minAirTemp) d.minAirTemp = air;
        }

        const r = rains[i];
        if (typeof r === "number" && !Number.isNaN(r)) {
            d.rainSum += Math.max(0, r);
        }
    }

    const days = Array.from(dailyMap.values());
    const last14Days = days.slice(-14);

    // 1. Sniego pelėsio dienos per paskutines 60 d.
    const hasRecentSnow = last14Days.some(d => d.snowCount > 0 && (d.snowSumCm / d.snowCount) >= 2);
    let moldDays = 0;
    if (hasRecentSnow) {
        for (const d of days) {
            const avgSnowCm = d.snowCount > 0 ? d.snowSumCm / d.snowCount : 0;
            const avgSoil6 = d.soil6Count > 0 ? d.soil6Sum / d.soil6Count : 2.0;
            if (avgSnowCm >= 10 && avgSoil6 >= -1.5 && avgSoil6 <= 3.0) {
                moldDays++;
            }
        }
    }

    // 2. Ledo plutos ciklas per paskutines 14 d.
    let thawOnSnowDetected = false;
    let iceCrustDays = 0;
    let warmDryDaysAfterFreeze = 0;

    for (const d of last14Days) {
        if (d.airCount === 0) continue;
        const avgSnowCm = d.snowCount > 0 ? d.snowSumCm / d.snowCount : 0;
        const avgSoil0 = d.soil0Count > 0 ? d.soil0Sum / d.soil0Count : 1.0;

        const isThawOrRainOnSnow =
            (d.maxSnowCm >= 3 && (d.maxAirTemp >= 1.0 || d.rainSum >= 1.0)) ||
            (d.rainSum >= 5.0 && avgSoil0 <= -0.5);

        const isHardFreeze = d.minAirTemp <= -3.0 && (avgSnowCm >= 1 || avgSoil0 <= -0.5);
        const isStillFrozen = d.maxAirTemp < 3.0 && (avgSnowCm >= 1 || avgSoil0 <= 0);
        const isFullMelt = d.maxAirTemp >= 4.0 && avgSnowCm < 1 && avgSoil0 > 1.0;

        if (isThawOrRainOnSnow) {
            thawOnSnowDetected = true;
            warmDryDaysAfterFreeze = 0;
        }

        if (thawOnSnowDetected && isHardFreeze) {
            iceCrustDays++;
            warmDryDaysAfterFreeze = 0;
        } else if (iceCrustDays > 0 && isStillFrozen) {
            iceCrustDays++;
            warmDryDaysAfterFreeze = 0;
        } else if (iceCrustDays > 0 && isFullMelt) {
            warmDryDaysAfterFreeze++;
            if (warmDryDaysAfterFreeze >= 2) {
                thawOnSnowDetected = false;
                iceCrustDays = 0;
                warmDryDaysAfterFreeze = 0;
            }
        }
    }

    // 3. Apytikslė pavasario T-Sum (nuo sausio 1 d., jei esame sausį–gegužę)
    const todayStr = getTodayVilniusStr();
    const curYear = todayStr.slice(0, 4);
    const curMonth = parseInt(todayStr.slice(5, 7), 10);
    let tSum = 0;
    if (curMonth >= 1 && curMonth <= 5) {
        for (const d of days) {
            if (d.date.startsWith(curYear) && d.airCount > 0) {
                const avgTemp = d.airSum / d.airCount;
                if (avgTemp > 0) tSum += avgTemp;
            }
        }
    }

    const currentSnowM = typeof current.snow_depth === "number" ? current.snow_depth : (latestValidSnowM || 0);

    const result = {
        airTemp: typeof current.temperature_2m === "number" ? parseFloat(current.temperature_2m.toFixed(1)) : 0,
        soilTemp: typeof current.soil_temperature_6cm === "number" ? parseFloat(current.soil_temperature_6cm.toFixed(1)) : 0,
        snowCm: Math.max(0, Math.round(currentSnowM * 100)),
        weatherCode: current.weather_code ?? 0,
        moldDays,
        iceCrustDays,
        isIceRisk: iceCrustDays >= 5,
        currentSum: tSum
    };

    weatherCache[key] = result;
    return result;
}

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
 * 4. ŽIEMKENČIŲ PAVOJUS (1 bendras apibendrintas pranešimas vartotojui per parą!)
 */
async function checkAndSendWinterDanger(db, admin, user, riskyFields) {
    if (!user.notificationPreferences?.winterDanger) return;
    if (!Array.isArray(riskyFields) || riskyFields.length === 0) return;

    const todayStr = getTodayVilniusStr();
    const lockRef = db.collection("system_state").doc(`winter_alert_${user.userId}_${todayStr}`);
    const lockDoc = await lockRef.get();
    if (lockDoc.exists) return; // Šiandien vartotojui jau pranešta – nespaminam 12:00 ir 18:00

    const frostFields = riskyFields.filter(f => f.soilTemp <= -8.0 || (f.airTemp <= -12.0 && f.snowCm < 3));
    const iceFields = riskyFields.filter(f => f.isIceRisk);
    const moldFields = riskyFields.filter(f => f.moldDays >= 45);

    let alertTitle = "";
    let alertBody = "";

    if (frostFields.length > 0) {
        const worst = frostFields.sort((a, b) => a.soilTemp - b.soilTemp)[0];
        alertTitle = frostFields.length === 1
            ? `🚨 Žiemkenčių šalčio pavojus: „${worst.name}“`
            : `🚨 Žiemkenčių šalčio pavojus (${frostFields.length} laukuose)`;
        alertBody = `Oras ${worst.airTemp}°C, dirva (6 cm) ${worst.soilTemp}°C, sniegas ${worst.snowCm} cm. Patikrinkite įšalo radarą!`;
    } else if (iceFields.length > 0) {
        const worst = iceFields.sort((a, b) => b.iceCrustDays - a.iceCrustDays)[0];
        alertTitle = iceFields.length === 1
            ? `🔴 Ledo plutos pavojus: „${worst.name}“`
            : `🔴 Ledo plutos pavojus (${iceFields.length} laukuose)`;
        alertBody = `Užfiksuota ${worst.iceCrustDays} d. ledo pluta po atlydžio ir užšalimo (pvz. „${worst.name}“). Gresia pasėlių uždusimas!`;
    } else if (moldFields.length > 0) {
        const worst = moldFields.sort((a, b) => b.moldDays - a.moldDays)[0];
        alertTitle = moldFields.length === 1
            ? `⚠️ Sniego pelėsio rizika: „${worst.name}“`
            : `⚠️ Sniego pelėsio rizika (${moldFields.length} laukuose)`;
        alertBody = `Po storu sniegu ant neatšalusios dirvos pasiekta ${worst.moldDays} d. riba (pvz. „${worst.name}“). Patikrinkite pasėlių radarą.`;
    }

    if (alertTitle) {
        await sendToSubscribers(db, admin, "winterDanger", [{ title: alertTitle, body: alertBody }], [user.userId]);
        await lockRef.set({
            userId: user.userId,
            date: todayStr,
            title: alertTitle,
            sentAt: admin.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    }
}

/**
 * 5. T-SUM STARTAS (1 bendras pranešimas vartotojui)
 */
async function checkAndSendTsumAlert(db, admin, user, readyFields) {
    if (!user.notificationPreferences?.tSumStart) return;
    if (!Array.isArray(readyFields) || readyFields.length === 0) return;

    const todayStr = getTodayVilniusStr();
    const lockRef = db.collection("system_state").doc(`tsum_alert_${user.userId}_${todayStr}`);
    const lockDoc = await lockRef.get();
    if (lockDoc.exists) return;

    const first = readyFields[0];
    const title = readyFields.length === 1
        ? `🌱 Pavasario vegetacijos startas: „${first.name}“`
        : `🌱 Pavasario vegetacijos startas (${readyFields.length} laukuose)`;
    const body = `Pasiekta N1 tręšimo riba (~${Math.round(first.currentSum)}°C)! Laikas planuoti pirmąjį tręšimą.`;

    await sendToSubscribers(db, admin, "tSumStart", [{ title, body }], [user.userId]);
    await lockRef.set({
        userId: user.userId,
        date: todayStr,
        sentAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
}

/**
 * 6. KRUŠOS PAVOJUS (1 bendras pranešimas vartotojui)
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
 * 🌟 8. BENDROSIOS LAUKŲ, ORŲ IR PALYDOVŲ STEBĖSENOS VARIKLIS (SUJUNGTAS BE SPAMO)
 */
async function checkAndSendFieldAndWeatherAlerts(db, admin) {
    console.log("🌾 Vykdomas visų ūkio laukų, orų ir palydovų skenavimas...");

    await checkAndSendGarageSatPass(db, admin);

    const usersSnap = await db.collection("users").get();
    const weatherCache = {}; // Bendras ~1 km koordinačių kešas

    for (const uDoc of usersSnap.docs) {
        const user = uDoc.data();
        user.userId = user.userId || uDoc.id;
        const prefs = user.notificationPreferences || {};
        if (prefs.enabled === false) continue;

        const wantsAnyFieldAlert = !!(prefs.winterDanger || prefs.hailWarning || prefs.tSumStart);
        if (!wantsAnyFieldAlert) continue;

        const fieldsSnap = await db.collection("user_fields").where("userId", "==", user.userId).get();

        const winterRiskyFields = [];
        const tsumReadyFields = [];
        let hailDetectedCode = 0;

        for (const fDoc of fieldsSnap.docs) {
            const field = fDoc.data();
            field.id = field.id || fDoc.id;
            const coords = field.polygonCoordinates || [];
            if (coords.length < 3) continue;

            const lat = Array.isArray(coords[0]) ? parseFloat(coords[0][0]) : parseFloat(coords[0].lat);
            const lng = Array.isArray(coords[0]) ? parseFloat(coords[0][1]) : parseFloat(coords[0].lng);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

            try {
                const w = await analyzeFieldWeather60d(lat, lng, weatherCache);

                if (w.weatherCode === 96 || w.weatherCode === 99) {
                    hailDetectedCode = w.weatherCode;
                }

                // Žiemkenčių rizikas tikriname TIK žiemkenčiams
                if (isWinterCrop(field.crop)) {
                    const hasFrost = w.soilTemp <= -8.0 || (w.airTemp <= -12.0 && w.snowCm < 3);
                    const hasIce = w.isIceRisk;
                    const hasMold = w.moldDays >= 45;

                    if (hasFrost || hasIce || hasMold) {
                        winterRiskyFields.push({
                            name: field.name,
                            crop: field.crop,
                            ...w
                        });
                    }

                    const targetTsum = (field.crop || "").toLowerCase().includes("raps") ? 250 : 200;
                    if (w.currentSum >= targetTsum && w.currentSum < (targetTsum + 15)) {
                        tsumReadyFields.push({
                            name: field.name,
                            crop: field.crop,
                            currentSum: w.currentSum
                        });
                    }
                }
            } catch (err) {
                console.warn(`Nepavyko gauti orų laukui ${field.name}:`, err.message);
            }
        }

        // Siunčiame ne daugiau kaip po 1 bendrą pranešimą vartotojui kiekvienoje kategorijoje!
        if (winterRiskyFields.length > 0) {
            await checkAndSendWinterDanger(db, admin, user, winterRiskyFields);
        }
        if (hailDetectedCode) {
            await checkAndSendHailAlerts(db, admin, user, hailDetectedCode);
        }
        if (tsumReadyFields.length > 0) {
            await checkAndSendTsumAlert(db, admin, user, tsumReadyFields);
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