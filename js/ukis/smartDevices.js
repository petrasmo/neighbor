// js/ukis/smartDevices.js
import { db } from '../core/firebase.js';
import { showBottomToast, showDialog } from '../core/ui.js';
import { openAuthModal } from '../core/auth.js';
import { renderDaikinControlTabHtml, bindDaikinControlEvents, renderDaikinScheduleGrid } from './daikinControlTab.js';
import { renderDaikinEnergyTabHtml, bindDaikinEnergyEvents } from './daikinEnergyTab.js';
import { renderSiloControlTabHtml, bindSiloControlEvents, renderSiloScheduleGrid } from './siloControlTab.js';
import { renderSolarControlTabHtml, bindSolarControlEvents, renderSolarScheduleGrid } from './elektrines/solarControlTab.js';
import { renderBatteryAutopilotTabHtml, bindBatteryAutopilotEvents, renderBatteryScheduleGrid } from './elektrines/batteryAutopilotTab.js';
import { getSolarBrandMeta, SOLAR_BRANDS } from './elektrines/solarBrandsConfig.js';
import { renderRelayControlTabHtml, bindRelayControlEvents } from './relayControlTab.js';

let cachedElecHours = [];
let unsubscribeElec = null;
let unsubscribeDevices = null;
let userDevicesList = [];
let selectedDevice = null;
let activeModalSubTab = 'control';
let activeSolarSubTab = 'radar'; // 'radar' | 'battery'
let cachedUserData = null;

export function initSmartDevicesTab(currentUser, userData) {
    cachedUserData = userData;
    const container = document.getElementById('view-tab-fields');
    if (!container) return;

    container.innerHTML = `
        <div class="space-y-5 w-full">
            
            <!-- ANTRAŠTĖ IR + PRIDĖTI ĮRENGINĮ -->
            <div class="border-b border-tractorBorder pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="space-y-1">
                    <div class="inline-flex items-center gap-1.5 bg-green-500/15 border border-green-500/30 text-green-600 dark:text-green-400 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                        <span>⚡</span> Ūkio IoT, EMC ir Nord Pool Automatika
                    </div>
                    <h2 class="font-oswald text-2xl md:text-3xl font-bold uppercase tracking-wider flex items-center gap-2" style="color: var(--text-main);">
                        <span>🏠</span> Išmanieji Įrenginiai ir Grūdų Bokštai
                    </h2>
                    <p class="text-xs md:text-sm text-slate-300">
                        Valdykite saulės elektrines su baterijomis (Growatt, FoxESS), grūdų bokštų ventiliatorius (Shelly IoT) ir šilumos siurblius (Daikin) pagal Nord Pool kainas.
                    </p>
                </div>

                <button type="button" id="btn-open-add-device-modal" class="h-11 px-5 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold text-xs md:text-sm rounded-xl flex items-center justify-center gap-2 shadow-lg transition cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto">
                    <span>➕</span> <span>Pridėti išmanųjį įrenginį</span>
                </button>
            </div>

            <!-- PRIJUNGTŲ ĮRENGINIŲ SĄRAŠAS -->
            <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-4 sm:p-6 shadow-xl space-y-4">
                <div class="flex items-center justify-between border-b border-tractorBorder/70 pb-3">
                    <h3 class="font-oswald text-lg md:text-xl font-bold uppercase tracking-wider flex items-center gap-2" style="color: var(--text-main);">
                        <span>🔌</span> <span>Mano Prijungti Įrenginiai</span>
                        <span id="smart-devices-count" class="bg-tractorPrimary/20 text-green-700 dark:text-green-400 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold">0</span>
                    </h3>
                    <span class="text-xs text-slate-400">Spauskite ant įrenginio kortelės valdymo pultui atverti</span>
                </div>

                <div id="smart-devices-list" class="space-y-3">
                    <div class="text-center py-8 text-slate-500 text-xs">Kraunami išmanieji įrenginiai...</div>
                </div>
            </div>
            <!-- 🤖 TIK ADMINUI: ŪKININKŲ PRAŠOMOS NAUJOS AI TAISYKLĖS -->
            <div id="admin-ai-rule-requests-box" class="hidden"></div>

        </div>

        <!-- 1 BOTTOM SHEET: ➕ PRIDĖTI NAUJĄ IŠMANŲJĮ ĮRENGINĮ -->
        <div id="add-smart-device-modal" class="fixed inset-0 bg-black/80 z-[130] hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm transition-all duration-300">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-tractorBorder rounded-t-3xl rounded-b-none p-5 sm:p-7 pb-10 max-w-xl w-full space-y-4 shadow-2xl relative max-h-[92vh] overflow-y-auto">
                <div class="flex justify-between items-center border-b border-tractorBorder/70 pb-3">
                    <div class="flex items-center gap-2">
                        <span class="text-xl">➕</span>
                        <h3 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wider" style="color: var(--text-main);">
                            Pridėti Išmanųjį Įrenginį
                        </h3>
                    </div>
                    <button type="button" id="btn-close-add-device-modal" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer p-1 leading-none">&times;</button>
                </div>

                <div class="space-y-3.5 text-xs">
                    <div class="space-y-1">
                        <label class="text-[11px] font-bold text-tractorPrimaryLight uppercase block">1. Pasirinkite įrenginio tipą *</label>
                        <select id="sel-add-device-type" class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 text-xs sm:text-sm font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                            <option value="silo_fan">🛢️ Grūdų bokšto ventiliatorius (Shelly 1PM Mini Gen3 / Cloud)</option>
                            <option value="smart_relay">⚡ Shelly šeimos išmanioji relė (Shelly Cloud)</option>
                            <option value="solar">☀️ Saulės elektrinė / Hibridinis inverteris (Growatt • FoxESS)</option>
                            <option value="heatpump">🔥 Šilumos siurblys (Daikin Altherma Cloud)</option>
                        </select>
                    </div>

                    <!-- A FORMA: SHELLY GRŪDŲ BOKŠTUI ARBA RELEI -->
                    <div id="box-add-shelly-fields" class="space-y-3 pt-1">
                        <div class="space-y-1">
                            <label class="text-[11px] font-bold text-slate-400 uppercase block">Pavadinimas ūkyje *</label>
                            <input id="inp-shelly-name" type="text" value="Grūdų bokštas #1 (Shelly Gen3)"
                                class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3.5 text-xs sm:text-sm font-bold outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div class="space-y-1">
                                <label class="text-[11px] font-bold text-amber-500 uppercase block">Shelly Device ID *</label>
                                <input id="inp-shelly-device-id" type="text" placeholder="Pvz.: e465b845..."
                                    class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 text-xs font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-1">
                                <label class="text-[11px] font-bold text-slate-400 uppercase block">Shelly Server URI *</label>
                                <input id="inp-shelly-server" type="text" value="https://shelly-103-eu.shelly.cloud"
                                    class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 text-xs font-mono outline-none" style="color: var(--text-main);">
                            </div>
                        </div>

                        <div class="space-y-1">
                            <label class="text-[11px] font-bold text-green-500 uppercase block">Shelly Cloud Authorization Key *</label>
                            <input id="inp-shelly-auth-key" type="password" placeholder="Jūsų Shelly Cloud raktas iš programėlės..."
                                class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3.5 text-xs font-mono outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder text-[11px] text-slate-400 leading-relaxed">
                            💡 <strong>Kur rasti Shelly duomenis?</strong> Atsidarykite <em>Shelly Smart Control</em> programėlę:
                            1) <strong>Device ID:</strong> paspauskite ant savo <em>Shelly</em> -> <em>Settings -> Device Information -> Device ID</em>.
                            2) <strong>Auth Key ir Serveris:</strong> paspauskite <em>User Settings -> Security -> Authorization cloud key -> Get key</em>.
                        </div>

                        <button type="button" id="btn-confirm-connect-shelly" class="w-full h-12 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs sm:text-sm uppercase tracking-wider shadow-lg transition cursor-pointer flex items-center justify-center gap-2">
                            <span>🛢️</span> <span>Prijungti Grūdų Bokštą (Shelly) ➔</span>
                        </button>
                    </div>

                    <!-- C FORMA: SAULĖS ELEKTRINĖ / HIBRIDINIS INVERTERIS (MULTI-BRAND) -->
                    <div id="box-add-growatt-fields" class="space-y-3 pt-1 hidden">
                        <div class="space-y-1">
                            <label class="text-[11px] font-bold text-slate-400 uppercase block">Inverterio gamintojas *</label>
                            <select id="sel-solar-brand" class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 text-xs sm:text-sm font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                <option value="growatt">☀️ Growatt (OpenAPI Cloud)</option>
                                <option value="foxess">🔋 FoxESS (Open API Cloud • Hibridinis + Baterija)</option>
                            </select>
                        </div>

                        <div class="space-y-1">
                            <label id="lbl-solar-token" class="text-[11px] font-bold text-amber-500 uppercase block">Growatt OpenAPI Token *</label>
                            <input id="inp-growatt-token" type="password" placeholder="Įklijuokite savo Growatt OpenAPI raktą..."
                                class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3.5 text-xs font-mono outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="space-y-1">
                            <label class="text-[11px] font-bold text-slate-400 uppercase block">Serverio adresas (URI) *</label>
                            <input id="inp-growatt-server" type="text" value="https://openapi.growatt.com"
                                class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3.5 text-xs font-mono outline-none" style="color: var(--text-main);">
                        </div>

                        <div id="box-solar-brand-help" class="p-3 bg-tractorBg rounded-xl border border-tractorBorder text-[11px] text-slate-400 leading-relaxed">
                            ☀️ Sistema automatiškai nuskaitys <strong>visas</strong> jūsų Growatt paskyroje esančias saulės elektrines ir inverterius!
                        </div>

                        <button type="button" id="btn-confirm-connect-growatt" class="w-full h-12 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs sm:text-sm uppercase tracking-wider shadow-lg transition cursor-pointer flex items-center justify-center gap-2">
                            <span>☀️</span> <span>Prijungti Saulės Elektrinę ➔</span>
                        </button>
                    </div>

                    <!-- B FORMA: DAIKIN ŠILUMOS SIURBLIUI -->
                    <div id="box-add-daikin-fields" class="space-y-3 pt-1 hidden">
                        <div class="space-y-1">
                            <label class="text-[11px] font-bold text-slate-400 uppercase block">Įrenginio pavadinimas *</label>
                            <input id="inp-add-device-name" type="text" value="Namo Daikin Altherma 3"
                                class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3.5 text-xs sm:text-sm font-bold outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder text-[11px] text-slate-400 leading-relaxed">
                            ℹ️ Paspaudus mygtuką, būsite nukreipti į oficialų <strong>Daikin Onecta</strong> saugumo puslapį.
                        </div>

                        <button type="button" id="btn-confirm-connect-daikin" class="w-full h-12 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs sm:text-sm uppercase tracking-wider shadow-lg transition cursor-pointer flex items-center justify-center gap-2">
                            <span>🔗</span> <span>Prijungti per Daikin Cloud ➔</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>

        <!-- 2 BOTTOM SHEET: PILNAS VALDYMO PULTAS PER VISĄ EKRANO PLOTĮ -->
        <div id="daikin-control-sheet" class="fixed inset-0 bg-black/80 z-[140] hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm transition-all duration-300">
            <div id="daikin-control-sheet-panel" class="bg-tractorSurface border-t-2 border-x-0 border-b-0 border-tractorBorder rounded-t-2xl rounded-b-none w-full max-h-[96vh] flex flex-col overflow-hidden shadow-2xl relative"></div>
        </div>

        <!-- 3 BOTTOM SHEET: ✏️ PERVADINTI ĮRENGINĮ -->
        <div id="rename-smart-device-sheet" class="fixed inset-0 bg-black/80 z-[160] hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm transition-all duration-300">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-tractorBorder rounded-t-3xl rounded-b-none p-5 sm:p-6 pb-8 max-w-lg w-full space-y-4 shadow-2xl relative">
                <div class="flex justify-between items-center border-b border-tractorBorder/70 pb-3">
                    <div class="flex items-center gap-2">
                        <span class="text-xl">✏️</span>
                        <h3 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wider" style="color: var(--text-main);">
                            Pakeisti Įrenginio Pavadinimą
                        </h3>
                    </div>
                    <button type="button" id="btn-close-rename-device-sheet" class="w-9 h-9 rounded-xl bg-tractorBg hover:bg-tractorCard border border-tractorBorder text-slate-400 hover:text-white text-xl font-bold cursor-pointer flex items-center justify-center leading-none">&times;</button>
                </div>

                <div class="space-y-3 text-xs">
                    <div class="space-y-1.5">
                        <label class="text-[11px] font-bold text-slate-400 uppercase block">Naujas pavadinimas ūkyje *</label>
                        <input id="inp-rename-sheet-name" type="text" placeholder="Pvz.: Kiemo vartai / Angaro šviesa"
                            class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-3.5 text-sm font-bold outline-none" style="color: var(--text-main);">
                    </div>

                    <div class="flex items-center gap-2 pt-1">
                        <button type="button" id="btn-cancel-rename-device-sheet" class="flex-1 h-11 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl font-bold text-xs uppercase cursor-pointer transition" style="color: var(--text-main);">
                            Atšaukti
                        </button>
                        <button type="button" id="btn-save-rename-device-sheet" style="background-color: #2E7D32; color: #FFFFFF;" class="flex-1 h-11 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow-lg cursor-pointer transition flex items-center justify-center gap-1.5">
                            <span>💾</span> <span>Išsaugoti</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    setupSmartDevicesEvents(currentUser);
    listenToSmartDevices(currentUser);
    listenToNordPoolForDaikin();
    listenToAdminAiRuleRequests(currentUser, userData);
}

function isSmartIotDevice(dev) {
    if (!dev) return false;
    if (dev.type === 'tractor_cloud' || dev.type === 'jurgis_tractor') return false;
    if (dev.brand === 'jurgis_gps' || dev.isJurgisGps) return false;
    return true;
}

function getRelayLastActionMode(dev) {
    if (dev?.config?.lastActionMode) return dev.config.lastActionMode;
    try {
        const localMode = localStorage.getItem(`jurgis_relay_mode_${dev.id}`);
        if (localMode === 'pulse' || localMode === 'switch') return localMode;
    } catch (e) {}
    return 'switch';
}

function getRelayPulseSec(dev) {
    if (dev?.config?.pulseSeconds) return Number(dev.config.pulseSeconds);
    try {
        const localSec = parseInt(localStorage.getItem(`jurgis_relay_pulse_sec_${dev.id}`), 10);
        if (localSec > 0) return localSec;
    } catch (e) {}
    return 2;
}

function openRenameDeviceBottomSheet(dev) {
    if (!dev) return;
    const sheet = document.getElementById('rename-smart-device-sheet');
    const inp = document.getElementById('inp-rename-sheet-name');
    const closeBtn = document.getElementById('btn-close-rename-device-sheet');
    const cancelBtn = document.getElementById('btn-cancel-rename-device-sheet');
    const saveBtn = document.getElementById('btn-save-rename-device-sheet');
    if (!sheet || !inp || !saveBtn) return;

    inp.value = dev.name || '';
    sheet.classList.remove('hidden');
    setTimeout(() => { inp.focus(); inp.select(); }, 60);

    const closeSheet = () => sheet.classList.add('hidden');
    if (closeBtn) closeBtn.onclick = closeSheet;
    if (cancelBtn) cancelBtn.onclick = closeSheet;
    sheet.onclick = (e) => { if (e.target === sheet) closeSheet(); };

    const doSave = async () => {
        const newName = inp.value.trim();
        if (!newName) {
            showBottomToast("Įveskite įrenginio pavadinimą!", "warning");
            return;
        }
        saveBtn.disabled = true;
        saveBtn.innerHTML = `<span>⏳</span> <span>Saugoma...</span>`;
        try {
            await db.collection("user_smart_devices").doc(dev.id).update({ name: newName });
            dev.name = newName;
            closeSheet();
            showBottomToast(`✅ Pavadinimas pakeistas į „${newName}“!`);
        } catch (err) {
            showBottomToast("Klaida: " + err.message, "error");
        } finally {
            saveBtn.disabled = false;
            saveBtn.innerHTML = `<span>💾</span> <span>Išsaugoti</span>`;
        }
    };

    saveBtn.onclick = doSave;
    inp.onkeydown = (e) => { if (e.key === 'Enter') doSave(); };
}

function listenToSmartDevices(currentUser) {
    if (!currentUser) return;
    if (unsubscribeDevices) unsubscribeDevices();

    unsubscribeDevices = db.collection("user_smart_devices")
        .where("userId", "==", currentUser.uid)
        .onSnapshot(snap => {
            userDevicesList = [];
            snap.forEach(doc => {
                const data = doc.data();
                if (isSmartIotDevice(data)) {
                    userDevicesList.push(data);
                }
            });

            const countEl = document.getElementById('smart-devices-count');
            if (countEl) countEl.textContent = userDevicesList.length;

            const listEl = document.getElementById('smart-devices-list');
            if (listEl) {
                listEl.innerHTML = renderDevicesListHtml();
                bindListCardEvents(currentUser);
            }

            if (selectedDevice) {
                const refreshed = userDevicesList.find(d => d.id === selectedDevice.id);
                if (refreshed) {
                    selectedDevice = refreshed;
                    renderDeviceControlPanel(currentUser);
                }
            }
        });
}

function renderDevicesListHtml() {
    const iotDevices = userDevicesList.filter(isSmartIotDevice);

    if (iotDevices.length === 0) {
        return `
            <div class="py-10 text-center space-y-3 bg-tractorBg rounded-2xl border border-tractorBorder p-6">
                <span class="text-4xl block">🔌</span>
                <h4 class="font-bold text-base" style="color: var(--text-main);">Dar neturite prijungtų išmaniųjų įrenginių</h4>
                <p class="text-xs text-slate-400 max-w-md mx-auto">
                    Spauskite <strong>„➕ Pridėti išmanųjį įrenginį“</strong> viršuje ir prijunkite savo <strong>Shelly išmaniąją relę</strong>, <strong>Grūdų bokštą</strong>, <strong>Saulės elektrinę (Growatt / FoxESS)</strong> arba <strong>Daikin šilumos siurblį</strong>.
                </p>
            </div>
        `;
    }

    return iotDevices.map(dev => {
        const tel = dev.telemetry || {};
        const cfg = dev.config || {};

        // 1. ☀️ SAULĖS ELEKTRINĖS / HIBRIDINIO INVERTERIO KORTELĖ (GROWATT / FOXESS / KT.)
        if (dev.type === 'solar') {
            const brandMeta = getSolarBrandMeta(dev.brand);
            const curKw = Number(tel.currentPowerKw ?? 0).toFixed(2);
            const todayKwh = Number(tel.todayKwh ?? 0).toFixed(2);
            const totalMwh = (Number(tel.totalKwh ?? 0) / 1000).toFixed(2);
            const hasBattery = tel.batterySocPct !== null && tel.batterySocPct !== undefined;
            const batHtml = hasBattery
                ? `<span>•</span><span>🔋 Baterija: <strong class="text-green-500 font-mono">${tel.batterySocPct}%</strong></span>`
                : '';

            return `
                <div class="card-open-device-sheet bg-tractorBg border-2 border-tractorBorder hover:border-amber-500 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition cursor-pointer shadow-md" data-dev-id="${dev.id}">
                    <div class="space-y-2 flex-1">
                        <div class="flex flex-wrap items-center gap-2.5">
                            <span class="text-2xl">${hasBattery ? '🔋' : '☀️'}</span>
                            <h4 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide" style="color: var(--text-main);">
                                ${dev.name || 'Saulės elektrinė'}
                            </h4>
                            <span class="text-xs bg-tractorSurface px-2.5 py-0.5 rounded-lg font-mono font-bold text-amber-500 border border-tractorBorder">
                                ${tel.modelInfo || `${brandMeta.name} Inverteris`}
                            </span>
                            <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-green-500/15 text-green-600 dark:text-green-400 border border-green-500/30">
                                ${brandMeta.badgeText}
                            </span>
                        </div>

                        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm pt-0.5">
                            <span>☀️ Dabar gamina: <strong class="text-amber-500 font-mono">${curKw} kW</strong></span>
                            <span>•</span>
                            <span>📅 Šiandien: <strong class="text-green-500 font-mono">${todayKwh} kWh</strong></span>
                            <span>•</span>
                            <span>🏆 Viso: <strong class="font-mono" style="color: var(--text-main);">${totalMwh} MWh</strong></span>
                            ${batHtml}
                        </div>
                    </div>

                    <div class="flex items-center justify-end gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-tractorBorder/60">
                        <button type="button" class="btn-rename-device-action h-10 px-3 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" style="color: var(--text-main);" data-dev-id="${dev.id}" title="Pervadinti įrenginį">
                            <span>✏️</span>
                        </button>
                        <button type="button" class="btn-delete-device-action h-10 px-3 bg-red-950/20 hover:bg-red-950/40 border border-red-800/40 text-red-500 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" data-dev-id="${dev.id}" title="Pašalinti įrenginį">
                            <span>🗑️</span>
                        </button>
                    </div>
                </div>
            `;
        }

        // 2. ⚡ SHELLY IŠMANIOSIOS RELĖS KORTELĖ (SU GREITUOJU MYGTUKU DEŠINĖJE!)
        if (dev.type === 'smart_relay') {
            const isOn = tel.fanOnOff === 'on';
            const powerW = Number(tel.powerW ?? 0);
            const totalKwh = Number(tel.totalKwh ?? 0);
            const lastMode = getRelayLastActionMode(dev);
            const pulseSec = getRelayPulseSec(dev);

            // Jei paskutinį kartą paspaudė Impulsas -> rodom Impulsas, kitu atveju jei įjungta -> Išjungti, kitu atveju -> Įjungti
            let quickBtnHtml = '';
            if (lastMode === 'pulse') {
                quickBtnHtml = `
                    <button type="button" class="btn-quick-relay-action h-10 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap" data-dev-id="${dev.id}" data-quick-act="pulse" data-pulse-sec="${pulseSec}">
                        <span>🚪</span> <span>Impulsas (${pulseSec}s)</span>
                    </button>
                `;
            } else if (isOn) {
                quickBtnHtml = `
                    <button type="button" class="btn-quick-relay-action h-10 px-4 bg-red-600 hover:bg-red-500 text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap" data-dev-id="${dev.id}" data-quick-act="off">
                        <span>⏻</span> <span>Išjungti</span>
                    </button>
                `;
            } else {
                quickBtnHtml = `
                    <button type="button" style="background-color: #2E7D32; color: #FFFFFF;" class="btn-quick-relay-action h-10 px-4 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap" data-dev-id="${dev.id}" data-quick-act="on">
                        <span>⚡</span> <span>Įjungti</span>
                    </button>
                `;
            }

            return `
                <div class="card-open-device-sheet bg-tractorBg border-2 ${isOn ? 'border-green-500/70' : 'border-tractorBorder'} hover:border-tractorPrimary rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition cursor-pointer shadow-md" data-dev-id="${dev.id}">
                    <div class="space-y-2 flex-1">
                        <div class="flex flex-wrap items-center gap-2.5">
                            <span class="text-2xl">⚡</span>
                            <h4 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide" style="color: var(--text-main);">
                                ${dev.name || 'Išmanioji relė (Shelly)'}
                            </h4>
                            <span class="text-xs bg-tractorSurface px-2.5 py-0.5 rounded-lg font-mono font-bold text-slate-400 border border-tractorBorder">
                                ${tel.modelInfo || 'Shelly Cloud'}
                            </span>
                            <span class="px-2.5 py-0.5 rounded-full text-xs font-bold ${tel.isOnline ? 'bg-green-500/15 text-green-600 dark:text-green-400 border border-green-500/30' : 'bg-slate-700 text-slate-300'}">
                                ${tel.isOnline ? '🟢 Online' : '⚪ Offline'}
                            </span>
                        </div>

                        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm pt-0.5">
                            <span>🔌 Būsena: <strong class="${isOn ? 'text-green-600 dark:text-green-400' : 'text-slate-400'}">${isOn ? 'ĮJUNGTA (ON)' : 'IŠJUNGTA (OFF)'} (${powerW} W)</strong></span>
                            <span>•</span>
                            <span>⚡ Skaitiklis: <strong class="text-amber-500 font-mono">${totalKwh.toFixed(2)} kWh</strong></span>
                            <span>•</span>
                            <span>🤖 Taisyklės: <strong class="${cfg.autopilotEnabled ? 'text-green-500' : 'text-slate-400'}">${cfg.autopilotEnabled ? 'Autopilotas AKTYVUS' : 'Rankinis valdymas'}</strong></span>
                        </div>
                    </div>

                    <div class="flex items-center justify-end gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-tractorBorder/60 w-full lg:w-auto">
                        ${quickBtnHtml}
                        <button type="button" class="btn-rename-device-action h-10 px-3 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" style="color: var(--text-main);" data-dev-id="${dev.id}" title="Pervadinti įrenginį">
                            <span>✏️</span>
                        </button>
                        <button type="button" class="btn-delete-device-action h-10 px-3 bg-red-950/20 hover:bg-red-950/40 border border-red-800/40 text-red-500 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" data-dev-id="${dev.id}" title="Pašalinti įrenginį">
                            <span>🗑️</span>
                        </button>
                    </div>
                </div>
            `;
        }

        // 3. 🛢️ GRŪDŲ BOKŠTO KORTELĖ (SHELLY)
        if (dev.type === 'silo_fan') {
            const isFanOn = tel.fanOnOff === 'on';
            const powerW = Number(tel.powerW ?? 0);
            const totalKwh = Number(tel.totalKwh ?? 0);

            const quickSiloBtnHtml = isFanOn
                ? `<button type="button" class="btn-quick-relay-action h-10 px-4 bg-red-600 hover:bg-red-500 text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap" data-dev-id="${dev.id}" data-quick-act="off"><span>⏻</span> <span>Išjungti</span></button>`
                : `<button type="button" style="background-color: #2E7D32; color: #FFFFFF;" class="btn-quick-relay-action h-10 px-4 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap" data-dev-id="${dev.id}" data-quick-act="on"><span>⚡</span> <span>Įjungti</span></button>`;

            return `
                <div class="card-open-device-sheet bg-tractorBg border-2 border-tractorBorder hover:border-tractorPrimary rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition cursor-pointer shadow-md" data-dev-id="${dev.id}">
                    <div class="space-y-2 flex-1">
                        <div class="flex flex-wrap items-center gap-2.5">
                            <span class="text-2xl">🛢️</span>
                            <h4 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide" style="color: var(--text-main);">
                                ${dev.name || 'Grūdų bokštas'}
                            </h4>
                            <span class="text-xs bg-tractorSurface px-2.5 py-0.5 rounded-lg font-mono font-bold text-slate-400 border border-tractorBorder">
                                ${tel.modelInfo || 'Shelly Gen3 / Gen4'}
                            </span>
                            <span class="px-2.5 py-0.5 rounded-full text-xs font-bold ${tel.isOnline ? 'bg-green-500/15 text-green-600 dark:text-green-400 border border-green-500/30' : 'bg-slate-700 text-slate-300'}">
                                ${tel.isOnline ? '🟢 Online' : '⚪ Offline'}
                            </span>
                        </div>

                        <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm pt-0.5">
                            <span>🌪️ Ventiliatorius: <strong class="${isFanOn ? 'text-green-600 dark:text-green-400' : 'text-slate-400'}">${isFanOn ? 'SUKASI (ON)' : 'IŠJUNGTAS (OFF)'} (${powerW} W)</strong></span>
                            <span>•</span>
                            <span>🌾 Grūdai: <strong style="color: var(--text-main);">${cfg.grainMoisture ?? 14.5}% (${cfg.grainTemp ?? 15}°C)</strong></span>
                            <span>•</span>
                            <span>⚡ Skaitiklis: <strong class="text-amber-500 font-mono">${totalKwh.toFixed(2)} kWh</strong></span>
                            <span>•</span>
                            <span>💰 Riba: <strong class="text-green-600 dark:text-green-400 font-mono">iki ${cfg.maxPriceCt ?? 18} ct/kWh</strong></span>
                        </div>
                    </div>

                    <div class="flex items-center justify-end gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-tractorBorder/60 w-full lg:w-auto">
                        ${quickSiloBtnHtml}
                        <button type="button" class="btn-rename-device-action h-10 px-3 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" style="color: var(--text-main);" data-dev-id="${dev.id}" title="Pervadinti įrenginį">
                            <span>✏️</span>
                        </button>
                        <button type="button" class="btn-delete-device-action h-10 px-3 bg-red-950/20 hover:bg-red-950/40 border border-red-800/40 text-red-500 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" data-dev-id="${dev.id}" title="Pašalinti įrenginį">
                            <span>🗑️</span>
                        </button>
                    </div>
                </div>
            `;
        }

        // 4. 🔥 DAIKIN ŠILUMOS SIURBLYS
        const isClimOn = tel.climateOnOff === 'on';
        const isDhwOn = tel.dhwOnOff === 'on';
        const waterTemp = tel.leavingWaterTemp !== null && tel.leavingWaterTemp !== undefined ? `${Number(tel.leavingWaterTemp).toFixed(1)} °C` : '-- °C';
        const outTemp = tel.outdoorTemp !== null && tel.outdoorTemp !== undefined ? `${tel.outdoorTemp > 0 ? '+' : ''}${Number(tel.outdoorTemp).toFixed(1)} °C` : '-- °C';
        const boilerTemp = tel.boilerTemp !== null && tel.boilerTemp !== undefined ? `${Number(tel.boilerTemp).toFixed(0)} °C` : '-- °C';

        return `
            <div class="card-open-device-sheet bg-tractorBg border-2 border-tractorBorder hover:border-tractorPrimary rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition cursor-pointer shadow-md" data-dev-id="${dev.id}">
                <div class="space-y-2 flex-1">
                    <div class="flex flex-wrap items-center gap-2.5">
                        <span class="text-2xl">🔥</span>
                        <h4 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide" style="color: var(--text-main);">
                            ${dev.name || 'Šilumos siurblys'}
                        </h4>
                        <span class="text-xs bg-tractorSurface px-2.5 py-0.5 rounded-lg font-mono font-bold text-slate-400 border border-tractorBorder">
                            ${tel.modelInfo || 'Altherma 3'}
                        </span>
                        <span class="px-2.5 py-0.5 rounded-full text-xs font-bold ${tel.isOnline ? 'bg-green-500/15 text-green-600 dark:text-green-400 border border-green-500/30' : 'bg-slate-700 text-slate-300'}">
                            ${tel.isOnline ? '🟢 Online' : '⚪ Offline'}
                        </span>
                    </div>

                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm pt-0.5">
                        <span>🏠 Grindys: <strong class="${isClimOn ? 'text-green-600 dark:text-green-400' : 'text-slate-400'}">${isClimOn ? 'Įjungta' : 'Išjungta'} (${waterTemp})</strong></span>
                        <span>•</span>
                        <span>🌤️ Lauke: <strong class="text-blue-500 font-mono">${outTemp}</strong></span>
                        <span>•</span>
                        <span>🛢️ Boileris: <strong class="${isDhwOn ? 'text-green-600 dark:text-green-400' : 'text-amber-500'} font-mono">${boilerTemp} (${isDhwOn ? 'On' : 'Off'})</strong></span>
                        <span>•</span>
                        <span>⚡ Autopilotas: <strong class="text-green-600 dark:text-green-400 font-mono">${cfg.allowedHoursPerDay || 4} val./parą</strong></span>
                    </div>
                </div>

                <div class="flex items-center justify-end gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-tractorBorder/60">
                    <button type="button" class="btn-rename-device-action h-10 px-3 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" style="color: var(--text-main);" data-dev-id="${dev.id}" title="Pervadinti įrenginį">
                        <span>✏️</span>
                    </button>
                    <button type="button" class="btn-delete-device-action h-10 px-3 bg-red-950/20 hover:bg-red-950/40 border border-red-800/40 text-red-500 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" data-dev-id="${dev.id}" title="Pašalinti įrenginį">
                        <span>🗑️</span>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function bindListCardEvents(currentUser) {
    const controlSheet = document.getElementById('daikin-control-sheet');

    document.querySelectorAll('.card-open-device-sheet').forEach(card => {
        card.onclick = (e) => {
            if (
                e.target.closest('.btn-delete-device-action') ||
                e.target.closest('.btn-rename-device-action') ||
                e.target.closest('.btn-quick-relay-action')
            ) return;
            const devId = card.getAttribute('data-dev-id');
            selectedDevice = userDevicesList.find(d => d.id === devId);
            if (selectedDevice) {
                renderDeviceControlPanel(currentUser);
                controlSheet?.classList.remove('hidden');
            }
        };
    });

    // GREITASIS ĮJUNGIMAS / IŠJUNGIMAS / IMPULSAS TIESIAI IŠ SĄRAŠO
    document.querySelectorAll('.btn-quick-relay-action').forEach(btn => {
        btn.onclick = async (e) => {
            e.stopPropagation();
            if (!currentUser) {
                openAuthModal('login');
                return;
            }
            const devId = btn.getAttribute('data-dev-id');
            const act = btn.getAttribute('data-quick-act'); // 'on' | 'off' | 'pulse'
            const pulseSec = parseInt(btn.getAttribute('data-pulse-sec') || '2', 10);
            const targetDev = userDevicesList.find(d => d.id === devId);
            if (!targetDev) return;

            let payload = { deviceDocId: devId };
            let msg = "";

            if (act === 'pulse') {
                payload.fanOnOff = 'on';
                payload.timerSec = pulseSec;
                msg = `🚪 Išsiųstas ${pulseSec} sek. impulsas (${targetDev.name})!`;
            } else if (act === 'off') {
                payload.fanOnOff = 'off';
                msg = `⏻ ${targetDev.name} išjungta (OFF)!`;
            } else {
                const autoOffRule = (targetDev.config?.rulesList || []).find(r => r.type === 'auto_off');
                const timerSec = autoOffRule ? Number(autoOffRule.params?.minutes || 30) * 60 : 0;
                payload.fanOnOff = 'on';
                if (timerSec > 0) payload.timerSec = timerSec;
                msg = `⚡ ${targetDev.name} įjungta (ON)!`;
            }

            const origHtml = btn.innerHTML;
            btn.innerHTML = `<span>⏳</span> <span>Siunčiama...</span>`;
            btn.disabled = true;

            try {
                const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/controlShellySilo", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        userId: currentUser.uid,
                        ...payload
                    })
                });
                const data = await res.json();
                if (data && data.success) {
                    showBottomToast(msg);
                } else {
                    showBottomToast("Shelly atsakymas: " + (data?.error || "Nepavyko"), "error");
                }
            } catch (err) {
                showBottomToast("Klaida: " + err.message, "error");
            } finally {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        };
    });

    // PERVADINTI ĮRENGINĮ PER BOTTOM SHEET TIESIAI IŠ SĄRAŠO
    document.querySelectorAll('.btn-rename-device-action').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const devId = btn.getAttribute('data-dev-id');
            const targetDev = userDevicesList.find(d => d.id === devId);
            if (targetDev) openRenameDeviceBottomSheet(targetDev);
        };
    });

    document.querySelectorAll('.btn-delete-device-action').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const devId = btn.getAttribute('data-dev-id');
            showDialog(
                "Pašalinti įrenginį?",
                "Ar tikrai norite pašalinti šį įrenginį iš JurgisAgro išmaniųjų įrenginių sąrašo?",
                "🗑️",
                async () => {
                    await db.collection("user_smart_devices").doc(devId).delete();
                    showBottomToast("Įrenginys sėkmingai pašalintas.");
                },
                true
            );
        };
    });
}

function renderDeviceControlPanel(currentUser) {
    const panel = document.getElementById('daikin-control-sheet-panel');
    if (!panel || !selectedDevice) return;

    const dev = selectedDevice;
    const tel = dev.telemetry || {};
    const isSilo = dev.type === 'silo_fan';
    const isSolar = dev.type === 'solar';
    const isRelay = dev.type === 'smart_relay';

    const solarBrandMeta = isSolar ? getSolarBrandMeta(dev.brand) : null;
    const isHybridSolar = isSolar && (
        dev.brand === 'foxess' ||
        tel.isHybrid === true ||
        (tel.batterySocPct !== null && tel.batterySocPct !== undefined)
    );
    if (isSolar && !isHybridSolar) {
        activeSolarSubTab = 'radar';
    }

    let updatedTimeStr = "";
    if (tel.updatedAt && tel.updatedAt.toDate) {
        updatedTimeStr = tel.updatedAt.toDate().toLocaleTimeString('lt-LT', { hour: '2-digit', minute: '2-digit' });
    }

    const headerIcon = isSolar ? (isHybridSolar ? '🔋' : '☀️') : (isRelay ? '⚡' : (isSilo ? '🛢️' : '🔥'));
    const cloudLabel = isSolar
        ? `${solarBrandMeta.cloudLabel} Ryšys Aktyvus`
        : ((isSilo || isRelay) ? 'Shelly Cloud Ryšys Aktyvus' : 'Daikin Cloud Ryšys Aktyvus');

    panel.innerHTML = `
        <div class="shrink-0 bg-tractorSurface border-b border-tractorBorder px-3.5 sm:px-5 py-3 space-y-2.5 z-20">
            <!-- VIRŠUTINĖ EILUTĖ: KAIRĖJE ŽAIBAS + PAVADINIMAS, DEŠINĖJE PERVADINTI, REFRESH IR UŽDARYMO KRYŽIUKAS (VIENOJE LINIJOJE!) -->
            <div class="flex items-start justify-between gap-2">
                <div class="flex items-start gap-2.5 min-w-0 flex-1">
                    <span class="text-2xl shrink-0 leading-none mt-0.5">${headerIcon}</span>
                    <div class="min-w-0 flex-1">
                        <h3 class="font-oswald text-base sm:text-xl font-bold uppercase tracking-wider leading-tight break-words" style="color: var(--text-main);">
                            ${dev.name} <span class="text-slate-400 text-xs sm:text-sm font-mono font-normal">(${tel.modelInfo || (isSolar ? `${solarBrandMeta.name} Inverteris` : ((isSilo || isRelay) ? 'Shelly Gen3/Gen4' : 'EHBH08EF9W'))})</span>
                        </h3>
                        <span class="text-xs text-green-600 dark:text-green-400 font-bold block mt-0.5">
                            🟢 ${cloudLabel} ${updatedTimeStr ? `<span class="text-slate-400 font-normal ml-1">(Atnaujinta ${updatedTimeStr})</span>` : ''}
                        </span>
                    </div>
                </div>

                <!-- DEŠINĖJE VIRŠUJE: PERVADINTI (BOTTOM SHEET), REFRESH IR UŽDARYMAS -->
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" id="btn-sheet-rename-device" class="w-9 h-9 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" style="color: var(--text-main);" title="Pakeisti įrenginio pavadinimą">
                        <span>✏️</span>
                    </button>
                    <button type="button" id="btn-sheet-refresh-now" class="w-9 h-9 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center" style="color: var(--text-main);" title="Nuskaityti dabar">
                        <span>🔄</span>
                    </button>
                    <button type="button" id="btn-sheet-close-control" class="w-9 h-9 rounded-xl bg-tractorBg hover:bg-tractorCard border border-tractorBorder text-slate-400 hover:text-white text-xl font-bold cursor-pointer flex items-center justify-center leading-none" title="Uždaryti">&times;</button>
                </div>
            </div>

            ${isHybridSolar ? `
            <div class="flex items-center gap-1 bg-tractorBg p-1 rounded-xl border border-tractorBorder w-fit">
                <button type="button" id="btn-solar-subtab-radar" class="px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${activeSolarSubTab === 'radar' ? 'bg-tractorPrimary text-white shadow' : 'text-slate-400 hover:text-white'}">
                    ☀️ Saulės Radaras
                </button>
                <button type="button" id="btn-solar-subtab-battery" class="px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${activeSolarSubTab === 'battery' ? 'bg-tractorPrimary text-white shadow' : 'text-slate-400 hover:text-white'}">
                    🔋 Baterija ir Nord Pool
                </button>
            </div>
            ` : ''}

            ${(!isSilo && !isSolar && !isRelay) ? `
            <div class="flex items-center gap-1 bg-tractorBg p-1 rounded-xl border border-tractorBorder w-fit">
                <button type="button" id="btn-subtab-control" class="px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${activeModalSubTab === 'control' ? 'bg-tractorPrimary text-white shadow' : 'text-slate-400 hover:text-white'}">
                    🎛️ Katilo Valdymas
                </button>
                <button type="button" id="btn-subtab-energy" class="px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${activeModalSubTab === 'energy' ? 'bg-tractorPrimary text-white shadow' : 'text-slate-400 hover:text-white'}">
                    📊 Sąnaudos (kWh ir €)
                </button>
            </div>
            ` : ''}
        </div>

        <div id="subtab-content-container" class="flex-1 overflow-y-auto px-2.5 sm:px-4 py-3 pb-10 space-y-3">
            ${isSolar
                ? (isHybridSolar && activeSolarSubTab === 'battery'
                    ? renderBatteryAutopilotTabHtml(dev, tel)
                    : renderSolarControlTabHtml(dev, tel))
                : (isRelay
                    ? renderRelayControlTabHtml(dev, tel)
                    : (isSilo
                        ? renderSiloControlTabHtml(dev, tel)
                        : (activeModalSubTab === 'control'
                            ? renderDaikinControlTabHtml(dev, tel, currentUser)
                            : renderDaikinEnergyTabHtml(dev, cachedElecHours))))
            }
        </div>
    `;

    document.getElementById('btn-sheet-close-control')?.addEventListener('click', () => {
        document.getElementById('daikin-control-sheet')?.classList.add('hidden');
    });

    document.getElementById('btn-sheet-rename-device')?.addEventListener('click', () => {
        openRenameDeviceBottomSheet(dev);
    });

    document.getElementById('btn-sheet-refresh-now')?.addEventListener('click', async () => {
        if (!currentUser) return;
        showBottomToast("Nuskaitoma įrenginio būsena... 🔄", "info");
        try {
            const url = isSolar
                ? `https://us-central1-neighborpm-b9968.cloudfunctions.net/refreshSolarStatus?userId=${encodeURIComponent(currentUser.uid)}&deviceDocId=${encodeURIComponent(dev.id)}`
                : ((isSilo || isRelay)
                    ? `https://us-central1-neighborpm-b9968.cloudfunctions.net/refreshShellyStatus?userId=${encodeURIComponent(currentUser.uid)}&deviceDocId=${encodeURIComponent(dev.id)}`
                    : `https://us-central1-neighborpm-b9968.cloudfunctions.net/refreshDaikinStatus?userId=${encodeURIComponent(currentUser.uid)}`);
            const res = await fetch(url);
            const data = await res.json();
            if (data && data.success) {
                showBottomToast("Įrenginio telemetrija atnaujinta! ⚡");
            } else {
                showBottomToast("Klaida: " + (data?.error || "Nepavyko atnaujinti"), "error");
            }
        } catch (e) {
            showBottomToast("Nepavyko susisiekti su įrenginiu", "error");
        }
    });

    if (isSolar) {
        document.getElementById('btn-solar-subtab-radar')?.addEventListener('click', () => {
            activeSolarSubTab = 'radar';
            renderDeviceControlPanel(currentUser);
        });
        document.getElementById('btn-solar-subtab-battery')?.addEventListener('click', () => {
            activeSolarSubTab = 'battery';
            renderDeviceControlPanel(currentUser);
        });

        if (isHybridSolar && activeSolarSubTab === 'battery') {
            bindBatteryAutopilotEvents(
                currentUser,
                dev,
                async (shouldSaveToDb, updatedConfig = null) => {
                    if (shouldSaveToDb && updatedConfig) {
                        await db.collection("user_smart_devices").doc(dev.id).update({ config: updatedConfig });
                    }
                    renderBatteryScheduleGrid(dev, cachedElecHours);
                },
                async (cmdPayload, successMsg) => {
                    await executeSolarBatteryCommand(currentUser, cmdPayload, successMsg);
                },
                cachedElecHours
            );
        } else {
            bindSolarControlEvents(
                currentUser,
                dev,
                async (shouldSaveToDb, updatedConfig = null) => {
                    if (shouldSaveToDb && updatedConfig) {
                        await db.collection("user_smart_devices").doc(dev.id).update({ config: updatedConfig });
                    }
                    renderSolarScheduleGrid(dev, cachedElecHours);
                },
                cachedElecHours
            );
        }
    } else if (isRelay) {
        bindRelayControlEvents(
            currentUser,
            dev,
            async (cmdPayload, successMsg) => {
                await executeSiloCommand(currentUser, cmdPayload, successMsg);
            },
            async (shouldSaveToDb, updatedConfig = null) => {
                if (shouldSaveToDb && updatedConfig) {
                    await db.collection("user_smart_devices").doc(dev.id).update({ config: updatedConfig });
                }
            }
        );
    } else if (isSilo) {
        bindSiloControlEvents(
            currentUser,
            dev,
            async (cmdPayload, successMsg) => {
                await executeSiloCommand(currentUser, cmdPayload, successMsg);
            },
            async (shouldSaveToDb, updatedConfig = null) => {
                if (shouldSaveToDb && updatedConfig) {
                    await db.collection("user_smart_devices").doc(dev.id).update({ config: updatedConfig });
                }
                renderSiloScheduleGrid(dev, cachedElecHours);
            },
            cachedElecHours
        );
    } else {
        document.getElementById('btn-subtab-control')?.addEventListener('click', () => {
            activeModalSubTab = 'control';
            renderDeviceControlPanel(currentUser);
        });

        document.getElementById('btn-subtab-energy')?.addEventListener('click', () => {
            activeModalSubTab = 'energy';
            renderDeviceControlPanel(currentUser);
        });

        if (activeModalSubTab === 'control') {
            bindDaikinControlEvents(
                currentUser,
                dev,
                async (cmdPayload, successMsg) => {
                    await executeDirectCommand(currentUser, cmdPayload, successMsg);
                },
                async (shouldSaveToDb, updatedConfig = null) => {
                    if (shouldSaveToDb && updatedConfig) {
                        await db.collection("user_smart_devices").doc(dev.id).update({ config: updatedConfig });
                    }
                    renderDaikinScheduleGrid(dev, cachedElecHours);
                }
            );
            renderDaikinScheduleGrid(dev, cachedElecHours);
        } else {
            bindDaikinEnergyEvents(dev, cachedElecHours);
        }
    }
}

async function executeSolarBatteryCommand(currentUser, cmdPayload, successMsg) {
    if (!currentUser || !selectedDevice) return;
    showBottomToast("Siunčiama komanda į hibridinį inverterį... 📡", "info");
    try {
        const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/controlSolarBattery", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                userId: currentUser.uid,
                ...cmdPayload
            })
        });
        const data = await res.json();
        if (data && data.success) {
            if (data.decision) {
                selectedDevice.telemetry = { ...selectedDevice.telemetry, lastBatteryDecision: data.decision };
            }
            renderDeviceControlPanel(currentUser);
            showBottomToast(successMsg || "Komanda inverteriui įvykdyta! 🔋✅");
        } else {
            showBottomToast("Inverterio atsakymas: " + (data?.error || "Nepavyko"), "error");
        }
    } catch (err) {
        showBottomToast("Ryšio klaida: " + err.message, "error");
    }
}

async function executeSiloCommand(currentUser, cmdPayload, successMsg) {
    if (!currentUser || !selectedDevice) return;
    showBottomToast("Siunčiama komanda į Shelly relę (~2 sek.)... 📡", "info");

    // Išsaugome paskutinį pasirinktą režimą ('pulse' arba 'switch'), kad įrenginių sąrašas rodytų tinkamą greitąjį mygtuką
    if (cmdPayload.lastActionMode) {
        if (!selectedDevice.config) selectedDevice.config = {};
        selectedDevice.config.lastActionMode = cmdPayload.lastActionMode;
        if (cmdPayload.lastActionMode === 'pulse' && cmdPayload.timerSec) {
            selectedDevice.config.pulseSeconds = cmdPayload.timerSec;
        }
        db.collection("user_smart_devices").doc(selectedDevice.id).update({
            "config.lastActionMode": cmdPayload.lastActionMode,
            ...(cmdPayload.lastActionMode === 'pulse' && cmdPayload.timerSec ? { "config.pulseSeconds": cmdPayload.timerSec } : {})
        }).catch(() => {});
    }

    try {
        const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/controlShellySilo", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                userId: currentUser.uid,
                ...cmdPayload
            })
        });
        const data = await res.json();
        if (data && data.success) {
            selectedDevice.telemetry = { ...selectedDevice.telemetry, ...data.telemetry };
            renderDeviceControlPanel(currentUser);
            const listEl = document.getElementById('smart-devices-list');
            if (listEl) {
                listEl.innerHTML = renderDevicesListHtml();
                bindListCardEvents(currentUser);
            }
            showBottomToast(successMsg || "Komanda įvykdyta! ✅");
        } else {
            showBottomToast("Shelly atsakymas: " + (data.error || "Nepavyko"), "error");
        }
    } catch (err) {
        showBottomToast("Klaida: " + err.message, "error");
    }
}

async function executeDirectCommand(currentUser, cmdPayload, successMsg) {
    if (!currentUser || !selectedDevice) return;
    showBottomToast("Siunčiama komanda į Daikin katilą (~5 sek.)... 📡", "info");
    try {
        const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/controlDaikinPump", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                userId: currentUser.uid,
                deviceId: selectedDevice.telemetry?.deviceId,
                ...cmdPayload
            })
        });
        const data = await res.json();
        if (data && data.success) {
            selectedDevice.telemetry = { ...selectedDevice.telemetry, ...data.telemetry };
            renderDeviceControlPanel(currentUser);
            showBottomToast(successMsg || "Komanda sėkmingai įvykdyta! ✅");
        } else {
            showBottomToast("Daikin atsakymas: " + (data.error || "Nepavyko"), "error");
        }
    } catch (err) {
        showBottomToast("Klaida siunčiant komandą: " + err.message, "error");
    }
}

function setupSmartDevicesEvents(currentUser) {
    const addModal = document.getElementById('add-smart-device-modal');
    const openAddBtn = document.getElementById('btn-open-add-device-modal');
    const closeAddBtn = document.getElementById('btn-close-add-device-modal');
    const typeSelect = document.getElementById('sel-add-device-type');
    const solarBrandSelect = document.getElementById('sel-solar-brand');
    const boxShelly = document.getElementById('box-add-shelly-fields');
    const boxGrowatt = document.getElementById('box-add-growatt-fields');
    const boxDaikin = document.getElementById('box-add-daikin-fields');
    const confirmConnectDaikinBtn = document.getElementById('btn-confirm-connect-daikin');
    const confirmConnectShellyBtn = document.getElementById('btn-confirm-connect-shelly');
    const confirmConnectGrowattBtn = document.getElementById('btn-confirm-connect-growatt');

    if (openAddBtn && addModal) openAddBtn.onclick = () => addModal.classList.remove('hidden');
    if (closeAddBtn && addModal) closeAddBtn.onclick = () => addModal.classList.add('hidden');
    if (addModal) addModal.onclick = (e) => { if (e.target === addModal) addModal.classList.add('hidden'); };

    if (typeSelect) {
        typeSelect.onchange = (e) => {
            const val = e.target.value;
            boxShelly?.classList.add('hidden');
            boxGrowatt?.classList.add('hidden');
            boxDaikin?.classList.add('hidden');

            if (val === 'silo_fan' || val === 'smart_relay') {
                boxShelly?.classList.remove('hidden');
                const nameInp = document.getElementById('inp-shelly-name');
                if (val === 'smart_relay') {
                    if (nameInp) nameInp.value = "Išmanioji relė #1 (Shelly 1PM)";
                    if (confirmConnectShellyBtn) confirmConnectShellyBtn.innerHTML = "<span>⚡</span> <span>Prijungti Išmaniąją Relę (Shelly) ➔</span>";
                } else {
                    if (nameInp) nameInp.value = "Grūdų bokštas #1 (Shelly Gen3)";
                    if (confirmConnectShellyBtn) confirmConnectShellyBtn.innerHTML = "<span>🛢️</span> <span>Prijungti Grūdų Bokštą (Shelly) ➔</span>";
                }
            } else if (val === 'solar') {
                boxGrowatt?.classList.remove('hidden');
            } else {
                boxDaikin?.classList.remove('hidden');
            }
        };
    }

    if (solarBrandSelect) {
        solarBrandSelect.onchange = (e) => {
            const meta = SOLAR_BRANDS[e.target.value] || SOLAR_BRANDS.growatt;
            const lbl = document.getElementById('lbl-solar-token');
            const inpTok = document.getElementById('inp-growatt-token');
            const inpSrv = document.getElementById('inp-growatt-server');
            const helpBox = document.getElementById('box-solar-brand-help');
            if (lbl) lbl.textContent = meta.tokenLabel;
            if (inpTok) inpTok.placeholder = meta.tokenPlaceholder;
            if (inpSrv) inpSrv.value = meta.defaultServerUri;
            if (helpBox) helpBox.innerHTML = meta.helpText;
        };
    }

    if (confirmConnectShellyBtn) {
        confirmConnectShellyBtn.onclick = async () => {
            if (!currentUser) {
                openAuthModal('login');
                return;
            }
            const isRelay = typeSelect?.value === 'smart_relay';
            const name = document.getElementById('inp-shelly-name')?.value.trim() || (isRelay ? "Išmanioji relė #1" : "Grūdų bokštas #1");
            const shellyDeviceId = document.getElementById('inp-shelly-device-id')?.value.trim();
            const serverUri = document.getElementById('inp-shelly-server')?.value.trim();
            const authKey = document.getElementById('inp-shelly-auth-key')?.value.trim();

            if (!shellyDeviceId || !authKey) {
                showBottomToast("Įveskite Shelly Device ID ir Cloud Auth Key!", "warning");
                return;
            }

            confirmConnectShellyBtn.innerHTML = "<span>⏳</span> <span>Jungiama prie Shelly Cloud...</span>";
            try {
                const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/connectShellySilo", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        deviceType: isRelay ? "smart_relay" : "silo_fan",
                        userId: currentUser.uid,
                        name,
                        shellyDeviceId,
                        serverUri,
                        authKey,
                        lat: cachedUserData?.garageLat || 55.2885,
                        lng: cachedUserData?.garageLon || 23.9745
                    })
                });
                const data = await res.json();
                if (data && data.success) {
                    addModal?.classList.add('hidden');
                    showBottomToast(isRelay ? "⚡ Išmanioji relė (Shelly) sėkmingai prijungta!" : "🛢️ Grūdų bokštas (Shelly) sėkmingai prijungtas!");
                } else {
                    showBottomToast("Klaida: " + (data.error || "Nepavyko prijungti"), "error");
                }
            } catch (err) {
                showBottomToast("Ryšio klaida: " + err.message, "error");
            } finally {
                confirmConnectShellyBtn.innerHTML = isRelay
                    ? "<span>⚡</span> <span>Prijungti Išmaniąją Relę (Shelly) ➔</span>"
                    : "<span>🛢️</span> <span>Prijungti Grūdų Bokštą (Shelly) ➔</span>";
            }
        };
    }

    if (confirmConnectGrowattBtn) {
        confirmConnectGrowattBtn.onclick = async () => {
            if (!currentUser) {
                openAuthModal('login');
                return;
            }
            const brand = document.getElementById('sel-solar-brand')?.value || 'growatt';
            const meta = SOLAR_BRANDS[brand] || SOLAR_BRANDS.growatt;
            const apiToken = document.getElementById('inp-growatt-token')?.value.trim();
            const serverUri = document.getElementById('inp-growatt-server')?.value.trim() || meta.defaultServerUri;
            if (!apiToken) {
                showBottomToast(`Įveskite ${meta.name} OpenAPI raktą (Token)!`, "warning");
                return;
            }

            confirmConnectGrowattBtn.innerHTML = `<span>⏳</span> <span>Jungiama prie ${meta.cloudLabel}...</span>`;
            try {
                const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/connectSolarInverter", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ brand, userId: currentUser.uid, apiToken, serverUri })
                });
                const data = await res.json();
                if (data && data.success) {
                    addModal?.classList.add('hidden');
                    showBottomToast(`☀️ Sėkmingai prijungta ${meta.name} elektrinių: ${data.count}!`);
                } else {
                    showBottomToast("Klaida: " + (data.error || "Nepavyko prijungti"), "error");
                }
            } catch (err) {
                showBottomToast("Ryšio klaida: " + err.message, "error");
            } finally {
                confirmConnectGrowattBtn.innerHTML = "<span>☀️</span> <span>Prijungti Saulės Elektrinę ➔</span>";
            }
        };
    }

    if (confirmConnectDaikinBtn) {
        confirmConnectDaikinBtn.onclick = async () => {
            if (!currentUser) {
                openAuthModal('login');
                return;
            }
            confirmConnectDaikinBtn.innerHTML = "<span>⏳</span> <span>Nukreipiama į Daikin...</span>";
            try {
                const res = await fetch(`https://us-central1-neighborpm-b9968.cloudfunctions.net/getDaikinAuthUrl?userId=${currentUser.uid}`);
                const data = await res.json();
                if (data && data.url) {
                    const cleanUrl = data.url.replace(/&?max_age=0/g, '').replace(/&?prompt=login/g, '');
                    const separator = cleanUrl.includes('?') ? '&' : '?';
                    window.location.href = `${cleanUrl}${separator}prompt=login`;
                }
            } catch (err) {
                showBottomToast("Klaida: " + err.message, "error");
            }
        };
    }
}

function listenToNordPoolForDaikin() {
    if (unsubscribeElec) unsubscribeElec();

    unsubscribeElec = db.collection("electricity_prices").doc("market_data").onSnapshot(doc => {
        if (doc.exists) {
            cachedElecHours = doc.data().hours || [];
            if (selectedDevice) {
                if (selectedDevice.type === 'solar') {
                    if (activeSolarSubTab === 'battery') {
                        renderBatteryScheduleGrid(selectedDevice, cachedElecHours);
                    } else {
                        renderSolarScheduleGrid(selectedDevice, cachedElecHours);
                    }
                } else if (selectedDevice.type === 'silo_fan') {
                    renderSiloScheduleGrid(selectedDevice, cachedElecHours);
                } else if (activeModalSubTab === 'control') {
                    renderDaikinScheduleGrid(selectedDevice, cachedElecHours);
                }
            }
        }
    });
}

let unsubscribeAiRequests = null;

function listenToAdminAiRuleRequests(currentUser, userData) {
    const isAdmin = currentUser && (userData?.role === 'admin' || currentUser.email === 'petrasmo@gmail.com');
    const box = document.getElementById('admin-ai-rule-requests-box');
    if (!isAdmin || !box) return;

    if (unsubscribeAiRequests) unsubscribeAiRequests();

    unsubscribeAiRequests = db.collection("ai_rule_requests").onSnapshot(snap => {
        const items = [];
        snap.forEach(doc => items.push({ id: doc.id, ...doc.data() }));

        if (items.length === 0) {
            box.classList.add('hidden');
            box.innerHTML = '';
            return;
        }

        items.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        box.classList.remove('hidden');

        const cardsHtml = items.map(req => {
            const dtStr = req.createdAt?.toDate
                ? req.createdAt.toDate().toLocaleString('lt-LT', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
                : 'Ką tik';

            const argonPrompt = `Argonai, suprogramuok šią naują Shelly relės taisyklę į relayControlTab.js, relayAiAssistant.js ir relayRulesEngine.js:\n- Taisyklės pavadinimas: ${req.featureTitle}\n- Ūkininko prašymas: "${req.userPrompt}"\n- Techninė užduotis: ${req.technicalNoteForPetras}`;

            return `
                <div class="bg-tractorBg border border-amber-500/40 rounded-2xl p-4 space-y-2.5 text-xs">
                    <div class="flex flex-wrap items-start justify-between gap-2">
                        <div>
                            <span class="px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/40 font-extrabold text-[10px] uppercase">
                                🤖 Naujos taisyklės poreikis • ${dtStr}
                            </span>
                            <h4 class="font-bold text-sm mt-1" style="color: var(--text-main);">
                                ${req.featureTitle || 'Nauja Shelly taisyklė'}
                            </h4>
                        </div>

                        <div class="flex items-center gap-2">
                            <button type="button" data-copy-argon="${encodeURIComponent(argonPrompt)}" class="btn-copy-argon-task h-9 px-3.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-[11px] uppercase tracking-wider shadow cursor-pointer transition flex items-center gap-1.5">
                                <span>📋</span> <span>Kopijuoti užduotį Argonui</span>
                            </button>
                            <button type="button" data-del-ai-req="${req.id}" class="btn-delete-ai-req h-9 px-3 bg-tractorSurface hover:bg-red-500/20 text-red-400 border border-tractorBorder rounded-xl font-bold text-xs cursor-pointer transition" title="Pažymėti kaip atliktą / Ištrinti">
                                ✅ Atlikta
                            </button>
                        </div>
                    </div>

                    <div class="p-2.5 bg-tractorSurface rounded-xl border border-tractorBorder space-y-1">
                        <div class="text-slate-400">💬 <strong>Ką parašė / pasakė ūkininkas (${req.deviceName || 'Shelly'}):</strong></div>
                        <div class="italic font-medium" style="color: var(--text-main);">„${req.userPrompt || ''}“</div>
                    </div>

                    <div class="p-2.5 bg-green-500/10 rounded-xl border border-green-500/30 space-y-1">
                        <div class="text-green-400 font-bold">🧠 AI Inžinieriaus techninė užduotis:</div>
                        <div class="text-slate-300 leading-relaxed">${req.technicalNoteForPetras || ''}</div>
                    </div>
                </div>
            `;
        }).join('');

        box.innerHTML = `
            <div class="bg-tractorSurface border-2 border-amber-500/60 rounded-2xl p-4 sm:p-5 shadow-xl space-y-3">
                <div class="flex items-center justify-between border-b border-tractorBorder/70 pb-2.5">
                    <h3 class="font-oswald text-base sm:text-lg font-bold uppercase tracking-wider flex items-center gap-2 text-amber-400">
                        <span>📬</span> <span>Ūkininkų Prašomos Naujos Shelly Taisyklės (Tik Adminui)</span>
                        <span class="bg-amber-500/20 text-amber-300 px-2.5 py-0.5 rounded-full text-xs font-mono">${items.length}</span>
                    </h3>
                    <span class="text-[11px] text-slate-400">Spauskite „Kopijuoti užduotį Argonui“ ir įklijuokite į pokalbį!</span>
                </div>
                <div class="space-y-2.5">${cardsHtml}</div>
            </div>
        `;

        box.querySelectorAll('.btn-copy-argon-task').forEach(btn => {
            btn.onclick = async () => {
                const text = decodeURIComponent(btn.getAttribute('data-copy-argon') || '');
                try {
                    await navigator.clipboard.writeText(text);
                } catch (e) {
                    const tmp = document.createElement('textarea');
                    tmp.value = text;
                    document.body.appendChild(tmp);
                    tmp.select();
                    document.execCommand('copy');
                    tmp.remove();
                }
                showBottomToast("📋 Užduotis Argonui nukopijuota! Įklijuokite ją į mūsų pokalbį.");
            };
        });

        box.querySelectorAll('.btn-delete-ai-req').forEach(btn => {
            btn.onclick = async () => {
                const reqId = btn.getAttribute('data-del-ai-req');
                await db.collection("ai_rule_requests").doc(reqId).delete();
                showBottomToast("✅ Užklausa pažymėta kaip atlikta ir pašalinta.");
            };
        });
    }, err => {
        console.warn("ai_rule_requests skaitymo įspėjimas:", err.message);
    });
}