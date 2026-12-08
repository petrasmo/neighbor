// js/traktoriai/tractorLiveMap.js
import { db } from '../../core/firebase.js';
import { showBottomToast } from '../../core/ui.js';
import { switchTractorSubTab } from './tractorsTab.js';

let tractorMap = null;
let tractorMarker = null;
let tractorTrailPolyline = null;
let fieldPolygonsLayer = null;
let simTimer = null;
let activeFieldIndex = 0;
let simWaypoints = [];
let simWaypointIdx = 0;
let simProgress = 0;
let simTrailCoords = [];
let localFieldsRef = [];

let historyPlaybackTimer = null;
let loadedHistoryPoints = [];
let isViewingHistoryMode = false;
let calendarState = {
    selectedDateStr: '',
    viewYear: 2026,
    viewMonth: 11, // 0-11
    availableDaysMap: {}
};

const LT_MONTH_NAMES = [
    'Sausis', 'Vasaris', 'Kovas', 'Balandis', 'Gegužė', 'Birželis',
    'Liepa', 'Rugpjūtis', 'Rugsėjis', 'Spalis', 'Lapkritis', 'Gruodis'
];

function getTodayYMD() {
    const d = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Vilnius',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(d);
    const y = parts.find(p => p.type === 'year')?.value || d.getFullYear();
    const m = parts.find(p => p.type === 'month')?.value || String(d.getMonth() + 1).padStart(2, '0');
    const day = parts.find(p => p.type === 'day')?.value || String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

const TEST_DEERE_UNIT = {
    id: "jd_8r_370",
    isJurgisGps: false,
    name: "John Deere 8R 370",
    brandBadge: "🦌 JDLink™ Cloud",
    terminalName: "CommandCenter™ 4600",
    icon: "🚜",
    vin: "1RW8370PPRD094512",
    model: "8R 370 AutoPowr™ IVT (370 AG)",
    gpsReceiver: "StarFire™ 7000 RTK (±2.5 cm)",
    isWorking: true,
    speedKmh: 9.4,
    rpm: 1840,
    engineLoadPct: 76,
    fuelLevelPct: 78,
    fuelTankCapL: 725,
    fuelRateLh: 36.4,
    coolantTempC: 89,
    defLevelPct: 84,
    batteryVolts: 14.1,
    engineHours: 412.6,
    distanceKm: 0,
    currentVraRate: 3000,
    workedAreaHa: 4.85
};

let activeUnit = { ...TEST_DEERE_UNIT, lat: 55.2885, lng: 23.9745, heading: 90, fieldName: "Laukas" };

export function setLiveTractorVraRate(rate) {
    if (rate) {
        activeUnit.currentVraRate = rate;
        TEST_DEERE_UNIT.currentVraRate = rate;
        updateCockpitHud();
    }
}

export function stopLiveTractorSimulation() {
    if (simTimer) {
        clearInterval(simTimer);
        simTimer = null;
    }
    if (historyPlaybackTimer) {
        clearInterval(historyPlaybackTimer);
        historyPlaybackTimer = null;
    }
}

function getActiveFleetList(realMachines = []) {
    if (realMachines && realMachines.length > 0) {
        return realMachines.map(m => {
            const isComb = (m.category || '').toLowerCase().includes('combine') || (m.name || '').toLowerCase().includes('s7') || (m.name || '').toLowerCase().includes('kombain');

            // 📡 JURGISAGRO UNIVERSALUS GPS (TELTONIKA FMC920 / BELARUS / MTZ / ZETOR)
            if (m.isJurgisGps) {
                const realSpeed = Number(m.speedKmh ?? 0);
                const realRpm = Number(m.rpm ?? 0);
                const realVolts = Number(m.batteryVolts ?? 12.6);
                const realHours = m.engineHours ? parseFloat(m.engineHours) : 0;
                const realDist = m.distanceKm ? parseFloat(m.distanceKm) : 0;
                const isRunning = m.isWorking !== undefined ? !!m.isWorking : (realRpm > 0 || realSpeed > 0.5);

                return {
                    id: m.id,
                    imei: m.imei || '',
                    isJurgisGps: true,
                    wiringMode: m.wiringMode || '2wire',
                    category: isComb ? 'Combine' : 'Tractor',
                    name: m.name || 'Belarus MTZ',
                    brandBadge: "📡 Teltonika 4G GPS",
                    terminalName: "JurgisAgro GPS • Teltonika FMC920",
                    icon: isComb ? '🌾' : '🚜',
                    vin: m.vin || `IMEI: ${m.imei || '---'}`,
                    model: m.model || 'Traktorius',
                    gpsReceiver: "4G LTE GNSS (Teltonika FMC920)",
                    isWorking: isRunning,
                    status: isRunning ? 'Variklis dirba (GPS Gyvai)' : 'Stovi (Degimas OFF)',
                    speedKmh: isRunning ? realSpeed : 0,
                    rpm: isRunning ? realRpm : 0,
                    batteryVolts: realVolts,
                    engineHours: realHours,
                    distanceKm: realDist,
                    currentVraRate: 0,
                    workedAreaHa: 0,
                    realLocation: m.location || null
                };
            }

            // 🟢 CLAAS CONNECT / TELEMATICS
            const isClaas = m.brand === 'claas' || m.isClaas || (m.make || '').toUpperCase().includes('CLAAS');
            if (isClaas) {
                return {
                    id: m.id,
                    brand: 'claas',
                    isClaas: true,
                    isJurgisGps: false,
                    name: m.name || `CLAAS ${m.model || ''}`,
                    brandBadge: "🟢 CLAAS Connect™",
                    terminalName: m.terminalName || (isComb ? "CLAAS CEMIS™ 1200 • CEMOS" : "CLAAS CEMIS™ 1200 • CEBIS"),
                    icon: isComb ? '🌾' : '🚜',
                    vin: m.vin || "CLAAS-TELEMATICS",
                    model: m.model || `${m.make || 'CLAAS'}`,
                    gpsReceiver: m.gpsReceiver || "CLAAS SATCOR™ 15 RTK (±2.5 cm)",
                    transmissionLabel: m.transmissionLabel || (isComb ? "TERRA TRAC™" : "CMATIC™ Bepakopė"),
                    engineLabel: m.engineLabel || (isComb ? "Mercedes-Benz OM473" : "FPT Cursor 9 (295 AG)"),
                    isWorking: true,
                    speedKmh: Number(m.speedKmh ?? (isComb ? 6.8 : 10.4)),
                    rpm: Number(m.rpm ?? (isComb ? 1900 : 1650)),
                    engineLoadPct: Number(m.engineLoadPct ?? (isComb ? 82 : 72)),
                    fuelLevelPct: Number(m.fuelLevelPct ?? 84),
                    fuelTankCapL: Number(m.fuelTankCapL ?? (isComb ? 1150 : 455)),
                    fuelRateLh: Number(m.fuelRateLh ?? (isComb ? 54.0 : 29.5)),
                    coolantTempC: Number(m.coolantTempC ?? 87),
                    defLevelPct: Number(m.defLevelPct ?? 88),
                    batteryVolts: Number(m.batteryVolts ?? (isComb ? 27.8 : 14.2)),
                    engineHours: m.engineHours ? parseFloat(m.engineHours) : 684.5,
                    distanceKm: 0,
                    currentVraRate: isComb ? 0 : 250,
                    workedAreaHa: 6.40,
                    realLocation: m.location || null
                };
            }

            // 🦌 JOHN DEERE / OEM TELEMETRIJA
            return {
                id: m.id,
                isJurgisGps: false,
                name: m.name || `${m.make || 'John Deere'} ${m.model || ''}`,
                brandBadge: "🦌 JDLink™ Online",
                terminalName: isComb ? "CommandCenter™ G5Plus" : "CommandCenter™ 4600",
                icon: isComb ? '🌾' : '🚜',
                vin: m.vin || "JDLink",
                model: `${m.make || 'John Deere'} ${m.model || ''}`,
                gpsReceiver: "StarFire™ RTK",
                isWorking: true,
                speedKmh: isComb ? 6.4 : 9.2,
                rpm: isComb ? 2100 : 1820,
                engineLoadPct: isComb ? 85 : 75,
                fuelLevelPct: 80,
                fuelTankCapL: isComb ? 1250 : 725,
                fuelRateLh: isComb ? 52.0 : 35.0,
                coolantTempC: 88,
                defLevelPct: 85,
                batteryVolts: 14.1,
                engineHours: m.engineHours ? parseFloat(m.engineHours) : 412.6,
                distanceKm: 0,
                currentVraRate: isComb ? 0 : 3000,
                workedAreaHa: 5.20,
                realLocation: m.location || null
            };
        });
    }

    return [];
}

function getVoltageStatusMeta(volts) {
    const v = Number(volts || 0);
    if (v >= 13.2) return { text: '⚡ Krauna', fullText: '⚡ Generatorius krauna', cls: 'text-green-400' };
    if (v >= 12.2) return { text: '🔋 Akum. OK', fullText: '🔋 Akumuliatorius OK', cls: 'text-amber-400' };
    if (v > 0) return { text: '⚠️ Žema!', fullText: '⚠️ Žema įtampa!', cls: 'text-red-400' };
    return { text: '---', fullText: 'Nėra duomenų', cls: 'text-slate-400' };
}

function formatGpsTimestamp(ts) {
    if (!ts) return 'Laukiama signalo';
    try {
        const d = new Date(ts);
        if (isNaN(d.getTime())) return 'Gyvas signalas';
        const ymd = formatDateObjToYMD(d);
        const timeStr = d.toLocaleTimeString('lt-LT', {
            timeZone: 'Europe/Vilnius',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        return `${ymd} ${timeStr}`;
    } catch (e) {
        return 'Gyvas signalas';
    }
}

function formatDateObjToYMD(d) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Vilnius',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(d);
    const y = parts.find(p => p.type === 'year')?.value || d.getFullYear();
    const m = parts.find(p => p.type === 'month')?.value || '01';
    const day = parts.find(p => p.type === 'day')?.value || '01';
    return `${y}-${m}-${day}`;
}

function renderRightCockpitPanelHtml(unit) {
    // 📡 1. TIKRAS TELTONIKA FMC920 / JURGISAGRO GPS PULTAS
    if (unit.isJurgisGps) {
        const vMeta = getVoltageStatusMeta(unit.batteryVolts);
        const loc = unit.realLocation;
        const lastTimeStr = formatGpsTimestamp(loc?.timestamp);
        const isOn = !!unit.isWorking;

        return `
            <!-- VIRŠUTINIAI KPI (TELEFONE: GREITIS + AKUMULIATORIUS VIRŠ ŽEMĖLAPIO; PC: DEŠINIO MONITORIAUS VIRŠUS) -->
            <div class="cockpit-top-kpis space-y-2.5">
                <div class="cockpit-desktop-only border-b border-tractorBorder/70 pb-2.5 flex items-center justify-between gap-2">
                    <div>
                        <span id="hud-terminal-brand" class="text-[10px] font-black uppercase tracking-widest text-green-500 block">JurgisAgro GPS • Teltonika FMC920</span>
                        <h4 class="font-oswald text-base font-bold uppercase" style="color: var(--text-main);">Gyva GPS Telemetrija</h4>
                    </div>
                    <span id="hud-work-status" class="px-2.5 py-1 rounded-lg text-[11px] font-extrabold ${isOn ? 'bg-green-500/20 text-green-400 border border-green-500/40' : 'bg-slate-700/60 text-slate-300 border border-slate-600'}">
                        ${isOn ? '🟢 VARIKLIS DIRBA' : '⚪ STOVI (OFF)'}
                    </span>
                </div>

                <!-- PAGRINDINIAI RODIKLIAI (TELEFONE: 2 KORTELĖS VIRŠ ŽEMĖLAPIO; PC: DAR IR DEGIMO BŪSENA) -->
                <div class="cockpit-kpi-grid">
                    <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-2.5 sm:p-3 text-center flex flex-col justify-center">
                        <span class="text-[9px] sm:text-[10px] text-slate-400 uppercase font-bold block">Važiavimo Greitis</span>
                        <div class="font-oswald text-2xl sm:text-3xl font-black text-green-400 mt-0.5 leading-tight" id="hud-speed">${unit.speedKmh.toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">km/h</span></div>
                    </div>

                    <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-2.5 sm:p-3 text-center flex flex-col justify-center">
                        <span class="text-[9px] sm:text-[10px] text-slate-400 uppercase font-bold block">Akumuliatorius</span>
                        <div class="font-oswald text-2xl sm:text-3xl font-black ${vMeta.cls} mt-0.5 leading-tight" id="hud-voltage">${unit.batteryVolts.toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">V</span></div>
                        <span class="text-[9px] sm:text-[10px] ${vMeta.cls} block mt-0.5 font-bold">${vMeta.fullText}</span>
                    </div>

                    <!-- Degimo būsena ant PC paliekama monitoriuje; telefone ji jau rodoma viršuje šalia pavadinimo! -->
                    <div class="cockpit-ignition-card cockpit-desktop-block bg-tractorSurface border border-tractorBorder rounded-xl p-2.5 sm:p-3">
                        <span class="text-[10px] text-slate-400 uppercase font-bold block">Degimo Būsena</span>
                        <strong class="font-bold text-xs sm:text-sm block mt-0.5 ${isOn ? 'text-green-400' : 'text-slate-300'}">${isOn ? '🟢 ĮJUNGTAS (ON)' : '⚪ IŠJUNGTAS (OFF)'}</strong>
                    </div>
                </div>
            </div>

            <!-- APATINĖ STATISTIKA IR INFO (TELEFONE: PO ŽEMĖLAPIU; PC: DEŠINIO MONITORIAUS APAČIA) -->
            <div class="cockpit-bottom-details space-y-2.5">
                <div class="cockpit-stats-grid text-xs">
                    <div class="bg-tractorSurface p-2.5 sm:p-3 rounded-xl border border-tractorBorder">
                        <span class="text-[10px] text-slate-400 uppercase font-bold block">Moto-valandos</span>
                        <strong id="hud-eng-hours" class="font-mono font-bold text-sm block mt-0.5" style="color: var(--text-main);">${Number(unit.engineHours).toFixed(1)} h</strong>
                    </div>
                    <div class="bg-tractorSurface p-2.5 sm:p-3 rounded-xl border border-tractorBorder">
                        <span class="text-[10px] text-slate-400 uppercase font-bold block">Nuvažiuota (GPS)</span>
                        <strong class="font-mono font-bold text-sm text-sky-400 block mt-0.5">${Number(unit.distanceKm || 0).toFixed(1)} km</strong>
                    </div>                    
                </div>

                <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-3 text-xs space-y-1.5">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-slate-400">🕒 Paskutinis GPS paketas:</span>
                        <strong class="font-mono text-green-400 text-right">${lastTimeStr}</strong>
                    </div>
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-slate-400">🆔 Trekerio IMEI:</span>
                        <strong class="font-mono text-right" style="color: var(--text-main);">${unit.imei || unit.vin}</strong>
                    </div>
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-slate-400">🚜 Technikos modelis:</span>
                        <strong class="text-right" style="color: var(--text-main);">${unit.model}</strong>
                    </div>
                </div>

                <button type="button" class="btn-sheet-send-order-trigger w-full h-11 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow flex items-center justify-center gap-1.5 transition cursor-pointer">
                    <span>📋</span> <span>Siųsti Darbo Užduotį →</span>
                </button>
            </div>
        `;
    }

    // 🦌 2. JOHN DEERE / OEM COMMANDCENTER PULTAS
    const liters = Math.round(((unit.fuelLevelPct || 80) / 100) * (unit.fuelTankCapL || 725));
    return `
        <div class="cockpit-top-kpis space-y-2.5">
            <div class="cockpit-desktop-only border-b border-tractorBorder/70 pb-2.5 flex items-center justify-between">
                <div>
                    <span id="hud-terminal-brand" class="text-[10px] font-black uppercase tracking-widest text-green-500 block">${unit.terminalName || 'CommandCenter™ 4600'}</span>
                    <h4 class="font-oswald text-base font-bold uppercase" style="color: var(--text-main);">Kabinos Telemetrija Gyvai</h4>
                </div>
                <span id="hud-work-status" class="px-2.5 py-1 rounded-lg bg-green-500/20 text-green-400 border border-green-500/40 text-[11px] font-extrabold">
                    🟢 DIRBA LAUKE
                </span>
            </div>

            <div class="grid grid-cols-2 gap-2.5">
                <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-3 text-center">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Važiavimo Greitis</span>
                    <div class="font-oswald text-2xl sm:text-3xl font-black text-green-400 mt-0.5" id="hud-speed">${unit.speedKmh.toFixed(1)} <span class="text-xs font-sans font-bold text-slate-400">km/h</span></div>
                    <span class="text-[10px] text-slate-400 block mt-0.5">${unit.transmissionLabel || 'AutoPowr™ IVT'}</span>
                </div>
                <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-3 text-center">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Variklio Sūkiai</span>
                    <div class="font-oswald text-2xl sm:text-3xl font-black text-amber-400 mt-0.5" id="hud-rpm">${unit.rpm} <span class="text-xs font-sans font-bold text-slate-400">RPM</span></div>
                    <span class="text-[10px] text-slate-400 block mt-0.5">${unit.engineLabel || 'PowerTech™ 9.0L'}</span>
                </div>
            </div>
        </div>

        <div class="cockpit-bottom-details space-y-2.5">
            <div class="space-y-2.5 bg-tractorSurface border border-tractorBorder rounded-xl p-3 text-xs">
                <div>
                    <div class="flex justify-between font-bold mb-1">
                        <span class="text-slate-300">⛽ Kuro bakas (Dyzelinas)</span>
                        <span id="hud-fuel-pct" class="text-green-400 font-mono">${unit.fuelLevelPct}% (${liters} L)</span>
                    </div>
                    <div class="w-full h-2.5 bg-zinc-800 rounded-full overflow-hidden">
                        <div id="bar-fuel-pct" class="h-full bg-green-500 rounded-full transition-all duration-300" style="width: ${unit.fuelLevelPct}%;"></div>
                    </div>
                </div>

                <div>
                    <div class="flex justify-between font-bold mb-1">
                        <span class="text-slate-300">🔥 Variklio apkrova</span>
                        <span id="hud-load-pct" class="text-amber-400 font-mono">${unit.engineLoadPct}%</span>
                    </div>
                    <div class="w-full h-2.5 bg-zinc-800 rounded-full overflow-hidden">
                        <div id="bar-load-pct" class="h-full bg-amber-500 rounded-full transition-all duration-300" style="width: ${unit.engineLoadPct}%;"></div>
                    </div>
                </div>

                <div>
                    <div class="flex justify-between font-bold mb-1">
                        <span class="text-slate-300">💧 AdBlue® (DEF) lygis</span>
                        <span id="hud-def-pct" class="text-sky-400 font-mono">${unit.defLevelPct}%</span>
                    </div>
                    <div class="w-full h-2 bg-zinc-800 rounded-full overflow-hidden">
                        <div id="bar-def-pct" class="h-full bg-sky-500 rounded-full transition-all duration-300" style="width: ${unit.defLevelPct}%;"></div>
                    </div>
                </div>
            </div>

            <div class="grid grid-cols-2 gap-2 text-xs">
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Kuro Sąnaudos</span>
                    <strong id="hud-fuel-rate" class="font-mono font-bold text-sm" style="color: var(--text-main);">${unit.fuelRateLh} l/val.</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Aušinimo Temp.</span>
                    <strong id="hud-coolant" class="font-mono font-bold text-sm text-green-400">${unit.coolantTempC} °C</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">VRA Norma (ISOBUS)</span>
                    <strong id="hud-vra-rate" class="font-mono font-bold text-sm text-amber-400">${unit.currentVraRate} kg/ha</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Nudirbta Lauke</span>
                    <strong id="hud-worked-ha" class="font-mono font-bold text-sm text-green-400">${unit.workedAreaHa.toFixed(2)} ha</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Moto-valandos</span>
                    <strong id="hud-eng-hours" class="font-mono font-bold text-sm" style="color: var(--text-main);">${Number(unit.engineHours).toFixed(1)} h</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Akumuliatorius</span>
                    <strong id="hud-voltage" class="font-mono font-bold text-sm text-green-400">${unit.batteryVolts} V</strong>
                </div>
            </div>

            <button type="button" class="btn-sheet-send-order-trigger w-full h-11 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow flex items-center justify-center gap-1.5 transition cursor-pointer">
                <span>📋</span> <span>Siųsti Darbo Užduotį →</span>
            </button>
        </div>
    `;
}

export function renderTractorFleetCardsSection(realMachines = [], userFields = []) {
    const fleet = getActiveFleetList(realMachines);
    if (fleet.length === 0) {
        return `
            <div class="bg-tractorSurface border-2 border-tractorBorder rounded-2xl p-8 text-center space-y-3 shadow-xl w-full">
                <span class="text-4xl block">🦌</span>
                <h3 class="font-oswald text-xl font-bold uppercase" style="color: var(--text-main);">Technikos Parkas Tuščias (Neprijungta)</h3>
                <p class="text-xs text-slate-400 max-w-md mx-auto">
                    Prijunkite savo John Deere Operations Center paskyrą arba JurgisAgro GPS trekerį skirtuke <strong>„3. Cloud Integracijos“</strong>.
                </p>
            </div>
        `;
    }
    const primaryFieldName = userFields[0]?.name || "Laukas 010541-7197";
    const todayYmd = getTodayYMD();

    const cardsHtml = fleet.map((unit, idx) => {
        const assignedField = userFields[idx % Math.max(1, userFields.length)]?.name || primaryFieldName;

        // 📡 TELTONIKA / JURGISAGRO GPS KORTELĖ
        if (unit.isJurgisGps) {
            const vMeta = getVoltageStatusMeta(unit.batteryVolts);
            const locText = unit.realLocation
                ? `${unit.realLocation.lat.toFixed(5)}, ${unit.realLocation.lng.toFixed(5)}`
                : 'Laukiama 1-o GPS signalo';

            return `
                <div class="bg-tractorSurface border-2 border-tractorBorder hover:border-tractorPrimary rounded-2xl p-5 shadow-xl flex flex-col justify-between space-y-4 transition group">
                    <div class="space-y-3">
                        <div class="flex items-start justify-between gap-2">
                            <div class="flex items-center gap-3">
                                <span class="text-2xl bg-tractorBg p-2.5 rounded-xl border border-tractorBorder block">${unit.icon}</span>
                                <div>
                                    <h3 class="font-oswald text-lg font-bold tracking-wide group-hover:text-green-400 transition uppercase" style="color: var(--text-main);">
                                        ${unit.name}
                                    </h3>
                                    <span class="text-[11px] text-slate-400 font-mono block">${unit.model}</span>
                                </div>
                            </div>
                            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase shrink-0 ${unit.isWorking ? 'bg-green-950/50 text-green-400 border border-green-800/70' : 'bg-slate-800 text-slate-300 border border-slate-700'}">
                                ${unit.isWorking ? '🟢 Variklis dirba' : '⚪ Stovi (OFF)'}
                            </span>
                        </div>

                        <div class="bg-tractorBg border border-tractorBorder rounded-xl px-3 py-2 text-xs space-y-1">
                            <div class="flex items-center justify-between">
                                <span class="text-slate-400">📍 GPS koordinatės:</span>
                                <strong class="text-green-400 font-mono font-bold truncate max-w-[200px]">
                                    ${locText}
                                </strong>
                            </div>
                            <div class="flex items-center justify-between text-[11px]">
                                <span class="text-slate-400">Ryšys / ID:</span>
                                <span class="font-mono text-slate-300">${unit.brandBadge} • ${unit.vin}</span>
                            </div>
                        </div>

                        <div class="grid grid-cols-2 gap-2 text-xs">
                            <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                                <span class="text-[10px] text-slate-400 uppercase font-bold block">Greitis (GPS)</span>
                                <strong class="font-mono font-bold text-green-400">${unit.speedKmh.toFixed(1)} km/h</strong>
                            </div>
                            <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                                <span class="text-[10px] text-slate-400 uppercase font-bold block">Akumuliatorius</span>
                                <strong class="font-mono font-bold ${vMeta.cls}">${unit.batteryVolts.toFixed(1)} V</strong>
                            </div>
                            <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                                <span class="text-[10px] text-slate-400 uppercase font-bold block">Moto-valandos</span>
                                <strong class="font-mono font-bold" style="color: var(--text-main);">${unit.engineHours.toFixed(1)} h</strong>
                            </div>
                            <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                                <span class="text-[10px] text-slate-400 uppercase font-bold block">Nuvažiuota</span>
                                <strong class="font-mono font-bold text-sky-400">${Number(unit.distanceKm || 0).toFixed(1)} km</strong>
                            </div>
                        </div>
                    </div>

                    <div class="flex gap-2 pt-1">
                        <button type="button" data-open-cockpit="${unit.id}" data-field-idx="${idx % Math.max(1, userFields.length)}" class="btn-open-unit-cockpit flex-1 h-11 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-1.5 transition cursor-pointer">
                            <span>📡</span> <span>GPS Žemėlapis ir Pultas →</span>
                        </button>
                        <button type="button" data-order-unit="${unit.name}" class="btn-quick-unit-order h-11 px-3 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer" style="color: var(--text-main);" title="Siųsti darbo užduotį šiai technikai">
                            📋 Užduotis
                        </button>
                        <button type="button" data-card-edit-jurgis="${unit.id}" class="btn-card-edit-jurgis h-11 px-3 bg-tractorBg hover:bg-tractorCard border border-tractorBorder text-amber-400 rounded-xl text-xs font-bold transition cursor-pointer" title="Redaguoti pavadinimą, modelį, moto-valandas">
                            ✏️
                        </button>
                        <button type="button" data-card-del-jurgis="${unit.id}" data-card-del-name="${unit.name}" class="btn-card-del-jurgis h-11 px-3 bg-red-500/15 hover:bg-red-500 text-red-400 hover:text-white border border-red-500/30 rounded-xl text-xs font-bold transition cursor-pointer" title="Pašalinti traktorių">
                            🗑️
                        </button>
                    </div>
                </div>
            `;
        }

        // 🦌 JOHN DEERE / OEM KORTELĖ
        const liters = Math.round((unit.fuelLevelPct / 100) * (unit.fuelTankCapL || 725));

        return `
            <div class="bg-tractorSurface border-2 border-tractorBorder hover:border-tractorPrimary rounded-2xl p-5 shadow-xl flex flex-col justify-between space-y-4 transition group">
                
                <div class="space-y-3">
                    <div class="flex items-start justify-between gap-2">
                        <div class="flex items-center gap-3">
                            <span class="text-2xl bg-tractorBg p-2.5 rounded-xl border border-tractorBorder block">${unit.icon}</span>
                            <div>
                                <h3 class="font-oswald text-lg font-bold tracking-wide group-hover:text-green-400 transition uppercase" style="color: var(--text-main);">
                                    ${unit.name}
                                </h3>
                                <span class="text-[11px] text-slate-400 font-mono block">${unit.model}</span>
                            </div>
                        </div>
                        <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-green-950/50 text-green-400 border border-green-800/70 shrink-0">
                            🟢 Dirba lauke
                        </span>
                    </div>

                    <div class="bg-tractorBg border border-tractorBorder rounded-xl px-3 py-2 text-xs space-y-1">
                        <div class="flex items-center justify-between">
                            <span class="text-slate-400">📍 Vieta dabar:</span>
                            <strong class="text-green-400 font-bold truncate max-w-[200px]">
                                ${assignedField}
                            </strong>
                        </div>
                        <div class="flex items-center justify-between text-[11px]">
                            <span class="text-slate-400">Ryšys / VIN:</span>
                            <span class="font-mono text-slate-300">${unit.brandBadge} • ${unit.vin}</span>
                        </div>
                    </div>

                    <div class="grid grid-cols-2 gap-2 text-xs">
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block">Greitis / Sūkiai</span>
                            <strong class="font-mono font-bold text-green-400">${unit.speedKmh.toFixed(1)} km/h • ${unit.rpm} RPM</strong>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block">Kuro bakas</span>
                            <strong class="font-mono font-bold text-amber-400">${unit.fuelLevelPct}% (${liters} L)</strong>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block">Moto-valandos</span>
                            <strong class="font-mono font-bold" style="color: var(--text-main);">${unit.engineHours.toFixed(1)} h</strong>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block">ISOBUS / VRA</span>
                            <strong class="font-mono font-bold text-sky-400">${unit.currentVraRate > 0 ? unit.currentVraRate + ' kg/ha' : 'Paruošta'}</strong>
                        </div>
                    </div>
                </div>

                <div class="flex gap-2 pt-1">
                    <button type="button" data-open-cockpit="${unit.id}" data-field-idx="${idx % Math.max(1, userFields.length)}" class="btn-open-unit-cockpit flex-1 h-11 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-1.5 transition cursor-pointer">
                        <span>🛰️</span> <span>Valdymo Pultas ir GPS →</span>
                    </button>
                    <button type="button" data-order-unit="${unit.name}" class="btn-quick-unit-order h-11 px-3.5 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer" style="color: var(--text-main);" title="Siųsti darbo užduotį šiai technikai">
                        📋 Užduotis
                    </button>
                </div>

            </div>
        `;
    }).join('');

    return `
        <style>
            #tractor-cockpit-bottom-sheet {
                z-index: 99950 !important;
            }
            #tractor-cockpit-sheet-panel {
                display: flex;
                flex-direction: column;
                max-height: 95dvh;
                overflow: hidden;
                width: 100%;
                max-width: 72rem;
            }
            @media (min-width: 640px) {
                #tractor-cockpit-sheet-panel {
                    max-height: 94dvh;
                }
            }
            .cockpit-scroll-body {
                flex: 1 1 auto;
                min-height: 0;
                overflow-y: auto;
                -webkit-overflow-scrolling: touch;
            }
            /* MOBILUS IŠDĖSTYMAs (< 960px):
               1. Virš žemėlapio: Greitis + Akumuliatorius (Degimo būsena jau viršuje šalia pavadinimo!)
               2. Viduryje: Žemėlapis ir Istorija
               3. Po žemėlapiu: Moto-valandos, Nuvažiuota, Taškai, Info, Siųsti užduotį */
            .cockpit-split-grid {
                display: flex;
                flex-direction: column;
                gap: 10px;
                width: 100%;
            }
            .cockpit-map-card {
                order: 2;
            }
            #cockpit-telemetry-panel {
                display: contents;
            }
            .cockpit-top-kpis {
                order: 1;
            }
            .cockpit-bottom-details {
                order: 3;
            }
            .cockpit-desktop-only {
                display: none !important;
            }
            .cockpit-desktop-block {
                display: none !important;
            }
            .cockpit-kpi-grid {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 8px;
            }
            .cockpit-stats-grid {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 8px;
            }
            .cockpit-points-card {
                grid-column: span 2;
            }
            #deere-live-map {
                width: 100%;
                height: 44dvh;
                min-height: 300px;
                position: relative;
                z-index: 10;
                background: #0f1712;
            }

            /* DESKTOP (>= 960px): 2 STULPELIAI (KAIRĖJE ŽEMĖLAPIS, DEŠINĖJE MONITORIUS) */
            @media (min-width: 960px) {
                .cockpit-split-grid {
                    display: grid;
                    grid-template-columns: minmax(0, 1.75fr) 390px;
                    gap: 16px;
                    align-items: stretch;
                }
                .cockpit-map-card {
                    order: 1;
                }
                #cockpit-telemetry-panel {
                    display: flex;
                    flex-direction: column;
                    justify-content: space-between;
                    gap: 12px;
                    order: 2;
                    background: var(--bg-card, #121712);
                    border: 2px solid var(--border-color, #273127);
                    border-radius: 16px;
                    padding: 16px;
                    box-shadow: 0 20px 25px -5px rgba(0,0,0,0.4);
                }
                .cockpit-top-kpis,
                .cockpit-bottom-details {
                    order: unset;
                }
                .cockpit-desktop-only {
                    display: flex !important;
                }
                .cockpit-desktop-block {
                    display: block !important;
                }
                .cockpit-ignition-card {
                    grid-column: span 2;
                    text-align: left;
                }
                #deere-live-map {
                    flex: 1 1 auto;
                    height: auto;
                    min-height: 480px;
                }
            }
        </style>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 w-full">
            ${cardsHtml}
        </div>

        <!-- 🌟 TELEMETRIJOS PULTAS (TIKRAS BOTTOM SHEET SU PRIKLIJUOTA ANTRAŠTE IR ✕ DEŠINĖJE VIRŠUJE) -->
        <div id="tractor-cockpit-bottom-sheet" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end sm:justify-center items-center p-0 sm:p-4 backdrop-blur-md transition-all duration-300" style="z-index: 99950;">
            <div id="tractor-cockpit-sheet-panel" class="bg-tractorSurface border-t-2 border-x-2 sm:border-2 border-tractorPrimary rounded-t-3xl sm:rounded-3xl shadow-2xl">
                
                <!-- PRIKLIJUOTA VIRŠUTINĖ ANTRAŠTĖ (NIEKADA NENUSLENKA IR NEUŽLENDA) -->
                <div class="shrink-0 flex items-center justify-between gap-2 border-b border-tractorBorder px-3.5 sm:px-5 py-3 bg-tractorSurface">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <div id="sheet-tractor-icon" class="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-green-500/20 border border-green-500/40 flex items-center justify-center text-xl sm:text-2xl shrink-0">🚜</div>
                        <div class="min-w-0">
                            <div class="flex items-center gap-2 flex-wrap">
                                <h3 id="sheet-tractor-title" class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide truncate" style="color: var(--text-main);">TRAKTORIUS</h3>
                                <span id="sheet-tractor-badge-wrap" class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-green-500/20 text-green-400 border border-green-500/40 flex items-center gap-1 shrink-0">
                                    <span id="sheet-tractor-badge-dot" class="w-1.5 h-1.5 rounded-full bg-green-400 animate-ping"></span>
                                    <span id="sheet-tractor-badge">🟢 ĮJUNGTAS (ON)</span>
                                </span>
                            </div>
                        </div>
                    </div>

                    <div class="flex items-center gap-2 shrink-0">
                        <select id="sel-sim-target-field" class="h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 text-xs font-bold outline-none cursor-pointer hidden" style="color: var(--text-main); max-width: 170px;"></select>

                        <button type="button" id="btn-close-cockpit-sheet" class="w-9 h-9 bg-red-500/20 hover:bg-red-500 text-red-300 hover:text-white border border-red-500/40 rounded-xl text-base font-extrabold cursor-pointer transition flex items-center justify-center shrink-0" title="Uždaryti">
                            ✕
                        </button>
                    </div>
                </div>

                <!-- SLANKUS TURINYS -->
                <div class="cockpit-scroll-body p-3 sm:p-5">
                    <div class="cockpit-split-grid">
                        
                        <!-- ŽEMĖLAPIS + ISTORIJOS VALDIKLIS -->
                        <div class="cockpit-map-card bg-tractorBg border-2 border-tractorBorder rounded-2xl shadow-xl flex flex-col overflow-hidden">
                            <div class="bg-tractorSurface border-b border-tractorBorder px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs font-mono shrink-0">
                                <div class="flex items-center gap-2.5">
                                    <span class="text-green-400 font-bold" id="hud-gps-coords">📍 55.28850, 23.97450</span>
                                    <span class="text-slate-500">|</span>
                                    <span class="text-amber-400 font-bold" id="hud-heading">🧭 Kryptis: 0°</span>
                                </div>
                                <div class="hidden sm:flex items-center gap-2">
                                    <span class="inline-block w-3 h-1 bg-green-400 rounded"></span>
                                    <span id="hud-map-legend" class="text-[11px] text-slate-300 font-sans">AutoTrac™ AB linija</span>
                                </div>
                            </div>

                            <div id="deere-live-map"></div>

                            <!-- 📅 GPS ISTORIJOS IR PLAYBACK VALDIKLIS -->
                            <div id="jurgis-history-bar" class="bg-tractorSurface border-t border-tractorBorder px-3 sm:px-4 py-2.5 hidden flex-col gap-2 text-xs shrink-0 relative">
                                <div class="flex flex-wrap items-center justify-between gap-2">
                                    <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 relative">
                                        <span class="font-extrabold uppercase text-green-400 text-[11px]">📅 Istorija:</span>

                                        <div class="relative">
                                            <button type="button" id="btn-open-ymd-calendar" class="h-8 px-2.5 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-lg font-mono font-bold text-xs flex items-center gap-1.5 cursor-pointer transition" style="color: var(--text-main);">
                                                <span>📆</span>
                                                <span id="lbl-selected-ymd-date">${todayYmd}</span>
                                                <span class="text-slate-400 text-[10px]">▾</span>
                                            </button>
                                            <input type="hidden" id="inp-gps-history-date" value="${todayYmd}">
                                        </div>

                                        <button type="button" id="btn-load-gps-history" class="h-8 px-2.5 sm:px-3 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-lg text-[11px] uppercase cursor-pointer transition">
                                            🔍 Rodyti maršrutą
                                        </button>
                                        <button type="button" id="btn-back-to-live-gps" class="h-8 px-2.5 bg-tractorBg hover:bg-tractorCard border border-tractorBorder text-green-400 font-bold rounded-lg text-[11px] cursor-pointer transition hidden">
                                            🟢 Gyvas GPS
                                        </button>
                                    </div>
                                    <div id="history-day-stats-badge" class="font-mono text-[11px] text-amber-400 font-bold hidden"></div>
                                </div>

                                <!-- PLAYBACK SLANKIKLIS -->
                                <div id="history-playback-controls" class="hidden items-center gap-2.5 pt-1.5 border-t border-tractorBorder/50">
                                    <button type="button" id="btn-play-history-track" class="h-8 px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-lg text-[11px] uppercase cursor-pointer shrink-0">
                                        ▶️ Atkurti
                                    </button>
                                    <input type="range" id="slider-history-playback" min="0" max="100" value="0" class="w-full accent-tractorPrimary cursor-pointer h-2 bg-zinc-800 rounded-lg">
                                    <span id="lbl-history-playback-time" class="font-mono font-bold text-green-400 shrink-0 text-[11px] text-right" style="min-width: 115px;">00:00:00 • 0.0 km/h</span>
                                </div>
                            </div>
                        </div>

                        <!-- DINAMINIS TELEMETRIJOS BLOKAS (TELEFONE IŠSISKIRIA VIRŠ IR PO ŽEMĖLAPIO!) -->
                        <div id="cockpit-telemetry-panel"></div>

                    </div>
                </div>
            </div>

            <!-- 📆 FIXED IŠŠOKANTIS YYYY-MM-DD KALENDORIUS -->
            <div id="ymd-calendar-popup" class="hidden" style="position: fixed; z-index: 99999; width: 280px; background: var(--bg-surface, #131c15); border: 2px solid #22c55e; border-radius: 16px; padding: 14px; box-shadow: 0 20px 50px rgba(0,0,0,0.9);">
                <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid rgba(255,255,255,0.12); padding-bottom: 8px; margin-bottom: 8px;">
                    <button type="button" id="cal-prev-month" style="width: 30px; height: 30px; border-radius: 8px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.15); color: #fff; font-weight: bold; cursor: pointer;">◀</button>
                    <strong id="cal-month-year-label" class="font-oswald" style="font-size: 15px; text-transform: uppercase; letter-spacing: 0.05em; color: #fff;">Gruodis 2026</strong>
                    <button type="button" id="cal-next-month" style="width: 30px; height: 30px; border-radius: 8px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.15); color: #fff; font-weight: bold; cursor: pointer;">▶</button>
                </div>
                <div style="display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; text-align: center; font-size: 11px; font-weight: 800; color: #94a3b8; margin-bottom: 6px;">
                    <span>Pr</span><span>An</span><span>Tr</span><span>Kt</span><span>Pn</span><span>Št</span><span>Sk</span>
                </div>
                <div id="cal-days-grid" style="display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; text-align: center; font-size: 12px; font-family: monospace;"></div>
                <div style="padding-top: 10px; margin-top: 8px; border-top: 1px solid rgba(255,255,255,0.12); display: flex; justify-content: space-between; align-items: center; font-size: 11px;">
                    <button type="button" id="cal-btn-today" style="color: #4ade80; font-weight: 800; cursor: pointer; background: none; border: none;">Šiandien (${todayYmd})</button>
                    <button type="button" id="cal-btn-close" style="color: #94a3b8; font-weight: 700; cursor: pointer; background: none; border: none;">Uždaryti ✕</button>
                </div>
            </div>
        </div>

        <!-- ✏️ BOTTOM SHEET: REDAGUOTI TRAKTORIAUS DUOMENIS -->
        <div id="sheet-card-edit-jurgis" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm" style="z-index: 99960;">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-tractorPrimary rounded-t-3xl rounded-b-none max-w-xl w-full shadow-2xl relative text-xs" style="max-height: 92dvh; display: flex; flex-direction: column; overflow: hidden;">
                <div class="shrink-0 flex items-center justify-between border-b border-tractorBorder px-5 sm:px-6 pt-4 pb-3">
                    <div class="flex items-center gap-2">
                        <span class="text-2xl">✏️</span>
                        <div>
                            <span class="text-[10px] font-black uppercase tracking-widest text-amber-400 block">JurgisAgro GPS • Technikos Nustatymai</span>
                            <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">Redaguoti Traktoriaus Duomenis</h3>
                        </div>
                    </div>
                    <button type="button" id="btn-close-card-edit-sheet" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none p-1">&times;</button>
                </div>

                <form id="form-card-edit-jurgis" style="display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden;">
                    <input type="hidden" id="card-edit-doc-id">

                    <div class="px-5 sm:px-6 py-4 space-y-3" style="flex: 1 1 auto; overflow-y: auto;">
                        <div class="p-3 bg-tractorBg border border-tractorBorder rounded-xl flex items-center justify-between">
                            <span class="text-slate-400">Trekerio IMEI kodas:</span>
                            <strong id="card-edit-imei-label" class="font-mono text-green-400">---</strong>
                        </div>

                        <div class="space-y-1">
                            <label class="font-bold uppercase text-slate-300 block">1. Traktoriaus pavadinimas ūkyje *</label>
                            <input id="card-edit-name" type="text" required placeholder="Pvz.: Belarus MTZ-82.1 arba Valtra T234" class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="space-y-1">
                            <label class="font-bold uppercase text-slate-300 block">2. Modelis ir Galia (AG)</label>
                            <input id="card-edit-model" type="text" placeholder="Pvz.: MTZ-82.1 (82 AG)" class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-slate-300 block">3. Technikos kategorija</label>
                                <select id="card-edit-category" class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                    <option value="Tractor">🚜 Traktorius</option>
                                    <option value="Combine">🌾 Javų kombainas</option>
                                </select>
                            </div>
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-amber-400 block">4. Moto-valandos (h)</label>
                                <input id="card-edit-hours" type="number" step="0.1" min="0" class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-amber-400 rounded-xl px-3 font-mono font-bold text-amber-400 outline-none">
                            </div>
                        </div>

                        <div class="space-y-1">
                            <label class="font-bold uppercase text-green-400 block">5. Laidų pajungimo schema traktoriuje</label>
                            <select id="card-edit-wiring" class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                <option value="2wire">⚡ 2 laidai (+ ir - prie akumuliatoriaus • Degimas pagal ≥12.8 V)</option>
                                <option value="3wire">🔑 3 laidai (su geltonu DIN1 degimo laidu)</option>
                            </select>
                        </div>
                    </div>

                    <div class="shrink-0 px-5 sm:px-6 py-3.5 border-t border-tractorBorder bg-tractorSurface flex gap-2.5">
                        <button type="button" id="btn-cancel-card-edit-sheet" class="flex-1 h-11 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl font-bold uppercase cursor-pointer" style="color: var(--text-main);">Atšaukti</button>
                        <button type="submit" id="btn-save-card-edit-sheet" style="background-color: #2E7D32; color: #FFFFFF;" class="flex-1 h-11 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow cursor-pointer transition">💾 Išsaugoti</button>
                    </div>
                </form>
            </div>
        </div>

        <!-- 🗑️ BOTTOM SHEET: PAŠALINTI TRAKTORIŲ -->
        <div id="sheet-card-del-jurgis" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm" style="z-index: 99961;">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-red-500 rounded-t-3xl rounded-b-none max-w-xl w-full shadow-2xl relative text-xs p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between border-b border-tractorBorder pb-3">
                    <div class="flex items-center gap-2.5">
                        <span class="text-2xl">🗑️</span>
                        <h3 class="font-oswald text-lg font-bold uppercase text-red-400">Pašalinti GPS Traktorių?</h3>
                    </div>
                    <button type="button" id="btn-close-card-del-sheet" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none p-1">&times;</button>
                </div>
                <p class="text-slate-300 leading-relaxed">
                    Ar tikrai norite pašalinti techniką <strong id="card-del-tractor-name" class="text-white">---</strong> iš savo technikos parko ir JurgisAgro GPS sąrašo?
                </p>
                <input type="hidden" id="card-del-doc-id">
                <div class="flex gap-2.5 pt-2">
                    <button type="button" id="btn-cancel-card-del-sheet" class="flex-1 h-11 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl font-bold uppercase cursor-pointer" style="color: var(--text-main);">Atšaukti</button>
                    <button type="button" id="btn-confirm-card-del-sheet" class="flex-1 h-11 bg-red-600 hover:bg-red-500 text-white font-extrabold rounded-xl uppercase tracking-wider shadow cursor-pointer transition">🗑️ Taip, pašalinti</button>
                </div>
            </div>
        </div>
    `;
}

export function bindFleetCardsEvents(userFields = [], realMachines = []) {
    localFieldsRef = userFields || [];
    const fleet = getActiveFleetList(realMachines);
    const sheet = document.getElementById('tractor-cockpit-bottom-sheet');

    document.querySelectorAll('.btn-open-unit-cockpit').forEach(btn => {
        btn.addEventListener('click', () => {
            const unitId = btn.getAttribute('data-open-cockpit');
            const fIdx = parseInt(btn.getAttribute('data-field-idx') || '0', 10);
            const selected = fleet.find(u => u.id === unitId) || fleet[0];

            activeUnit = {
                ...selected,
                lat: selected.realLocation?.lat || 55.2885,
                lng: selected.realLocation?.lng || 23.9745,
                heading: selected.realLocation?.heading || 0,
                fieldName: localFieldsRef[fIdx]?.name || "Laukas"
            };
            activeFieldIndex = fIdx;
            isViewingHistoryMode = false;

            openCockpitBottomSheet(activeUnit, activeFieldIndex);
        });
    });

    // ✏️ KORTELĖS REDAGAVIMO BOTTOM SHEET
    const editSheet = document.getElementById('sheet-card-edit-jurgis');
    const closeEditSheet = () => editSheet?.classList.add('hidden');
    document.getElementById('btn-close-card-edit-sheet')?.addEventListener('click', closeEditSheet);
    document.getElementById('btn-cancel-card-edit-sheet')?.addEventListener('click', closeEditSheet);
    editSheet?.addEventListener('click', (e) => { if (e.target === editSheet) closeEditSheet(); });

    document.querySelectorAll('.btn-card-edit-jurgis').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.getAttribute('data-card-edit-jurgis');
            const target = fleet.find(u => u.id === docId);
            if (!target || !editSheet) return;

            document.getElementById('card-edit-doc-id').value = target.id;
            document.getElementById('card-edit-imei-label').textContent = target.imei || '---';
            document.getElementById('card-edit-name').value = target.name || '';
            document.getElementById('card-edit-model').value = target.model || '';
            document.getElementById('card-edit-category').value = target.category === 'Combine' || target.icon === '🌾' ? 'Combine' : 'Tractor';
            document.getElementById('card-edit-hours').value = Number(target.engineHours || 0).toFixed(1);
            document.getElementById('card-edit-wiring').value = target.wiringMode === '3wire' ? '3wire' : '2wire';

            editSheet.classList.remove('hidden');
        });
    });

    const editForm = document.getElementById('form-card-edit-jurgis');
    if (editForm) {
        editForm.onsubmit = async (e) => {
            e.preventDefault();
            const docId = document.getElementById('card-edit-doc-id')?.value;
            const newName = document.getElementById('card-edit-name')?.value.trim();
            const newModel = document.getElementById('card-edit-model')?.value.trim() || 'Traktorius';
            const newCat = document.getElementById('card-edit-category')?.value || 'Tractor';
            const newHours = parseFloat(document.getElementById('card-edit-hours')?.value || '0');
            const newWiring = document.getElementById('card-edit-wiring')?.value || '2wire';

            if (!docId || !newName) return;

            const saveBtn = document.getElementById('btn-save-card-edit-sheet');
            if (saveBtn) saveBtn.textContent = "⏳ Saugoma...";

            try {
                const isComb = newCat === 'Combine';
                await db.collection("user_smart_devices").doc(docId).update({
                    name: newName,
                    model: newModel,
                    category: isComb ? 'Combine' : 'Tractor',
                    icon: isComb ? '🌾' : '🚜',
                    wiringMode: newWiring,
                    "telemetry.engineHours": newHours
                });
                closeEditSheet();
                showBottomToast(`✅ Technikos „${newName}“ duomenys atnaujinti!`);
            } catch (err) {
                showBottomToast("Klaida išsaugant: " + err.message, "error");
            } finally {
                if (saveBtn) saveBtn.textContent = "💾 Išsaugoti";
            }
        };
    }

    // 🗑️ KORTELĖS ŠALINIMO BOTTOM SHEET
    const delSheet = document.getElementById('sheet-card-del-jurgis');
    const closeDelSheet = () => delSheet?.classList.add('hidden');
    document.getElementById('btn-close-card-del-sheet')?.addEventListener('click', closeDelSheet);
    document.getElementById('btn-cancel-card-del-sheet')?.addEventListener('click', closeDelSheet);
    delSheet?.addEventListener('click', (e) => { if (e.target === delSheet) closeDelSheet(); });

    document.querySelectorAll('.btn-card-del-jurgis').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.getAttribute('data-card-del-jurgis');
            const tName = btn.getAttribute('data-card-del-name') || 'Traktorius';
            if (!delSheet) return;
            document.getElementById('card-del-doc-id').value = docId;
            document.getElementById('card-del-tractor-name').textContent = `„${tName}“`;
            delSheet.classList.remove('hidden');
        });
    });

    const confirmDelBtn = document.getElementById('btn-confirm-card-del-sheet');
    if (confirmDelBtn) {
        confirmDelBtn.onclick = async () => {
            const docId = document.getElementById('card-del-doc-id')?.value;
            if (!docId) return;
            confirmDelBtn.textContent = "⏳ Šalinama...";
            try {
                await db.collection("user_smart_devices").doc(docId).delete();
                closeDelSheet();
                showBottomToast("🗑️ Traktorius pašalintas iš technikos parko!");
            } catch (err) {
                showBottomToast("Klaida šalinant: " + err.message, "error");
            } finally {
                confirmDelBtn.textContent = "🗑️ Taip, pašalinti";
            }
        };
    }

    document.querySelectorAll('.btn-quick-unit-order').forEach(btn => {
        btn.addEventListener('click', () => {
            const unitName = btn.getAttribute('data-order-unit');
            switchTractorSubTab('orders', unitName);
        });
    });

    const closeSheet = () => {
        stopLiveTractorSimulation();
        isViewingHistoryMode = false;
        document.getElementById('ymd-calendar-popup')?.classList.add('hidden');
        sheet?.classList.add('hidden');
    };

    document.getElementById('btn-close-cockpit-sheet')?.addEventListener('click', closeSheet);
    sheet?.addEventListener('click', (e) => {
        if (e.target === sheet) {
            closeSheet();
            return;
        }
        if (e.target.closest('.btn-sheet-send-order-trigger')) {
            closeSheet();
            switchTractorSubTab('orders', activeUnit.name);
        }
    });
}

function updateSheetHeaderBadge(unit) {
    const badgeEl = document.getElementById('sheet-tractor-badge');
    const badgeWrap = document.getElementById('sheet-tractor-badge-wrap');
    const dotEl = document.getElementById('sheet-tractor-badge-dot');
    if (!badgeEl) return;

    if (unit.isJurgisGps) {
        const isOn = !!unit.isWorking;
        if (dotEl) dotEl.style.display = 'none';
        badgeEl.textContent = isOn ? '🟢 ĮJUNGTAS (ON)' : '⚪ IŠJUNGTAS (OFF)';
        if (badgeWrap) {
            badgeWrap.className = isOn
                ? 'px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-green-500/20 text-green-400 border border-green-500/40 flex items-center gap-1 shrink-0'
                : 'px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-slate-700/60 text-slate-300 border border-slate-600 flex items-center gap-1 shrink-0';
        }
    } else {
        if (dotEl) dotEl.style.display = '';
        badgeEl.textContent = unit.brandBadge;
        if (badgeWrap) {
            badgeWrap.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-green-500/20 text-green-400 border border-green-500/40 flex items-center gap-1 shrink-0';
        }
    }
}

function openCockpitBottomSheet(unit, fieldIdx) {
    const sheet = document.getElementById('tractor-cockpit-bottom-sheet');
    if (!sheet) return;

    const titleEl = document.getElementById('sheet-tractor-title');
    const iconEl = document.getElementById('sheet-tractor-icon');
    const legendEl = document.getElementById('hud-map-legend');
    const rightPanelEl = document.getElementById('cockpit-telemetry-panel');

    if (titleEl) titleEl.textContent = unit.name;
    if (iconEl) iconEl.textContent = unit.icon || '🚜';
    updateSheetHeaderBadge(unit);

    if (legendEl) {
        legendEl.textContent = unit.isJurgisGps
            ? 'Gyvas GPS maršrutas (Teltonika 4G LTE)'
            : 'AutoTrac™ AB linija (Padargas: 24 m)';
    }
    if (rightPanelEl) {
        rightPanelEl.innerHTML = renderRightCockpitPanelHtml(unit);
    }

    setupJurgisHistoryControls(unit);

    sheet.classList.remove('hidden');

    setTimeout(() => {
        initSheetMap(fieldIdx);
    }, 100);
}

function renderPopupCalendarGrid(onSelectDateCallback) {
    const gridEl = document.getElementById('cal-days-grid');
    const titleEl = document.getElementById('cal-month-year-label');
    if (!gridEl || !titleEl) return;

    const y = calendarState.viewYear;
    const m = calendarState.viewMonth;
    titleEl.textContent = `${LT_MONTH_NAMES[m]} ${y}`;

    const firstDayOfMonth = new Date(y, m, 1).getDay();
    const startOffset = (firstDayOfMonth + 6) % 7;
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const todayStr = getTodayYMD();

    let html = '';
    for (let i = 0; i < startOffset; i++) {
        html += `<div style="height: 32px;"></div>`;
    }

    for (let day = 1; day <= daysInMonth; day++) {
        const ymd = `${y}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const isSelected = ymd === calendarState.selectedDateStr;
        const isToday = ymd === todayStr;
        const hasTrack = !!calendarState.availableDaysMap[ymd];

        let btnStyle = 'height: 32px; border-radius: 8px; display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: pointer; position: relative; font-size: 12px; ';
        if (isSelected) {
            btnStyle += 'background: #16a34a; color: #ffffff; font-weight: 900; border: 1.5px solid #4ade80;';
        } else if (hasTrack) {
            btnStyle += 'background: rgba(34, 197, 94, 0.2); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.5); font-weight: 800;';
        } else if (isToday) {
            btnStyle += 'background: rgba(245, 158, 11, 0.15); color: #fbbf24; border: 1px solid #f59e0b; font-weight: 800;';
        } else {
            btnStyle += 'background: rgba(255, 255, 255, 0.04); color: #cbd5e1; border: 1px solid transparent;';
        }

        html += `
            <button type="button" data-cal-ymd="${ymd}" style="${btnStyle}" title="${hasTrack ? `Važiuota: ${calendarState.availableDaysMap[ymd].distanceKm || 0} km` : ymd}">
                <span>${day}</span>
                ${hasTrack ? `<span style="width: 4px; height: 4px; border-radius: 50%; background: #4ade80; position: absolute; bottom: 2px;"></span>` : ''}
            </button>
        `;
    }

    gridEl.innerHTML = html;

    gridEl.querySelectorAll('[data-cal-ymd]').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const chosenYmd = btn.getAttribute('data-cal-ymd');
            if (chosenYmd && typeof onSelectDateCallback === 'function') {
                onSelectDateCallback(chosenYmd);
            }
        };
    });
}

function positionCalendarPopupAboveButton(btnEl, popupEl) {
    if (!btnEl || !popupEl) return;
    const rect = btnEl.getBoundingClientRect();
    const popupHeight = 290;
    let topPx = rect.top - popupHeight - 8;
    if (topPx < 12) {
        topPx = rect.bottom + 8;
    }
    let leftPx = rect.left;
    if (leftPx + 285 > window.innerWidth) {
        leftPx = Math.max(10, window.innerWidth - 295);
    }
    popupEl.style.top = `${topPx}px`;
    popupEl.style.left = `${leftPx}px`;
}

function setupJurgisHistoryControls(unit) {
    const bar = document.getElementById('jurgis-history-bar');
    const dateInp = document.getElementById('inp-gps-history-date');
    const dateBtn = document.getElementById('btn-open-ymd-calendar');
    const dateLbl = document.getElementById('lbl-selected-ymd-date');
    const calPopup = document.getElementById('ymd-calendar-popup');
    const calPrevBtn = document.getElementById('cal-prev-month');
    const calNextBtn = document.getElementById('cal-next-month');
    const calTodayBtn = document.getElementById('cal-btn-today');
    const calCloseBtn = document.getElementById('cal-btn-close');

    const loadBtn = document.getElementById('btn-load-gps-history');
    const liveBtn = document.getElementById('btn-back-to-live-gps');
    const statsBadge = document.getElementById('history-day-stats-badge');
    const playBox = document.getElementById('history-playback-controls');
    const playBtn = document.getElementById('btn-play-history-track');
    const slider = document.getElementById('slider-history-playback');
    const timeLbl = document.getElementById('lbl-history-playback-time');
    const legendEl = document.getElementById('hud-map-legend');

    if (!bar) return;
    if (historyPlaybackTimer) {
        clearInterval(historyPlaybackTimer);
        historyPlaybackTimer = null;
    }

    if (!unit.isJurgisGps || !unit.imei) {
        bar.classList.add('hidden');
        bar.classList.remove('flex');
        return;
    }

    bar.classList.remove('hidden');
    bar.classList.add('flex');
    playBox?.classList.add('hidden');
    playBox?.classList.remove('flex');
    liveBtn?.classList.add('hidden');
    calPopup?.classList.add('hidden');
    if (statsBadge) {
        statsBadge.textContent = '';
        statsBadge.classList.add('hidden');
    }

    const todayStr = getTodayYMD();
    calendarState.selectedDateStr = todayStr;
    const [initY, initM] = todayStr.split('-').map(Number);
    calendarState.viewYear = initY;
    calendarState.viewMonth = initM - 1;
    calendarState.availableDaysMap = {};

    if (dateInp) dateInp.value = todayStr;
    if (dateLbl) dateLbl.textContent = todayStr;

    const setDateAndLoad = (ymdStr, autoTriggerLoad = true) => {
        calendarState.selectedDateStr = ymdStr;
        const [y, m] = ymdStr.split('-').map(Number);
        calendarState.viewYear = y;
        calendarState.viewMonth = m - 1;
        if (dateInp) dateInp.value = ymdStr;
        if (dateLbl) dateLbl.textContent = ymdStr;
        calPopup?.classList.add('hidden');
        renderPopupCalendarGrid(setDateAndLoad);
        if (autoTriggerLoad && loadBtn) loadBtn.click();
    };

    renderPopupCalendarGrid(setDateAndLoad);

    if (dateBtn) {
        dateBtn.onclick = (e) => {
            e.stopPropagation();
            const isHidden = calPopup?.classList.contains('hidden');
            if (isHidden) {
                calPopup?.classList.remove('hidden');
                renderPopupCalendarGrid(setDateAndLoad);
                positionCalendarPopupAboveButton(dateBtn, calPopup);
            } else {
                calPopup?.classList.add('hidden');
            }
        };
    }

    if (calPrevBtn) {
        calPrevBtn.onclick = (e) => {
            e.stopPropagation();
            calendarState.viewMonth--;
            if (calendarState.viewMonth < 0) {
                calendarState.viewMonth = 11;
                calendarState.viewYear--;
            }
            renderPopupCalendarGrid(setDateAndLoad);
        };
    }

    if (calNextBtn) {
        calNextBtn.onclick = (e) => {
            e.stopPropagation();
            calendarState.viewMonth++;
            if (calendarState.viewMonth > 11) {
                calendarState.viewMonth = 0;
                calendarState.viewYear++;
            }
            renderPopupCalendarGrid(setDateAndLoad);
        };
    }

    if (calTodayBtn) {
        calTodayBtn.onclick = (e) => {
            e.stopPropagation();
            setDateAndLoad(getTodayYMD(), true);
        };
    }

    if (calCloseBtn) {
        calCloseBtn.onclick = (e) => {
            e.stopPropagation();
            calPopup?.classList.add('hidden');
        };
    }

    const moveTractorToHistoryPoint = (idx) => {
        const pt = loadedHistoryPoints[idx];
        if (!pt) return;
        const [unixSec, lat, lng, spd] = pt;
        const timeStr = new Date(unixSec * 1000).toLocaleTimeString('lt-LT', { timeZone: 'Europe/Vilnius' });

        activeUnit.lat = lat;
        activeUnit.lng = lng;

        if (tractorMarker) {
            tractorMarker.setLatLng([lat, lng]);
            tractorMarker.setIcon(createTractorMapIcon(unit.name, spd));
        }
        if (timeLbl) {
            timeLbl.textContent = `🕒 ${timeStr} • ${Number(spd).toFixed(1)} km/h`;
        }
        const hudCoords = document.getElementById('hud-gps-coords');
        if (hudCoords) hudCoords.textContent = `📍 ${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
        const hudSpeed = document.getElementById('hud-speed');
        if (hudSpeed) hudSpeed.innerHTML = `${Number(spd).toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">km/h</span>`;
    };

    if (loadBtn) {
        loadBtn.onclick = async () => {
            const selectedDate = dateInp?.value || calendarState.selectedDateStr;
            if (!selectedDate) return;

            if (historyPlaybackTimer) {
                clearInterval(historyPlaybackTimer);
                historyPlaybackTimer = null;
                if (playBtn) playBtn.textContent = "▶️ Atkurti";
            }

            if (statsBadge) {
                statsBadge.textContent = `⏳ Kraunamas ${selectedDate} maršrutas...`;
                statsBadge.classList.remove('hidden');
            }
            try {
                const res = await fetch(`https://us-central1-neighborpm-b9968.cloudfunctions.net/getJurgisGpsHistory?imei=${encodeURIComponent(unit.imei)}&date=${encodeURIComponent(selectedDate)}`);
                const data = await res.json();

                if (data.daysSummary) {
                    calendarState.availableDaysMap = { ...calendarState.availableDaysMap, ...data.daysSummary };
                    renderPopupCalendarGrid(setDateAndLoad);
                }

                loadedHistoryPoints = data.points || [];
                const daySum = data.daysSummary?.[selectedDate];

                if (loadedHistoryPoints.length === 0) {
                    if (statsBadge) {
                        statsBadge.textContent = `⚪ ${selectedDate}: Judėjimo taškų nėra (0 km).`;
                        statsBadge.classList.remove('hidden');
                    }
                    playBox?.classList.add('hidden');
                    playBox?.classList.remove('flex');
                    return;
                }

                isViewingHistoryMode = true;
                const distKm = Number(daySum?.distanceKm ?? activeUnit.distanceKm ?? 0).toFixed(2);
                const engH = Number(daySum?.engineHours ?? 0).toFixed(1);
                if (statsBadge) {
                    statsBadge.textContent = `✅ ${selectedDate}: ${distKm} km • ${engH} val. (${loadedHistoryPoints.length} tašk.)`;
                    statsBadge.classList.remove('hidden');
                }
                if (legendEl) {
                    legendEl.textContent = `Istorinis maršrutas (${selectedDate} • ${distKm} km)`;
                }

                const latLngs = loadedHistoryPoints.map(p => [p[1], p[2]]);
                if (tractorTrailPolyline) {
                    tractorTrailPolyline.setLatLngs(latLngs);
                    tractorTrailPolyline.setStyle({ color: '#F59E0B', weight: 5 });
                }
                if (tractorMap && latLngs.length > 0) {
                    tractorMap.invalidateSize();
                    if (latLngs.length > 1) {
                        tractorMap.fitBounds(L.latLngBounds(latLngs), { padding: [35, 35], maxZoom: 18 });
                    } else {
                        tractorMap.setView(latLngs[0], 17);
                    }
                }

                liveBtn?.classList.remove('hidden');
                playBox?.classList.remove('hidden');
                playBox?.classList.add('flex');

                if (slider) {
                    slider.max = Math.max(0, loadedHistoryPoints.length - 1);
                    slider.value = Math.max(0, loadedHistoryPoints.length - 1);
                }
                moveTractorToHistoryPoint(loadedHistoryPoints.length - 1);
            } catch (err) {
                if (statsBadge) {
                    statsBadge.textContent = "❌ Klaida kraunant istoriją: " + err.message;
                    statsBadge.classList.remove('hidden');
                }
            }
        };
    }

    if (slider) {
        slider.oninput = () => {
            if (historyPlaybackTimer) {
                clearInterval(historyPlaybackTimer);
                historyPlaybackTimer = null;
                if (playBtn) playBtn.textContent = "▶️ Atkurti";
            }
            moveTractorToHistoryPoint(parseInt(slider.value, 10) || 0);
        };
    }

    if (playBtn) {
        playBtn.onclick = () => {
            if (historyPlaybackTimer) {
                clearInterval(historyPlaybackTimer);
                historyPlaybackTimer = null;
                playBtn.textContent = "▶️ Atkurti";
                return;
            }
            if (loadedHistoryPoints.length === 0) return;

            let curIdx = parseInt(slider?.value || '0', 10);
            if (curIdx >= loadedHistoryPoints.length - 1) curIdx = 0;

            playBtn.textContent = "⏸️ Pauzė";
            historyPlaybackTimer = setInterval(() => {
                if (curIdx >= loadedHistoryPoints.length) {
                    clearInterval(historyPlaybackTimer);
                    historyPlaybackTimer = null;
                    playBtn.textContent = "▶️ Atkurti";
                    return;
                }
                if (slider) slider.value = curIdx;
                moveTractorToHistoryPoint(curIdx);
                curIdx++;
            }, 120);
        };
    }

    if (liveBtn) {
        liveBtn.onclick = () => {
            isViewingHistoryMode = false;
            if (historyPlaybackTimer) {
                clearInterval(historyPlaybackTimer);
                historyPlaybackTimer = null;
                if (playBtn) playBtn.textContent = "▶️ Atkurti";
            }
            playBox?.classList.add('hidden');
            playBox?.classList.remove('flex');
            liveBtn.classList.add('hidden');

            const loc = activeUnit.realLocation;
            if (loc && loc.lat && loc.lng) {
                activeUnit.lat = loc.lat;
                activeUnit.lng = loc.lng;
                const liveTrail = (loc.trail && loc.trail.length > 0) ? loc.trail : [[loc.lat, loc.lng]];
                if (tractorTrailPolyline) {
                    tractorTrailPolyline.setStyle({ color: '#4ADE80', weight: 6 });
                    tractorTrailPolyline.setLatLngs(liveTrail);
                }
                if (tractorMarker) {
                    tractorMarker.setLatLng([loc.lat, loc.lng]);
                    tractorMarker.setIcon(createTractorMapIcon(activeUnit.name, activeUnit.speedKmh));
                }
                if (tractorMap) {
                    tractorMap.setView([loc.lat, loc.lng], 16, { animate: true });
                }
            }
            if (legendEl) legendEl.textContent = 'Gyvas GPS maršrutas (Teltonika 4G LTE)';
            if (statsBadge) {
                statsBadge.textContent = '🟢 Rodomas gyvas GPS maršrutas';
                statsBadge.classList.remove('hidden');
            }
            updateCockpitHud();
        };
    }
}

function initSheetMap(fieldIdx) {
    const mapEl = document.getElementById('deere-live-map');
    if (!mapEl || !window.L) return;

    if (tractorMap) {
        tractorMap.remove();
        tractorMap = null;
    }

    const fieldSel = document.getElementById('sel-sim-target-field');
    if (fieldSel) {
        if (localFieldsRef.length > 0) {
            fieldSel.innerHTML = localFieldsRef.map((f, idx) =>
                `<option value="${idx}" ${idx === fieldIdx ? 'selected' : ''}>📍 Laukas: ${f.name} (${Number(f.areaHa || 0).toFixed(2)} ha)</option>`
            ).join('');
        } else {
            fieldSel.innerHTML = `<option value="0">📍 Demonstracinis laukas</option>`;
        }
        fieldSel.onchange = (e) => {
            activeFieldIndex = parseInt(e.target.value, 10) || 0;
            setupFieldWaypoints(activeFieldIndex, true);
        };
    }

    tractorMap = L.map('deere-live-map', {
        center: [activeUnit.lat, activeUnit.lng],
        zoom: 16,
        zoomControl: true
    });

    // 🎯 CENTRUOTI GPS MYGTUKAS (TIK IKONĖLĖ KAIRĖJE ŽEMĖLAPIO VIDUJE PO + / -)
    const CenterControl = L.Control.extend({
        options: { position: 'topleft' },
        onAdd: function () {
            const btn = L.DomUtil.create('button', 'leaflet-bar leaflet-control');
            btn.type = 'button';
            btn.id = 'btn-center-tractor-map';
            btn.title = 'Centruoti GPS';
            btn.innerHTML = '🎯';
            btn.style.cssText = 'width: 32px; height: 32px; background: rgba(15, 20, 15, 0.94); color: #FFFFFF; border: 1.5px solid #22C55E; border-radius: 8px; font-size: 16px; cursor: pointer; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 12px rgba(0,0,0,0.65); margin-top: 6px;';
            L.DomEvent.disableClickPropagation(btn);
            btn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (tractorMap && activeUnit.lat && activeUnit.lng) {
                    tractorMap.invalidateSize();
                    tractorMap.setView([activeUnit.lat, activeUnit.lng], 17, { animate: true });
                }
            };
            return btn;
        }
    });
    tractorMap.addControl(new CenterControl());

    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: activeUnit.isJurgisGps ? '© Esri Satellite & JurgisAgro GPS' : '© Esri Satellite & John Deere JDLink'
    }).addTo(tractorMap);

    fieldPolygonsLayer = L.layerGroup().addTo(tractorMap);
    drawUserFieldsOnTractorMap();

    tractorTrailPolyline = L.polyline([], {
        color: '#4ADE80',
        weight: 6,
        opacity: 0.9,
        lineCap: 'round'
    }).addTo(tractorMap);

    tractorMarker = L.marker([activeUnit.lat, activeUnit.lng], {
        icon: createTractorMapIcon(activeUnit.name, activeUnit.speedKmh),
        zIndexOffset: 1000
    }).addTo(tractorMap);

    setTimeout(() => {
        if (tractorMap) tractorMap.invalidateSize();
    }, 150);

    // 1. JEI TURIME TIKRAS GPS KOORDINATES
    if (activeUnit.realLocation && activeUnit.realLocation.lat && activeUnit.realLocation.lng) {
        const loc = activeUnit.realLocation;
        activeUnit.lat = loc.lat;
        activeUnit.lng = loc.lng;
        activeUnit.heading = loc.heading || 0;
        if (!activeUnit.isJurgisGps) {
            activeUnit.status = "JDLink™ Tikras GPS";
        }

        if (fieldSel) fieldSel.classList.add('hidden');

        const realTrail = (loc.trail && loc.trail.length > 0) ? loc.trail : [[loc.lat, loc.lng]];
        if (tractorTrailPolyline) tractorTrailPolyline.setLatLngs(realTrail);
        if (tractorMarker) {
            tractorMarker.setLatLng([loc.lat, loc.lng]);
            tractorMarker.setIcon(createTractorMapIcon(activeUnit.name, activeUnit.speedKmh));
        }
        if (tractorMap) {
            tractorMap.setView([loc.lat, loc.lng], 16, { animate: true });
        }
        updateCockpitHud();
    }
    // 2. JEI TELTONIKA DAR NEATSIUNTĖ 1-OJO SIGNALO
    else if (activeUnit.isJurgisGps) {
        if (fieldSel) fieldSel.classList.add('hidden');
        if (tractorMarker) tractorMarker.setLatLng([activeUnit.lat, activeUnit.lng]);
        if (tractorMap) tractorMap.setView([activeUnit.lat, activeUnit.lng], 13);
        updateCockpitHud();
    }
    // 3. DEMO SIMULIACIJA TIK JOHN DEERE BE REALAUS GPS
    else {
        if (fieldSel) fieldSel.classList.remove('hidden');
        setupFieldWaypoints(fieldIdx, true);
        startLiveSimulation();
    }
}

function drawUserFieldsOnTractorMap() {
    if (!fieldPolygonsLayer) return;
    fieldPolygonsLayer.clearLayers();

    localFieldsRef.forEach((f, idx) => {
        const coords = (f.polygonCoordinates || []).map(p => [
            Number(Array.isArray(p) ? p[0] : p.lat),
            Number(Array.isArray(p) ? p[1] : p.lng)
        ]).filter(c => c[0] && c[1]);

        if (coords.length >= 3) {
            const isSelected = idx === activeFieldIndex;
            const poly = L.polygon(coords, {
                color: isSelected ? '#FACC15' : '#4ADE80',
                weight: isSelected ? 3 : 2,
                fillColor: isSelected ? '#22C55E' : '#16A34A',
                fillOpacity: isSelected ? 0.22 : 0.12
            }).addTo(fieldPolygonsLayer);

            poly.bindTooltip(`🌾 ${f.name} (${Number(f.areaHa || 0).toFixed(2)} ha)`, { sticky: true });
        }
    });
}

function createTractorMapIcon(name, speed) {
    return L.divIcon({
        className: 'custom-jd-tractor-marker',
        html: `
            <div style="position: relative; display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -50%);">
                <div style="background: rgba(15, 23, 15, 0.94); color: #4ADE80; border: 1.5px solid #22C55E; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 900; white-space: nowrap; margin-bottom: 4px; box-shadow: 0 4px 12px rgba(0,0,0,0.7); font-family: monospace;">
                    ${activeUnit.icon || '🚜'} ${name} • ${Number(speed).toFixed(1)} km/h
                </div>
                <div style="width: 44px; height: 44px; border-radius: 50%; background: radial-gradient(circle, #16A34A 0%, #14532D 100%); border: 3px solid #FACC15; box-shadow: 0 0 22px rgba(34, 197, 94, 0.9); display: flex; align-items: center; justify-content: center; font-size: 22px;">
                    ${activeUnit.icon || '🚜'}
                </div>
            </div>
        `,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
    });
}

function setupFieldWaypoints(fieldIdx, centerMap = true) {
    drawUserFieldsOnTractorMap();

    const f = localFieldsRef[fieldIdx];
    let coords = [];

    if (f && f.polygonCoordinates && f.polygonCoordinates.length >= 3) {
        coords = f.polygonCoordinates.map(p => [
            Number(Array.isArray(p) ? p[0] : p.lat),
            Number(Array.isArray(p) ? p[1] : p.lng)
        ]).filter(c => c[0] && c[1]);
        activeUnit.fieldName = f.name;
    } else {
        coords = [
            [55.2895, 23.9720],
            [55.2895, 23.9770],
            [55.2875, 23.9770],
            [55.2875, 23.9720]
        ];
        activeUnit.fieldName = "Laukas #1";
    }

    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    coords.forEach(([lat, lng]) => {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
    });

    const padLat = (maxLat - minLat) * 0.15;
    const padLng = (maxLng - minLng) * 0.15;
    const sLat = minLat + padLat;
    const eLat = maxLat - padLat;
    const sLng = minLng + padLng;
    const eLng = maxLng - padLng;

    const passes = 6;
    simWaypoints = [];
    for (let i = 0; i < passes; i++) {
        const frac = i / (passes - 1);
        const curLat = sLat + (eLat - sLat) * frac;
        if (i % 2 === 0) {
            simWaypoints.push([curLat, sLng]);
            simWaypoints.push([curLat, eLng]);
        } else {
            simWaypoints.push([curLat, eLng]);
            simWaypoints.push([curLat, sLng]);
        }
    }

    simWaypointIdx = 0;
    simProgress = 0.25;
    const pA = simWaypoints[0];
    const pB = simWaypoints[1];
    activeUnit.lat = pA[0] + (pB[0] - pA[0]) * simProgress;
    activeUnit.lng = pA[1] + (pB[1] - pA[1]) * simProgress;
    simTrailCoords = [pA, [activeUnit.lat, activeUnit.lng]];

    if (tractorTrailPolyline) tractorTrailPolyline.setLatLngs(simTrailCoords);
    if (tractorMarker) tractorMarker.setLatLng([activeUnit.lat, activeUnit.lng]);
    if (centerMap && tractorMap) {
        tractorMap.invalidateSize();
        const bounds = L.latLngBounds(coords);
        tractorMap.fitBounds(bounds, { padding: [35, 35], maxZoom: 17 });
    }
    updateCockpitHud();
}

function startLiveSimulation() {
    if (simTimer) clearInterval(simTimer);

    simTimer = setInterval(() => {
        if (simWaypoints.length < 2) return;

        const nextIdx = (simWaypointIdx + 1) % simWaypoints.length;
        const isHeadlandTurn = simWaypointIdx % 2 === 1;
        simProgress += isHeadlandTurn ? 0.08 : 0.025;

        if (simProgress >= 1) {
            simProgress = 0;
            simWaypointIdx = nextIdx;
        }

        const curA = simWaypoints[simWaypointIdx];
        const curB = simWaypoints[(simWaypointIdx + 1) % simWaypoints.length];

        const newLat = curA[0] + (curB[0] - curA[0]) * simProgress;
        const newLng = curA[1] + (curB[1] - curA[1]) * simProgress;

        const dLat = curB[0] - curA[0];
        const dLng = curB[1] - curA[1];
        let angle = Math.atan2(dLng, dLat) * (180 / Math.PI);
        if (angle < 0) angle += 360;

        activeUnit.lat = newLat;
        activeUnit.lng = newLng;
        activeUnit.heading = Math.round(angle);

        if (isHeadlandTurn) {
            activeUnit.speedKmh = +(5.2 + Math.random() * 0.6).toFixed(1);
            activeUnit.rpm = Math.round(1450 + Math.random() * 60);
            activeUnit.engineLoadPct = Math.round(48 + Math.random() * 8);
            activeUnit.fuelRateLh = +(21.5 + Math.random() * 2.0).toFixed(1);
            activeUnit.status = "Apsisuka galulaukėje";
        } else {
            activeUnit.speedKmh = +(9.2 + Math.random() * 0.7).toFixed(1);
            activeUnit.rpm = Math.round(1820 + Math.random() * 50);
            activeUnit.engineLoadPct = Math.round(74 + Math.random() * 9);
            activeUnit.fuelRateLh = +(35.8 + Math.random() * 2.4).toFixed(1);
            activeUnit.status = "Dirba lauke (AutoTrac™ RTK)";
        }

        activeUnit.workedAreaHa = +(activeUnit.workedAreaHa + 0.01).toFixed(2);
        activeUnit.engineHours = +(activeUnit.engineHours + 0.0003).toFixed(2);

        simTrailCoords.push([newLat, newLng]);
        if (simTrailCoords.length > 140) simTrailCoords.shift();

        if (tractorMarker) {
            tractorMarker.setLatLng([newLat, newLng]);
            tractorMarker.setIcon(createTractorMapIcon(activeUnit.name, activeUnit.speedKmh));
        }
        if (tractorTrailPolyline) {
            tractorTrailPolyline.setLatLngs(simTrailCoords);
        }

        updateCockpitHud();
    }, 1000);
}

function updateCockpitHud() {
    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = val;
    };

    setTxt('hud-gps-coords', `📍 ${activeUnit.lat.toFixed(5)}, ${activeUnit.lng.toFixed(5)}`);
    setTxt('hud-heading', `🧭 Kryptis: ${activeUnit.heading}°`);
    setTxt('hud-speed', `${activeUnit.speedKmh.toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">km/h</span>`);
    setTxt('hud-eng-hours', `${Number(activeUnit.engineHours).toFixed(1)} h`);

    if (activeUnit.isJurgisGps) {
        setTxt('hud-voltage', `${activeUnit.batteryVolts.toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">V</span>`);
        return;
    }

    setTxt('hud-work-status', `🟢 ${activeUnit.status || 'Dirba lauke'}`);
    setTxt('hud-rpm', `${activeUnit.rpm} <span class="text-xs font-sans font-bold text-slate-400">RPM</span>`);

    const liters = Math.round((activeUnit.fuelLevelPct / 100) * (activeUnit.fuelTankCapL || 725));
    setTxt('hud-fuel-pct', `${activeUnit.fuelLevelPct}% (${liters} L)`);
    setTxt('hud-load-pct', `${activeUnit.engineLoadPct}%`);
    setTxt('hud-def-pct', `${activeUnit.defLevelPct}%`);

    const fuelBar = document.getElementById('bar-fuel-pct');
    if (fuelBar) fuelBar.style.width = `${activeUnit.fuelLevelPct}%`;
    const loadBar = document.getElementById('bar-load-pct');
    if (loadBar) loadBar.style.width = `${activeUnit.engineLoadPct}%`;
    const defBar = document.getElementById('bar-def-pct');
    if (defBar) defBar.style.width = `${activeUnit.defLevelPct}%`;

    setTxt('hud-fuel-rate', `${activeUnit.fuelRateLh} l/val.`);
    setTxt('hud-coolant', `${activeUnit.coolantTempC} °C`);
    setTxt('hud-vra-rate', `${activeUnit.currentVraRate} kg/ha`);
    setTxt('hud-worked-ha', `${activeUnit.workedAreaHa.toFixed(2)} ha`);
    setTxt('hud-voltage', `${activeUnit.batteryVolts} V`);
}

export function liveUpdateOpenCockpitIfMatch(realMachines = []) {
    const sheet = document.getElementById('tractor-cockpit-bottom-sheet');
    if (!sheet || sheet.classList.contains('hidden') || !activeUnit) return;

    if (isViewingHistoryMode) return;

    const fleet = getActiveFleetList(realMachines);
    const updated = fleet.find(u => u.id === activeUnit.id);
    if (!updated) return;

    activeUnit = {
        ...activeUnit,
        ...updated,
        lat: updated.realLocation?.lat || activeUnit.lat,
        lng: updated.realLocation?.lng || activeUnit.lng,
        heading: updated.realLocation?.heading ?? activeUnit.heading
    };

    updateSheetHeaderBadge(activeUnit);

    const rightPanelEl = document.getElementById('cockpit-telemetry-panel');
    if (rightPanelEl) {
        rightPanelEl.innerHTML = renderRightCockpitPanelHtml(activeUnit);
    }
    if (tractorMarker && activeUnit.lat && activeUnit.lng) {
        tractorMarker.setLatLng([activeUnit.lat, activeUnit.lng]);
        tractorMarker.setIcon(createTractorMapIcon(activeUnit.name, activeUnit.speedKmh));
    }
    if (tractorTrailPolyline && activeUnit.realLocation?.trail?.length > 0) {
        tractorTrailPolyline.setLatLngs(activeUnit.realLocation.trail);
    }
    updateCockpitHud();
}