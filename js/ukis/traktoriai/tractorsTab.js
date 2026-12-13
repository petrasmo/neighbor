// js/ukis/traktoriai/tractorsTab.js
import { db } from '../../core/firebase.js';
import { showBottomToast, showDialog } from '../../core/ui.js';
import {
    renderTractorFleetCardsSection,
    bindFleetCardsEvents,
    stopLiveTractorSimulation,
    setLiveTractorVraRate,
    liveUpdateOpenCockpitIfMatch
} from './tractorLiveMap.js';
import { renderTractorWorkOrdersSection, bindWorkOrdersEvents, refreshWorkOrdersTractorDropdown } from './tractorWorkOrders.js';
import { renderTractorBrandsHubSection, bindBrandsHubEvents } from './tractorBrandsHub.js';

let cachedDeereState = { isConnected: false, fields: [], machines: [], organization: null, claas: null };
let cachedUserFields = [];
let activeSubTab = 'telemetry'; // 'telemetry' | 'orders' | 'brands'
let unsubscribeLiveGpsTractors = null;

function ensureLeafletCss() {
    if (!document.querySelector('link[href*="leaflet.css"]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(link);
    }
}

// Į „Mano Technikos Parkas“ ir „Darbo Užduotys“ patenka TIK patvirtinti traktoriai
function getConfirmedMachines(machines = []) {
    return (machines || []).filter(m => !(m.isJurgisGps && m.deliveryConfirmed === false));
}

function isAnyBrandsModalOpen() {
    const adminEl = document.getElementById('modal-admin-assign-gps');
    const addEl = document.getElementById('modal-add-jurgis-gps');
    const adminOpen = !!(adminEl && !adminEl.classList.contains('hidden'));
    const addOpen = !!(addEl && !addEl.classList.contains('hidden'));
    return adminOpen || addOpen;
}

function updateTopCloudPillAndBadges() {
    const pill = document.getElementById('top-cloud-status-pill');
    const pendingBadge = document.getElementById('badge-pending-gps-count');
    const data = cachedDeereState;
    const allMachines = data.machines || [];
    const confirmedGpsCount = allMachines.filter(m => m.isJurgisGps && m.deliveryConfirmed !== false).length;
    const pendingGpsCount = allMachines.filter(m => m.isJurgisGps && m.deliveryConfirmed === false).length;

    if (pendingBadge) {
        if (pendingGpsCount > 0) {
            pendingBadge.textContent = `📦 ${pendingGpsCount}`;
            pendingBadge.classList.remove('hidden');
        } else {
            pendingBadge.classList.add('hidden');
        }
    }

    if (pill) {
        const badges = [];
        if (data.isConnected && !data.needsOrgConnection) {
            badges.push(`<span class="text-green-400">🦌 ${data.organization?.name || 'John Deere'}</span>`);
        } else if (data.isConnected && data.needsOrgConnection) {
            badges.push(`<span class="text-amber-400">🦌 JD (Patvirtinti org.)</span>`);
        }
        if (data.claas?.isConnected) {
            badges.push(`<span class="text-lime-400">🟢 CLAAS Connect</span>`);
        }
        if (confirmedGpsCount > 0) {
            badges.push(`<span class="text-emerald-400">📡 Teltonika (${confirmedGpsCount})</span>`);
        }

        if (badges.length > 0) {
            pill.innerHTML = `<span class="w-2.5 h-2.5 rounded-full bg-green-500"></span> ${badges.join(' <span class="text-slate-500">•</span> ')}`;
        } else {
            pill.innerHTML = `
                <span class="w-2.5 h-2.5 rounded-full bg-slate-400"></span>
                <span class="text-slate-300">📱 JurgisAgro GPS / USB Režimas</span>
            `;
        }
    }
}

function renderFleetBoxSafely() {
    const fleetBox = document.getElementById('fleet-cards-dynamic-box');
    if (!fleetBox) return;

    const confirmedMachines = getConfirmedMachines(cachedDeereState.machines);
    const cockpitEl = document.getElementById('tractor-cockpit-bottom-sheet');
    const isCockpitOpen = cockpitEl && !cockpitEl.classList.contains('hidden');

    if (!isCockpitOpen) {
        fleetBox.innerHTML = renderTractorFleetCardsSection(confirmedMachines, cachedUserFields);
        bindFleetCardsEvents(cachedUserFields, confirmedMachines);
    } else {
        liveUpdateOpenCockpitIfMatch(confirmedMachines);
    }

    refreshWorkOrdersTractorDropdown(confirmedMachines);
}

function renderBrandsBoxSafely(currentUser, userData) {
    const brandsBox = document.getElementById('brands-hub-dynamic-box');
    if (!brandsBox || isAnyBrandsModalOpen()) return;

    brandsBox.innerHTML = renderTractorBrandsHubSection(cachedDeereState, cachedUserFields, userData);
    bindBrandsHubEvents(currentUser, cachedDeereState, cachedUserFields, () => refreshCloudStatusAndRender(currentUser, userData));
}

export async function initTractorsTab(currentUser, userData) {
    ensureLeafletCss();
    stopLiveTractorSimulation();

    const container = document.getElementById('view-tab-fields');
    if (!container) return;

    if (!currentUser) {
        container.innerHTML = `
            <div class="bg-tractorSurface border-2 border-tractorBorder rounded-3xl p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
                <span class="text-4xl block">🔒</span>
                <h3 class="font-oswald text-xl font-bold uppercase" style="color: var(--text-main);">Reikalingas prisijungimas</h3>
                <p class="text-xs text-slate-400">Norėdami naudotis skiltimi „Savaeigė technika“, prisijunkite prie savo ūkio paskyros.</p>
            </div>
        `;
        return;
    }

    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('jd') === 'connected') {
        showBottomToast("🦌 John Deere Operations Center sėkmingai prijungtas!");
        window.history.replaceState({ tab: 14 }, document.title, '/traktoriai');
    } else if (urlParams.get('jd_error')) {
        showDialog("John Deere ryšio informacija", urlParams.get('jd_error'), "🦌");
        window.history.replaceState({ tab: 14 }, document.title, '/traktoriai');
    }

    container.innerHTML = `
        <div class="space-y-6 w-full">
            
            <!-- VIRŠUTINĖ ANTRAŠTĖ -->
            <div class="border-b border-tractorBorder pb-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div class="space-y-1">
                    <div class="inline-flex items-center gap-1.5 bg-green-500/15 border border-green-500/30 text-green-600 dark:text-green-400 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                        <span>🚜</span> Multi-Brand Telemetrija • John Deere • CLAAS • Fendt • Valtra • Case IH
                    </div>
                    <h2 class="font-oswald text-2xl md:text-3xl font-bold uppercase tracking-wider flex items-center gap-2" style="color: var(--text-main);">
                        <span>🛰️</span> Savaeigė Technika ir Darbo Užduočių Centras
                    </h2>
                    <p class="text-xs md:text-sm text-slate-300">
                        Pasirinkite savo ūkio traktorių ar kombainą, atverkite jo gyvą GPS telemetrijos pultą arba nusiųskite darbo užduotį į kabiną.
                    </p>
                </div>

                <div class="flex flex-wrap items-center gap-2 shrink-0">
                    <button type="button" id="btn-refresh-tractor-cloud" class="h-10 px-3.5 bg-tractorBg hover:bg-tractorSurface border border-tractorBorder rounded-xl text-xs font-bold transition cursor-pointer" style="color: var(--text-main);">
                        🔄 Sinchronizuoti
                    </button>
                    <div id="top-cloud-status-pill" class="h-10 px-3.5 bg-tractorSurface border border-tractorBorder rounded-xl flex items-center gap-2 text-xs font-bold text-slate-400">
                        <span class="w-2 h-2 rounded-full bg-amber-400 animate-ping"></span>
                        <span>Tikrinamas Cloud...</span>
                    </div>
                </div>
            </div>

            <!-- 3 VIDINIAI SKIRTUKAI (SUB-TABS) -->
            <div class="bg-tractorSurface border border-tractorBorder p-1.5 rounded-2xl grid grid-cols-1 md:grid-cols-3 gap-1.5 shadow-lg w-full">
                <button type="button" data-subtab="telemetry" class="tractor-subtab-btn h-11 px-4 rounded-xl font-extrabold text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center gap-2 bg-tractorPrimary text-white shadow">
                    <span>🚜</span> <span>1. Mano Technikos Parkas (GPS)</span>
                </button>
                <button type="button" data-subtab="orders" class="tractor-subtab-btn h-11 px-4 rounded-xl font-extrabold text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center gap-2 text-slate-300 hover:text-white hover:bg-tractorBg">
                    <span>📋</span> <span>2. Darbo Užduotys (Dispečerinė)</span>
                    <span id="badge-orders-count" class="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-400 border border-amber-500/40 font-mono">0</span>
                </button>
                <button type="button" data-subtab="brands" class="tractor-subtab-btn h-11 px-4 rounded-xl font-extrabold text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center gap-2 text-slate-300 hover:text-white hover:bg-tractorBg">
                    <span>🔗</span> <span>3. Cloud Integracijos (5 Šeimos)</span>
                    <span id="badge-pending-gps-count" class="hidden px-2 py-0.5 rounded-full text-[10px] bg-green-500 text-slate-950 font-black animate-pulse">📦 1</span>
                </button>
            </div>

            <!-- 1 SKIRTUKAS: TURIMOS TECHNIKOS SĄRAŠAS -->
            <div id="subview-tractor-telemetry" class="w-full">
                <div id="fleet-cards-dynamic-box" class="w-full">
                    <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-8 text-center text-xs text-slate-400">
                        ⏳ Kraunamas technikos parkas...
                    </div>
                </div>
            </div>

            <!-- 2 SKIRTUKAS: DARBO UŽDUOTYS (DISPEČERINĖ) -->
            <div id="subview-tractor-orders" class="w-full hidden">
                ${renderTractorWorkOrdersSection()}
            </div>

            <!-- 3 SKIRTUKAS: 5 PREKIŲ ŽENKLŲ ŠEIMOS IR LAUKŲ SINCHRONIZAVIMAS -->
            <div id="subview-tractor-brands" class="w-full hidden">
                <div id="brands-hub-dynamic-box" class="w-full"></div>
            </div>

        </div>
    `;

    setupSubTabsNavigation();

    // ⚡ 1. AKIMIRKSNIU paleidžiame Firestore gyvą klausymą (be laukimo Cloud Function!)
    listenToLiveJurgisGpsTractors(currentUser, userData);

    // ⚡ 2. Lygiagrečiai fone krauname laukus ir John Deere / CLAAS debesį
    Promise.all([
        loadUserFieldsForTractors(currentUser),
        refreshCloudStatusAndRender(currentUser, userData)
    ]).then(() => {
        bindWorkOrdersEvents(currentUser, userData, () => cachedUserFields, () => cachedDeereState, (newRate) => {
            setLiveTractorVraRate(newRate);
        });
    });

    document.getElementById('btn-refresh-tractor-cloud')?.addEventListener('click', async () => {
        showBottomToast("Sinchronizuojama su technikos debesimi... 🔄", "info");
        await refreshCloudStatusAndRender(currentUser, userData);
    });
}

function setupSubTabsNavigation() {
    const views = {
        telemetry: document.getElementById('subview-tractor-telemetry'),
        orders: document.getElementById('subview-tractor-orders'),
        brands: document.getElementById('subview-tractor-brands')
    };

    document.querySelectorAll('.tractor-subtab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const target = btn.getAttribute('data-subtab');
            activeSubTab = target;

            document.querySelectorAll('.tractor-subtab-btn').forEach(b => {
                if (b.getAttribute('data-subtab') === target) {
                    b.className = "tractor-subtab-btn h-11 px-4 rounded-xl font-extrabold text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center gap-2 bg-tractorPrimary text-white shadow";
                } else {
                    b.className = "tractor-subtab-btn h-11 px-4 rounded-xl font-extrabold text-xs uppercase tracking-wider transition cursor-pointer flex items-center justify-center gap-2 text-slate-300 hover:text-white hover:bg-tractorBg";
                }
            });

            Object.entries(views).forEach(([k, el]) => {
                if (!el) return;
                if (k === target) el.classList.remove('hidden');
                else el.classList.add('hidden');
            });
        });
    });
}

export function switchTractorSubTab(tabName, preselectUnitName = null) {
    const btn = document.querySelector(`.tractor-subtab-btn[data-subtab="${tabName}"]`);
    if (btn) btn.click();

    if (preselectUnitName) {
        setTimeout(() => {
            const sel = document.getElementById('order-tractor-select');
            if (sel) {
                for (let i = 0; i < sel.options.length; i++) {
                    if (sel.options[i].value.startsWith(preselectUnitName + '|')) {
                        sel.selectedIndex = i;
                        break;
                    }
                }
            }
        }, 60);
    }
}

async function loadUserFieldsForTractors(currentUser) {
    if (!currentUser) return;
    const snap = await db.collection("user_fields").where("userId", "==", currentUser.uid).get();
    cachedUserFields = [];
    snap.forEach(doc => cachedUserFields.push({ ...doc.data(), id: doc.id }));
}

async function refreshCloudStatusAndRender(currentUser, userData) {
    try {
        const res = await fetch(`https://us-central1-neighborpm-b9968.cloudfunctions.net/getJohnDeereData?userId=${currentUser.uid}`);
        const data = await res.json();

        // Išsaugome naujausią gyvą GPS būseną iš Firestore, kad senesnis HTTP atsakymas jos neperrašytų
        const existingGps = (cachedDeereState.machines || []).filter(m => m.isJurgisGps);
        const cloudMachines = data.machines || [];
        const cloudNonGps = cloudMachines.filter(m => !m.isJurgisGps);
        const cloudGps = cloudMachines.filter(m => m.isJurgisGps);

        cachedDeereState = {
            ...data,
            machines: [...cloudNonGps, ...(existingGps.length > 0 ? existingGps : cloudGps)]
        };
    } catch (e) {
        console.warn("Technikos Cloud statuso klaida:", e.message);
    }

    updateTopCloudPillAndBadges();
    renderFleetBoxSafely();
    renderBrandsBoxSafely(currentUser, userData);
}

function listenToLiveJurgisGpsTractors(currentUser, userData) {
    if (!currentUser) return;
    if (unsubscribeLiveGpsTractors) unsubscribeLiveGpsTractors();

    unsubscribeLiveGpsTractors = db.collection("user_smart_devices")
        .where("userId", "==", currentUser.uid)
        .where("type", "==", "jurgis_tractor")
        .onSnapshot(snap => {
            const liveGpsMachines = [];
            snap.forEach(doc => {
                const d = doc.data();
                const tel = d.telemetry || {};
                liveGpsMachines.push({
                    id: d.id || doc.id,
                    imei: d.imei,
                    isJurgisGps: true,
                    deliveryConfirmed: d.deliveryConfirmed !== false,
                    wiringMode: d.wiringMode || '2wire',
                    name: d.name || "Belarus MTZ",
                    vin: `IMEI: ${d.imei}`,
                    make: "JurgisAgro GPS",
                    model: d.model || "Belarus MTZ-82.1",
                    category: d.category || "Tractor",
                    isConnected: true,
                    isWorking: !!tel.isWorking,
                    engineHours: Number(tel.engineHours || 0).toFixed(1),
                    distanceKm: Number(tel.distanceKm || 0).toFixed(1),
                    speedKmh: Number(tel.speedKmh || 0),
                    rpm: Number(tel.rpm || 0),
                    batteryVolts: Number(tel.batteryVolts || 12.6),
                    location: tel.location || null
                });
            });

            const nonGps = (cachedDeereState.machines || []).filter(m => !m.isJurgisGps);
            cachedDeereState.machines = [...nonGps, ...liveGpsMachines];

            updateTopCloudPillAndBadges();
            renderFleetBoxSafely();
            renderBrandsBoxSafely(currentUser, userData);
        });
}