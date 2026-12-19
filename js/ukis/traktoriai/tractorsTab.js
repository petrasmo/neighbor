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
            badges.push(`<span class="text-amber-400">🦌 JD</span>`);
        }
        if (data.claas?.isConnected) {
            badges.push(`<span class="text-lime-400">🟢 CLAAS</span>`);
        }
        if (confirmedGpsCount > 0) {
            badges.push(`<span class="text-emerald-400">📡 Teltonika (${confirmedGpsCount})</span>`);
        }

        if (badges.length > 0) {
            pill.innerHTML = `<span class="w-2 h-2 rounded-full bg-green-500 flex-shrink-0"></span> <span class="truncate">${badges.join(' <span class="text-slate-500">•</span> ')}</span>`;
        } else {
            pill.innerHTML = `
                <span class="w-2 h-2 rounded-full bg-slate-400 flex-shrink-0"></span>
                <span class="text-slate-300 truncate">📱 GPS / USB</span>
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
        <style>
            .tractors-root-wrap {
                display: flex;
                flex-direction: column;
                gap: 10px;
                width: 100%;
            }
            @media (min-width: 768px) {
                .tractors-root-wrap {
                    gap: 18px;
                }
            }
            .tractors-top-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding-bottom: 8px;
                border-bottom: 1px solid var(--border-color);
                flex-wrap: wrap;
            }
            @media (min-width: 768px) {
                .tractors-top-header {
                    padding-bottom: 14px;
                    gap: 14px;
                }
            }
            .tractors-desktop-only {
                display: none;
            }
            .tractors-mobile-only {
                display: inline;
            }
            @media (min-width: 768px) {
                .tractors-desktop-only {
                    display: inline-flex;
                }
                .tractors-desktop-block {
                    display: block;
                }
                .tractors-mobile-only {
                    display: none;
                }
            }
            .tractors-desktop-block {
                display: none;
            }
            @media (min-width: 768px) {
                .tractors-desktop-block {
                    display: block;
                }
            }
            .tractors-subtabs-bar {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 5px;
                padding: 5px;
                border-radius: 14px;
                width: 100%;
                box-sizing: border-box;
            }
            .tractor-subtab-btn {
                height: 38px;
                padding: 0 6px;
                border-radius: 10px;
                font-weight: 800;
                font-size: 11px;
                text-transform: uppercase;
                letter-spacing: 0.02em;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                color: #CBD5E1;
                background: transparent;
                border: 1px solid transparent;
                transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
                white-space: nowrap;
                overflow: hidden;
            }
            .tractor-subtab-btn:hover {
                color: #FFFFFF;
                background: rgba(255,255,255,0.05);
            }
            .tractor-subtab-btn.is-active {
                background: #2E7D32 !important;
                color: #FFFFFF !important;
                border-color: #4ADE80 !important;
                box-shadow: 0 3px 10px rgba(22, 163, 74, 0.3);
            }
            @media (min-width: 768px) {
                .tractors-subtabs-bar {
                    gap: 8px;
                    padding: 6px;
                    border-radius: 16px;
                }
                .tractor-subtab-btn {
                    height: 44px;
                    padding: 0 14px;
                    font-size: 12px;
                    gap: 7px;
                }
            }
        </style>

        <div class="tractors-root-wrap">
            
            <!-- VIRŠUTINĖ ANTRAŠTĖ (KOMPAKTIŠKA 1 EILUTĖ TELEFONE, PILNA KOMPIUTERYJE) -->
            <div class="tractors-top-header">
                <div class="space-y-1 min-w-0">
                    <div class="tractors-desktop-only items-center gap-1.5 bg-green-500/15 border border-green-500/30 text-green-600 dark:text-green-400 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                        <span>🚜</span> Multi-Brand Telemetrija • John Deere • CLAAS • Fendt • Valtra • Case IH
                    </div>
                    <h2 class="font-oswald text-base md:text-3xl font-bold uppercase tracking-wider flex items-center gap-1.5 truncate" style="color: var(--text-main);">
                        <span>🛰️</span>
                        <span class="tractors-mobile-only">Technika & Darbai</span>
                        <span class="tractors-desktop-only">Savaeigė Technika ir Darbo Užduočių Centras</span>
                    </h2>
                    <p class="tractors-desktop-block text-xs md:text-sm text-slate-300">
                        Pasirinkite savo ūkio traktorių ar kombainą, atverkite jo gyvą GPS telemetrijos pultą arba nusiųskite darbo užduotį į kabiną.
                    </p>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" id="btn-refresh-tractor-cloud" class="h-8 md:h-10 px-2.5 md:px-3.5 bg-tractorBg hover:bg-tractorSurface border border-tractorBorder rounded-xl text-[11px] md:text-xs font-bold transition cursor-pointer flex items-center gap-1" style="color: var(--text-main);" title="Sinchronizuoti">
                        <span>🔄</span>
                        <span class="tractors-desktop-only">Sinchronizuoti</span>
                    </button>
                    <div id="top-cloud-status-pill" class="h-8 md:h-10 px-2.5 md:px-3.5 bg-tractorSurface border border-tractorBorder rounded-xl flex items-center gap-1.5 text-[11px] md:text-xs font-bold text-slate-400 max-w-[175px] md:max-w-none">
                        <span class="w-2 h-2 rounded-full bg-amber-400 animate-ping flex-shrink-0"></span>
                        <span class="truncate">Cloud...</span>
                    </div>
                </div>
            </div>

            <!-- 3 VIDINIAI SKIRTUKAI (VISADA 1 HORIZONTALI JUOSTA – IR TELEFONE, IR KOMPIUTERYJE!) -->
            <div class="tractors-subtabs-bar bg-tractorSurface border border-tractorBorder shadow-lg">
                <button type="button" data-subtab="telemetry" class="tractor-subtab-btn is-active">
                    <span>🚜</span>
                    <span class="tractors-mobile-only truncate">Parkas</span>
                    <span class="tractors-desktop-only truncate">1. Mano Technikos Parkas (GPS)</span>
                </button>
                <button type="button" data-subtab="orders" class="tractor-subtab-btn">
                    <span>📋</span>
                    <span class="tractors-mobile-only truncate">Darbai</span>
                    <span class="tractors-desktop-only truncate">2. Darbo Užduotys (Dispečerinė)</span>
                    <span id="badge-orders-count" class="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/40 font-mono flex-shrink-0">0</span>
                </button>
                <button type="button" data-subtab="brands" class="tractor-subtab-btn">
                    <span>🔗</span>
                    <span class="tractors-mobile-only truncate">Cloud</span>
                    <span class="tractors-desktop-only truncate">3. Cloud Integracijos (5 Šeimos)</span>
                    <span id="badge-pending-gps-count" class="hidden px-1.5 py-0.5 rounded-full text-[10px] bg-green-500 text-slate-950 font-black animate-pulse flex-shrink-0">📦 1</span>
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
                b.classList.toggle('is-active', b.getAttribute('data-subtab') === target);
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