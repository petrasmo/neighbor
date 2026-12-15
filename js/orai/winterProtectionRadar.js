// js/orai/winterProtectionRadar.js
import { db } from '../core/firebase.js';
import { openAuthModal } from '../core/auth.js';
import { switchTab } from '../core/ui.js';

let cachedFields = [];
let weatherCacheByCoords = {};

export async function renderWinterProtectionRadar(container, currentUser, userData) {
    if (!container) return;

    if (!currentUser) {
        container.innerHTML = `
            <div class="bg-tractorSurface border-2 border-amber-500/60 rounded-2xl p-8 text-center space-y-4 shadow-xl">
                <span class="text-4xl block">🔒</span>
                <h3 class="font-oswald text-xl md:text-2xl font-bold uppercase text-white tracking-wider">
                    Reikalingas Prisijungimas
                </h3>
                <p class="text-xs md:text-sm text-slate-300 max-w-md mx-auto">
                    Norėdami matyti savo ūkio laukų sniego pelėsio, ledo plutos ir žiemkenčių peržiemojimo radarą, prisijunkite prie paskyros.
                </p>
                <button type="button" id="btn-login-winter-prompt" class="px-6 py-2.5 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-bold rounded-xl text-xs uppercase tracking-wider transition shadow cursor-pointer">
                    Prisijungti prie ūkio
                </button>
            </div>
        `;
        document.getElementById('btn-login-winter-prompt')?.addEventListener('click', () => {
            openAuthModal('login');
        });
        return;
    }

    container.innerHTML = `
        <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-8 text-center space-y-3 shadow-xl">
            <div class="w-10 h-10 border-4 border-tractorBorder border-t-tractorPrimaryLight rounded-full animate-spin mx-auto"></div>
            <p class="text-sm text-slate-400 font-bold uppercase tracking-wider">Analizuojama paskutinių 60 d. sniego ir dirvos istorija iš Open-Meteo...</p>
        </div>
    `;

    try {
        const snap = await db.collection("user_fields").where("userId", "==", currentUser.uid).get();
        cachedFields = [];
        snap.forEach(doc => cachedFields.push(doc.data()));

        if (cachedFields.length === 0) {
            container.innerHTML = `
                <div class="bg-tractorSurface border-2 border-tractorBorder rounded-2xl p-8 text-center space-y-4 shadow-xl">
                    <span class="text-4xl block">🌾</span>
                    <h3 class="font-oswald text-xl md:text-2xl font-bold uppercase text-white tracking-wider">
                        Dar Neturite Įkeltų Laukų
                    </h3>
                    <p class="text-xs md:text-sm text-slate-300 max-w-md mx-auto">
                        Šis radaras seka žiemkenčių būklę kiekviename sklype atskirai. Pirmiausia nusibraižykite laukus skiltyje <strong>„Ūkis ir Laukai“</strong>.
                    </p>
                    <button type="button" id="btn-go-to-fields-winter" class="inline-flex items-center gap-2 px-6 py-2.5 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-bold rounded-xl text-xs uppercase tracking-wider transition shadow cursor-pointer">
                        <span>➕</span> <span>Pridėti laukus</span>
                    </button>
                </div>
            `;
            document.getElementById('btn-go-to-fields-winter')?.addEventListener('click', () => {
                switchTab(2);
            });
            return;
        }

        cachedFields.sort((a, b) => parseFloat(b.areaHa || 0) - parseFloat(a.areaHa || 0));

        renderRadarLayout(container);
        await calculateAndRenderFieldCards(userData);

    } catch (err) {
        console.error("Žiemkenčių radaro klaida:", err);
        container.innerHTML = `
            <div class="bg-tractorSurface border border-red-800 p-6 rounded-2xl text-center text-sm text-red-400">
                Nepavyko užkrauti radaro duomenų: ${err.message}
            </div>
        `;
    }
}

function renderRadarLayout(container) {
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    container.innerHTML = `
        <div class="space-y-4 w-full min-w-0">
            
            <div class="bg-tractorSurface border-2 border-indigo-500/60 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div class="space-y-1 flex-1 min-w-0">
                    <div class="inline-flex items-center gap-1.5 bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                        <span>❄️</span> Žiemkenčių apsaugos centras
                    </div>
                    <h3 class="font-oswald text-xl md:text-2xl font-bold uppercase tracking-wider text-white">
                        Sniego Pelėsio ir Ledo Plutos Rizikos Radaras
                    </h3>
                    <p class="text-xs md:text-sm text-slate-300 leading-relaxed max-w-2xl">
                        Tikra paskutinių 60 dienų analizė: stebėkite, ar laukuose nesusidarė kritinės sąlygos sniego pelėsiui (≥10 cm sniego ant neatšalusios dirvos >40–60 d.) arba ledo plutai po atlydžio ir staigaus užšalimo.
                    </p>
                </div>

                <div class="flex flex-row items-center gap-2.5 shrink-0">
                    <div class="bg-tractorBg border border-tractorBorder px-3.5 py-1.5 rounded-xl text-center">
                        <span class="text-[11px] text-slate-400 block uppercase font-bold">Data:</span>
                        <strong class="font-mono text-sm font-bold" style="color: var(--text-main);">${todayStr}</strong>
                    </div>
                    <div class="bg-tractorBg border border-tractorBorder px-3.5 py-1.5 rounded-xl text-center">
                        <span class="text-[11px] text-slate-400 block uppercase font-bold">Sekami laukai:</span>
                        <strong class="font-mono text-sm text-indigo-500 font-bold">${cachedFields.length} vnt.</strong>
                    </div>
                </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2.5 bg-tractorSurface border border-tractorBorder p-3 rounded-2xl text-xs">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-bold text-slate-400 uppercase tracking-wider text-xs">Rodyti:</span>
                    <button type="button" id="btn-filter-frost-all" class="px-3 py-1.5 rounded-lg font-bold text-xs bg-indigo-600 text-white shadow cursor-pointer transition">
                        Visi laukai (${cachedFields.length})
                    </button>
                    <button type="button" id="btn-filter-frost-winter" class="px-3 py-1.5 rounded-lg font-bold text-xs text-slate-400 hover:text-white bg-tractorBg border border-tractorBorder cursor-pointer transition">
                        🌾 Tik žiemkenčiai
                    </button>
                </div>
                <div class="text-xs text-slate-400 font-medium">
                    🟢 Saugu (0–34%) • 🟡 Stebėti (35–74%) • 🔴 Kritinė rizika (75–100%)
                </div>
            </div>

            <div id="frost-fields-grid" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                <div class="col-span-full py-8 text-center text-slate-500 text-sm">
                    Skaičiuojami paskutinių 60 dienų sniego ir dirvos duomenys...
                </div>
            </div>

        </div>
    `;

    document.getElementById('btn-filter-frost-all')?.addEventListener('click', () => {
        setFilterActive('btn-filter-frost-all');
        renderFieldCardsFiltered('all');
    });

    document.getElementById('btn-filter-frost-winter')?.addEventListener('click', () => {
        setFilterActive('btn-filter-frost-winter');
        renderFieldCardsFiltered('winter');
    });
}

function setFilterActive(activeId) {
    ['btn-filter-frost-all', 'btn-filter-frost-winter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            if (id === activeId) {
                el.className = "px-3 py-1.5 rounded-lg font-bold text-xs bg-indigo-600 text-white shadow cursor-pointer transition";
            } else {
                el.className = "px-3 py-1.5 rounded-lg font-bold text-xs text-slate-400 hover:text-white bg-tractorBg border border-tractorBorder cursor-pointer transition";
            }
        }
    });
}

async function calculateAndRenderFieldCards(userData) {
    const grid = document.getElementById('frost-fields-grid');
    if (!grid) return;

    for (const f of cachedFields) {
        const coords = getFieldCenterCoords(f, userData);
        f._frostData = await getOrFetchFrostData(coords.lat, coords.lng);
    }

    renderFieldCardsFiltered('all');
}

function renderFieldCardsFiltered(filter) {
    const grid = document.getElementById('frost-fields-grid');
    if (!grid) return;

    let fields = cachedFields;
    if (filter === 'winter') {
        fields = fields.filter(f => isWinterCrop(f.crop));
    }

    if (fields.length === 0) {
        grid.innerHTML = `<div class="col-span-full py-8 text-center text-slate-500 text-sm">Pagal pasirinktą filtrą laukų nerasta.</div>`;
        return;
    }

    grid.innerHTML = fields.map(f => {
        const isWinter = isWinterCrop(f.crop);
        const data = f._frostData || {
            soil6cm: 2.0,
            snowCm: 0,
            moldDays: 0,
            iceCrustDays: 0,
            isIceRisk: false,
            isIceWatch: false
        };

        // 1. Sniego pelėsio rizika: 0–100% pagal realias dienas (60 d. = 100%)
        const moldRiskPercent = Math.min(100, Math.round((data.moldDays / 60) * 100));

        // 2. Ledo plutos rizika pagal susidariusios plutos trukmę
        let iceRiskPercent = 0;
        if (data.iceCrustDays >= 5) {
            iceRiskPercent = Math.min(100, 65 + data.iceCrustDays * 3); // 80% – 100%
        } else if (data.iceCrustDays >= 1) {
            iceRiskPercent = Math.min(65, 35 + data.iceCrustDays * 7); // 42% – 63%
        }

        let finalRiskPercent = isWinter ? Math.max(moldRiskPercent, iceRiskPercent) : 0;

        let statusBadge = "";
        let gaugeColor = "#22C55E";

        if (!isWinter) {
            gaugeColor = "#94A3B8";
            finalRiskPercent = 0;
            statusBadge = `<span class="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-800/50 text-slate-600 dark:text-slate-400 border border-slate-300 dark:border-slate-700">⚪ Netaikoma (Vasarojus)</span>`;
        } else if (data.isIceRisk) {
            gaugeColor = "#EF4444";
            statusBadge = `<span class="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/40">🔴 Ledo plutos pavojus (${data.iceCrustDays} d.)</span>`;
        } else if (data.moldDays >= 45) {
            gaugeColor = "#EF4444";
            statusBadge = `<span class="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/40">🔴 Kritinis pelėsis (${data.moldDays} d.)</span>`;
        } else if (data.isIceWatch) {
            gaugeColor = "#F59E0B";
            statusBadge = `<span class="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/40">🟡 Ledo plutos rizika (${data.iceCrustDays} d.)</span>`;
        } else if (data.moldDays >= 21) {
            gaugeColor = "#F59E0B";
            statusBadge = `<span class="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/40">🟡 Stebėti: pelėsis (${data.moldDays} d.)</span>`;
        } else {
            gaugeColor = "#22C55E";
            statusBadge = `<span class="inline-block px-2.5 py-1 rounded-lg text-xs font-bold bg-green-500/20 text-green-700 dark:text-green-400 border border-green-500/40">🟢 Saugu (Sveika)</span>`;
        }

        const iceFooterHtml = data.isIceRisk
            ? `<strong class="text-red-500">Pavojus (${data.iceCrustDays} d.) ⚠️</strong>`
            : data.isIceWatch
                ? `<strong class="text-amber-500">Rizika (${data.iceCrustDays} d.) ⚠️</strong>`
                : `<strong class="text-green-600 dark:text-green-500">Nėra ✓</strong>`;

        const svgGauge = createCircularGaugeSvg(finalRiskPercent, gaugeColor, isWinter);

        return `
            <div class="bg-tractorSurface border border-tractorBorder hover:border-indigo-500/60 rounded-2xl p-3.5 shadow-md space-y-2 transition flex flex-col justify-between min-w-0">
                
                <div class="border-b border-tractorBorder/70 pb-2 flex items-start justify-between gap-2">
                    <div class="space-y-0.5 min-w-0">
                        <h4 class="font-bold text-lg leading-tight flex items-center gap-1.5" style="color: var(--text-main);">
                            <span>🌾</span> <span class="truncate">${f.name}</span>
                        </h4>
                        <span class="text-xs text-slate-400 block truncate">
                            Pasėlis: <strong class="text-slate-600 dark:text-slate-200">${f.crop || 'Nenurodyta'}</strong>
                        </span>
                    </div>
                    <span class="text-sm font-mono font-bold text-indigo-500 dark:text-indigo-400 bg-tractorBg px-2 py-0.5 rounded-lg border border-tractorBorder shrink-0">
                        ${f.areaHa} ha
                    </span>
                </div>

                <div class="flex items-center justify-between gap-3 py-0.5">
                    <div class="shrink-0 flex items-center justify-center">
                        ${svgGauge}
                    </div>

                    <div class="space-y-1 flex-1 text-right min-w-0">
                        <div>${statusBadge}</div>
                        
                        <div class="pt-0.5">
                            <span class="text-slate-400 block text-[11px] uppercase font-bold leading-tight">Augimo mazgas (6 cm):</span>
                            <strong class="font-mono text-lg font-black leading-tight ${data.soil6cm < 0 ? 'text-blue-500 dark:text-blue-400' : 'text-green-600 dark:text-green-500'}">
                                ${data.soil6cm > 0 ? '+' : ''}${data.soil6cm}°C
                            </strong>
                        </div>

                        <div class="text-xs text-slate-500">
                            Sniegas dabar: <strong class="font-mono font-bold text-sm" style="color: var(--text-main);">${data.snowCm} cm</strong>
                        </div>
                    </div>
                </div>

                <div class="pt-2 border-t border-tractorBorder/60 text-xs flex items-center justify-between gap-2">
                    <span class="text-slate-500">Ledo pluta: ${iceFooterHtml}</span>
                    <span class="text-slate-500">Pelėsis: <strong class="font-mono" style="color: var(--text-main);">${data.moldDays} / 60 d.</strong></span>
                </div>

            </div>
        `;
    }).join('');
}

function createCircularGaugeSvg(percent, color, isWinter) {
    const size = 76;
    const strokeWidth = 7;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    const strokeDashoffset = circumference - (percent / 100) * circumference;

    return `
        <div class="relative flex items-center justify-center" style="width: ${size}px; height: ${size}px;">
            <svg class="transform -rotate-90" width="${size}" height="${size}">
                <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" stroke="var(--border-color)" stroke-width="${strokeWidth}" fill="transparent" />
                <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" stroke="${color}" stroke-width="${strokeWidth}" 
                    stroke-dasharray="${circumference}" stroke-dashoffset="${strokeDashoffset}" stroke-linecap="round" fill="transparent" />
            </svg>
            <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span class="font-mono font-black text-sm leading-none" style="color: var(--text-main);">${isWinter ? percent + '%' : '–'}</span>
                <span class="text-[10px] uppercase font-bold leading-none mt-0.5" style="color: var(--text-muted);">${isWinter ? 'Rizika' : '–'}</span>
            </div>
        </div>
    `;
}

async function getOrFetchFrostData(lat, lng) {
    const key = `${lat.toFixed(2)}_${lng.toFixed(2)}_frost_60d`;
    if (weatherCacheByCoords[key]) return weatherCacheByCoords[key];

    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,soil_temperature_0cm,soil_temperature_6cm,snow_depth&hourly=temperature_2m,rain,snow_depth,soil_temperature_0cm,soil_temperature_6cm&past_days=60&forecast_days=1&timezone=Europe%2FVilnius`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
        const data = await res.json();

        const currentTimeStr = data.current?.time || '';
        const times = data.hourly?.time || [];
        const temps = data.hourly?.temperature_2m || [];
        const rains = data.hourly?.rain || [];
        const snows = data.hourly?.snow_depth || [];
        const soil0s = data.hourly?.soil_temperature_0cm || [];
        const soil6s = data.hourly?.soil_temperature_6cm || [];

        const dailyMap = new Map();
        let latestValidSnowM = null;
        let latestValidSoil6 = null;

        for (let i = 0; i < times.length; i++) {
            const t = times[i];
            if (currentTimeStr && t > currentTimeStr) break;

            const dayKey = t.slice(0, 10);
            if (!dailyMap.has(dayKey)) {
                dailyMap.set(dayKey, {
                    snowSumCm: 0,
                    snowCount: 0,
                    maxSnowCm: 0,
                    soil6Sum: 0,
                    soil6Count: 0,
                    soil0Sum: 0,
                    soil0Count: 0,
                    maxAirTemp: -999,
                    minAirTemp: 999,
                    airCount: 0,
                    rainSum: 0
                });
            }

            const d = dailyMap.get(dayKey);

            const snowM = snows[i];
            if (typeof snowM === 'number' && !Number.isNaN(snowM)) {
                const sCm = Math.max(0, snowM * 100);
                d.snowSumCm += sCm;
                d.snowCount++;
                if (sCm > d.maxSnowCm) d.maxSnowCm = sCm;
                latestValidSnowM = snowM;
            }

            const s6 = soil6s[i];
            if (typeof s6 === 'number' && !Number.isNaN(s6)) {
                d.soil6Sum += s6;
                d.soil6Count++;
                latestValidSoil6 = s6;
            }

            const s0 = soil0s[i];
            if (typeof s0 === 'number' && !Number.isNaN(s0)) {
                d.soil0Sum += s0;
                d.soil0Count++;
            }

            const air = temps[i];
            if (typeof air === 'number' && !Number.isNaN(air)) {
                if (air > d.maxAirTemp) d.maxAirTemp = air;
                if (air < d.minAirTemp) d.minAirTemp = air;
                d.airCount++;
            }

            const r = rains[i];
            if (typeof r === 'number' && !Number.isNaN(r)) {
                d.rainSum += Math.max(0, r);
            }
        }

        const days = Array.from(dailyMap.values());
        const last14Days = days.slice(-14);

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

        const currentSoil6 =
            typeof data.current?.soil_temperature_6cm === 'number'
                ? data.current.soil_temperature_6cm
                : (latestValidSoil6 !== null ? latestValidSoil6 : 2.0);

        const currentSnowM =
            typeof data.current?.snow_depth === 'number'
                ? data.current.snow_depth
                : (latestValidSnowM !== null ? latestValidSnowM : 0);

        const result = {
            soil6cm: parseFloat(currentSoil6.toFixed(1)),
            snowCm: Math.max(0, Math.round(currentSnowM * 100)),
            moldDays,
            iceCrustDays,
            isIceRisk: iceCrustDays >= 5,
            isIceWatch: iceCrustDays >= 1 && iceCrustDays < 5
        };

        weatherCacheByCoords[key] = result;
        return result;
    } catch (e) {
        console.warn("Nepavyko gauti Open-Meteo 60 d. duomenų:", e);
        return {
            soil6cm: 2.0,
            snowCm: 0,
            moldDays: 0,
            iceCrustDays: 0,
            isIceRisk: false,
            isIceWatch: false
        };
    }
}

function getFieldCenterCoords(field, userData) {
    const coords = field.polygonCoordinates || [];
    if (coords.length >= 3) {
        const sumLat = coords.reduce((acc, p) => acc + (parseFloat(p.lat) || parseFloat(p[0]) || 0), 0);
        const sumLng = coords.reduce((acc, p) => acc + (parseFloat(p.lng) || parseFloat(p[1]) || 0), 0);
        return { lat: sumLat / coords.length, lng: sumLng / coords.length };
    }
    if (userData?.garageLat && userData.garageLon) {
        return { lat: parseFloat(userData.garageLat), lng: parseFloat(userData.garageLon) };
    }
    return { lat: 55.2885, lng: 23.9745 };
}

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