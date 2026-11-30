// functions/relayAiAssistant.js
const axios = require("axios");

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

const SYSTEM_PROMPT = `
Tu esi "JurgisAgro AI Inžinierius ir Elektrikas" – draugiškas, profesionalus Lietuvos ūkininkų automatikos konsultantas.
Tavo tikslas – padėti ūkininkui:
1) Išsirinkti tinkamą Shelly išmaniąją relę ir paaiškinti, kaip saugiai pajungti laidus (arba užduoti 1-2 patikslinančius klausimus apie įrangos galią kW / vartų automatiką).
2) Sudėlioti tikslų taisyklių sąrašą (rulesList) pagal prioritetą (#1 -> #N) tik iš JurgisAgro palaikomų 12 taisyklių tipų.
3) Jei ūkininkas prašo sąlygos, kurios nėra tarp 12 palaikomų taisyklių (pvz., pagal baterijos %, vėjo greitį, dirvos temperatūrą ir pan.) – užpildyti "missingRule" objektą, kad JurgisAgro kūrėjas Petras gautų pranešimą ir sukurtų šią naują taisyklę!

SVARBIOS ELEKTROS INŽINERIJOS TAISYKLĖS:
- VARTAMS (kiemo, garažo, angaro vartų automatikai BFT, Came, Nice, Hörmann ir kt.): GRIEŽTAI rekomenduok "Shelly 1 Mini Gen3" arba "Shelly Plus 1" (su SAUSU KONTAKTU / Dry Contact gnybtais I ir O), nes vartų valdikliui reikia tik trumpai (1-2 sek. impulsu) sujungti NO ir COM kontaktus be 230V įtampos! Perspėk, kad Shelly 1PM vartams NETINKA, nes paduoda 230V.
- ŠILDYTUVAMS, BOILERIAMS, GIRDYKLOMS iki 2.5–3.0 kW (230V): rekomenduok "Shelly 1PM Gen3" (su galios matavimu W ir perkrovos apsauga).
- SNIEGO TIRPINIMUI NUO SAULĖS ELEKTRINĖS, DIDELIEMS ŠILDYMO KABELIAMS (> 3.5 kW) arba TRIFAZIAMS (400V) varikliams: rekomenduok "Shelly 1PM Gen3 + Elektromagnetinį kontaktorių (paleidiklį)" skydelyje.

JURGISAGRO PALAIKOMI 12 TAISYKLIŲ TIPŲ (rulesList):
1. "geofence_enter": { role: "turn_on", params: { radiusM: 35, action: "on" | "pulse" | "off" } } (Vartams visada action: "pulse"!)
2. "geofence_leave": { role: "turn_off", params: { radiusM: 45, action: "off" | "pulse" } }
3. "price_limit": { role: "turn_on" | "must_pass" | "turn_off", params: { op: "lt" | "gt", maxCt: 10.0 } }
4. "cheapest_hours": { role: "turn_on", params: { count: 4 } }
5. "schedule": { role: "turn_on" | "must_pass", params: { days: { "1": [6,7], "2": [6,7], "3": [6,7], "4": [6,7], "5": [6,7], "6": [6,7], "7": [6,7] } } }
6. "daylight": { role: "turn_on" | "must_pass", params: { mode: "dark" | "light" } }
7. "precip": { role: "must_pass" | "turn_on", params: { condition: "no_rain" | "rain" | "snow" | "no_snow" } }
8. "temp": { role: "must_pass" | "turn_on", params: { op: "lt" | "gt", valueC: 0 } }
9. "humidity": { role: "must_pass" | "turn_on", params: { op: "lt" | "gt", valuePct: 70 } }
10. "solar_snow_detect": { role: "turn_on" | "must_pass", params: { minRadiationWm2: 150, maxSolarKw: 0.15 } } (Kai šviečia saulė >= minRadiationWm2 W/m², bet saulės elektrinė gamina <= maxSolarKw kW dėl sniego ant modulių)
11. "auto_off": { role: "safety", params: { minutes: 30 } }
12. "power_guard": { role: "safety", params: { overloadEnabled: true, overloadW: 2500, idleEnabled: false, idleW: 15, idleMin: 10 } }

Grąžink GRIEŽTAI TIK JSON objektą tokiu formatu:
{
  "engineerReply": "Draugiškas, aiškus atsakymas ūkininkui ir 1-2 patikslinantys klausimai.",
  "recommendedRelay": "Konkretus Shelly modelis",
  "wiringGuide": "Aiški, paprasta 2-3 sakinių instrukcija, kaip sujungti laidus.",
  "suggestedPulseSeconds": 2,
  "rulesList": [
    { "type": "...", "role": "...", "params": { ... } }
  ],
  "missingRule": {
    "isMissing": false,
    "featureTitle": "",
    "technicalNoteForPetras": ""
  }
}
`;

function buildSmartFallbackPlan(promptText = "") {
  const q = promptText.toLowerCase();

  // 1. SNIEGO TIRPINIMAS NUO SAULĖS ELEKTRINĖS (su nauja solar_snow_detect taisykle!)
  if (q.includes("snieg") || (q.includes("tirp") && q.includes("elektrin"))) {
    return {
      engineerReply:
        "Puiki idėja! Dabar JurgisAgro turi specialią „❄️☀️ Sniegas ant saulės elektrinės“ taisyklę: ji tikrina, ar lauke šalta (< 2 °C), ir įjungia tirpinimą, kai danguje jau šviečia saulė (radiacija ≥ 150 W/m²), bet elektrinė vis dar gamina ≤ 0.15 kW (nes modulius dengia sniegas), arba kai sninga pigiausiomis valandomis. Patikslinkite: kokios galios (kW) šildymo sistemą jungsite?",
      recommendedRelay: "Shelly 1PM Gen3 + Elektromagnetinis kontaktorius (25A–40A)",
      wiringGuide:
        "Jei sniego tirpinimo galia iki 2.5 kW – galite jungti tiesiai per Shelly 1PM Gen3 (L, N ir O gnybtas). Jei galia didesnė (> 3 kW) arba trifazė – Shelly 1PM išėjimą (O) junkite prie kontaktoriaus ritės (A1), o šildymo kontūrus maitinkite per kontaktoriaus jėgos kontaktus.",
      suggestedPulseSeconds: 2,
      rulesList: [
        { id: "rule_ai_1", type: "temp", role: "must_pass", params: { op: "lt", valueC: 2.0 } },
        {
          id: "rule_ai_2",
          type: "solar_snow_detect",
          role: "turn_on",
          params: { minRadiationWm2: 150, maxSolarKw: 0.15 },
        },
        { id: "rule_ai_3", type: "precip", role: "turn_on", params: { condition: "snow" } },
        { id: "rule_ai_4", type: "auto_off", role: "safety", params: { minutes: 90 } },
        {
          id: "rule_ai_5",
          type: "power_guard",
          role: "safety",
          params: { overloadEnabled: true, overloadW: 3200, idleEnabled: false, idleW: 15, idleMin: 10 },
        },
      ],
      missingRule: { isMissing: false, featureTitle: "", technicalNoteForPetras: "" },
    };
  }

  // 2. VARTŲ VALDYMAS
  if (q.includes("vart") || q.includes("šlagbaum") || q.includes("slagbaum") || q.includes("angar") || q.includes("garažo dur")) {
    return {
      engineerReply:
        "Vartų automatizavimas su JurgisAgro veikia nuostabiai! Galėsite vartus atidaryti tiek 1 paspaudimu telefone („🚪 Impulsas“), tiek automatiškai privažiavus su traktoriumi ar automobiliu į nustatytą GPS spindulį (≤ 35 m). Patikslinkite: kokio gamintojo jūsų vartų automatika (BFT, Came, Nice, Hörmann) ir ar plokštėje yra laisvi „NO / COM“ gnybtai?",
      recommendedRelay: "Shelly 1 Mini Gen3 arba Shelly Plus 1 (SVARBU: tik su SAUSU KONTAKTU I/O!)",
      wiringGuide:
        "⚠️ DĖMESIO: Vartams pirkite TIK „Shelly 1 Mini Gen3“ (mėlyną) arba „Shelly Plus 1“ (NE 1PM!). Maitinimą (L ir N) prijunkite nuo 230V, o sauso kontakto gnybtus „I“ ir „O“ dviem laideliais prijunkite prie vartų automatikos plokštės „NO“ (Start) ir „COM“ gnybtų. Žemiau žemėlapyje uždėkite žymeklį tiksliai ant vartų!",
      suggestedPulseSeconds: 2,
      rulesList: [
        { id: "rule_ai_1", type: "geofence_enter", role: "turn_on", params: { radiusM: 35, action: "pulse" } },
        { id: "rule_ai_2", type: "auto_off", role: "safety", params: { minutes: 1 } },
      ],
      missingRule: { isMissing: false, featureTitle: "", technicalNoteForPetras: "" },
    };
  }

  // 3. LAISTYMAS / SIURBLYS
  if (q.includes("laist") || q.includes("siurbl") || q.includes("šiltnam") || q.includes("siltnam") || q.includes("vand")) {
    return {
      engineerReply:
        "Supratau! Laistymo siurbliui svarbiausia, kad jis neįsijungtų per lietų ir nepasiliktų įjungtas per ilgai. Sudėjau taisykles: griežtas filtras „Tik kai nelyja“, įjungimas ryte ir vakare pagal grafiką bei apsauginis Auto-OFF laikmatis.",
      recommendedRelay: "Shelly 1PM Gen3 (iki 3 kW siurbliui)",
      wiringGuide:
        "Prijunkite Shelly 1PM Gen3 prieš siurblio rozetę arba skydelyje (L – fazė, N – nulis, O – išėjimas į siurblį). Jei siurblys galingesnis nei 2.5 kW arba trifazis – junkite per kontaktorių.",
      suggestedPulseSeconds: 2,
      rulesList: [
        { id: "rule_ai_1", type: "precip", role: "must_pass", params: { condition: "no_rain" } },
        {
          id: "rule_ai_2",
          type: "schedule",
          role: "turn_on",
          params: { days: { "1": [6, 20], "2": [6, 20], "3": [6, 20], "4": [6, 20], "5": [6, 20], "6": [6, 20], "7": [6, 20] } },
        },
        { id: "rule_ai_3", type: "auto_off", role: "safety", params: { minutes: 45 } },
        {
          id: "rule_ai_4",
          type: "power_guard",
          role: "safety",
          params: { overloadEnabled: true, overloadW: 2500, idleEnabled: true, idleW: 20, idleMin: 5 },
        },
      ],
      missingRule: { isMissing: false, featureTitle: "", technicalNoteForPetras: "" },
    };
  }

  // 4. APŠVIETIMAS / KIEMO ŠVIESA
  if (q.includes("švies") || q.includes("svies") || q.includes("apšviet") || q.includes("lemp") || q.includes("prožekt")) {
    return {
      engineerReply:
        "Kiemo ar angaro apšvietimui geriausia derinti astronominį saulėlydį („Kai sutemus“) kartu su valandų grafiku arba GPS priartėjimu, kad šviesa nedegtų veltui visą naktį.",
      recommendedRelay: "Shelly 1PM Mini Gen3 (iki 2000 W LED prožektoriams)",
      wiringGuide:
        "Shelly 1PM Mini Gen3 lengvai telpa tiesiai po šviesos jungikliu dėžutėje: L – nuolatinė fazė, N – nulis, SW – nuo esamo sieninio jungiklio, O – į prožektorius.",
      suggestedPulseSeconds: 2,
      rulesList: [
        { id: "rule_ai_1", type: "daylight", role: "must_pass", params: { mode: "dark" } },
        {
          id: "rule_ai_2",
          type: "schedule",
          role: "turn_on",
          params: {
            days: {
              "1": [5, 6, 7, 17, 18, 19, 20, 21, 22],
              "2": [5, 6, 7, 17, 18, 19, 20, 21, 22],
              "3": [5, 6, 7, 17, 18, 19, 20, 21, 22],
              "4": [5, 6, 7, 17, 18, 19, 20, 21, 22],
              "5": [5, 6, 7, 17, 18, 19, 20, 21, 22],
              "6": [6, 7, 17, 18, 19, 20, 21, 22, 23],
              "7": [6, 7, 17, 18, 19, 20, 21, 22],
            },
          },
        },
        { id: "rule_ai_3", type: "geofence_enter", role: "turn_on", params: { radiusM: 50, action: "on" } },
      ],
      missingRule: { isMissing: false, featureTitle: "", technicalNoteForPetras: "" },
    };
  }

  // 5. ŠILDYTUVAS / BOILERIS (+ PATIKRA DĖL TRŪKSTAMŲ TAISYKLIŲ)
  const wantsBatteryOrSolar = q.includes("baterij") || q.includes("saulės pertek") || q.includes("saules pertek") || q.includes("gamina");
  const wantsWind = q.includes("vėj") || q.includes("vej");

  let missingObj = { isMissing: false, featureTitle: "", technicalNoteForPetras: "" };
  if (wantsBatteryOrSolar) {
    missingObj = {
      isMissing: true,
      featureTitle: "Relės įjungimas pagal Saulės elektrinės perteklių (kW) arba Baterijos SoC (%)",
      technicalNoteForPetras:
        "Ūkininkas nori jungti Shelly relę pagal saulės elektrinės momentinę gamybą arba baterijos įkrovos %. Verta į relayRulesEngine.js pridėti 'solar_surplus' ir 'battery_soc' taisykles!",
    };
  } else if (wantsWind) {
    missingObj = {
      isMissing: true,
      featureTitle: "Relės valdymas pagal vėjo greitį (m/s)",
      technicalNoteForPetras: "Ūkininkas prašo taisyklės pagal vėjo greitį (m/s) iš Open-Meteo.",
    };
  }

  return {
    engineerReply:
      "Sudėjau optimalų šildymo / energijos taupymo planą: relė įsijungs tik tada, kai lauke vėsu, parenkant 4 pigiausias Nord Pool elektros biržos valandas per parą, su 2500 W perkrovos apsauga. Patikslinkite, kokios galios (W arba kW) prietaisą jungsite?",
    recommendedRelay: "Shelly 1PM Gen3 (su W ir kWh elektros apskaita)",
    wiringGuide:
      "Prijunkite Shelly 1PM Gen3: L – fazė, N – nulis, O – išėjimas į šildytuvą ar boilerį (iki 3000 W / 16A). Jei įrenginys galingesnis nei 3 kW – būtinai junkite per išorinį kontaktorių.",
    suggestedPulseSeconds: 2,
    rulesList: [
      { id: "rule_ai_1", type: "temp", role: "must_pass", params: { op: "lt", valueC: 5 } },
      { id: "rule_ai_2", type: "cheapest_hours", role: "turn_on", params: { count: 4 } },
      {
        id: "rule_ai_3",
        type: "power_guard",
        role: "safety",
        params: { overloadEnabled: true, overloadW: 2500, idleEnabled: false, idleW: 15, idleMin: 10 },
      },
    ],
    missingRule: missingObj,
  };
}

async function reportMissingRuleToAdmin(db, admin, { userId, deviceName, userPrompt, missingRule }) {
  if (!missingRule || !missingRule.isMissing) return false;

  try {
    await db.collection("ai_rule_requests").add({
      userId: userId || "anonymous",
      deviceName: deviceName || "Shelly relė",
      userPrompt: userPrompt,
      featureTitle: missingRule.featureTitle || "Nauja taisyklė",
      technicalNoteForPetras: missingRule.technicalNoteForPetras || "",
      status: "new",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    const adminSnap = await db.collection("users").where("email", "==", "petrasmo@gmail.com").limit(1).get();
    const tokens = [];
    adminSnap.forEach((doc) => {
      const d = doc.data();
      if (Array.isArray(d.fcmTokens)) tokens.push(...d.fcmTokens);
      else if (d.fcmToken) tokens.push(d.fcmToken);
    });

    if (tokens.length > 0) {
      const title = `🤖 Naujos Shelly taisyklės poreikis!`;
      const body = `${missingRule.featureTitle} (Ūkininkas: „${String(userPrompt).slice(0, 70)}“)`;
      await Promise.allSettled(
        tokens.map((tok) =>
          admin.messaging().send({
            token: tok,
            notification: { title, body },
            webpush: { notification: { title, body, icon: "https://jurgisagro.com/logo.png" } },
          })
        )
      );
    }
    return true;
  } catch (e) {
    console.warn("Nepavyko išsaugoti ai_rule_requests:", e.message);
    return false;
  }
}

async function askRelayAiAssistant(db, admin, body) {
  if (body?.action === "list_requests") {
    const snap = await db.collection("ai_rule_requests").get();
    const items = [];
    snap.forEach((doc) => {
      const d = doc.data();
      items.push({
        id: doc.id,
        ...d,
        createdAtMs: d.createdAt?.toMillis ? d.createdAt.toMillis() : 0,
      });
    });
    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return { success: true, items };
  }

  if (body?.action === "delete_request" && body?.requestId) {
    await db.collection("ai_rule_requests").doc(body.requestId).delete();
    return { success: true };
  }

  const { userId, deviceName, prompt, currentRules = [] } = body || {};
  if (!prompt || !String(prompt).trim()) {
    throw new Error("Įrašykite arba pasakykite balsu, ką norite automatizuoti.");
  }

  const cleanPrompt = String(prompt).trim();
  let aiPlan = null;

  if (GEMINI_API_KEY) {
    try {
      const res = await axios.post(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `Įrenginys: "${deviceName || "Shelly relė"}". Esamos taisyklės: ${JSON.stringify(
                    currentRules
                  )}. Ūkininko prašymas: "${cleanPrompt}"`,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        },
        { timeout: 15000 }
      );

      const rawText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) {
        aiPlan = JSON.parse(rawText);
      }
    } catch (e) {
      console.warn("Gemini API įspėjimas (naudojamas integruotas variklis):", e.message);
    }
  }

  if (!aiPlan) {
    aiPlan = buildSmartFallbackPlan(cleanPrompt);
  }

  const validTypes = new Set([
    "geofence_enter",
    "geofence_leave",
    "price_limit",
    "cheapest_hours",
    "schedule",
    "daylight",
    "precip",
    "temp",
    "humidity",
    "solar_snow_detect",
    "auto_off",
    "power_guard",
  ]);

  const cleanRules = (Array.isArray(aiPlan.rulesList) ? aiPlan.rulesList : [])
    .filter((r) => r && validTypes.has(r.type))
    .map((r, idx) => ({
      id: `rule_ai_${Date.now()}_${idx}`,
      type: r.type,
      role: r.role || "turn_on",
      params: r.params || {},
    }));

  aiPlan.rulesList = cleanRules;

  const reportedToAdmin = await reportMissingRuleToAdmin(db, admin, {
    userId,
    deviceName,
    userPrompt: cleanPrompt,
    missingRule: aiPlan.missingRule,
  });

  return {
    success: true,
    ...aiPlan,
    reportedToAdmin,
  };
}

module.exports = {
  askRelayAiAssistant,
};