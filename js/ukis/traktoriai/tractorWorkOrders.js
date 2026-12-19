// js/ukis/traktoriai/tractorWorkOrders.js
import { db } from '../../core/firebase.js';
import { showBottomToast, showDialog } from '../../core/ui.js';
import { loadCropsClassifier, getAllCrops } from '../../core/cropsClassifier.js';
import {
    generateFertilizerVraGrid,
    applyFertilizerRatesToCells,
    generateLimingVraGrid,
    buildBinaryShapefileFromCells
} from '../vraGridEngine.js';
import {
    openTractorCabinNavigator,
    getLatestNativeRtkFix
} from './tractorCabinNavigator.js';

let previewMap = null;
let previewPolygonLayer = null;
let previewAbLinesLayer = null;

// Gyvos rinkos kainos iš Firestore
let liveDieselPriceEurL = null;
let liveFertPriceEurTon = null;
let loadedCropsList = [];

let rtkStatusPollTimer = null;

const MAX_REAL_CABIN_DISTANCE_M = 100;
const RTK_FRESHNESS_MS = 15000;
const MAX_DEVICE_GPS_ACCURACY_M = 120; // Atmeta netikslų kompiuterio IP vietos nustatymą (km)

let currentPreviewMetrics = {
    passesCount: 0,
    turnsCount: 0,
    tramlinesCount: 0,
    tramlineEveryN: 0,
    distanceKm: 0,
    hoursEst: 0,
    fuelLiters: 0,
    fuelCostEur: 0,
    totalCostEur: 0,
    angleDeg: 90,
    headlandRings: 1,
    shiftM: 0,
    waypointsLatLng: []
};

let currentSeedingMetrics = {
    cropName: '',
    variety: '',
    rateKgHa: 0,
    totalSeedKg: 0,
    bigBagsCount: 0,
    hopperFills: 0,
    seedCostEur: 0,
    fertTotalKg: 0,
    fertBagsCount: 0,
    fertCostEur: 0,
    withFert: false
};

let unsubscribeFieldsTasks = null;
let unsubscribeDeereTasks = null;
let cachedCloudTasks = [];
let cachedFieldTasks = [];
let pendingSubmitAction = 'planned'; // 'planned' | 'send_now'

function getSelectedTractorInfo() {
    const raw = document.getElementById('order-tractor-select')?.value || 'Ūkio Traktorius (USB)|universal';
    const [tractorName, brandKey] = raw.split('|');
    return { tractorName: tractorName || 'Ūkio Traktorius', brandKey: brandKey || 'universal' };
}

function updateRealCabinButtonStatusUi() {
    const subEl = document.getElementById('lbl-cabin-real-status');
    const dotEl = document.getElementById('dot-cabin-real-status');
    if (!subEl) return;

    const rtkFix = getLatestNativeRtkFix();
    const rtkBridgeOn = !!(window.JurgisAndroidBridge && typeof window.JurgisAndroidBridge.isRtkConnected === 'function' && window.JurgisAndroidBridge.isRtkConnected());
    const hasFreshRtk = !!(rtkFix && (Date.now() - rtkFix.ts <= RTK_FRESHNESS_MS));

    if (hasFreshRtk) {
        const accCm = Math.max(1, Math.round((rtkFix.acc || 0.02) * 100));
        subEl.textContent = rtkFix.acc <= 0.1
            ? `JurgisAgro RTK FIX (±${accCm} cm) • Pasiruošta`
            : `JurgisAgro RTK prijungtas • Pasiruošta`;
        if (dotEl) {
            dotEl.style.background = '#4ADE80';
            dotEl.style.boxShadow = '0 0 8px #4ADE80';
        }
    } else if (rtkBridgeOn) {
        subEl.textContent = 'RTK prijungtas • Laukiama palydovų...';
        if (dotEl) {
            dotEl.style.background = '#FACC15';
            dotEl.style.boxShadow = '0 0 8px #FACC15';
        }
    } else {
        subEl.textContent = `RTK (±2 cm) arba Įrenginio GPS (≤ ${MAX_REAL_CABIN_DISTANCE_M} m)`;
        if (dotEl) {
            dotEl.style.background = '#94A3B8';
            dotEl.style.boxShadow = 'none';
        }
    }
}

// 📱 BOTTOM SHEET KABINOS GPS / RTK PATIKRAI IR ĮSPĖJIMAMS
function openCabinGuardBottomSheet({
    icon = '📡',
    title = '',
    bodyHtml = '',
    primaryLabel = 'Tęsti',
    primaryVariant = 'sky', // 'sky' | 'amber' | 'green'
    secondaryLabel = 'Uždaryti',
    onPrimary = null
}) {
    let backdrop = document.getElementById('jurgis-cabin-guard-sheet');
    if (!backdrop) {
        const sheetHtml = `
            <style>
                #jurgis-cabin-guard-sheet {
                    position: fixed;
                    inset: 0;
                    z-index: 99990;
                    display: none;
                    align-items: flex-end;
                    justify-content: center;
                    background: rgba(5, 10, 7, 0.72);
                    backdrop-filter: blur(5px);
                    padding: 0;
                    box-sizing: border-box;
                }
                #jurgis-cabin-guard-sheet.is-open {
                    display: flex;
                }
                .jgs-sheet-panel {
                    width: 100%;
                    max-width: 520px;
                    background: #141A16;
                    border-top: 2px solid #2E4234;
                    border-left: 1px solid #26362B;
                    border-right: 1px solid #26362B;
                    border-radius: 22px 22px 0 0;
                    padding: 12px 18px 20px 18px;
                    color: #F8FAFC;
                    box-shadow: 0 -14px 40px rgba(0, 0, 0, 0.75);
                    animation: jgsSheetSlideUp 0.2s ease-out;
                    box-sizing: border-box;
                }
                @media (min-width: 640px) {
                    #jurgis-cabin-guard-sheet {
                        padding: 16px;
                    }
                    .jgs-sheet-panel {
                        border-bottom: 1px solid #26362B;
                        border-radius: 22px;
                        margin-bottom: 10px;
                    }
                }
                @keyframes jgsSheetSlideUp {
                    from { transform: translateY(44px); opacity: 0; }
                    to { transform: translateY(0); opacity: 1; }
                }
                .jgs-sheet-handle {
                    width: 44px;
                    height: 4px;
                    border-radius: 99px;
                    background: #3B4D40;
                    margin: 0 auto 14px auto;
                }
                .jgs-sheet-actions {
                    display: grid;
                    grid-template-columns: 1fr;
                    gap: 8px;
                    margin-top: 16px;
                }
                @media (min-width: 440px) {
                    .jgs-sheet-actions.has-two {
                        grid-template-columns: 1fr 1.35fr;
                    }
                }
                .jgs-sheet-btn {
                    height: 44px;
                    border-radius: 12px;
                    font-weight: 800;
                    font-size: 12.5px;
                    letter-spacing: 0.02em;
                    cursor: pointer;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 6px;
                    padding: 0 14px;
                    transition: filter 0.14s ease, transform 0.08s ease;
                }
                .jgs-sheet-btn:hover { filter: brightness(1.07); }
                .jgs-sheet-btn:active { transform: scale(0.985); }
            </style>
            <div id="jurgis-cabin-guard-sheet" role="dialog" aria-modal="true">
                <div class="jgs-sheet-panel" id="jgs-sheet-panel">
                    <div class="jgs-sheet-handle"></div>
                    <div style="text-align:center;">
                        <div id="jgs-sheet-icon" style="font-size:34px;line-height:1.1;margin-bottom:8px;">📡</div>
                        <h4 id="jgs-sheet-title" class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide" style="color:#FFFFFF;margin:0 0 8px 0;"></h4>
                        <div id="jgs-sheet-body" style="font-size:12.5px;line-height:1.55;color:#CBD5E1;text-align:left;background:#0E1310;border:1px solid #243329;border-radius:14px;padding:12px 14px;"></div>
                    </div>
                    <div id="jgs-sheet-actions" class="jgs-sheet-actions has-two">
                        <button type="button" id="jgs-sheet-btn-secondary" class="jgs-sheet-btn" style="background:#1E2620;color:#CBD5E1;border:1px solid #354539;">Uždaryti</button>
                        <button type="button" id="jgs-sheet-btn-primary" class="jgs-sheet-btn" style="background:#0284C7;color:#FFFFFF;border:1px solid #38BDF8;">Tęsti</button>
                    </div>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML('beforeend', sheetHtml);
        backdrop = document.getElementById('jurgis-cabin-guard-sheet');

        backdrop.addEventListener('click', (ev) => {
            if (ev.target === backdrop) backdrop.classList.remove('is-open');
        });
    }

    const closeSheet = () => backdrop.classList.remove('is-open');

    document.getElementById('jgs-sheet-icon').textContent = icon;
    document.getElementById('jgs-sheet-title').textContent = title;
    document.getElementById('jgs-sheet-body').innerHTML = bodyHtml;

    const btnSec = document.getElementById('jgs-sheet-btn-secondary');
    const btnPri = document.getElementById('jgs-sheet-btn-primary');
    const actionsWrap = document.getElementById('jgs-sheet-actions');

    btnSec.textContent = secondaryLabel || 'Uždaryti';
    btnSec.onclick = closeSheet;

    if (primaryLabel && typeof onPrimary === 'function') {
        actionsWrap.classList.add('has-two');
        btnPri.style.display = 'flex';
        btnPri.textContent = primaryLabel;
        if (primaryVariant === 'amber') {
            btnPri.style.background = 'linear-gradient(135deg, #F59E0B 0%, #D97706 100%)';
            btnPri.style.color = '#0F172A';
            btnPri.style.border = '1px solid #FDE68A';
        } else if (primaryVariant === 'green') {
            btnPri.style.background = 'linear-gradient(135deg, #1B5E20 0%, #2E7D32 100%)';
            btnPri.style.color = '#FFFFFF';
            btnPri.style.border = '1px solid #4ADE80';
        } else {
            btnPri.style.background = 'linear-gradient(135deg, #0369A1 0%, #0284C7 100%)';
            btnPri.style.color = '#FFFFFF';
            btnPri.style.border = '1px solid #38BDF8';
        }
        btnPri.onclick = () => {
            closeSheet();
            onPrimary();
        };
    } else {
        actionsWrap.classList.remove('has-two');
        btnPri.style.display = 'none';
        btnPri.onclick = null;
    }

    backdrop.classList.add('is-open');
}

export function refreshWorkOrdersTractorDropdown(realMachines = []) {
    const sel = document.getElementById('order-tractor-select');
    if (!sel) return;

    const prevValue = sel.value;
    let machineOptions = '';
    if (Array.isArray(realMachines) && realMachines.length > 0) {
        machineOptions = realMachines.map(m => {
            const isComb = (m.category || '').toLowerCase().includes('combine') || (m.name || '').toLowerCase().includes('kombain') || (m.model || '').toUpperCase().includes('S7') || (m.model || '').toUpperCase().includes('LEXION');
            if (m.isJurgisGps) {
                return `<option value="${m.name}|jurgis_gps">📡 ${m.name} (JurgisAgro 4G GPS)</option>`;
            }
            if (m.brand === 'claas' || m.isClaas || (m.make || '').toUpperCase().includes('CLAAS')) {
                return `<option value="${m.name}|claas">🟢 ${m.name} (Belaidis CLAAS Connect™ / CEMIS 1200)</option>`;
            }
            return `<option value="${m.name}|johndeere">${isComb ? '🌾' : '🦌'} ${m.name} (Belaidis JDLink™ Cloud)</option>`;
        }).join('');
    }

    const usbOption = `<option value="Ūkio Traktorius (USB)|universal">📱 Ūkio Traktorius (USB / Kabinos ekranas)</option>`;
    sel.innerHTML = machineOptions + usbOption;

    if (prevValue && Array.from(sel.options).some(o => o.value === prevValue)) {
        sel.value = prevValue;
    }

    updateRealCabinButtonStatusUi();
}

export function renderTractorWorkOrdersSection() {
    const todayStr = new Date().toISOString().split('T')[0];
    if (previewMap) {
        previewMap.remove();
        previewMap = null;
    }
    if (rtkStatusPollTimer) {
        clearInterval(rtkStatusPollTimer);
        rtkStatusPollTimer = null;
    }

    return `
        <style>
            .work-orders-split {
                display: grid;
                grid-template-columns: 1fr;
                gap: 14px;
                width: 100%;
            }
            @media (min-width: 1024px) {
                .work-orders-split {
                    grid-template-columns: 470px minmax(0, 1fr);
                    gap: 18px;
                }
            }
            .wo-grid-2 {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 8px;
            }
            .wo-grid-3 {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 7px;
            }
            .wo-grid-4 {
                display: grid;
                grid-template-columns: repeat(4, minmax(0, 1fr));
                gap: 6px;
            }
            .wo-headland-grid {
                display: grid;
                grid-template-columns: 1fr;
                gap: 9px;
            }
            @media (min-width: 520px) {
                .wo-headland-grid {
                    grid-template-columns: 1.05fr 1fr;
                    align-items: start;
                }
            }
            .wo-shift-row {
                display: grid;
                grid-template-columns: repeat(5, minmax(0, 1fr));
                gap: 4px;
                width: 100%;
            }
            .wo-shift-btn {
                height: 34px;
                border-radius: 8px;
                font-family: monospace;
                font-weight: 800;
                font-size: 11px;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 0 2px;
                transition: filter 0.12s ease;
            }
            .wo-shift-btn:hover { filter: brightness(1.12); }
            .wo-btn-save {
                width: 100%;
                height: 42px;
                border-radius: 11px;
                background: #2E7D32 !important;
                color: #FFFFFF !important;
                border: 1px solid #4ADE80 !important;
                font-weight: 800;
                font-size: 11.5px;
                text-transform: uppercase;
                letter-spacing: 0.03em;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                box-shadow: 0 4px 14px rgba(22, 163, 74, 0.25);
            }
            .wo-btn-send {
                width: 100%;
                height: 42px;
                border-radius: 11px;
                background: linear-gradient(135deg, #F59E0B 0%, #D97706 100%) !important;
                color: #0F172A !important;
                border: 1px solid #FDE68A !important;
                font-weight: 900;
                font-size: 11.5px;
                text-transform: uppercase;
                letter-spacing: 0.03em;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                gap: 5px;
                box-shadow: 0 4px 14px rgba(245, 158, 11, 0.28);
            }
            .wo-btn-save:hover, .wo-btn-send:hover { filter: brightness(1.07); }
            .wo-preview-map {
                width: 100%;
                height: 230px;
                min-height: 230px;
                border-radius: 14px;
                overflow: hidden;
                border: 1.5px solid var(--border-color);
                background: #0f1712;
                position: relative;
                z-index: 10;
            }
            @media (min-width: 640px) {
                .wo-preview-map {
                    height: 300px;
                    min-height: 300px;
                }
            }
            .wo-stats-grid {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 8px;
            }
            @media (min-width: 640px) {
                .wo-stats-grid {
                    grid-template-columns: repeat(4, minmax(0, 1fr));
                }
            }
            .cabin-launch-grid {
                display: grid;
                grid-template-columns: 1fr;
                gap: 9px;
            }
            @media (min-width: 640px) {
                .cabin-launch-grid {
                    grid-template-columns: 1.25fr 1fr;
                }
            }
            .cabin-launch-btn {
                border-radius: 13px;
                padding: 10px 12px;
                text-align: left;
                display: flex;
                align-items: center;
                gap: 10px;
                cursor: pointer;
                transition: transform 0.12s ease, filter 0.15s ease;
            }
            .cabin-launch-btn:hover { filter: brightness(1.07); }
            .cabin-launch-btn:active { transform: scale(0.985); }
            .cabin-launch-real {
                background: linear-gradient(135deg, #1B5E20 0%, #2E7D32 100%);
                border: 1.5px solid #4ADE80;
                color: #FFFFFF;
                box-shadow: 0 6px 20px rgba(22, 163, 74, 0.28);
            }
            .cabin-launch-demo {
                background: linear-gradient(135deg, #131C22 0%, #1B2730 100%);
                border: 1.5px solid #38BDF8;
                color: #F8FAFC;
                box-shadow: 0 6px 18px rgba(14, 165, 233, 0.16);
            }
            .cabin-launch-icon {
                width: 36px;
                height: 36px;
                border-radius: 10px;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 18px;
                flex-shrink: 0;
            }
        </style>

        <div class="work-orders-split">
            
            <!-- KAIRĖ PUSĖ: KOMPAKTIŠKA DARBO UŽDUOTIES FORMA + AB LINIJŲ KONFIGŪRATORIUS -->
            <div class="bg-tractorSurface border-2 border-tractorBorder rounded-2xl p-3.5 sm:p-4 shadow-xl space-y-3 h-fit">
                <div class="border-b border-tractorBorder/70 pb-2">
                    <span class="text-[10px] font-black uppercase tracking-widest text-amber-400 block">AutoTrac™ Planavimas & Dispečerinė</span>
                    <h3 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide flex items-center gap-2" style="color: var(--text-main);">
                        <span>📤</span> Suplanuoti Lauko Darbą ir Vagas
                    </h3>
                </div>

                <form id="form-create-tractor-order" novalidate class="space-y-2.5 text-xs">
                    
                    <!-- 1. TECHNIKA IR 2. DARBO TIPAS -->
                    <div class="wo-grid-2">
                        <div class="space-y-1">
                            <label class="font-bold uppercase text-[10.5px] text-slate-300 block truncate">1. Technika *</label>
                            <select id="order-tractor-select" class="w-full h-9 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-2.5 font-bold outline-none cursor-pointer text-xs" style="color: var(--text-main);">
                                <option value="Ūkio Traktorius (USB)|universal">📱 Ūkio Traktorius (USB)</option>
                            </select>
                        </div>
                        <div class="space-y-1">
                            <label class="font-bold uppercase text-[10.5px] text-slate-300 block truncate">2. Darbo tipas *</label>
                            <select id="order-category-select" class="w-full h-9 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-2.5 font-bold outline-none cursor-pointer text-xs" style="color: var(--text-main);">
                                <option value="Žemės dirbimas" selected>🚜 Žemės dirbimas</option>
                                <option value="Sėja">🌱 Sėja (MTG ir vėžės)</option>
                                <option value="Kūlimas">🌾 Kūlimas (Kombainas)</option>
                                <option value="Purškimas">💦 Purškimas (AAP)</option>
                                <option value="Tręšimas">🧪 Tręšimas</option>
                                <option value="vra_map">🗺️ VRA žemėlapis (.ZIP)</option>
                            </select>
                        </div>
                    </div>

                    <!-- 3. LAUKAS -->
                    <div id="box-order-field-wrap" class="space-y-1">
                        <label class="font-bold uppercase text-[10.5px] text-green-400 block">3. Pasirinkite Lauką *</label>
                        <select id="order-field-select" class="w-full h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none cursor-pointer text-xs" style="color: var(--text-main);">
                            <option value="">Kraunami laukai...</option>
                        </select>
                    </div>

                    <!-- 3A. JEI PASIRINKTAS VRA ŽEMĖLAPIS -->
                    <div id="box-order-vra-select" class="space-y-1 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 hidden">
                        <label class="font-bold uppercase text-[10.5px] text-amber-400 block">3. Pasirinkite paruoštą VRA projektą *</label>
                        <select id="order-vra-plan-select" class="w-full h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none cursor-pointer mt-1" style="color: var(--text-main);">
                            <option value="">Kraunami VRA projektai...</option>
                        </select>
                    </div>

                    <!-- 3B. STANDARTINIAI PARAMETRAI -->
                    <div id="box-order-standard-fields" class="wo-grid-2">
                        <div class="space-y-1">
                            <label id="lbl-order-product" class="font-bold uppercase text-[10.5px] text-slate-300 block truncate">Operacija / Produktas *</label>
                            <input id="order-product-input" type="text" value="Arimas verčiamu plūgu"
                                class="w-full h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none text-xs" style="color: var(--text-main);">
                        </div>
                        <div class="space-y-1">
                            <label id="lbl-order-rate" class="font-bold uppercase text-[10.5px] text-slate-300 block truncate">Gylis / Norma *</label>
                            <input id="order-rate-input" type="text" value="22 cm gylis"
                                class="w-full h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-mono font-bold outline-none text-xs" style="color: var(--text-main);">
                        </div>
                    </div>

                    <!-- 🌱 3C. IŠMANUS SĖJOS KONFIGŪRATORIUS -->
                    <div id="box-order-seeding-config" class="hidden p-3 bg-green-500/10 border border-green-500/40 rounded-xl space-y-2.5">
                        <div class="flex items-center justify-between border-b border-green-500/30 pb-1.5">
                            <span class="font-extrabold uppercase text-[10.5px] text-green-500 flex items-center gap-1">
                                <span>🌱</span> <span>Sėjos Planavimas (Klasifikatorius)</span>
                            </span>
                            <strong id="seed-order-calc-rate-badge" class="font-mono font-black text-xs text-green-400">0 kg/ha</strong>
                        </div>

                        <div class="wo-grid-2">
                            <div class="space-y-1">
                                <label class="text-[10.5px] font-bold text-slate-300 block">Kultūra *</label>
                                <select id="seed-order-crop-select" class="w-full h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                    <option value="">Kraunami pasėliai...</option>
                                </select>
                            </div>
                            <div class="space-y-1">
                                <label class="text-[10.5px] font-bold text-slate-300 block">Veislė (nebūtina)</label>
                                <input id="seed-order-variety" type="text" placeholder="Pvz.: Skagen"
                                    class="w-full h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none" style="color: var(--text-main);">
                            </div>
                        </div>

                        <div class="wo-grid-4">
                            <div class="space-y-0.5">
                                <label class="text-[10px] font-bold text-slate-300 block truncate">Daig.(mln)</label>
                                <input id="seed-order-density" type="number" step="0.05" min="0.1"
                                    class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-1.5 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-0.5">
                                <label class="text-[10px] font-bold text-slate-300 block truncate">MTG (g)</label>
                                <input id="seed-order-mtg" type="number" step="0.1" min="1"
                                    class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-1.5 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-0.5">
                                <label class="text-[10px] font-bold text-slate-300 block truncate">Daig. (%)</label>
                                <input id="seed-order-germ" type="number" step="1" min="50" max="100"
                                    class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-1.5 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-0.5">
                                <label class="text-[10px] font-bold text-slate-300 block truncate">Švar. (%)</label>
                                <input id="seed-order-purity" type="number" step="0.5" min="70" max="100"
                                    class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-1.5 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                        </div>

                        <div class="wo-grid-3">
                            <div class="space-y-0.5">
                                <label class="text-[10px] font-bold text-amber-400 block truncate">Kaina (€/t)</label>
                                <input id="seed-order-price" type="number" step="10" min="0"
                                    class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-2 font-mono font-bold text-amber-400 outline-none">
                            </div>
                            <div class="space-y-0.5">
                                <label class="text-[10px] font-bold text-slate-300 block truncate">Bunker. (kg)</label>
                                <input id="seed-order-hopper" type="number" step="100" min="200" value="3000"
                                    class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-2 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-0.5">
                                <label class="text-[10px] font-bold text-sky-400 block truncate">Vėžės (m)</label>
                                <input id="seed-order-tramline-width" type="number" step="1" min="0" max="48" value="24"
                                    class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-2 font-mono font-bold text-sky-400 outline-none" title="0 = be technologinių vėžių">
                            </div>
                        </div>

                        <div class="pt-1 border-t border-green-500/20 space-y-1.5">
                            <label class="flex items-center gap-2 cursor-pointer font-bold text-slate-200 select-none text-[11px]">
                                <input id="seed-order-with-fert" type="checkbox" class="w-4 h-4 accent-tractorPrimary cursor-pointer">
                                <span>🧪 Kartu su startinėmis NPK trąšomis</span>
                            </label>

                            <div id="box-seed-starter-fert" class="hidden wo-grid-2">
                                <div class="space-y-0.5">
                                    <label class="text-[10px] font-bold text-slate-300 block">Trąšų norma (kg/ha)</label>
                                    <input id="seed-order-fert-rate" type="number" step="5" value="150"
                                        class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-2 font-mono font-bold outline-none" style="color: var(--text-main);">
                                </div>
                                <div class="space-y-0.5">
                                    <label class="text-[10px] font-bold text-amber-400 block">Trąšų kaina (€/t)</label>
                                    <input id="seed-order-fert-price" type="number" step="5" value="380"
                                        class="w-full h-8 bg-tractorBg border border-tractorBorder rounded-lg px-2 font-mono font-bold text-amber-400 outline-none">
                                </div>
                            </div>

                            <label class="flex items-center gap-2 cursor-pointer text-[11px] text-green-400 font-bold select-none">
                                <input id="seed-order-update-crop" type="checkbox" checked class="w-4 h-4 accent-tractorPrimary cursor-pointer">
                                <span>🌾 Užbaigus atnaujinti lauko pasėlį pase</span>
                            </label>
                        </div>
                    </div>

                    <!-- 4. PADARGO PLOTIS, ATSTUMAS NUO ANTENOS, GALULAUKĖ IR AUTOTRAC AB KAMPAS -->
                    <div class="p-3 bg-tractorBg border border-tractorBorder rounded-xl space-y-2.5">
                        <div class="flex items-center justify-between gap-2">
                            <span class="font-extrabold uppercase text-[10.5px] text-green-400 truncate">📐 AutoTrac™ Vagų Nustatymas</span>
                            <button type="button" id="btn-auto-optimal-angle" style="background-color: #2E7D32; color: #FFFFFF;" class="px-2.5 py-1 hover:opacity-90 rounded-lg text-[10px] font-extrabold transition cursor-pointer shadow-sm whitespace-nowrap flex-shrink-0">
                                ⚡ Ilgiausia kraštinė
                            </button>
                        </div>

                        <div class="wo-grid-3">
                            <div class="space-y-0.5">
                                <label class="text-[10.5px] font-bold text-slate-300 block truncate">Plotis (m)</label>
                                <input id="order-implement-width" type="number" step="0.5" min="1.5" max="48" value="4.0"
                                    class="w-full h-9 bg-tractorSurface border border-tractorBorder rounded-xl px-2.5 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-0.5">
                                <label class="text-[10.5px] font-bold text-sky-400 block truncate" title="Atstumas nuo RTK antenos iki padargo (+ už galo, − priekyje kombainui)">Nuo ant. (m)</label>
                                <input id="order-implement-offset" type="number" step="0.1" min="-6" max="15" value="3.0"
                                    class="w-full h-9 bg-tractorSurface border border-tractorBorder focus:border-sky-400 rounded-xl px-2.5 font-mono font-bold text-sky-300 outline-none">
                            </div>
                            <div class="space-y-0.5">
                                <label class="text-[10.5px] font-bold text-slate-300 block truncate">Savik. (€)</label>
                                <input id="order-cost-input" type="number" step="1" value="0"
                                    class="w-full h-9 bg-tractorSurface border border-tractorBorder rounded-xl px-2.5 font-mono font-bold text-amber-500 outline-none">
                            </div>
                        </div>

                        <div id="lbl-implement-offset-hint" class="text-[10px] text-slate-400 bg-tractorSurface/60 border border-tractorBorder/50 rounded-lg px-2 py-1 flex items-center justify-between gap-2">
                            <span>📍 Pakabinamas <strong class="text-sky-400 font-mono">3.0 m</strong> už antenos</span>
                            <span class="text-[9.5px] text-slate-500 whitespace-nowrap">+ gale • − priek.</span>
                        </div>

                        <div class="space-y-0.5">
                            <div class="flex justify-between text-[10.5px] font-bold">
                                <span class="text-slate-300">🧭 Vagų kryptis (AB):</span>
                                <strong id="lbl-ab-angle-val" class="font-mono text-amber-500">90°</strong>
                            </div>
                            <input id="order-ab-angle-slider" type="range" min="0" max="179" step="1" value="90"
                                class="w-full accent-tractorPrimary cursor-pointer h-2 bg-zinc-800 rounded-lg">
                            <div class="flex justify-between text-[9.5px] text-slate-400 font-mono">
                                <span>0° (Š–P)</span>
                                <span>45°</span>
                                <span>90° (R–V)</span>
                                <span>135°</span>
                                <span>179°</span>
                            </div>
                        </div>

                        <div class="wo-headland-grid pt-2 border-t border-tractorBorder/50">
                            <div class="space-y-1">
                                <label class="text-[10.5px] font-bold text-slate-300 block">🔄 Galulaukė</label>
                                <select id="order-headland-select" class="w-full h-9 bg-tractorSurface border border-tractorBorder rounded-lg px-2 font-bold outline-none cursor-pointer text-[11px]" style="color: var(--text-main);">
                                    <option value="0">0 ratų (be galulaukės)</option>
                                    <option value="1" selected>1 ratas aplink lauką</option>
                                    <option value="2">2 ratai (plati galulaukė)</option>
                                </select>
                                <label class="flex items-center gap-1.5 text-[10.5px] font-bold text-sky-400 cursor-pointer pt-0.5 select-none">
                                    <input id="order-show-headland-swath" type="checkbox" checked class="w-3.5 h-3.5 accent-sky-400 cursor-pointer">
                                    <span>Rodyti galulaukės padengimą</span>
                                </label>
                            </div>
                            <div class="space-y-1">
                                <div class="flex justify-between text-[10.5px] font-bold">
                                    <span class="text-slate-300">↔️ Pastumti vagas:</span>
                                    <strong id="lbl-ab-shift-val" class="font-mono text-sky-400">0.0 m</strong>
                                </div>
                                <div class="wo-shift-row">
                                    <button type="button" data-shift="-0.5" class="btn-ab-shift wo-shift-btn bg-tractorSurface border border-tractorBorder" style="color: var(--text-main);">-0.5</button>
                                    <button type="button" data-shift="-0.1" class="btn-ab-shift wo-shift-btn bg-tractorSurface border border-tractorBorder" style="color: var(--text-main);">-0.1</button>
                                    <button type="button" data-shift="reset" class="btn-ab-shift wo-shift-btn bg-tractorSurface border border-tractorBorder text-amber-400">0</button>
                                    <button type="button" data-shift="0.1" class="btn-ab-shift wo-shift-btn bg-tractorSurface border border-tractorBorder" style="color: var(--text-main);">+0.1</button>
                                    <button type="button" data-shift="0.5" class="btn-ab-shift wo-shift-btn bg-tractorSurface border border-tractorBorder" style="color: var(--text-main);">+0.5</button>
                                </div>
                                <input id="order-ab-shift-input" type="hidden" value="0">
                            </div>
                        </div>
                    </div>

                    <!-- 5. DATA IR PASTABA -->
                    <div class="wo-grid-2">
                        <div class="space-y-0.5">
                            <label class="font-bold uppercase text-[10px] text-slate-300 block truncate">Darbo data</label>
                            <input id="order-date-input" type="date" value="${todayStr}"
                                class="w-full h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2 font-mono font-bold outline-none text-[11px]" style="color: var(--text-main);">
                        </div>
                        <div class="space-y-0.5">
                            <label class="font-bold uppercase text-[10px] text-slate-300 block truncate">Komentaras</label>
                            <input id="order-notes-input" type="text" placeholder="Pastaba traktorininkui..."
                                class="w-full h-9 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 outline-none text-[11px]" style="color: var(--text-main);">
                        </div>
                    </div>

                    <!-- 2 VEIKSMO MYGTUKAI VIENOJE EILUTĖJE -->
                    <div class="pt-0.5 wo-grid-2">
                        <button type="submit" id="btn-save-planned-order" class="wo-btn-save">
                            <span>📅</span> <span>Išsaugoti</span>
                        </button>

                        <button type="submit" id="btn-send-order-now" class="wo-btn-send">
                            <span>📡</span> <span>Į Kabiną</span>
                        </button>
                    </div>
                </form>
            </div>

            <!-- DEŠINĖ PUSĖ: 1) VAGŲ PATIKROS ŽEMĖLAPIS + SĖJOS LOGISTIKA + 2) DARBŲ ŽURNALAS -->
            <div class="space-y-4">
                
                <div class="bg-tractorSurface border-2 border-tractorBorder rounded-2xl p-3.5 sm:p-4 shadow-xl space-y-3">
                    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-tractorBorder/70 pb-2">
                        <div>
                            <span class="text-[10px] font-black uppercase tracking-widest text-green-500 block">AutoTrac™ Guidance & Logistikos Patikra</span>
                            <h3 class="font-oswald text-lg font-bold uppercase tracking-wide" style="color: var(--text-main);">
                                🗺️ Vagų, Galulaukės ir Maršruto Patikra
                            </h3>
                        </div>
                        <span id="preview-field-badge" class="px-2.5 py-1 rounded-lg bg-tractorBg border border-tractorBorder text-xs font-mono font-bold text-green-500">
                            Pasirinkite lauką
                        </span>
                    </div>

                    <div id="order-ab-preview-map" class="wo-preview-map"></div>

                    <!-- 2 ATSKIRI KABINOS NAVIGATORIAUS MYGTUKAI: REALUS DARBAS vs DEMO SIMULIATORIUS -->
                    <div class="cabin-launch-grid">
                        <button type="button" id="btn-open-cabin-nav-real" class="cabin-launch-btn cabin-launch-real">
                            <div class="cabin-launch-icon" style="background: rgba(255,255,255,0.16); border: 1px solid rgba(134,239,172,0.45);">
                                🚜
                            </div>
                            <div class="min-w-0 flex-1">
                                <div class="flex items-center gap-1.5">
                                    <span id="dot-cabin-real-status" style="width:8px;height:8px;border-radius:50%;background:#94A3B8;display:inline-block;flex-shrink:0;"></span>
                                    <span class="font-oswald text-sm font-bold uppercase tracking-wide block truncate text-white">
                                        Kabinos GPS Navigatorius
                                    </span>
                                </div>
                                <span id="lbl-cabin-real-status" class="text-[11px] font-semibold block truncate" style="color: #DCFCE7;">
                                    RTK (±2 cm) arba Įrenginio GPS (≤ 100 m)
                                </span>
                            </div>
                        </button>

                        <button type="button" id="btn-open-cabin-nav-demo" class="cabin-launch-btn cabin-launch-demo">
                            <div class="cabin-launch-icon" style="background: rgba(56,189,248,0.14); border: 1px solid rgba(56,189,248,0.4);">
                                🎮
                            </div>
                            <div class="min-w-0 flex-1">
                                <span class="font-oswald text-sm font-bold uppercase tracking-wide block truncate text-sky-300">
                                    GPS Simuliatorius (Demo)
                                </span>
                                <span class="text-[11px] font-semibold text-slate-300 block truncate">
                                    Vagų, sekcijų ir vairavimo modeliavimas
                                </span>
                            </div>
                        </button>
                    </div>

                    <div class="wo-stats-grid text-xs">
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block truncate">Vagos / Apsisukimai</span>
                            <strong id="prev-stat-passes" class="font-mono font-bold text-sm text-green-500">0 vagų</strong>
                            <span id="prev-stat-turns" class="text-[10px] text-slate-400 block">0 apsisukimų</span>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block truncate">Traktoriaus Kelias</span>
                            <strong id="prev-stat-dist" class="font-mono font-bold text-sm" style="color: var(--text-main);">0.0 km</strong>
                            <span id="prev-stat-time" class="text-[10px] text-amber-500 font-mono block">~0.0 val.</span>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block truncate">Dyzelino Sąnaudos</span>
                            <strong id="prev-stat-fuel" class="font-mono font-bold text-sm text-green-500">~0 L</strong>
                            <span id="prev-stat-fuel-price-src" class="text-[10px] text-slate-400 block truncate">Kuro kaina...</span>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block truncate">Bendra Savikaina</span>
                            <strong id="prev-stat-cost" class="font-mono font-bold text-sm text-amber-500">~0 €</strong>
                            <span id="prev-stat-cost-sub" class="text-[10px] text-slate-400 block truncate">Visos sąnaudos</span>
                        </div>
                    </div>

                    <div id="seed-order-logistics-summary" class="hidden wo-stats-grid text-xs pt-2 border-t border-tractorBorder/70">
                        <div class="bg-green-500/10 border border-green-500/40 rounded-xl p-2.5 space-y-0.5">
                            <span class="text-[10px] text-green-400 uppercase font-extrabold block">🛍️ Didmaišiai (500 kg)</span>
                            <strong id="seed-sum-total-weight" class="font-mono font-black text-xs sm:text-sm block" style="color: var(--text-main);">0.00 t</strong>
                            <span id="seed-sum-bigbags" class="text-[11px] text-green-400 font-bold block">0 didmaišių</span>
                            <span id="seed-sum-fert-bags-line" class="hidden text-[11px] text-amber-400 font-bold block">+ Trąšos: 0 t (0 didm.)</span>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block">🚜 Sėkladėžė</span>
                            <strong id="seed-sum-hoppers" class="font-mono font-bold text-sm" style="color: var(--text-main);">0 kartai</strong>
                            <span id="seed-sum-hopper-cap" class="text-[10px] text-slate-400 block">Bunkeris: 3000 kg</span>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-amber-400 uppercase font-bold block">🛤️ Tech. Vėžės</span>
                            <strong id="seed-sum-tramlines" class="font-mono font-bold text-sm text-amber-400">Kas 4-ą vagą</strong>
                            <span id="seed-sum-tramlines-cnt" class="text-[10px] text-slate-400 block">0 vėžių lauke</span>
                        </div>
                        <div class="bg-tractorBg border border-tractorBorder rounded-xl p-2.5">
                            <span class="text-[10px] text-slate-400 uppercase font-bold block">💶 Biudžetas</span>
                            <strong id="seed-sum-materials-cost" class="font-mono font-bold text-sm text-amber-400">0 €</strong>
                            <span id="seed-sum-fert-extra" class="text-[10px] text-slate-400 block">Be startinių trąšų</span>
                        </div>
                    </div>
                </div>

                <div class="bg-tractorSurface border-2 border-tractorBorder rounded-2xl p-4 shadow-xl space-y-3">
                    <div class="border-b border-tractorBorder/70 pb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <span class="text-[10px] font-black uppercase tracking-widest text-green-500 block">Planai ➔ Siuntimas į kabiną ➔ Darbų Žurnalas</span>
                            <h3 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wide flex items-center gap-2" style="color: var(--text-main);">
                                <span>📋</span> Suplanuoti, Vykdomi ir Atlikti Darbai
                            </h3>
                        </div>
                        <span class="text-[11px] text-slate-400">
                            Suplanuotą darbą bet kada išsiųskite mygtuku <strong>„📡 Siųsti į traktorių“</strong>
                        </span>
                    </div>

                    <div id="tractor-work-orders-list" class="space-y-3 text-xs">
                        <div class="py-8 text-center text-slate-400">Kraunamos darbo užduotys...</div>
                    </div>
                </div>

            </div>

        </div>
    `;
}

export async function bindWorkOrdersEvents(currentUser, userData, getFieldsFn, getDeereStateFn, onVraRateSent) {
    const catSel = document.getElementById('order-category-select');
    const fieldWrap = document.getElementById('box-order-field-wrap');
    const vraBox = document.getElementById('box-order-vra-select');
    const stdBox = document.getElementById('box-order-standard-fields');
    const seedBox = document.getElementById('box-order-seeding-config');
    const seedLogisticsBox = document.getElementById('seed-order-logistics-summary');

    const fieldSel = document.getElementById('order-field-select');
    const prodInp = document.getElementById('order-product-input');
    const rateInp = document.getElementById('order-rate-input');
    const widthInp = document.getElementById('order-implement-width');
    const offsetInp = document.getElementById('order-implement-offset');
    const costInp = document.getElementById('order-cost-input');
    const angleSlider = document.getElementById('order-ab-angle-slider');
    const angleLbl = document.getElementById('lbl-ab-angle-val');
    const autoAngleBtn = document.getElementById('btn-auto-optimal-angle');
    const headlandSel = document.getElementById('order-headland-select');
    const showHeadlandChk = document.getElementById('order-show-headland-swath');
    const shiftInp = document.getElementById('order-ab-shift-input');
    const shiftLbl = document.getElementById('lbl-ab-shift-val');

    const seedCropSel = document.getElementById('seed-order-crop-select');
    const seedVarietyInp = document.getElementById('seed-order-variety');
    const seedDensityInp = document.getElementById('seed-order-density');
    const seedMtgInp = document.getElementById('seed-order-mtg');
    const seedGermInp = document.getElementById('seed-order-germ');
    const seedPurityInp = document.getElementById('seed-order-purity');
    const seedPriceInp = document.getElementById('seed-order-price');
    const seedHopperInp = document.getElementById('seed-order-hopper');
    const seedTramWidthInp = document.getElementById('seed-order-tramline-width');
    const seedWithFertChk = document.getElementById('seed-order-with-fert');
    const seedStarterBox = document.getElementById('box-seed-starter-fert');
    const seedFertRateInp = document.getElementById('seed-order-fert-rate');
    const seedFertPriceInp = document.getElementById('seed-order-fert-price');

    const updateImplementOffsetHint = () => {
        const el = document.getElementById('lbl-implement-offset-hint');
        if (!el) return;
        const v = parseFloat(offsetInp?.value);
        const safeV = Number.isFinite(v) ? v : 3.0;
        let desc = '';
        if (safeV < -0.05) {
            desc = `🌾 Priekinis <strong class="text-amber-400 font-mono">${Math.abs(safeV).toFixed(1)} m</strong> PRIEŠ anteną`;
        } else if (safeV >= 3.8) {
            desc = `🚜 Prikabinamas <strong class="text-sky-400 font-mono">${safeV.toFixed(1)} m</strong> už antenos`;
        } else {
            desc = `📍 Pakabinamas <strong class="text-sky-400 font-mono">${safeV.toFixed(1)} m</strong> už antenos`;
        }
        el.innerHTML = `<span>${desc}</span><span class="text-[9.5px] text-slate-500 whitespace-nowrap">+ gale • − priek.</span>`;
    };

    const loadLiveMarketAndClassifier = async () => {
        try {
            await loadCropsClassifier();
            loadedCropsList = getAllCrops().filter(c => (c.seedRateKgHa || 0) > 0 && c.id !== 'fallow_black');
            if (seedCropSel && loadedCropsList.length > 0) {
                seedCropSel.innerHTML = loadedCropsList.map(c =>
                    `<option value="${c.id}">${c.icon || '🌱'} ${c.name?.lt || c.id}</option>`
                ).join('');
                applyCropDefaultsFromClassifier(loadedCropsList[0].id);
            }
        } catch (e) {}

        try {
            const dDoc = await db.collection("diesel_prices").doc("market_benchmark").get();
            if (dDoc.exists && dDoc.data().officialBasePriceNoVat) {
                liveDieselPriceEurL = parseFloat(dDoc.data().officialBasePriceNoVat);
            }
        } catch (e) {}

        try {
            const fDoc = await db.collection("fertilizer_market").doc("barometer_data").get();
            if (fDoc.exists && fDoc.data().indicators?.estimatedSalietra) {
                liveFertPriceEurTon = parseFloat(fDoc.data().indicators.estimatedSalietra);
                if (seedFertPriceInp) seedFertPriceInp.value = liveFertPriceEurTon;
            }
        } catch (e) {}
    };

    const applyCropDefaultsFromClassifier = (cropId) => {
        const crop = loadedCropsList.find(c => c.id === cropId) || loadedCropsList[0];
        if (!crop) return;

        const mtg = parseFloat(crop.mtgGram) || 45.0;
        const germ = parseFloat(crop.germinationPct) || 95;
        const pur = parseFloat(crop.purityPct) || 99;
        const rateKgHa = parseFloat(crop.seedRateKgHa) || 220;
        const priceTon = parseFloat(crop.seedPriceTon) || 420;

        const realGerm = (germ * pur) / 100;
        const densityMln = mtg > 0 ? +((rateKgHa * realGerm) / (mtg * 100)).toFixed(2) : 4.5;

        if (seedDensityInp) seedDensityInp.value = densityMln;
        if (seedMtgInp) seedMtgInp.value = mtg;
        if (seedGermInp) seedGermInp.value = germ;
        if (seedPurityInp) seedPurityInp.value = pur;
        if (seedPriceInp) seedPriceInp.value = priceTon;
    };

    document.getElementById('btn-save-planned-order')?.addEventListener('click', () => {
        pendingSubmitAction = 'planned';
    });
    document.getElementById('btn-send-order-now')?.addEventListener('click', () => {
        pendingSubmitAction = 'send_now';
    });

    const getActiveTargetField = () => {
        const fields = getFieldsFn() || [];
        if (catSel?.value === 'vra_map') {
            const val = document.getElementById('order-vra-plan-select')?.value || '';
            const fId = val.split('|')[1];
            return fields.find(f => f.id === fId) || fields[0] || null;
        }
        const fId = fieldSel?.value;
        return fields.find(f => f.id === fId) || fields[0] || null;
    };

    const buildCabinNavigatorConfig = (f, extra = {}) => {
        const parsedOffset = parseFloat(offsetInp?.value);
        return {
            field: f,
            widthM: parseFloat(widthInp?.value) || 4.0,
            boomOffsetM: Number.isFinite(parsedOffset) ? parsedOffset : 3.0,
            angleDeg: parseInt(angleSlider?.value || '90', 10),
            headlandRings: parseInt(headlandSel?.value || '1', 10),
            shiftM: parseFloat(shiftInp?.value || '0') || 0,
            tramlineEveryN: currentPreviewMetrics.tramlineEveryN || 0,
            category: catSel?.value || 'Lauko darbas',
            title: `${catSel?.value || 'Darbas'} • ${f?.name || 'Laukas'}`,
            ...extra
        };
    };

    const recalculateAllPreview = () => {
        const f = getActiveTargetField();
        const widthM = Math.max(1.5, parseFloat(widthInp?.value) || 4.0);
        const angleDeg = parseInt(angleSlider?.value || '90', 10);
        const category = catSel?.value || 'Žemės dirbimas';
        const headlandRings = parseInt(headlandSel?.value || '1', 10);
        const shiftM = parseFloat(shiftInp?.value || '0') || 0;

        const tramWidthM = category === 'Sėja' ? (parseFloat(seedTramWidthInp?.value) || 0) : 0;
        drawAbPreviewForField(f, widthM, angleDeg, category, tramWidthM, headlandRings, shiftM);

        if (category === 'Sėja' && f) {
            const areaHa = Math.max(0.01, parseFloat(f.areaHa) || 1.0);
            const densityMln = parseFloat(seedDensityInp?.value) || 0;
            const mtg = parseFloat(seedMtgInp?.value) || 0;
            const germ = parseFloat(seedGermInp?.value) || 95;
            const pur = parseFloat(seedPurityInp?.value) || 99;
            const pricePerTon = parseFloat(seedPriceInp?.value) || 0;
            const hopperCapKg = Math.max(100, parseFloat(seedHopperInp?.value) || 3000);

            const realGerm = (germ * pur) / 100;
            const rateKgHa = realGerm > 0 ? (densityMln * mtg * 100) / realGerm : 0;

            const totalSeedKg = rateKgHa * areaHa;
            const totalSeedTons = totalSeedKg / 1000;
            const bigBags = Math.ceil(totalSeedKg / 500);
            const hopperFills = Math.max(1, Math.ceil(totalSeedKg / hopperCapKg));
            const seedCostEur = totalSeedTons * pricePerTon;

            let fertTotalKg = 0;
            let fertBagsCount = 0;
            let fertCostEur = 0;
            const withFert = !!seedWithFertChk?.checked;

            if (withFert) {
                const fRate = parseFloat(seedFertRateInp?.value) || 0;
                const fPrice = parseFloat(seedFertPriceInp?.value) || 0;
                fertTotalKg = fRate * areaHa;
                fertBagsCount = Math.ceil(fertTotalKg / 500);
                fertCostEur = (fertTotalKg / 1000) * fPrice;
            }

            const selectedCropObj = loadedCropsList.find(c => c.id === seedCropSel?.value);
            const cropName = selectedCropObj?.name?.lt || seedCropSel?.options[seedCropSel.selectedIndex]?.text || 'Pasėlis';
            const variety = seedVarietyInp?.value.trim() || '';

            const materialsCost = Math.round(seedCostEur + fertCostEur);
            const grandTotalCost = Math.round(materialsCost + currentPreviewMetrics.fuelCostEur);

            currentSeedingMetrics = {
                cropName,
                variety,
                rateKgHa: +rateKgHa.toFixed(1),
                totalSeedKg: Math.round(totalSeedKg),
                bigBagsCount: bigBags,
                hopperFills,
                seedCostEur: Math.round(seedCostEur),
                fertTotalKg: Math.round(fertTotalKg),
                fertBagsCount,
                fertCostEur: Math.round(fertCostEur),
                withFert
            };

            currentPreviewMetrics.totalCostEur = grandTotalCost;
            if (costInp) costInp.value = grandTotalCost;

            const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
            setTxt('seed-order-calc-rate-badge', `${rateKgHa.toFixed(1)} kg/ha`);
            setTxt('seed-sum-total-weight', `${totalSeedTons.toFixed(2)} t (${Math.round(totalSeedKg)} kg)`);
            setTxt('seed-sum-bigbags', `${bigBags} didmaišiai (po 500 kg)`);
            setTxt('seed-sum-hoppers', `${hopperFills} užpild.`);
            setTxt('seed-sum-hopper-cap', `Bunkeris: ${hopperCapKg} kg`);
            setTxt('seed-sum-tramlines', currentPreviewMetrics.tramlineEveryN > 0 ? `Kas ${currentPreviewMetrics.tramlineEveryN}-ą vagą` : 'Išjungtos');
            setTxt('seed-sum-tramlines-cnt', currentPreviewMetrics.tramlineEveryN > 0 ? `${currentPreviewMetrics.tramlinesCount} vėžių (${tramWidthM} m purkšt.)` : 'Be vėžių');
            setTxt('seed-sum-materials-cost', `${materialsCost.toLocaleString('lt-LT')} €`);
            setTxt('seed-sum-fert-extra', withFert ? `+ Trąšos: ${Math.round(fertTotalKg)} kg (${fertBagsCount} didm.)` : `Tik sėkla (be trąšų)`);
            const fertBagsEl = document.getElementById('seed-sum-fert-bags-line');
            if (fertBagsEl) {
                if (withFert && fertTotalKg > 0) {
                    fertBagsEl.classList.remove('hidden');
                    fertBagsEl.textContent = `🧪 Trąšos: ${(fertTotalKg / 1000).toFixed(2)} t (${fertBagsCount} didm.)`;
                } else {
                    fertBagsEl.classList.add('hidden');
                }
            }
            setTxt('prev-stat-cost', `~${grandTotalCost.toLocaleString('lt-LT')} €`);
            setTxt('prev-stat-cost-sub', `Kuras ${currentPreviewMetrics.fuelCostEur} € + Medž. ${materialsCost} €`);
        } else {
            currentPreviewMetrics.totalCostEur = currentPreviewMetrics.fuelCostEur;
            if (costInp) costInp.value = currentPreviewMetrics.fuelCostEur;
            const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
            setTxt('prev-stat-cost', `~${currentPreviewMetrics.fuelCostEur} €`);
            setTxt('prev-stat-cost-sub', `Dyzelino sąnaudos`);
        }
    };

    const populateSelects = () => {
        const fields = getFieldsFn() || [];
        const vraSel = document.getElementById('order-vra-plan-select');

        if (fieldSel) {
            fieldSel.innerHTML = fields.length > 0
                ? fields.map(f => `<option value="${f.id}">🌾 ${f.name} (${Number(f.areaHa || 0).toFixed(2)} ha • ${f.crop || 'Pasėlis'})</option>`).join('')
                : `<option value="">Pirmiausia įbraižykite bent vieną lauką</option>`;
        }

        if (vraSel) {
            const opts = [];
            fields.forEach(f => {
                (f.vraPlans || []).forEach(p => {
                    opts.push(`<option value="vra|${f.id}|${p.id}">🧪 VRA Tręšimas: ${f.name} (${p.fertilizerType}, ${p.baseRate} kg/ha)</option>`);
                });
                (f.limingPlans || []).forEach(p => {
                    opts.push(`<option value="lime|${f.id}|${p.id}">🍋 VRA Kalkinimas: ${f.name} (Vid. pH ${p.avgPh})</option>`);
                });
            });
            vraSel.innerHTML = opts.length > 0
                ? opts.join('')
                : `<option value="">Nėra VRA projektų (pasirinkite kitą darbo tipą viršuje)</option>`;
        }

        setTimeout(() => {
            autoSetOptimalFieldAngle();
            recalculateAllPreview();
        }, 120);
    };

    const autoSetOptimalFieldAngle = () => {
        const f = getActiveTargetField();
        if (!f || !f.polygonCoordinates || f.polygonCoordinates.length < 3) return;
        const optAngle = calculateLongestEdgeAngleDeg(f.polygonCoordinates);
        if (angleSlider) angleSlider.value = optAngle;
        if (angleLbl) angleLbl.textContent = `${optAngle}° (Pagal ilgiausią kraštinę)`;
    };

    await loadLiveMarketAndClassifier();
    populateSelects();
    updateImplementOffsetHint();
    updateRealCabinButtonStatusUi();

    if (rtkStatusPollTimer) clearInterval(rtkStatusPollTimer);
    rtkStatusPollTimer = setInterval(() => {
        if (!document.getElementById('btn-open-cabin-nav-real')) {
            clearInterval(rtkStatusPollTimer);
            rtkStatusPollTimer = null;
            return;
        }
        updateRealCabinButtonStatusUi();
    }, 2500);

    offsetInp?.addEventListener('input', updateImplementOffsetHint);

    document.querySelector('.tractor-subtab-btn[data-subtab="orders"]')?.addEventListener('click', () => {
        setTimeout(() => {
            populateSelects();
            updateRealCabinButtonStatusUi();
            if (previewMap) previewMap.invalidateSize();
        }, 120);
    });

    if (catSel) {
        catSel.onchange = () => {
            const val = catSel.value;
            vraBox?.classList.add('hidden');
            stdBox?.classList.add('hidden');
            seedBox?.classList.add('hidden');
            seedLogisticsBox?.classList.add('hidden');
            fieldWrap?.classList.remove('hidden');

            if (val === 'vra_map') {
                fieldWrap?.classList.add('hidden');
                vraBox?.classList.remove('hidden');
                if (widthInp) widthInp.value = "24.0";
                if (offsetInp) offsetInp.value = "5.5";
            } else if (val === 'Sėja') {
                seedBox?.classList.remove('hidden');
                seedLogisticsBox?.classList.remove('hidden');
                if (widthInp) widthInp.value = "6.0";
                if (offsetInp) offsetInp.value = "4.5";
            } else {
                stdBox?.classList.remove('hidden');
                if (val === 'Žemės dirbimas') {
                    if (prodInp) prodInp.value = "Arimas verčiamu plūgu";
                    if (rateInp) rateInp.value = "22 cm gylis";
                    if (widthInp) widthInp.value = "4.0";
                    if (offsetInp) offsetInp.value = "3.0";
                } else if (val === 'Kūlimas') {
                    if (prodInp) prodInp.value = "Javų kūlimas (pjaunamoji 10.7 m)";
                    if (rateInp) rateInp.value = "6.8 t/ha";
                    if (widthInp) widthInp.value = "10.7";
                    if (offsetInp) offsetInp.value = "-2.8";
                } else if (val === 'Purškimas') {
                    if (prodInp) prodInp.value = "Herbicidas + Mikroelementai";
                    if (rateInp) rateInp.value = "200 l/ha";
                    if (widthInp) widthInp.value = "24.0";
                    if (offsetInp) offsetInp.value = "5.5";
                } else if (val === 'Tręšimas') {
                    if (prodInp) prodInp.value = "Amonio salietra (N34)";
                    if (rateInp) rateInp.value = "250 kg/ha";
                    if (widthInp) widthInp.value = "24.0";
                    if (offsetInp) offsetInp.value = "2.5";
                }
            }
            updateImplementOffsetHint();
            recalculateAllPreview();
        };
    }

    seedCropSel?.addEventListener('change', () => {
        applyCropDefaultsFromClassifier(seedCropSel.value);
        recalculateAllPreview();
    });

    seedWithFertChk?.addEventListener('change', () => {
        if (seedWithFertChk.checked) seedStarterBox?.classList.remove('hidden');
        else seedStarterBox?.classList.add('hidden');
        recalculateAllPreview();
    });

    [
        seedVarietyInp, seedDensityInp, seedMtgInp, seedGermInp, seedPurityInp,
        seedPriceInp, seedHopperInp, seedTramWidthInp, seedFertRateInp, seedFertPriceInp, widthInp
    ].forEach(el => el?.addEventListener('input', recalculateAllPreview));

    fieldSel?.addEventListener('change', () => {
        autoSetOptimalFieldAngle();
        recalculateAllPreview();
    });

    document.getElementById('order-vra-plan-select')?.addEventListener('change', () => {
        autoSetOptimalFieldAngle();
        recalculateAllPreview();
    });

    angleSlider?.addEventListener('input', () => {
        const deg = angleSlider.value;
        if (angleLbl) angleLbl.textContent = `${deg}° kryptis`;
        recalculateAllPreview();
    });

    autoAngleBtn?.addEventListener('click', () => {
        autoSetOptimalFieldAngle();
        recalculateAllPreview();
        showBottomToast("⚡ Nustatytas optimalus važiavimo kampas pagal ilgiausią lauko kraštinę!");
    });

    headlandSel?.addEventListener('change', recalculateAllPreview);
    showHeadlandChk?.addEventListener('change', recalculateAllPreview);

    document.querySelectorAll('.btn-ab-shift').forEach(btn => {
        btn.addEventListener('click', () => {
            const act = btn.getAttribute('data-shift');
            let cur = parseFloat(shiftInp?.value || '0') || 0;
            cur = act === 'reset' ? 0 : +(cur + parseFloat(act)).toFixed(2);
            if (shiftInp) shiftInp.value = cur;
            if (shiftLbl) shiftLbl.textContent = `${cur > 0 ? '+' : ''}${cur.toFixed(1)} m`;
            recalculateAllPreview();
        });
    });

    document.getElementById('form-create-tractor-order')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!currentUser) return;

        const isSendNow = pendingSubmitAction === 'send_now';
        const fields = getFieldsFn() || [];
        const deereState = getDeereStateFn() || {};
        const { tractorName, brandKey } = getSelectedTractorInfo();
        const category = catSel?.value || 'Žemės dirbimas';
        const workDate = document.getElementById('order-date-input')?.value || new Date().toISOString().split('T')[0];
        const widthM = parseFloat(widthInp?.value) || 4.0;
        const parsedOffset = parseFloat(offsetInp?.value);
        const implementOffsetM = Number.isFinite(parsedOffset) ? parsedOffset : 3.0;
        const costEur = parseFloat(costInp?.value) || currentPreviewMetrics.totalCostEur || 0;
        const angleDeg = parseInt(angleSlider?.value || '90', 10);
        const headlandRings = parseInt(headlandSel?.value || '1', 10);
        const shiftM = parseFloat(shiftInp?.value || '0') || 0;
        const userNotes = document.getElementById('order-notes-input')?.value.trim() || '';

        let targetField = getActiveTargetField();
        if (!targetField) {
            showBottomToast("Pasirinkite lauką!", "warning");
            return;
        }

        let journalType = category;
        let productName = prodInp?.value.trim() || "Arimas verčiamu plūgu";
        let rateText = rateInp?.value.trim() || "22 cm";
        let fileName = null;
        let extraSeedingData = {};

        if (category === 'Sėja') {
            journalType = 'Sėja';
            const vTxt = currentSeedingMetrics.variety ? ` „${currentSeedingMetrics.variety}“` : '';
            const fertTxt = currentSeedingMetrics.withFert ? ` + Start. NPK (${seedFertRateInp?.value} kg/ha)` : '';
            productName = `${currentSeedingMetrics.cropName}${vTxt}${fertTxt}`;
            rateText = `${currentSeedingMetrics.rateKgHa} kg/ha (${seedDensityInp?.value} mln./ha, MTG ${seedMtgInp?.value}g)`;

            extraSeedingData = {
                sownCropName: currentSeedingMetrics.cropName,
                updateFieldCrop: !!document.getElementById('seed-order-update-crop')?.checked,
                totalSeedKg: currentSeedingMetrics.totalSeedKg,
                bigBagsCount: currentSeedingMetrics.bigBagsCount,
                hopperFills: currentSeedingMetrics.hopperFills,
                tramlineEveryN: currentPreviewMetrics.tramlineEveryN
            };
        } else if (category === 'vra_map') {
            const selVal = document.getElementById('order-vra-plan-select')?.value;
            if (!selVal) {
                showBottomToast("Pasirinkite VRA projektą arba perjunkite darbo tipą!", "warning");
                return;
            }
            const [planType, fieldId, planId] = selVal.split('|');
            targetField = fields.find(f => f.id === fieldId) || targetField;

            let baseRate = 200;
            if (planType === 'vra') {
                const plan = (targetField.vraPlans || []).find(p => p.id === planId);
                journalType = "Tręšimas";
                productName = plan?.fertilizerType || "Amonio salietra (VRA)";
                baseRate = plan?.baseRate || 200;
                rateText = `${baseRate} kg/ha (VRA)`;
            } else {
                const plan = (targetField.limingPlans || []).find(p => p.id === planId);
                journalType = "Kalkinimas";
                productName = `VRA Kalkės (Vid. pH ${plan?.avgPh || '4.7'})`;
                baseRate = 3000;
                rateText = `3000 kg/ha (VRA)`;
            }

            if (isSendNow) {
                showBottomToast(`Ruošiamas Shapefile .ZIP ir siunčiama užduotis į „${tractorName}“... 📡`, "info");
                await ensureZipLibrary();

                let cells = [];
                if (planType === 'vra') {
                    const plan = (targetField.vraPlans || []).find(p => p.id === planId);
                    cells = await generateFertilizerVraGrid(targetField.polygonCoordinates, baseRate, workDate);
                    if (plan?.savedZones) {
                        const zMap = {};
                        plan.savedZones.forEach(z => { zMap[z.id] = z.zoneIndex; });
                        cells.forEach(c => { if (zMap[c.id] !== undefined) c.zoneIndex = zMap[c.id]; });
                        cells = applyFertilizerRatesToCells(cells, baseRate);
                    }
                } else {
                    const plan = (targetField.limingPlans || []).find(p => p.id === planId);
                    cells = generateLimingVraGrid(targetField.polygonCoordinates, plan?.samples || []);
                }

                const shpPkg = buildBinaryShapefileFromCells(cells, productName, workDate);
                const zip = new JSZip();
                const cleanBaseName = `JurgisAgro_${planType.toUpperCase()}_${targetField.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                fileName = `${cleanBaseName}.zip`;

                const rxFolder = zip.folder("Rx");
                rxFolder.file(`${cleanBaseName}.shp`, shpPkg.shp);
                rxFolder.file(`${cleanBaseName}.shx`, shpPkg.shx);
                rxFolder.file(`${cleanBaseName}.dbf`, shpPkg.dbf);
                rxFolder.file(`${cleanBaseName}.prj`, shpPkg.prj);

                if (brandKey === 'johndeere' && deereState?.organization?.id && !deereState.needsOrgConnection) {
                    const zipBase64 = await zip.generateAsync({ type: "base64" });
                    await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/sendVraFileToJohnDeere", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            userId: currentUser.uid,
                            orgId: deereState.organization.id,
                            fileName: fileName,
                            zipBase64: zipBase64,
                            fieldName: targetField.name,
                            taskType: `${journalType}: ${productName}`,
                            baseRate: baseRate
                        })
                    });
                } else if (brandKey === 'claas' && deereState?.claas?.isConnected) {
                    await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/sendVraFileToClaas", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            userId: currentUser.uid,
                            tractorName: tractorName,
                            fileName: fileName,
                            fieldName: targetField.name,
                            taskType: `${journalType}: ${productName}`,
                            baseRate: baseRate
                        })
                    });
                } else {
                    const blob = await zip.generateAsync({ type: "blob" });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = fileName;
                    a.click();
                }

                if (typeof onVraRateSent === 'function') onVraRateSent(baseRate);
            }
        }

        const seedingNotePart = category === 'Sėja'
            ? `Sėkla: ${currentSeedingMetrics.totalSeedKg} kg (${currentSeedingMetrics.bigBagsCount} didm., ${currentSeedingMetrics.hopperFills} bunkeriai)${currentPreviewMetrics.tramlineEveryN > 0 ? `, vėžės kas ${currentPreviewMetrics.tramlineEveryN}-ą vagą` : ''}. `
            : '';

        const newTask = {
            id: 'task_' + Date.now(),
            tractorName: tractorName,
            type: journalType,
            product: `${productName} (${widthM} m)`,
            rate: rateText,
            cost: costEur,
            date: workDate,
            angleDeg: angleDeg,
            headlandRings: headlandRings,
            shiftM: shiftM,
            implementWidthM: widthM,
            implementOffsetM: implementOffsetM,
            passesCount: currentPreviewMetrics.passesCount,
            distanceKm: currentPreviewMetrics.distanceKm,
            fuelLiters: currentPreviewMetrics.fuelLiters,
            fileName: fileName,
            ...extraSeedingData,
            notes: `Technika: ${tractorName} • AB kryptis: ${angleDeg}° • Nuo antenos: ${implementOffsetM} m${headlandRings > 0 ? ` • Galulaukė: ${headlandRings} r.` : ''}${shiftM !== 0 ? ` • Poslinkis: ${shiftM > 0 ? '+' : ''}${shiftM} m` : ''} (${currentPreviewMetrics.passesCount} vagos, ~${currentPreviewMetrics.fuelLiters} L kuro). ${seedingNotePart}${userNotes}`.trim(),
            status: isSendNow ? 'in_progress' : 'planned',
            loggedToJournal: false,
            createdAt: new Date().toISOString()
        };

        try {
            const fieldDoc = await db.collection("user_fields").doc(targetField.id).get();
            const fData = fieldDoc.exists ? fieldDoc.data() : targetField;
            const existingTasks = Array.isArray(fData.tractorTasks) ? [...fData.tractorTasks] : [];
            existingTasks.unshift(newTask);

            const updatePayload = { tractorTasks: existingTasks };
            if (isSendNow) {
                updatePayload.activeTractorOrder = {
                    tractorName: tractorName,
                    taskTitle: `${journalType}: ${productName}`,
                    angleDeg: angleDeg,
                    headlandRings: headlandRings,
                    shiftM: shiftM,
                    implementWidthM: widthM,
                    implementOffsetM: implementOffsetM,
                    updatedAt: new Date().toISOString()
                };
            }

            await db.collection("user_fields").doc(targetField.id).update(updatePayload);

            if (isSendNow) {
                showBottomToast(`📡 Užduotis „${journalType}“ (${currentPreviewMetrics.passesCount} vagos, ${angleDeg}°) išsiųsta į „${tractorName}“ kabiną!`);
            } else {
                showBottomToast(`📅 Suplanuotas darbas „${journalType}“ lauke „${targetField.name}“ išsaugotas!`);
            }
        } catch (err) {
            showBottomToast("Klaida saugant užduotį: " + err.message, "error");
        }
    });

    // 🎮 1. DEMO SIMULIATORIAUS MYGTUKAS
    document.getElementById('btn-open-cabin-nav-demo')?.addEventListener('click', () => {
        const f = getActiveTargetField();
        if (!f || !Array.isArray(f.polygonCoordinates) || f.polygonCoordinates.length < 3) {
            showBottomToast("Pirmiausia pasirinkite lauką su ribomis!", "warning");
            return;
        }
        openTractorCabinNavigator(buildCabinNavigatorConfig(f, {
            launchMode: 'demo'
        }));
    });

    // 🚜 2. REALAUS KABINOS GPS NAVIGATORIAUS MYGTUKAS (TIK JurgisAgro RTK arba Įrenginio GPS + ≤ 100 m + BOTTOM SHEET)
    document.getElementById('btn-open-cabin-nav-real')?.addEventListener('click', async () => {
        const f = getActiveTargetField();
        if (!f || !Array.isArray(f.polygonCoordinates) || f.polygonCoordinates.length < 3) {
            showBottomToast("Pirmiausia pasirinkite lauką su ribomis!", "warning");
            return;
        }

        const btn = document.getElementById('btn-open-cabin-nav-real');
        const subEl = document.getElementById('lbl-cabin-real-status');
        if (btn) btn.disabled = true;
        if (subEl) subEl.textContent = '⏳ Tikrinamas RTK / Įrenginio GPS ir atstumas...';

        try {
            const { tractorName } = getSelectedTractorInfo();
            const resolved = await resolveRealCabinGpsPosition(tractorName);

            if (!resolved.ok) {
                openCabinGuardBottomSheet({
                    icon: '📡',
                    title: 'Neprisijungta prie RTK arba GPS',
                    bodyHtml: `${resolved.reasonHtml}<br><br>Norėdami peržiūrėti vagas, sekcijas ar pasibandyti valdymą – galite paleisti <strong>GPS Simuliatorių (Demo)</strong>.`,
                    primaryLabel: '🎮 Atidaryti Demo',
                    primaryVariant: 'sky',
                    secondaryLabel: 'Uždaryti',
                    onPrimary: () => {
                        openTractorCabinNavigator(buildCabinNavigatorConfig(f, { launchMode: 'demo' }));
                    }
                });
                return;
            }

            const distM = getDistanceToFieldPolygonMeters(resolved.lat, resolved.lng, f.polygonCoordinates);
            if (!Number.isFinite(distM) || distM > MAX_REAL_CABIN_DISTANCE_M) {
                const distLabel = formatDistanceMeters(distM);
                openCabinGuardBottomSheet({
                    icon: '📍',
                    title: 'Esate per toli nuo lauko',
                    bodyHtml:
                        `GPS šaltinis: <strong style="color:#FFFFFF;">${resolved.label}</strong><br>` +
                        `Atstumas iki lauko <strong style="color:#FFFFFF;">„${f.name}“</strong> ribos: <strong style="color:#F59E0B;">${distLabel}</strong>.<br><br>` +
                        `Realus kabinos GPS navigatorius atidaromas tik esant lauke arba ne toliau nei <strong style="color:#4ADE80;">${MAX_REAL_CABIN_DISTANCE_M} m</strong> nuo jo ribos.`,
                    primaryLabel: '🎮 Atidaryti Demo',
                    primaryVariant: 'sky',
                    secondaryLabel: 'Uždaryti',
                    onPrimary: () => {
                        openTractorCabinNavigator(buildCabinNavigatorConfig(f, { launchMode: 'demo' }));
                    }
                });
                return;
            }

            const locText = distM <= 1 ? 'lauko viduje' : `${Math.round(distM)} m nuo lauko ribos`;
            const openRealNow = () => {
                showBottomToast(`✅ ${resolved.label} (${locText}) • Paleidžiama reali kabina!`);
                openTractorCabinNavigator(buildCabinNavigatorConfig(f, {
                    launchMode: 'real',
                    gpsSource: resolved.source,
                    gpsSourceLabel: resolved.label,
                    tractorName: tractorName,
                    initialPosition: {
                        lat: resolved.lat,
                        lng: resolved.lng,
                        acc: resolved.acc,
                        speedKmh: resolved.speedKmh || 0,
                        headingDeg: resolved.headingDeg ?? null,
                        source: resolved.source
                    }
                }));
            };

            // ✅ Jei prijungtas JurgisAgro RTK – atidarome iškart
            if (resolved.source === 'rtk') {
                openRealNow();
                return;
            }

            // ⚠️ Jei NE RTK (Telefono / Planšetės / Kompiuterio GPS) – sąžiningas Bottom Sheet perspėjimas
            openCabinGuardBottomSheet({
                icon: '⚠️',
                title: 'Standartinis GPS tikslumas (3–5 m)',
                bodyHtml:
                    `Prisijungėte per <strong style="color:#FFFFFF;">${resolved.label}</strong> (be RTK).<br><br>` +
                    `Įprastas GPS duoda tik <strong style="color:#F59E0B;">3–5 metrų tikslumą</strong>, todėl <strong>netinka tiksliai sėjai, purškimui ar tręšimui</strong>.<br><br>` +
                    `Šis režimas tinka tik apytiksliai orientacijai – matyti, kurioje lauko dalyje esate ir kur apytiksliai atlikote darbus.<br><br>` +
                    `Norint pasiekti <strong style="color:#4ADE80;">±2 cm tikslumą</strong> vagoms ir sekcijoms, reikalinga <strong>JurgisAgro RTK</strong> įranga.`,
                primaryLabel: '✅ Supratau, tęsti su GPS',
                primaryVariant: 'amber',
                secondaryLabel: 'Atšaukti',
                onPrimary: openRealNow
            });
        } finally {
            if (btn) btn.disabled = false;
            updateRealCabinButtonStatusUi();
        }
    });

    listenToAllWorkOrders(currentUser, getFieldsFn, recalculateAllPreview, widthInp, offsetInp, angleSlider, angleLbl, fieldSel, headlandSel, shiftInp, shiftLbl);
}

async function resolveRealCabinGpsPosition(selectedTractorName) {
    // 1. Pirmiausia tikriname JurgisAgro RTK (Android Bluetooth / USB-C)
    const immediateRtk = getLatestNativeRtkFix();
    if (immediateRtk && (Date.now() - immediateRtk.ts <= RTK_FRESHNESS_MS)) {
        return {
            ok: true,
            source: 'rtk',
            tractorName: selectedTractorName,
            label: immediateRtk.acc <= 0.1
                ? `JurgisAgro RTK FIX (±${Math.max(1, Math.round(immediateRtk.acc * 100))} cm)`
                : `JurgisAgro RTK (${immediateRtk.fixLabel || 'USB/BT'})`,
            lat: immediateRtk.lat,
            lng: immediateRtk.lng,
            acc: immediateRtk.acc,
            speedKmh: immediateRtk.spdKmh || 0,
            headingDeg: immediateRtk.headingDeg ?? null
        };
    }

    const isRtkConnectedNow = !!(window.JurgisAndroidBridge && typeof window.JurgisAndroidBridge.isRtkConnected === 'function' && window.JurgisAndroidBridge.isRtkConnected());
    if (isRtkConnectedNow) {
        const waitedFix = await new Promise((resolve) => {
            const started = Date.now();
            const timer = setInterval(() => {
                const f = getLatestNativeRtkFix();
                if (f && (Date.now() - f.ts <= RTK_FRESHNESS_MS)) {
                    clearInterval(timer);
                    resolve(f);
                } else if (Date.now() - started >= 2200) {
                    clearInterval(timer);
                    resolve(null);
                }
            }, 200);
        });

        if (waitedFix) {
            return {
                ok: true,
                source: 'rtk',
                tractorName: selectedTractorName,
                label: waitedFix.acc <= 0.1
                    ? `JurgisAgro RTK FIX (±${Math.max(1, Math.round(waitedFix.acc * 100))} cm)`
                    : `JurgisAgro RTK (${waitedFix.fixLabel || 'USB/BT'})`,
                lat: waitedFix.lat,
                lng: waitedFix.lng,
                acc: waitedFix.acc,
                speedKmh: waitedFix.spdKmh || 0,
                headingDeg: waitedFix.headingDeg ?? null
            };
        }

        return {
            ok: false,
            reasonHtml: `<strong style="color:#FACC15;">RTK imtuvas prijungtas, bet dar negaunamos palydovų koordinatės.</strong><br>Palaukite kelias sekundes atviroje vietoje po dangumi.`
        };
    }

    // 2. Jei RTK neprijungtas – tikriname Telefono / Planšetės / Kompiuterio GPS
    if (navigator.geolocation) {
        const deviceResult = await new Promise((resolve) => {
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    const acc = Number(pos.coords.accuracy || 999);
                    if (Number.isFinite(pos.coords.latitude) && Number.isFinite(pos.coords.longitude)) {
                        if (acc <= MAX_DEVICE_GPS_ACCURACY_M) {
                            resolve({
                                ok: true,
                                source: 'phone',
                                tractorName: selectedTractorName,
                                label: `Įrenginio GPS (±${Math.max(3, Math.round(acc))} m)`,
                                lat: pos.coords.latitude,
                                lng: pos.coords.longitude,
                                acc,
                                speedKmh: pos.coords.speed ? pos.coords.speed * 3.6 : 0,
                                headingDeg: (pos.coords.heading !== null && Number.isFinite(pos.coords.heading)) ? pos.coords.heading : null
                            });
                        } else {
                            resolve({
                                ok: false,
                                reasonHtml:
                                    `Šis įrenginys grąžina tik netikslią tinklo / IP vietą (<strong style="color:#F59E0B;">±${Math.round(acc)} m</strong> paklaida), o ne realų GPS.<br>` +
                                    `Prijunkite <strong>JurgisAgro RTK</strong> arba naudokite telefoną / planšetę su įjungtu GPS lauke.`
                            });
                        }
                    } else {
                        resolve(null);
                    }
                },
                (err) => {
                    if (err && err.code === 1) {
                        resolve({
                            ok: false,
                            reasonHtml: `Naršyklėje arba įrenginyje <strong>užblokuotas vietos (GPS) leidimas</strong>.<br>Įjunkite GPS leidimą arba prijunkite <strong>JurgisAgro RTK</strong>.`
                        });
                    } else {
                        resolve(null);
                    }
                },
                { enableHighAccuracy: true, timeout: 5000, maximumAge: 5000 }
            );
        });
        if (deviceResult) return deviceResult;
    }

    // 3. Nėra jokio aktyvaus RTK ar įrenginio GPS
    return {
        ok: false,
        reasonHtml:
            `Neaptiktas aktyvus <strong>JurgisAgro RTK</strong> arba <strong>įrenginio GPS</strong> signalas.<br>` +
            `Prijunkite RTK imtuvą (Bluetooth / USB-C) arba įjunkite tikslią įrenginio GPS vietą.`
    };
}

function getDistanceToFieldPolygonMeters(lat, lng, polygonCoordinates) {
    const coords = (polygonCoordinates || []).map(p => [
        Number(Array.isArray(p) ? p[0] : p.lat),
        Number(Array.isArray(p) ? p[1] : p.lng)
    ]).filter(c => Number.isFinite(c[0]) && Number.isFinite(c[1]) && (c[0] !== 0 || c[1] !== 0));

    if (coords.length < 3) return Infinity;

    const cLat = coords.reduce((s, c) => s + c[0], 0) / coords.length;
    const cLng = coords.reduce((s, c) => s + c[1], 0) / coords.length;
    const cosLat = Math.cos((cLat * Math.PI) / 180);

    const toM = (la, lo) => [(lo - cLng) * 111320 * cosLat, (la - cLat) * 111320];
    const polyM = coords.map(([la, lo]) => toM(la, lo));
    const [px, py] = toM(lat, lng);

    let inside = false;
    for (let i = 0, j = polyM.length - 1; i < polyM.length; j = i++) {
        const xi = polyM[i][0], yi = polyM[i][1];
        const xj = polyM[j][0], yj = polyM[j][1];
        const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    if (inside) return 0;

    let minDist = Infinity;
    for (let i = 0; i < polyM.length; i++) {
        const [ax, ay] = polyM[i];
        const [bx, by] = polyM[(i + 1) % polyM.length];
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        let d;
        if (len2 < 1e-9) {
            d = Math.hypot(px - ax, py - ay);
        } else {
            const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
            d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
        }
        if (d < minDist) minDist = d;
    }
    return minDist;
}

function formatDistanceMeters(distM) {
    if (!Number.isFinite(distM)) return 'nežinomas';
    if (distM < 1000) return `${Math.round(distM)} m`;
    return `${(distM / 1000).toFixed(2)} km`;
}

function calculateLongestEdgeAngleDeg(coords) {
    const pts = coords.map(p => [
        Number(Array.isArray(p) ? p[0] : p.lat),
        Number(Array.isArray(p) ? p[1] : p.lng)
    ]).filter(c => c[0] && c[1]);

    if (pts.length < 2) return 90;

    let maxDist = -1;
    let bestAngle = 90;
    const cosLat = Math.cos((pts[0][0] * Math.PI) / 180);

    for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i];
        const p2 = pts[(i + 1) % pts.length];
        const dY = (p2[0] - p1[0]) * 111320;
        const dX = (p2[1] - p1[1]) * 111320 * cosLat;
        const dist = Math.hypot(dX, dY);

        if (dist > maxDist) {
            maxDist = dist;
            let deg = (Math.atan2(dX, dY) * 180) / Math.PI;
            while (deg < 0) deg += 180;
            while (deg >= 180) deg -= 180;
            bestAngle = Math.round(deg);
        }
    }
    return bestAngle;
}

function buildInsetPolygonMeters(poly, insetM) {
    if (!poly || poly.length < 3 || insetM <= 0) return poly;

    let area2 = 0;
    for (let i = 0; i < poly.length; i++) {
        const p1 = poly[i];
        const p2 = poly[(i + 1) % poly.length];
        area2 += p1[0] * p2[1] - p2[0] * p1[1];
    }
    const sign = area2 >= 0 ? 1 : -1;

    const n = poly.length;
    const offsetLines = [];
    for (let i = 0; i < n; i++) {
        const p1 = poly[i];
        const p2 = poly[(i + 1) % n];
        const dx = p2[0] - p1[0];
        const dy = p2[1] - p1[1];
        const len = Math.hypot(dx, dy);
        if (len < 0.01) continue;
        const nx = (-dy / len) * sign;
        const ny = (dx / len) * sign;
        offsetLines.push({
            p1: [p1[0] + nx * insetM, p1[1] + ny * insetM],
            p2: [p2[0] + nx * insetM, p2[1] + ny * insetM]
        });
    }
    if (offsetLines.length < 3) return [];

    const result = [];
    const m = offsetLines.length;
    for (let i = 0; i < m; i++) {
        const l1 = offsetLines[(i - 1 + m) % m];
        const l2 = offsetLines[i];
        const a1 = l1.p2[1] - l1.p1[1];
        const b1 = l1.p1[0] - l1.p2[0];
        const c1 = a1 * l1.p1[0] + b1 * l1.p1[1];

        const a2 = l2.p2[1] - l2.p1[1];
        const b2 = l2.p1[0] - l2.p2[0];
        const c2 = a2 * l2.p1[0] + b2 * l2.p1[1];

        const det = a1 * b2 - a2 * b1;
        if (Math.abs(det) < 1e-6) {
            result.push(l2.p1);
        } else {
            const ix = (b2 * c1 - b1 * c2) / det;
            const iy = (a1 * c2 - a2 * c1) / det;
            const distFromCorner = Math.hypot(ix - l2.p1[0], iy - l2.p1[1]);
            if (distFromCorner > insetM * 2.5) {
                result.push(l1.p2);
                result.push(l2.p1);
            } else {
                result.push([ix, iy]);
            }
        }
    }
    return result;
}

function getLineIntervalsInPoly(rotatedPoly, v) {
    const xs = [];
    for (let i = 0; i < rotatedPoly.length; i++) {
        const p1 = rotatedPoly[i];
        const p2 = rotatedPoly[(i + 1) % rotatedPoly.length];
        if ((p1[1] <= v && p2[1] > v) || (p2[1] <= v && p1[1] > v)) {
            const frac = (v - p1[1]) / (p2[1] - p1[1]);
            xs.push(p1[0] + frac * (p2[0] - p1[0]));
        }
    }
    xs.sort((a, b) => a - b);
    const intervals = [];
    for (let k = 0; k + 1 < xs.length; k += 2) {
        if (xs[k + 1] > xs[k]) intervals.push([xs[k], xs[k + 1]]);
    }
    return intervals;
}

function intersectIntervals(aList, bList) {
    const res = [];
    for (const [a1, a2] of aList) {
        for (const [b1, b2] of bList) {
            const s = Math.max(a1, b1);
            const e = Math.min(a2, b2);
            if (e > s) res.push([s, e]);
        }
    }
    return res;
}

function drawAbPreviewForField(field, widthM, angleDeg, category, tramlineWidthM = 0, headlandRings = 1, shiftM = 0) {
    const mapEl = document.getElementById('order-ab-preview-map');
    const badgeEl = document.getElementById('preview-field-badge');
    if (!mapEl || !window.L) return;

    if (!previewMap) {
        previewMap = L.map('order-ab-preview-map', {
            center: [55.2885, 23.9745],
            zoom: 15,
            zoomControl: true
        });
        L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 19,
            attribution: '© Esri Satellite & AutoTrac™ AB Planner'
        }).addTo(previewMap);

        previewPolygonLayer = L.layerGroup().addTo(previewMap);
        previewAbLinesLayer = L.layerGroup().addTo(previewMap);
    }

    previewPolygonLayer.clearLayers();
    previewAbLinesLayer.clearLayers();

    if (!field || !field.polygonCoordinates || field.polygonCoordinates.length < 3) return;

    const coords = field.polygonCoordinates.map(p => [
        Number(Array.isArray(p) ? p[0] : p.lat),
        Number(Array.isArray(p) ? p[1] : p.lng)
    ]).filter(c => c[0] && c[1]);

    const realAreaHa = Math.max(0.01, parseFloat(field.areaHa) || 0.01);
    if (badgeEl) {
        badgeEl.textContent = `🌾 ${field.name} (${realAreaHa.toFixed(2)} ha)`;
    }

    const poly = L.polygon(coords, {
        color: '#FACC15',
        weight: 3,
        fillColor: '#16A34A',
        fillOpacity: 0.10
    }).addTo(previewPolygonLayer);

    previewMap.invalidateSize();
    previewMap.fitBounds(poly.getBounds(), { padding: [22, 22], maxZoom: 17 });

    const centerLat = coords.reduce((s, c) => s + c[0], 0) / coords.length;
    const centerLng = coords.reduce((s, c) => s + c[1], 0) / coords.length;
    const cosLat = Math.cos((centerLat * Math.PI) / 180);

    const toMeters = ([lat, lng]) => [
        (lng - centerLng) * 111320 * cosLat,
        (lat - centerLat) * 111320
    ];
    const toLatLng = ([x, y]) => [
        centerLat + y / 111320,
        centerLng + x / (111320 * cosLat)
    ];

    const polyMeters = coords.map(toMeters);
    const showHeadlandSwath = !!document.getElementById('order-show-headland-swath')?.checked;

    let headlandMetersTotal = 0;
    for (let r = 0; r < headlandRings; r++) {
        const ringPoly = buildInsetPolygonMeters(polyMeters, (r + 0.5) * widthM);
        if (ringPoly.length >= 3) {
            for (let i = 0; i < ringPoly.length; i++) {
                const a = ringPoly[i];
                const b = ringPoly[(i + 1) % ringPoly.length];
                const segL = Math.hypot(b[0] - a[0], b[1] - a[1]);
                headlandMetersTotal += segL;

                if (showHeadlandSwath && segL > 0.2) {
                    const nx = (-(b[1] - a[1]) / segL) * (widthM * 0.48);
                    const ny = ((b[0] - a[0]) / segL) * (widthM * 0.48);
                    L.polygon([
                        toLatLng([a[0] + nx, a[1] + ny]),
                        toLatLng([b[0] + nx, b[1] + ny]),
                        toLatLng([b[0] - nx, b[1] - ny]),
                        toLatLng([a[0] - nx, a[1] - ny])
                    ], {
                        stroke: false,
                        fillColor: '#38BDF8',
                        fillOpacity: 0.20,
                        interactive: false
                    }).addTo(previewAbLinesLayer);
                }
            }
            const ringLatLng = [...ringPoly.map(toLatLng), toLatLng(ringPoly[0])];
            L.polyline(ringLatLng, {
                color: '#38BDF8',
                weight: 2.2,
                opacity: 0.9,
                dashArray: '6, 4'
            }).addTo(previewAbLinesLayer);
        }
    }

    const innerWorkPolyMeters = headlandRings > 0
        ? buildInsetPolygonMeters(polyMeters, (headlandRings - 0.5) * widthM)
        : polyMeters;

    const workPoly = innerWorkPolyMeters.length >= 3 ? innerWorkPolyMeters : polyMeters;

    const rad = ((90 - angleDeg) * Math.PI) / 180;
    const cosA = Math.cos(-rad);
    const sinA = Math.sin(-rad);

    const rotatePt = ([x, y]) => [x * cosA - y * sinA, x * sinA + y * cosA];
    const unrotatePt = ([u, v]) => [u * cosA + v * sinA, -u * sinA + v * cosA];

    const rotatedWorkPoly = workPoly.map(rotatePt);
    const outerSafePoly = buildInsetPolygonMeters(polyMeters, 0.05);
    const rotatedOuterSafePoly = (outerSafePoly.length >= 3 ? outerSafePoly : polyMeters).map(rotatePt);

    let minV = Infinity, maxV = -Infinity;
    rotatedOuterSafePoly.forEach(([u, v]) => {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
    });

    const allRealSegments = [];
    let totalWorkTrackMeters = headlandMetersTotal;

    let passIdx = 0;
    let rowIdx = 0;
    const halfSafe = widthM * 0.49;
    const vStart = minV + widthM * 0.5 + shiftM;

    for (let v = vStart; v <= maxV + widthM; v += widthM) {
        const ivCenter = getLineIntervalsInPoly(rotatedWorkPoly, v);
        if (ivCenter.length === 0) continue;

        const ivTop = getLineIntervalsInPoly(rotatedOuterSafePoly, v + halfSafe);
        const ivBot = getLineIntervalsInPoly(rotatedOuterSafePoly, v - halfSafe);
        const safeIntervals = intersectIntervals(ivCenter, intersectIntervals(ivTop, ivBot));

        let rowHasValidSeg = false;
        for (const [uStart, uEnd] of safeIntervals) {
            if (uEnd > uStart + 2.0) {
                rowHasValidSeg = true;
                const segLenM = uEnd - uStart;
                totalWorkTrackMeters += segLenM;

                const ptA = toLatLng(unrotatePt([uStart, v]));
                const ptB = toLatLng(unrotatePt([uEnd, v]));

                const swathPoly = [
                    toLatLng(unrotatePt([uStart, v - halfSafe])),
                    toLatLng(unrotatePt([uEnd,   v - halfSafe])),
                    toLatLng(unrotatePt([uEnd,   v + halfSafe])),
                    toLatLng(unrotatePt([uStart, v + halfSafe]))
                ];

                if (passIdx % 2 === 0) {
                    allRealSegments.push([ptA, ptB, rowIdx, swathPoly]);
                } else {
                    allRealSegments.push([ptB, ptA, rowIdx, swathPoly]);
                }
                passIdx++;
            }
        }
        if (rowHasValidSeg) rowIdx++;
    }

    const realPassesCount = Math.max(1, allRealSegments.length);
    const turnsCount = Math.max(0, realPassesCount - 1) + headlandRings;

    const tramlineEveryN = (category === 'Sėja' && tramlineWidthM >= widthM)
        ? Math.max(1, Math.round(tramlineWidthM / widthM))
        : 0;
    const tramlineOffset = tramlineEveryN > 0 ? Math.floor(tramlineEveryN / 2) : 0;
    let tramlinesCount = 0;

    const maxLinesToDraw = 160;
    const drawEveryN = Math.max(1, Math.ceil(allRealSegments.length / maxLinesToDraw));
    const snakePoints = [];

    allRealSegments.forEach(([ptA, ptB, pRowIndex, swathPoly], idx) => {
        const isTramline = tramlineEveryN > 0 && ((pRowIndex - tramlineOffset) % tramlineEveryN === 0);
        if (isTramline) tramlinesCount++;

        if (idx % drawEveryN === 0 || isTramline) {
            snakePoints.push(ptA, ptB);

            if (allRealSegments.length <= 70) {
                L.polygon(swathPoly, {
                    stroke: false,
                    fillColor: isTramline ? '#F59E0B' : '#22C55E',
                    fillOpacity: 0.16
                }).addTo(previewAbLinesLayer);
            }

            L.polyline([ptA, ptB], {
                color: isTramline ? '#F59E0B' : '#4ADE80',
                weight: isTramline ? 3.0 : 2.0,
                opacity: 0.92,
                dashArray: isTramline ? '8, 4' : null
            }).addTo(previewAbLinesLayer);
        }
    });

    if (snakePoints.length >= 2) {
        L.marker(snakePoints[0], {
            icon: L.divIcon({
                className: 'ab-start-badge',
                html: `<div style="background:#16A34A;color:#fff;border:2px solid #FACC15;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;transform:translate(-50%,-50%);box-shadow:0 2px 8px rgba(0,0,0,0.7);">🚜</div>`,
                iconSize: [0, 0]
            })
        }).addTo(previewAbLinesLayer);
    }

    const turnArcMeters = Math.max(18, widthM * 2.2);
    const totalDistKm = +((totalWorkTrackMeters + turnsCount * turnArcMeters) / 1000).toFixed(1);

    const opParams = {
        'Žemės dirbimas': { speedKmh: 7.8, fuelLhWork: 38.0, fuelPerTurnL: 0.35, turnSec: 26 },
        'Kūlimas':        { speedKmh: 6.2, fuelLhWork: 52.0, fuelPerTurnL: 0.45, turnSec: 30 },
        'Purškimas':      { speedKmh: 12.5, fuelLhWork: 18.0, fuelPerTurnL: 0.18, turnSec: 20 },
        'Tręšimas':       { speedKmh: 13.0, fuelLhWork: 19.0, fuelPerTurnL: 0.18, turnSec: 18 },
        'Sėja':           { speedKmh: 9.5, fuelLhWork: 28.0, fuelPerTurnL: 0.28, turnSec: 24 },
        'vra_map':        { speedKmh: 12.0, fuelLhWork: 20.0, fuelPerTurnL: 0.20, turnSec: 18 }
    };

    const p = opParams[category] || opParams['Žemės dirbimas'];

    const pureWorkHours = (totalWorkTrackMeters / 1000) / p.speedKmh;
    const turnsHours = (turnsCount * p.turnSec) / 3600;
    const hoursEst = +(pureWorkHours + turnsHours).toFixed(1);

    const fuelLiters = Math.max(1, Math.round(pureWorkHours * p.fuelLhWork + turnsCount * p.fuelPerTurnL));
    const dieselPriceUsed = liveDieselPriceEurL || 1.45;
    const fuelCostEur = Math.round(fuelLiters * dieselPriceUsed);

    currentPreviewMetrics = {
        passesCount: realPassesCount,
        turnsCount: turnsCount,
        tramlinesCount: tramlinesCount,
        tramlineEveryN: tramlineEveryN,
        distanceKm: totalDistKm,
        hoursEst: hoursEst,
        fuelLiters: fuelLiters,
        fuelCostEur: fuelCostEur,
        totalCostEur: fuelCostEur,
        angleDeg: angleDeg,
        headlandRings: headlandRings,
        shiftM: shiftM,
        waypointsLatLng: snakePoints
    };

    const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
    setTxt('prev-stat-passes', `${realPassesCount} vagos${headlandRings > 0 ? ` + ${headlandRings} galul.` : ''}`);
    setTxt('prev-stat-turns', `${turnsCount} apsisukimai`);
    setTxt('prev-stat-dist', `${totalDistKm} km`);
    setTxt('prev-stat-time', `~${hoursEst} val.`);
    setTxt('prev-stat-fuel', `~${fuelLiters} L`);
    setTxt('prev-stat-fuel-price-src', liveDieselPriceEurL ? `ORLEN: ${liveDieselPriceEurL.toFixed(3)} €/l` : `Kuro kaina: ${dieselPriceUsed.toFixed(2)} €/l`);
}

function listenToAllWorkOrders(currentUser, getFieldsFn, recalculateAllPreview, widthInp, offsetInp, angleSlider, angleLbl, fieldSel, headlandSel, shiftInp, shiftLbl) {
    if (!currentUser) return;
    if (unsubscribeFieldsTasks) unsubscribeFieldsTasks();
    if (unsubscribeDeereTasks) unsubscribeDeereTasks();

    const renderMergedList = () => {
        const listEl = document.getElementById('tractor-work-orders-list');
        const badgeEl = document.getElementById('badge-orders-count');

        const all = [...cachedFieldTasks, ...cachedCloudTasks];
        if (badgeEl) badgeEl.textContent = all.length;
        if (!listEl) return;

        if (all.length === 0) {
            listEl.innerHTML = `<div class="text-center py-8 text-slate-400">Dar nėra suplanuotų ar išsiųstų darbo užduočių.</div>`;
            return;
        }

        listEl.innerHTML = all.map(t => {
            const isDone = t.loggedToJournal === true || t.status === 'completed';
            const isPlanned = !isDone && t.status === 'planned';

            let statusBadge = '';
            let borderClass = 'border-tractorBorder';

            if (isDone) {
                borderClass = 'border-green-500/40';
                statusBadge = `<span style="background-color: rgba(34,197,94,0.18); color: #16A34A; border: 1px solid rgba(34,197,94,0.4);" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px]">✅ Atlikta • Įrašyta į Darbų Žurnalą</span>`;
            } else if (isPlanned) {
                borderClass = 'border-sky-500/40';
                statusBadge = `<span style="background-color: rgba(14,165,233,0.15); color: #0284C7; border: 1px solid rgba(14,165,233,0.4);" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px]">📅 Suplanuota (${t.passesCount || 15} vagos • ${t.angleDeg || 90}°)</span>`;
            } else {
                borderClass = 'border-amber-500/50';
                statusBadge = `<span style="background-color: rgba(245,158,11,0.18); color: #D97706; border: 1px solid rgba(245,158,11,0.4);" class="px-2.5 py-1 rounded-lg font-extrabold text-[11px]">📡 Išsiųsta į kabiną (Vykdoma)</span>`;
            }

            return `
                <div class="p-3.5 bg-tractorBg rounded-2xl border ${borderClass} space-y-2 shadow-md">
                    <div class="flex flex-wrap items-start justify-between gap-2">
                        <div class="space-y-1">
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="px-2 py-0.5 rounded bg-tractorSurface border border-tractorBorder font-bold text-[11px]" style="color: var(--text-main);">🚜 ${t.tractorName || 'Ūkio traktorius'}</span>
                                <strong class="text-sm font-bold" style="color: var(--text-main);">${t.type} ➔ ${t.fieldName}</strong>
                            </div>
                            <div class="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
                                <span>🛠️ <strong>${t.product || ''}</strong></span>
                                ${t.rate ? `<span>• Norma/Gylis: <strong class="text-amber-500 font-mono">${t.rate}</strong></span>` : ''}
                                ${t.cost ? `<span>• Savikaina: <strong class="text-green-500 font-mono">${Number(t.cost).toFixed(0)} €</strong></span>` : ''}
                                <span>• 📅 <strong>${t.date || 'Šiandien'}</strong></span>
                            </div>
                            ${t.notes ? `<p class="text-[11px] text-slate-400 italic">${t.notes}</p>` : ''}
                        </div>
                        ${statusBadge}
                    </div>

                    ${t.isFieldTask ? `
                        <div class="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-tractorBorder/60">
                            <button type="button" data-preview-task="${t.id}" data-field-id="${t.fieldId}" class="btn-preview-saved-task px-3 py-1.5 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-xl text-[11px] font-bold transition cursor-pointer flex items-center gap-1" style="color: var(--text-main);">
                                <span>🗺️</span> <span>Rodyti vagas</span>
                            </button>

                            ${isPlanned ? `
                                <button type="button" data-send-task="${t.id}" data-field-id="${t.fieldId}" class="btn-send-planned-to-cabin px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-[11px] shadow transition cursor-pointer flex items-center gap-1.5">
                                    <span>📡</span> <span>Siųsti į traktorių</span>
                                </button>
                            ` : ''}

                            ${!isDone ? `
                                <button type="button" data-complete-task="${t.id}" data-field-id="${t.fieldId}" class="btn-complete-to-journal px-3.5 py-1.5 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-[11px] shadow transition cursor-pointer flex items-center gap-1.5">
                                    <span>✅</span> <span>Užbaigti (Į Darbų Žurnalą)</span>
                                </button>
                            ` : ''}

                            <button type="button" data-delete-task="${t.id}" data-field-id="${t.fieldId}" class="btn-delete-field-task px-2.5 py-1.5 bg-tractorSurface hover:bg-red-500/20 text-red-500 border border-tractorBorder rounded-xl text-[11px] font-bold transition cursor-pointer" title="Ištrinti užduotį">
                                🗑️
                            </button>
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');

        listEl.querySelectorAll('.btn-preview-saved-task').forEach(btn => {
            btn.onclick = () => {
                const taskId = btn.getAttribute('data-preview-task');
                const fieldId = btn.getAttribute('data-field-id');
                const fields = getFieldsFn() || [];
                const f = fields.find(x => x.id === fieldId);
                const task = cachedFieldTasks.find(x => x.id === taskId);
                if (!f || !task) return;

                if (fieldSel) fieldSel.value = f.id;
                if (widthInp && task.implementWidthM) widthInp.value = task.implementWidthM;
                if (offsetInp && task.implementOffsetM !== undefined) {
                    offsetInp.value = task.implementOffsetM;
                    offsetInp.dispatchEvent(new Event('input'));
                }
                if (angleSlider && task.angleDeg !== undefined) angleSlider.value = task.angleDeg;
                if (angleLbl && task.angleDeg !== undefined) angleLbl.textContent = `${task.angleDeg}° (Išsaugotas planas)`;
                if (headlandSel && task.headlandRings !== undefined) headlandSel.value = String(task.headlandRings);
                if (shiftInp) shiftInp.value = task.shiftM !== undefined ? String(task.shiftM) : '0';
                if (shiftLbl) {
                    const sVal = parseFloat(shiftInp?.value || '0') || 0;
                    shiftLbl.textContent = `${sVal > 0 ? '+' : ''}${sVal.toFixed(1)} m`;
                }
                recalculateAllPreview();
                showBottomToast(`🗺️ Parodytos suplanuoto darbo „${task.type}“ vagos (${task.angleDeg || 90}°)!`, "info");
            };
        });

        listEl.querySelectorAll('.btn-send-planned-to-cabin').forEach(btn => {
            btn.onclick = async () => {
                const taskId = btn.getAttribute('data-send-task');
                const fieldId = btn.getAttribute('data-field-id');
                await sendPlannedTaskToTractorCabin(fieldId, taskId);
            };
        });

        listEl.querySelectorAll('.btn-complete-to-journal').forEach(btn => {
            btn.onclick = async () => {
                const taskId = btn.getAttribute('data-complete-task');
                const fieldId = btn.getAttribute('data-field-id');
                await completeTaskAndSaveToFieldOperations(fieldId, taskId);
            };
        });

        listEl.querySelectorAll('.btn-delete-field-task').forEach(btn => {
            btn.onclick = () => {
                const taskId = btn.getAttribute('data-delete-task');
                const fieldId = btn.getAttribute('data-field-id');
                deleteTaskFromField(fieldId, taskId);
            };
        });
    };

    unsubscribeFieldsTasks = db.collection("user_fields")
        .where("userId", "==", currentUser.uid)
        .onSnapshot(snap => {
            cachedFieldTasks = [];
            snap.forEach(doc => {
                const f = doc.data();
                if (Array.isArray(f.tractorTasks)) {
                    f.tractorTasks.forEach(t => {
                        cachedFieldTasks.push({
                            ...t,
                            fieldId: doc.id,
                            fieldName: f.name,
                            isFieldTask: true
                        });
                    });
                }
            });
            renderMergedList();
        });

    unsubscribeDeereTasks = db.collection("johndeere_tasks")
        .where("userId", "==", currentUser.uid)
        .onSnapshot(snap => {
            cachedCloudTasks = [];
            snap.forEach(doc => {
                const d = doc.data();
                cachedCloudTasks.push({
                    id: doc.id,
                    tractorName: "John Deere (Cloud Files)",
                    type: d.taskType || "VRA Siuntimas",
                    fieldName: d.fieldName || "Laukas",
                    product: d.fileName || "Shapefile .ZIP",
                    rate: d.baseRate ? `${d.baseRate} kg/ha` : "",
                    date: "John Deere Cloud",
                    loggedToJournal: true,
                    isFieldTask: false
                });
            });
            renderMergedList();
        });
}

async function sendPlannedTaskToTractorCabin(fieldId, taskId) {
    try {
        const fRef = db.collection("user_fields").doc(fieldId);
        const fDoc = await fRef.get();
        if (!fDoc.exists) return;

        const fData = fDoc.data();
        const tasks = Array.isArray(fData.tractorTasks) ? [...fData.tractorTasks] : [];
        const targetTask = tasks.find(t => t.id === taskId);
        if (!targetTask) return;

        targetTask.status = 'in_progress';

        await fRef.update({
            tractorTasks: tasks,
            activeTractorOrder: {
                tractorName: targetTask.tractorName || 'Ūkio traktorius',
                taskTitle: `${targetTask.type}: ${targetTask.product}`,
                angleDeg: targetTask.angleDeg || 90,
                headlandRings: targetTask.headlandRings !== undefined ? targetTask.headlandRings : 1,
                shiftM: targetTask.shiftM || 0,
                implementWidthM: targetTask.implementWidthM || 4.0,
                implementOffsetM: targetTask.implementOffsetM !== undefined ? targetTask.implementOffsetM : 3.0,
                updatedAt: new Date().toISOString()
            }
        });

        showBottomToast(`📡 Suplanuota užduotis „${targetTask.type}“ nusiųsta į „${targetTask.tractorName || 'Ūkio traktorius'}“ kabiną!`);
    } catch (err) {
        showBottomToast("Klaida siunčiant užduotį: " + err.message, "error");
    }
}

async function completeTaskAndSaveToFieldOperations(fieldId, taskId) {
    try {
        const fRef = db.collection("user_fields").doc(fieldId);
        const fDoc = await fRef.get();
        if (!fDoc.exists) return;

        const fData = fDoc.data();
        const tasks = Array.isArray(fData.tractorTasks) ? [...fData.tractorTasks] : [];
        const targetTask = tasks.find(t => t.id === taskId);
        if (!targetTask) return;

        targetTask.loggedToJournal = true;
        targetTask.status = 'completed';

        const newJournalOp = {
            type: targetTask.type || 'Žemės dirbimas',
            date: targetTask.date || new Date().toISOString().split('T')[0],
            product: targetTask.product || 'Lauko darbas',
            rate: targetTask.rate || '',
            cost: parseFloat(targetTask.cost) || 0,
            notes: targetTask.notes || `Atliko: ${targetTask.tractorName || 'Ūkio traktorius'}`
        };

        const operations = Array.isArray(fData.operations) ? [...fData.operations] : [];
        operations.unshift(newJournalOp);

        const updatePayload = {
            tractorTasks: tasks,
            operations: operations
        };

        let cropUpdatedMsg = '';
        if (targetTask.type === 'Sėja' && targetTask.updateFieldCrop && targetTask.sownCropName) {
            updatePayload.crop = targetTask.sownCropName;
            cropUpdatedMsg = ` • Lauko pasėlis atnaujintas į „${targetTask.sownCropName}“!`;
        }

        await fRef.update(updatePayload);

        showBottomToast(`🎉 Darbas „${newJournalOp.type}“ įrašytas į lauko „${fData.name}“ Darbų Žurnalą!${cropUpdatedMsg}`);
    } catch (err) {
        showBottomToast("Klaida įrašant į Darbų Žurnalą: " + err.message, "error");
    }
}

function deleteTaskFromField(fieldId, taskId) {
    const task = cachedFieldTasks.find(x => x.id === taskId);
    const taskTitle = task ? `${task.type} ➔ ${task.fieldName}` : "šią darbo užduotį";

    showDialog(
        "Trinti darbo užduotį?",
        `Ar tikrai norite pašalinti užduotį <strong>„${taskTitle}“</strong>?`,
        "🗑️",
        async () => {
            try {
                const fRef = db.collection("user_fields").doc(fieldId);
                const fDoc = await fRef.get();
                if (!fDoc.exists) return;

                const fData = fDoc.data();
                const updatedTasks = (fData.tractorTasks || []).filter(t => t.id !== taskId);
                await fRef.update({ tractorTasks: updatedTasks });
                showBottomToast(`🗑️ Užduotis „${taskTitle}“ sėkmingai pašalinta!`);
            } catch (err) {
                showBottomToast("Klaida trinant: " + err.message, "error");
            }
        },
        true
    );
}

async function ensureZipLibrary() {
    if (window.JSZip) return;
    return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("Nepavyko užkrauti ZIP bibliotekos"));
        document.head.appendChild(s);
    });
}