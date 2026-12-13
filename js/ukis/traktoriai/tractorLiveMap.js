import { switchTractorSubTab } from './tractorsTab.js';
import { renderTractorCardModalsHtml, bindTractorCardModalsEvents } from './tractorCardModals.js';
import {
    getTodayYMD,
    formatGpsTimestamp,
    stopHistoryPlayback,
    isInHistoryMode,
    setHistoryMode,
    renderHistoryBarHtml,
    renderCalendarPopupHtml,
    setupJurgisHistoryControls
} from './tractorHistoryCalendar.js';

let tractorMap = null;
let tractorMarker = null;
let tractorTrailPolyline = null;
let fieldPolygonsLayer = null;
let activeFieldIndex = 0;
let localFieldsRef = [];
let activeUnit = null;

export function setLiveTractorVraRate(rate) {
    if (rate && activeUnit) {
        activeUnit.currentVraRate = rate;
        updateCockpitHud();
    }
}

export function stopLiveTractorSimulation() {
    stopHistoryPlayback();
}

function getActiveFleetList(realMachines = []) {
    if (!realMachines || realMachines.length === 0) return [];

    return realMachines.map(m => {
        const isComb = (m.category || '').toLowerCase().includes('combine')
            || (m.name || '').toLowerCase().includes('s7')
            || (m.name || '').toLowerCase().includes('kombain');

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
                name: m.name || 'Traktorius',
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
            const hasLoc = !!(m.location && m.location.lat && m.location.lng);
            return {
                id: m.id,
                brand: 'claas',
                isClaas: true,
                isJurgisGps: false,
                name: m.name || `CLAAS ${m.model || ''}`.trim(),
                brandBadge: "🟢 CLAAS Connect™",
                terminalName: m.terminalName || (isComb ? "CLAAS CEMIS™ 1200 • CEMOS" : "CLAAS CEMIS™ 1200 • CEBIS"),
                icon: isComb ? '🌾' : '🚜',
                vin: m.vin || "CLAAS-TELEMATICS",
                model: m.model || `${m.make || 'CLAAS'}`,
                gpsReceiver: m.gpsReceiver || "CLAAS SATCOR™ RTK",
                transmissionLabel: m.transmissionLabel || (isComb ? "TERRA TRAC™" : "CMATIC™"),
                engineLabel: m.engineLabel || "CLAAS Telematics",
                isWorking: hasLoc && Number(m.speedKmh ?? 0) > 0.5,
                status: hasLoc ? 'CLAAS Connect™ GPS' : 'Laukiama GPS signalo',
                speedKmh: Number(m.speedKmh ?? 0),
                rpm: Number(m.rpm ?? 0),
                engineLoadPct: Number(m.engineLoadPct ?? 0),
                fuelLevelPct: Number(m.fuelLevelPct ?? 0),
                fuelTankCapL: Number(m.fuelTankCapL ?? (isComb ? 1150 : 455)),
                fuelRateLh: Number(m.fuelRateLh ?? 0),
                coolantTempC: Number(m.coolantTempC ?? 0),
                defLevelPct: Number(m.defLevelPct ?? 0),
                batteryVolts: Number(m.batteryVolts ?? 0),
                engineHours: m.engineHours ? parseFloat(m.engineHours) : 0,
                distanceKm: Number(m.distanceKm ?? 0),
                currentVraRate: Number(m.currentVraRate ?? 0),
                workedAreaHa: Number(m.workedAreaHa ?? 0),
                realLocation: m.location || null
            };
        }

        // 🦌 JOHN DEERE / OEM TELEMETRIJA
        const hasLoc = !!(m.location && m.location.lat && m.location.lng);
        return {
            id: m.id,
            isJurgisGps: false,
            name: m.name || `${m.make || 'John Deere'} ${m.model || ''}`.trim(),
            brandBadge: "🦌 JDLink™ Online",
            terminalName: isComb ? "CommandCenter™ G5Plus" : "CommandCenter™ 4600",
            icon: isComb ? '🌾' : '🚜',
            vin: m.vin || "JDLink",
            model: `${m.make || 'John Deere'} ${m.model || ''}`.trim(),
            gpsReceiver: "StarFire™ RTK",
            isWorking: hasLoc && Number(m.speedKmh ?? 0) > 0.5,
            status: hasLoc ? 'JDLink™ Tikras GPS' : 'Laukiama GPS signalo',
            speedKmh: Number(m.speedKmh ?? 0),
            rpm: Number(m.rpm ?? 0),
            engineLoadPct: Number(m.engineLoadPct ?? 0),
            fuelLevelPct: Number(m.fuelLevelPct ?? 0),
            fuelTankCapL: Number(m.fuelTankCapL ?? (isComb ? 1250 : 725)),
            fuelRateLh: Number(m.fuelRateLh ?? 0),
            coolantTempC: Number(m.coolantTempC ?? 0),
            defLevelPct: Number(m.defLevelPct ?? 0),
            batteryVolts: Number(m.batteryVolts ?? 0),
            engineHours: m.engineHours ? parseFloat(m.engineHours) : 0,
            distanceKm: Number(m.distanceKm ?? 0),
            currentVraRate: Number(m.currentVraRate ?? 0),
            workedAreaHa: Number(m.workedAreaHa ?? 0),
            realLocation: m.location || null
        };
    });
}

function getVoltageStatusMeta(volts) {
    const v = Number(volts || 0);
    if (v >= 13.2) return { text: '⚡ Krauna', fullText: '⚡ Generatorius krauna', cls: 'text-green-600 dark:text-green-400' };
    if (v >= 12.2) return { text: '🔋 Akum. OK', fullText: '🔋 Akumuliatorius OK', cls: 'text-amber-500' };
    if (v > 0) return { text: '⚠️ Žema!', fullText: '⚠️ Žema įtampa!', cls: 'text-red-500' };
    return { text: '---', fullText: 'Nėra duomenų', cls: 'text-slate-400' };
}

function renderRightCockpitPanelHtml(unit) {
    if (unit.isJurgisGps) {
        const vMeta = getVoltageStatusMeta(unit.batteryVolts);
        const loc = unit.realLocation;
        const lastTimeStr = formatGpsTimestamp(loc?.timestamp);
        const isOn = !!unit.isWorking;
        const statusBadgeStyle = isOn
            ? 'background: rgba(34,197,94,0.16); color: #16A34A; border: 1px solid rgba(34,197,94,0.45);'
            : 'background: rgba(100,116,139,0.14); color: var(--text-main); border: 1px solid rgba(100,116,139,0.35);';

        return `
            <div class="cockpit-top-kpis space-y-2.5">
                <div class="cockpit-desktop-only border-b border-tractorBorder/70 pb-2.5 flex items-center justify-between gap-2">
                    <div>
                        <span id="hud-terminal-brand" class="text-[10px] font-black uppercase tracking-widest text-green-600 dark:text-green-500 block">JurgisAgro GPS • Teltonika FMC920</span>
                        <h4 class="font-oswald text-base font-bold uppercase" style="color: var(--text-main);">Gyva GPS Telemetrija</h4>
                    </div>
                    <span id="hud-work-status" style="${statusBadgeStyle}" class="px-2.5 py-1 rounded-lg text-[11px] font-extrabold shrink-0">
                        ${isOn ? '🟢 VARIKLIS DIRBA' : '⚪ STOVI (OFF)'}
                    </span>
                </div>

                <div class="cockpit-kpi-grid">
                    <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-2.5 sm:p-3 text-center flex flex-col justify-center">
                        <span class="text-[9px] sm:text-[10px] text-slate-400 uppercase font-bold block">Važiavimo Greitis</span>
                        <div class="font-oswald text-2xl sm:text-3xl font-black text-green-600 dark:text-green-400 mt-0.5 leading-tight" id="hud-speed">${unit.speedKmh.toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">km/h</span></div>
                    </div>

                    <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-2.5 sm:p-3 text-center flex flex-col justify-center">
                        <span class="text-[9px] sm:text-[10px] text-slate-400 uppercase font-bold block">Akumuliatorius</span>
                        <div class="font-oswald text-2xl sm:text-3xl font-black ${vMeta.cls} mt-0.5 leading-tight" id="hud-voltage">${unit.batteryVolts.toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">V</span></div>
                        <span class="text-[9px] sm:text-[10px] ${vMeta.cls} block mt-0.5 font-bold">${vMeta.fullText}</span>
                    </div>

                    <div class="cockpit-ignition-card cockpit-desktop-block bg-tractorSurface border border-tractorBorder rounded-xl p-2.5 sm:p-3">
                        <span class="text-[10px] text-slate-400 uppercase font-bold block">Degimo Būsena</span>
                        <strong class="font-bold text-xs sm:text-sm block mt-0.5 ${isOn ? 'text-green-600 dark:text-green-400' : ''}" style="${isOn ? '' : 'color: var(--text-main);'}">${isOn ? '🟢 ĮJUNGTAS (ON)' : '⚪ IŠJUNGTAS (OFF)'}</strong>
                    </div>
                </div>
            </div>

            <div class="cockpit-bottom-details space-y-2.5">
                <div class="cockpit-stats-grid text-xs">
                    <div class="bg-tractorSurface p-2.5 sm:p-3 rounded-xl border border-tractorBorder">
                        <span class="text-[10px] text-slate-400 uppercase font-bold block">Moto-valandos</span>
                        <strong id="hud-eng-hours" class="font-mono font-bold text-sm block mt-0.5" style="color: var(--text-main);">${Number(unit.engineHours).toFixed(1)} h</strong>
                    </div>
                    <div class="bg-tractorSurface p-2.5 sm:p-3 rounded-xl border border-tractorBorder">
                        <span class="text-[10px] text-slate-400 uppercase font-bold block">Nuvažiuota (GPS)</span>
                        <strong class="font-mono font-bold text-sm text-sky-600 dark:text-sky-400 block mt-0.5">${Number(unit.distanceKm || 0).toFixed(1)} km</strong>
                    </div>
                </div>

                <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-3 text-xs space-y-1.5">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-slate-400">🕒 Paskutinis GPS paketas:</span>
                        <strong class="font-mono text-green-600 dark:text-green-400 text-right">${lastTimeStr}</strong>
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

    const liters = Math.round(((unit.fuelLevelPct || 0) / 100) * (unit.fuelTankCapL || 725));
    const isWorking = !!unit.isWorking;
    const oemBadgeStyle = isWorking
        ? 'background: rgba(34,197,94,0.16); color: #16A34A; border: 1px solid rgba(34,197,94,0.45);'
        : 'background: rgba(100,116,139,0.14); color: var(--text-main); border: 1px solid rgba(100,116,139,0.35);';

    return `
        <div class="cockpit-top-kpis space-y-2.5">
            <div class="cockpit-desktop-only border-b border-tractorBorder/70 pb-2.5 flex items-center justify-between">
                <div>
                    <span id="hud-terminal-brand" class="text-[10px] font-black uppercase tracking-widest text-green-600 dark:text-green-500 block">${unit.terminalName || 'CommandCenter™'}</span>
                    <h4 class="font-oswald text-base font-bold uppercase" style="color: var(--text-main);">Kabinos Telemetrija</h4>
                </div>
                <span id="hud-work-status" style="${oemBadgeStyle}" class="px-2.5 py-1 rounded-lg text-[11px] font-extrabold">
                    ${isWorking ? '🟢 DIRBA LAUKE' : `⚪ ${unit.status || 'STOVI'}`}
                </span>
            </div>

            <div class="grid grid-cols-2 gap-2.5">
                <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-3 text-center">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Važiavimo Greitis</span>
                    <div class="font-oswald text-2xl sm:text-3xl font-black text-green-600 dark:text-green-400 mt-0.5" id="hud-speed">${unit.speedKmh.toFixed(1)} <span class="text-xs font-sans font-bold text-slate-400">km/h</span></div>
                    <span class="text-[10px] text-slate-400 block mt-0.5">${unit.transmissionLabel || 'AutoPowr™'}</span>
                </div>
                <div class="bg-tractorSurface border border-tractorBorder rounded-xl p-3 text-center">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Variklio Sūkiai</span>
                    <div class="font-oswald text-2xl sm:text-3xl font-black text-amber-500 mt-0.5" id="hud-rpm">${unit.rpm} <span class="text-xs font-sans font-bold text-slate-400">RPM</span></div>
                    <span class="text-[10px] text-slate-400 block mt-0.5">${unit.engineLabel || 'JDLink™'}</span>
                </div>
            </div>
        </div>

        <div class="cockpit-bottom-details space-y-2.5">
            <div class="space-y-2.5 bg-tractorSurface border border-tractorBorder rounded-xl p-3 text-xs">
                <div>
                    <div class="flex justify-between font-bold mb-1">
                        <span class="text-slate-400">⛽ Kuro bakas (Dyzelinas)</span>
                        <span id="hud-fuel-pct" class="text-green-600 dark:text-green-400 font-mono">${unit.fuelLevelPct}% (${liters} L)</span>
                    </div>
                    <div class="w-full h-2.5 bg-zinc-800 rounded-full overflow-hidden">
                        <div id="bar-fuel-pct" class="h-full bg-green-500 rounded-full transition-all duration-300" style="width: ${unit.fuelLevelPct}%;"></div>
                    </div>
                </div>

                <div>
                    <div class="flex justify-between font-bold mb-1">
                        <span class="text-slate-400">🔥 Variklio apkrova</span>
                        <span id="hud-load-pct" class="text-amber-500 font-mono">${unit.engineLoadPct}%</span>
                    </div>
                    <div class="w-full h-2.5 bg-zinc-800 rounded-full overflow-hidden">
                        <div id="bar-load-pct" class="h-full bg-amber-500 rounded-full transition-all duration-300" style="width: ${unit.engineLoadPct}%;"></div>
                    </div>
                </div>

                <div>
                    <div class="flex justify-between font-bold mb-1">
                        <span class="text-slate-400">💧 AdBlue® (DEF) lygis</span>
                        <span id="hud-def-pct" class="text-sky-500 font-mono">${unit.defLevelPct}%</span>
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
                    <strong id="hud-coolant" class="font-mono font-bold text-sm text-green-600 dark:text-green-400">${unit.coolantTempC} °C</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">VRA Norma (ISOBUS)</span>
                    <strong id="hud-vra-rate" class="font-mono font-bold text-sm text-amber-500">${unit.currentVraRate} kg/ha</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Nudirbta Lauke</span>
                    <strong id="hud-worked-ha" class="font-mono font-bold text-sm text-green-600 dark:text-green-400">${unit.workedAreaHa.toFixed(2)} ha</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Moto-valandos</span>
                    <strong id="hud-eng-hours" class="font-mono font-bold text-sm" style="color: var(--text-main);">${Number(unit.engineHours).toFixed(1)} h</strong>
                </div>
                <div class="bg-tractorSurface p-2.5 rounded-xl border border-tractorBorder">
                    <span class="text-[10px] text-slate-400 uppercase font-bold block">Akumuliatorius</span>
                    <strong id="hud-voltage" class="font-mono font-bold text-sm text-green-600 dark:text-green-400">${unit.batteryVolts} V</strong>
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
                <span class="text-4xl block">🚜</span>
                <h3 class="font-oswald text-xl font-bold uppercase" style="color: var(--text-main);">Technikos Parkas Tuščias</h3>
                <p class="text-xs text-slate-400 max-w-md mx-auto">
                    Prijunkite savo John Deere, CLAAS paskyrą arba JurgisAgro GPS trekerį skirtuke <strong>„3. Cloud Integracijos“</strong>.
                </p>
            </div>
        `;
    }

    const todayYmd = getTodayYMD();

    const cardsHtml = fleet.map((unit, idx) => {
        const fieldIdx = idx % Math.max(1, userFields.length);

        const statusStyle = unit.isWorking
            ? 'background: rgba(34,197,94,0.16); color: #16A34A; border: 1px solid rgba(34,197,94,0.45);'
            : 'background: rgba(100,116,139,0.14); color: var(--text-main); border: 1px solid rgba(100,116,139,0.35);';

        if (unit.isJurgisGps) {
            const vMeta = getVoltageStatusMeta(unit.batteryVolts);
            const locText = unit.realLocation
                ? `${unit.realLocation.lat.toFixed(4)}, ${unit.realLocation.lng.toFixed(4)}`
                : 'Laukiama GPS';

            return `
                <div class="card-open-unit-cockpit bg-tractorSurface border-2 ${unit.isWorking ? 'border-green-500/60' : 'border-tractorBorder'} hover:border-tractorPrimary rounded-2xl px-4 py-3 shadow-sm hover:shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition cursor-pointer" data-open-cockpit="${unit.id}" data-field-idx="${fieldIdx}">
                    <div class="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                        <div class="w-11 h-11 rounded-xl bg-tractorBg border border-tractorBorder flex items-center justify-center text-2xl shrink-0">
                            ${unit.icon}
                        </div>

                        <div class="min-w-0 flex-1 space-y-1">
                            <div class="flex flex-wrap items-center gap-2">
                                <h3 class="font-oswald text-base sm:text-lg font-bold tracking-wide uppercase leading-tight" style="color: var(--text-main);">
                                    ${unit.name}
                                </h3>
                                <span class="text-[11px] bg-tractorBg px-2 py-0.5 rounded-md font-mono text-slate-400 border border-tractorBorder">
                                    ${unit.model}
                                </span>
                                <span style="${statusStyle}" class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide shrink-0">
                                    ${unit.isWorking ? '🟢 Dirba' : '⚪ Stovi (OFF)'}
                                </span>
                            </div>

                            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                <span>🚀 <strong class="font-mono text-green-600 dark:text-green-400">${unit.speedKmh.toFixed(1)} km/h</strong></span>
                                <span class="text-slate-400">•</span>
                                <span>🔋 <strong class="font-mono ${vMeta.cls}">${unit.batteryVolts.toFixed(1)} V</strong></span>
                                <span class="text-slate-400">•</span>
                                <span>⏱️ <strong class="font-mono" style="color: var(--text-main);">${unit.engineHours.toFixed(1)} h</strong></span>
                                <span class="text-slate-400">•</span>
                                <span>🛣️ <strong class="font-mono text-sky-600 dark:text-sky-400">${Number(unit.distanceKm || 0).toFixed(1)} km</strong></span>
                                <span class="text-slate-400 hidden sm:inline">•</span>
                                <span class="text-[11px] text-slate-400 font-mono hidden sm:inline">📍 ${locText}</span>
                            </div>
                        </div>
                    </div>

                    <div class="flex items-center justify-end gap-1.5 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-tractorBorder/60">
                        <button type="button" data-open-cockpit="${unit.id}" data-field-idx="${fieldIdx}" style="background-color: #2E7D32; color: #FFFFFF;" class="btn-open-unit-cockpit flex-1 lg:flex-none h-9 px-3.5 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap">
                            <span>📡</span> <span>GPS Pultas</span>
                        </button>
                        <button type="button" data-order-unit="${unit.name}" class="btn-quick-unit-order h-9 px-3 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap" style="color: var(--text-main);" title="Siųsti darbo užduotį">
                            📋 Užduotis
                        </button>
                        <button type="button" data-card-edit-jurgis="${unit.id}" class="btn-card-edit-jurgis w-9 h-9 bg-tractorBg hover:bg-tractorCard border border-tractorBorder text-amber-500 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center shrink-0" title="Redaguoti traktorių">
                            ✏️
                        </button>
                        <button type="button" data-card-del-jurgis="${unit.id}" data-card-del-name="${unit.name}" class="btn-card-del-jurgis w-9 h-9 bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white border border-red-500/30 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center shrink-0" title="Pašalinti traktorių">
                            🗑️
                        </button>
                    </div>
                </div>
            `;
        }

        // 🦌 JOHN DEERE / CLAAS KOMPAKTIŠKA EILUTĖ
        const liters = Math.round((unit.fuelLevelPct / 100) * (unit.fuelTankCapL || 725));
        const locText = unit.realLocation
            ? `${unit.realLocation.lat.toFixed(4)}, ${unit.realLocation.lng.toFixed(4)}`
            : 'Laukiama GPS';

        return `
            <div class="card-open-unit-cockpit bg-tractorSurface border-2 border-tractorBorder hover:border-tractorPrimary rounded-2xl px-4 py-3 shadow-sm hover:shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-3 transition cursor-pointer" data-open-cockpit="${unit.id}" data-field-idx="${fieldIdx}">
                <div class="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                    <div class="w-11 h-11 rounded-xl bg-tractorBg border border-tractorBorder flex items-center justify-center text-2xl shrink-0">
                        ${unit.icon}
                    </div>

                    <div class="min-w-0 flex-1 space-y-1">
                        <div class="flex flex-wrap items-center gap-2">
                            <h3 class="font-oswald text-base sm:text-lg font-bold tracking-wide uppercase leading-tight" style="color: var(--text-main);">
                                ${unit.name}
                            </h3>
                            <span class="text-[11px] bg-tractorBg px-2 py-0.5 rounded-md font-mono text-slate-400 border border-tractorBorder">
                                ${unit.model}
                            </span>
                            <span style="${statusStyle}" class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide shrink-0">
                                ${unit.isWorking ? '🟢 Dirba lauke' : '⚪ Stovi'}
                            </span>
                        </div>

                        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            <span>🚀 <strong class="font-mono text-green-600 dark:text-green-400">${unit.speedKmh.toFixed(1)} km/h</strong></span>
                            <span class="text-slate-400">•</span>
                            <span>⛽ <strong class="font-mono text-amber-500">${unit.fuelLevelPct}% (${liters} L)</strong></span>
                            <span class="text-slate-400">•</span>
                            <span>⏱️ <strong class="font-mono" style="color: var(--text-main);">${unit.engineHours.toFixed(1)} h</strong></span>
                            <span class="text-slate-400 hidden sm:inline">•</span>
                            <span class="text-[11px] text-slate-400 font-mono hidden sm:inline">📍 ${locText}</span>
                        </div>
                    </div>
                </div>

                <div class="flex items-center justify-end gap-1.5 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-tractorBorder/60">
                    <button type="button" data-open-cockpit="${unit.id}" data-field-idx="${fieldIdx}" style="background-color: #2E7D32; color: #FFFFFF;" class="btn-open-unit-cockpit flex-1 lg:flex-none h-9 px-3.5 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap">
                        <span>🛰️</span> <span>GPS Pultas</span>
                    </button>
                    <button type="button" data-order-unit="${unit.name}" class="btn-quick-unit-order h-9 px-3 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap" style="color: var(--text-main);" title="Siųsti darbo užduotį">
                        📋 Užduotis
                    </button>
                </div>
            </div>
        `;
    }).join('');

    return `
        <style>
            #tractor-cockpit-bottom-sheet { z-index: 99950 !important; }
            #tractor-cockpit-sheet-panel {
                display: flex;
                flex-direction: column;
                max-height: 95dvh;
                overflow: hidden;
                width: 100%;
                max-width: 72rem;
            }
            @media (min-width: 640px) {
                #tractor-cockpit-sheet-panel { max-height: 94dvh; }
            }
            .cockpit-scroll-body {
                flex: 1 1 auto;
                min-height: 0;
                overflow-y: auto;
                -webkit-overflow-scrolling: touch;
            }
            .cockpit-split-grid { display: flex; flex-direction: column; gap: 10px; width: 100%; }
            .cockpit-map-card { order: 2; }
            #cockpit-telemetry-panel { display: contents; }
            .cockpit-top-kpis { order: 1; }
            .cockpit-bottom-details { order: 3; }
            .cockpit-desktop-only, .cockpit-desktop-block { display: none !important; }
            .cockpit-kpi-grid, .cockpit-stats-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
            .cockpit-points-card { grid-column: span 2; }
            #deere-live-map {
                width: 100%;
                height: 44dvh;
                min-height: 300px;
                position: relative;
                z-index: 10;
                background: #0f1712;
            }
            @media (min-width: 960px) {
                .cockpit-split-grid {
                    display: grid;
                    grid-template-columns: minmax(0, 1.75fr) 390px;
                    gap: 16px;
                    align-items: stretch;
                }
                .cockpit-map-card { order: 1; }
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
                .cockpit-top-kpis, .cockpit-bottom-details { order: unset; }
                .cockpit-desktop-only { display: flex !important; }
                .cockpit-desktop-block { display: block !important; }
                .cockpit-ignition-card { grid-column: span 2; text-align: left; }
                #deere-live-map { flex: 1 1 auto; height: auto; min-height: 480px; }
            }
        </style>

        <div class="space-y-2.5 w-full">
            ${cardsHtml}
        </div>

        <!-- 🌟 TELEMETRIJOS PULTAS -->
        <div id="tractor-cockpit-bottom-sheet" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end sm:justify-center items-center p-0 sm:p-4 backdrop-blur-md transition-all duration-300" style="z-index: 99950;">
            <div id="tractor-cockpit-sheet-panel" class="bg-tractorSurface border-t-2 border-x-2 sm:border-2 border-tractorPrimary rounded-t-3xl sm:rounded-3xl shadow-2xl">
                
                <div class="shrink-0 flex items-center justify-between gap-2 border-b border-tractorBorder px-3.5 sm:px-5 py-3 bg-tractorSurface">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <div id="sheet-tractor-icon" class="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-green-500/20 border border-green-500/40 flex items-center justify-center text-xl sm:text-2xl shrink-0">🚜</div>
                        <div class="min-w-0">
                            <div class="flex items-center gap-2 flex-wrap">
                                <h3 id="sheet-tractor-title" class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide truncate" style="color: var(--text-main);">TRAKTORIUS</h3>
                                <span id="sheet-tractor-badge-wrap" class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase flex items-center gap-1 shrink-0">
                                    <span id="sheet-tractor-badge-dot" class="w-1.5 h-1.5 rounded-full bg-green-400 animate-ping"></span>
                                    <span id="sheet-tractor-badge">⚪ STOVI</span>
                                </span>
                            </div>
                        </div>
                    </div>

                    <div class="flex items-center gap-2 shrink-0">
                        <button type="button" id="btn-close-cockpit-sheet" class="w-9 h-9 bg-red-500/20 hover:bg-red-500 text-red-500 hover:text-white border border-red-500/40 rounded-xl text-base font-extrabold cursor-pointer transition flex items-center justify-center shrink-0" title="Uždaryti">✕</button>
                    </div>
                </div>

                <div class="cockpit-scroll-body p-3 sm:p-5">
                    <div class="cockpit-split-grid">
                        <div class="cockpit-map-card bg-tractorBg border-2 border-tractorBorder rounded-2xl shadow-xl flex flex-col overflow-hidden">
                            <div class="bg-tractorSurface border-b border-tractorBorder px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs font-mono shrink-0">
                                <div class="flex items-center gap-2.5">
                                    <span class="text-green-600 dark:text-green-400 font-bold" id="hud-gps-coords">📍 Laukiama GPS</span>
                                    <span class="text-slate-500">|</span>
                                    <span class="text-amber-500 font-bold" id="hud-heading">🧭 Kryptis: 0°</span>
                                </div>
                                <div class="hidden sm:flex items-center gap-2">
                                    <span class="inline-block w-3 h-1 bg-green-400 rounded"></span>
                                    <span id="hud-map-legend" class="text-[11px] text-slate-400 font-sans">Gyvas GPS maršrutas</span>
                                </div>
                            </div>

                            <div id="deere-live-map"></div>
                            ${renderHistoryBarHtml(todayYmd)}
                        </div>

                        <div id="cockpit-telemetry-panel"></div>
                    </div>
                </div>
            </div>

            ${renderCalendarPopupHtml(todayYmd)}
        </div>

        ${renderTractorCardModalsHtml()}
    `;
}

export function bindFleetCardsEvents(userFields = [], realMachines = []) {
    localFieldsRef = userFields || [];
    const fleet = getActiveFleetList(realMachines);
    const sheet = document.getElementById('tractor-cockpit-bottom-sheet');

    const openUnitById = (unitId, fIdx) => {
        const selected = fleet.find(u => u.id === unitId) || fleet[0];
        if (!selected) return;

        let fallbackLat = 55.2885;
        let fallbackLng = 23.9745;
        const firstFieldCoords = localFieldsRef[fIdx]?.polygonCoordinates || localFieldsRef[0]?.polygonCoordinates;
        if (firstFieldCoords && firstFieldCoords.length > 0) {
            const p0 = firstFieldCoords[0];
            fallbackLat = Number(Array.isArray(p0) ? p0[0] : p0.lat) || fallbackLat;
            fallbackLng = Number(Array.isArray(p0) ? p0[1] : p0.lng) || fallbackLng;
        }

        activeUnit = {
            ...selected,
            lat: selected.realLocation?.lat || fallbackLat,
            lng: selected.realLocation?.lng || fallbackLng,
            heading: selected.realLocation?.heading || 0,
            fieldName: localFieldsRef[fIdx]?.name || "Laukas"
        };
        activeFieldIndex = fIdx;
        setHistoryMode(false);
        openCockpitBottomSheet(activeUnit);
    };

    document.querySelectorAll('.card-open-unit-cockpit').forEach(card => {
        card.addEventListener('click', (e) => {
            if (
                e.target.closest('.btn-quick-unit-order') ||
                e.target.closest('.btn-card-edit-jurgis') ||
                e.target.closest('.btn-card-del-jurgis')
            ) return;
            const unitId = card.getAttribute('data-open-cockpit');
            const fIdx = parseInt(card.getAttribute('data-field-idx') || '0', 10);
            openUnitById(unitId, fIdx);
        });
    });

    bindTractorCardModalsEvents(fleet);

    document.querySelectorAll('.btn-quick-unit-order').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const unitName = btn.getAttribute('data-order-unit');
            switchTractorSubTab('orders', unitName);
        });
    });

    const closeSheet = () => {
        stopLiveTractorSimulation();
        setHistoryMode(false);
        document.getElementById('ymd-calendar-popup')?.classList.add('hidden');
        sheet?.classList.add('hidden');
    };

    document.getElementById('btn-close-cockpit-sheet')?.addEventListener('click', closeSheet);
    sheet?.addEventListener('click', (e) => {
        if (e.target === sheet) {
            closeSheet();
            return;
        }
        if (e.target.closest('.btn-sheet-send-order-trigger') && activeUnit) {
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
            badgeWrap.style.cssText = isOn
                ? 'background: rgba(34,197,94,0.16); color: #16A34A; border: 1px solid rgba(34,197,94,0.45);'
                : 'background: rgba(100,116,139,0.14); color: var(--text-main); border: 1px solid rgba(100,116,139,0.35);';
        }
    } else {
        if (dotEl) dotEl.style.display = unit.isWorking ? '' : 'none';
        badgeEl.textContent = unit.brandBadge;
        if (badgeWrap) {
            badgeWrap.style.cssText = 'background: rgba(34,197,94,0.16); color: #16A34A; border: 1px solid rgba(34,197,94,0.45);';
        }
    }
}

function openCockpitBottomSheet(unit) {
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
            : `${unit.brandBadge} GPS maršrutas`;
    }
    if (rightPanelEl) {
        rightPanelEl.innerHTML = renderRightCockpitPanelHtml(unit);
    }

    setupJurgisHistoryControls(unit, {
        getMap: () => tractorMap,
        getMarker: () => tractorMarker,
        getTrail: () => tractorTrailPolyline,
        getActiveUnit: () => activeUnit,
        createIcon: createTractorMapIcon,
        updateHud: updateCockpitHud
    });

    sheet.classList.remove('hidden');

    setTimeout(() => {
        initSheetMap();
    }, 100);
}

function initSheetMap() {
    const mapEl = document.getElementById('deere-live-map');
    if (!mapEl || !window.L || !activeUnit) return;

    if (tractorMap) {
        tractorMap.remove();
        tractorMap = null;
    }

    const hasRealGps = !!(activeUnit.realLocation && activeUnit.realLocation.lat && activeUnit.realLocation.lng);

    tractorMap = L.map('deere-live-map', {
        center: [activeUnit.lat, activeUnit.lng],
        zoom: hasRealGps ? 16 : 13,
        zoomControl: true
    });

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
                if (tractorMap && activeUnit?.lat && activeUnit?.lng) {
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
        attribution: activeUnit.isJurgisGps ? '© Esri Satellite & JurgisAgro GPS' : '© Esri Satellite & JurgisAgro Telemetrija'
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

    if (hasRealGps) {
        const loc = activeUnit.realLocation;
        activeUnit.lat = loc.lat;
        activeUnit.lng = loc.lng;
        activeUnit.heading = loc.heading || 0;

        const realTrail = (loc.trail && loc.trail.length > 0) ? loc.trail : [[loc.lat, loc.lng]];
        tractorTrailPolyline.setLatLngs(realTrail);
        tractorMarker.setLatLng([loc.lat, loc.lng]);
        tractorMarker.setIcon(createTractorMapIcon(activeUnit.name, activeUnit.speedKmh));
        tractorMap.setView([loc.lat, loc.lng], 16, { animate: true });
    } else {
        tractorMarker.setLatLng([activeUnit.lat, activeUnit.lng]);
        tractorMap.setView([activeUnit.lat, activeUnit.lng], 13);
    }

    updateCockpitHud();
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
    const iconEmoji = activeUnit?.icon || '🚜';
    return L.divIcon({
        className: 'custom-jd-tractor-marker',
        html: `
            <div style="position: relative; display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -50%);">
                <div style="background: rgba(15, 23, 15, 0.94); color: #4ADE80; border: 1.5px solid #22C55E; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 900; white-space: nowrap; margin-bottom: 4px; box-shadow: 0 4px 12px rgba(0,0,0,0.7); font-family: monospace;">
                    ${iconEmoji} ${name} • ${Number(speed).toFixed(1)} km/h
                </div>
                <div style="width: 44px; height: 44px; border-radius: 50%; background: radial-gradient(circle, #16A34A 0%, #14532D 100%); border: 3px solid #FACC15; box-shadow: 0 0 22px rgba(34, 197, 94, 0.9); display: flex; align-items: center; justify-content: center; font-size: 22px;">
                    ${iconEmoji}
                </div>
            </div>
        `,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
    });
}

function updateCockpitHud() {
    if (!activeUnit) return;
    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = val;
    };

    const hasRealGps = !!(activeUnit.realLocation && activeUnit.realLocation.lat && activeUnit.realLocation.lng);
    setTxt('hud-gps-coords', hasRealGps ? `📍 ${activeUnit.lat.toFixed(5)}, ${activeUnit.lng.toFixed(5)}` : '📍 Laukiama GPS signalo');
    setTxt('hud-heading', `🧭 Kryptis: ${activeUnit.heading}°`);
    setTxt('hud-speed', `${activeUnit.speedKmh.toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">km/h</span>`);
    setTxt('hud-eng-hours', `${Number(activeUnit.engineHours).toFixed(1)} h`);

    if (activeUnit.isJurgisGps) {
        setTxt('hud-voltage', `${activeUnit.batteryVolts.toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">V</span>`);
        return;
    }

    setTxt('hud-work-status', activeUnit.isWorking ? '🟢 DIRBA LAUKE' : `⚪ ${activeUnit.status || 'STOVI'}`);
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
    if (isInHistoryMode()) return;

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