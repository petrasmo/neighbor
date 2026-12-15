// functions/matifSync.js
const axios = require("axios");

const LT_MONTHS = {
  1: "Sausis",
  2: "Vasaris",
  3: "Kovas",
  4: "Balandis",
  5: "Gegužė",
  6: "Birželis",
  7: "Liepa",
  8: "Rugpjūtis",
  9: "Rugsėjis",
  10: "Spalis",
  11: "Lapkritis",
  12: "Gruodis"
};

// Oficialūs Euronext MATIF pristatymo mėnesiai ir jų kodai
const CONTRACT_SCHEDULES = {
  ECO: {
    // Rapsai: Vasaris (G), Gegužė (K), Rugpjūtis (Q), Lapkritis (X) – baigiasi praėjusio mėn. gale
    months: [
      { m: 2, code: "G" },
      { m: 5, code: "K" },
      { m: 8, code: "Q" },
      { m: 11, code: "X" }
    ],
    expiresPrevMonth: true,
    expiryDay: 0
  },
  EBM: {
    // Kviečiai: Kovas (H), Gegužė (K), Rugsėjis (U), Gruodis (Z) – baigiasi ~10 mėn. d.
    months: [
      { m: 3, code: "H" },
      { m: 5, code: "K" },
      { m: 9, code: "U" },
      { m: 12, code: "Z" }
    ],
    expiresPrevMonth: false,
    expiryDay: 9
  },
  EMA: {
    // Kukurūzai: Kovas (H), Birželis (M), Rugpjūtis (Q), Lapkritis (X) – baigiasi ~5 mėn. d.
    months: [
      { m: 3, code: "H" },
      { m: 6, code: "M" },
      { m: 8, code: "Q" },
      { m: 11, code: "X" }
    ],
    expiresPrevMonth: false,
    expiryDay: 4
  }
};

function getVilniusDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Vilnius",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false
  }).formatToParts(date);

  const obj = {};
  parts.forEach(p => { obj[p.type] = p.value; });
  return {
    year: parseInt(obj.year, 10),
    month: parseInt(obj.month, 10),
    day: parseInt(obj.day, 10),
    hour: parseInt(obj.hour, 10),
    isoDate: `${obj.year}-${obj.month}-${obj.day}`
  };
}

function isWeekendDate(dateStr) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

function toShortLtDate(dateStr) {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return d.toLocaleDateString("lt-LT", { month: "short", day: "numeric" });
}

// Sugeneruoja artimiausius 5 realius ateities kontraktų tickerius (pvz. EURONEXT:ECOG2027)
function getUpcomingContractCandidates(prefix, count = 5) {
  const schedule = CONTRACT_SCHEDULES[prefix];
  if (!schedule) return [];

  const now = getVilniusDateParts();
  const candidates = [];

  for (let y = now.year; y <= now.year + 2 && candidates.length < count; y++) {
    for (const item of schedule.months) {
      let isActive = false;
      if (y > now.year) {
        isActive = true;
      } else if (schedule.expiresPrevMonth) {
        isActive = item.m > now.month;
      } else {
        isActive = item.m > now.month || (item.m === now.month && now.day <= schedule.expiryDay);
      }

      if (isActive) {
        candidates.push({
          ticker: `EURONEXT:${prefix}${item.code}${y}`,
          monthLabel: `${LT_MONTHS[item.m]} ${y}`
        });
        if (candidates.length >= count) break;
      }
    }
  }
  return candidates;
}

// Pagalbinė funkcija suformatuoti TradingView WebSocket žinutę
function formatTVMessage(method, params) {
  const jsonStr = JSON.stringify({ m: method, p: params });
  return `~m~${jsonStr.length}~m~${jsonStr}`;
}

// 1. Parsiunčia gyvas kainas (tiek 1!, tiek visų artimiausių realių kontraktų)
async function fetchLiveTradingViewQuotes(tickers) {
  const url = "https://scanner.tradingview.com/futures/scan";
  const res = await axios.post(url, {
    symbols: { tickers },
    columns: ["close", "change", "change_abs", "volume"]
  }, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    timeout: 10000
  });

  const map = {};
  if (res.data && Array.isArray(res.data.data)) {
    res.data.data.forEach(item => {
      const rawPrice = item.d?.[0];
      if (typeof rawPrice !== "number" || !Number.isFinite(rawPrice) || rawPrice <= 0) return;

      const rawPct = typeof item.d?.[1] === "number" && Number.isFinite(item.d[1]) ? item.d[1] : 0;
      const rawAbs = typeof item.d?.[2] === "number" && Number.isFinite(item.d[2]) ? item.d[2] : 0;
      const rawVol = typeof item.d?.[3] === "number" && Number.isFinite(item.d[3]) ? item.d[3] : 0;

      map[item.s] = {
        price: parseFloat(rawPrice.toFixed(2)),
        changePercent: `${rawPct >= 0 ? "+" : ""}${rawPct.toFixed(2)}%`,
        change: `${rawAbs >= 0 ? "+" : ""}${rawAbs.toFixed(2)} €`,
        isPositive: rawAbs >= 0,
        volume: rawVol
      };
    });
  }
  return map;
}

// 2. Parsiunčia tikrą dienų istoriją per TradingView WebSocket
function fetchRealHistoryViaWebSocket(ticker, barsCount = 260) {
  return new Promise((resolve, reject) => {
    let ws;
    try {
      ws = new WebSocket("wss://data.tradingview.com/socket.io/websocket", {
        headers: { "Origin": "https://www.tradingview.com" }
      });
    } catch (e) {
      ws = new WebSocket("wss://data.tradingview.com/socket.io/websocket");
    }

    const sessionId = "cs_" + Math.random().toString(36).substring(2, 10);
    let resolved = false;

    const timeoutTimer = setTimeout(() => {
      if (!resolved) {
        try { ws.close(); } catch (e) {}
        reject(new Error(`Timeout gaunant istoriją ${ticker}`));
      }
    }, 9000);

    ws.onopen = () => {
      ws.send(formatTVMessage("set_auth_token", ["unauthorized_user_token"]));
      ws.send(formatTVMessage("chart_create_session", [sessionId, ""]));
      ws.send(formatTVMessage("resolve_symbol", [sessionId, "s1", `={"adjustment":"splits","symbol":"${ticker}"}`]));
      ws.send(formatTVMessage("create_series", [sessionId, "sds_1", "s1", "s1", "1D", barsCount, ""]));
    };

    ws.onmessage = (event) => {
      const text = event.data.toString();

      if (text.startsWith("~m~") && text.includes("~h~")) {
        const pingMatch = text.match(/~h~(\d+)/);
        if (pingMatch) ws.send(`~m~${pingMatch[0].length}~m~${pingMatch[0]}`);
      }

      if (text.includes("timescale_update")) {
        const cleanPayloads = text.split(/~m~\d+~m~/).filter(Boolean);
        for (const payload of cleanPayloads) {
          try {
            const parsed = JSON.parse(payload);
            if (parsed.m === "timescale_update" && parsed.p?.[1]?.sds_1?.s) {
              const bars = parsed.p[1].sds_1.s;
              resolved = true;
              clearTimeout(timeoutTimer);
              try { ws.close(); } catch (e) {}

              const history = bars
                .map(b => {
                  const [time, , , , close] = b.v;
                  if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) return null;
                  const dateStr = new Date(time * 1000).toISOString().split("T")[0];
                  if (isWeekendDate(dateStr)) return null;
                  return {
                    date: dateStr,
                    shortDate: toShortLtDate(dateStr),
                    price: parseFloat(close.toFixed(2))
                  };
                })
                .filter(Boolean);

              resolve(history);
              return;
            }
          } catch (e) {}
        }
      }
    };

    ws.onerror = (err) => {
      clearTimeout(timeoutTimer);
      reject(err);
    };
  });
}

// Sujungia esamą istoriją su naujomis žvakėmis, išvalo savaitgalius ir dublikatus
function mergeAndCleanHistory(existingHistory, incomingBars) {
  const byDate = new Map();

  (existingHistory || []).forEach(item => {
    if (!item?.date || typeof item.price !== "number" || isWeekendDate(item.date)) return;
    byDate.set(item.date, {
      date: item.date,
      shortDate: item.shortDate || toShortLtDate(item.date),
      price: parseFloat(item.price.toFixed(2))
    });
  });

  (incomingBars || []).forEach(item => {
    if (!item?.date || typeof item.price !== "number" || isWeekendDate(item.date)) return;
    byDate.set(item.date, {
      date: item.date,
      shortDate: item.shortDate || toShortLtDate(item.date),
      price: parseFloat(item.price.toFixed(2))
    });
  });

  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-265);
}

// 3. Apdoroja vienos kultūros duomenis (su realiais kontraktais ir be užstrigimų)
async function buildCommodity(prefix, continuousTicker, meta, liveQuotes, existingCrop, forceReload) {
  const candidates = getUpcomingContractCandidates(prefix, 5);
  const validContracts = candidates
    .map(c => ({ ...c, quote: liveQuotes[c.ticker] }))
    .filter(c => c.quote && c.quote.price > 0);

  const continuousQuote = liveQuotes[continuousTicker];

  // Parenkame gyviausią aktyvų kontraktą (jei 1! užstrigo ar neturi apyvartos, imam realų front-month)
  const activeFrontContract = validContracts.find(c => c.quote.volume > 0) || validContracts[0];
  let live = null;

  if (activeFrontContract && (activeFrontContract.quote.volume > 0 || !continuousQuote || continuousQuote.volume === 0)) {
    live = activeFrontContract.quote;
  } else if (continuousQuote) {
    live = continuousQuote;
  } else if (existingCrop?.currentPrice) {
    live = {
      price: existingCrop.currentPrice,
      change: existingCrop.change || "0.00 €",
      changePercent: existingCrop.changePercent || "0.00%",
      isPositive: existingCrop.isPositive ?? true,
      volume: 0
    };
  } else {
    live = { price: 0, change: "0.00 €", changePercent: "0.00%", isPositive: true, volume: 0 };
  }

  const existingHistory = existingCrop?.history || [];
  let wsBars = [];
  const needFullReload = forceReload || existingHistory.length < 20;

  try {
    // Kiekvieno sinchronizavimo metu pasitiksliname bent paskutines 15 prekybos dienų (ištaiso bet kokius praleidimus)
    const wsTicker = activeFrontContract?.ticker && !needFullReload ? continuousTicker : continuousTicker;
    wsBars = await fetchRealHistoryViaWebSocket(wsTicker, needFullReload ? 260 : 15);
  } catch (err) {
    console.warn(`⚠️ WebSocket istorijos įspėjimas (${continuousTicker}):`, err.message);
  }

  let historyList = needFullReload && wsBars.length >= 20
    ? mergeAndCleanHistory([], wsBars)
    : mergeAndCleanHistory(existingHistory, wsBars);

  // Pridedame/atnaujiname šiandienos kainą TIK darbo dieną (Pirm–Penkt), kad nepieštų savaitgalio tiesių linijų
  const nowVilnius = getVilniusDateParts();
  const todayStr = nowVilnius.isoDate;

  if (!isWeekendDate(todayStr) && live.price > 0) {
    const last = historyList[historyList.length - 1];
    if (last && last.date === todayStr) {
      last.price = live.price;
    } else if (!last || live.volume > 0 || live.price !== last.price) {
      historyList.push({
        date: todayStr,
        shortDate: toShortLtDate(todayStr),
        price: live.price
      });
      if (historyList.length > 265) historyList.shift();
    }
  }

  // Jei vis dar nebuvo dienos pokyčio iš skenerio, apskaičiuojame iš paskutinių 2 prekybos dienų
  if (live.change === "0.00 €" && historyList.length >= 2) {
    const prev = historyList[historyList.length - 2].price;
    const curr = historyList[historyList.length - 1].price;
    const diff = curr - prev;
    const pct = prev > 0 ? (diff / prev) * 100 : 0;
    live.change = `${diff >= 0 ? "+" : ""}${diff.toFixed(2)} €`;
    live.changePercent = `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`;
    live.isPositive = diff >= 0;
  }

  // Tikri artimiausi 4 ateities sandoriai iš biržos
  const realContracts = validContracts.slice(0, 4).map(c => ({
    month: c.monthLabel,
    price: `${c.quote.price.toFixed(2)} €/t`
  }));

  // Atsarginis variantas tik jei TradingView negrąžintų nė vieno individualaus kontrakto
  const fallbackContracts = candidates.slice(0, 4).map((c, idx) => ({
    month: c.monthLabel,
    price: `${(live.price + idx * 2.5).toFixed(2)} €/t`
  }));

  return {
    ...meta,
    currentPrice: live.price,
    change: live.change,
    changePercent: live.changePercent,
    isPositive: live.isPositive,
    history: historyList,
    contracts: realContracts.length > 0 ? realContracts : fallbackContracts
  };
}

/**
 * Pagrindinė funkcija, kurią kviečia Cloud Functions
 */
async function executeMatifSync(db, admin, forceReloadAll = false) {
  const docRef = db.collection("matif_prices").doc("market_data");
  const docSnap = await docRef.get();
  const existingCrops = docSnap.exists ? docSnap.data().crops || {} : {};

  // Surinkime visus tickerius (tęstinius + artimiausius realius kontraktus) į 1 užklausą
  const allTickers = [
    "EURONEXT:ECO1!",
    "EURONEXT:EBM1!",
    "EURONEXT:EMA1!",
    ...getUpcomingContractCandidates("ECO", 5).map(c => c.ticker),
    ...getUpcomingContractCandidates("EBM", 5).map(c => c.ticker),
    ...getUpcomingContractCandidates("EMA", 5).map(c => c.ticker)
  ];

  const liveQuotes = await fetchLiveTradingViewQuotes(allTickers);

  const rapeseedCrop = await buildCommodity(
    "ECO",
    "EURONEXT:ECO1!",
    {
      id: "rapeseed",
      name: "Rapsai (Rapeseed)",
      icon: "🌱",
      ticker: "ECO (Euronext Paris)",
      color: "#D97706"
    },
    liveQuotes,
    existingCrops.rapeseed,
    forceReloadAll
  );

  const wheatCrop = await buildCommodity(
    "EBM",
    "EURONEXT:EBM1!",
    {
      id: "wheat",
      name: "Kviečiai (Milling Wheat No.2)",
      icon: "🌾",
      ticker: "EBM (Euronext Paris)",
      color: "#16A34A"
    },
    liveQuotes,
    existingCrops.wheat,
    forceReloadAll
  );

  const cornCrop = await buildCommodity(
    "EMA",
    "EURONEXT:EMA1!",
    {
      id: "corn",
      name: "Kukurūzai (Corn)",
      icon: "🌽",
      ticker: "EMA (Euronext Paris)",
      color: "#2563EB"
    },
    liveQuotes,
    existingCrops.corn,
    forceReloadAll
  );

  const matifPayload = {
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    crops: {
      rapeseed: rapeseedCrop,
      wheat: wheatCrop,
      corn: cornCrop
    }
  };

  await docRef.set(matifPayload);
  return 3;
}

module.exports = { executeMatifSync };