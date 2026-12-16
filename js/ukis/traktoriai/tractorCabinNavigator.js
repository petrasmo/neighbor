// js/ukis/traktoriai/tractorCabinNavigator.js
import { showBottomToast } from '../../core/ui.js';

let navMap = null;
let navTractorMarker = null;
let navCoverageLayer = null;
let navLinesLayer = null;
let navBoundaryRecLayer = null;
let navFieldBounds = null;
let navWatchId = null;
let isNativeRtkActive = false;
let lastNativeGpsMs = 0;
let navDemoTimer = null;
let animFrameId = null;
let wakeLockRef = null;
let sharedAudioCtx = null;
let demoState = { steps: [], stepIdx: 0, distOnStep: 0 };

let fieldOrigin = { lat: 55.2885, lng: 23.9745, cosLat: 0.569 };
let fieldPolyLocalM = [];
let headlandRingsLocalM = [];
let headlandRingsLatLng = [];
let abSegmentsLocalM = [];
let paintedSwathsLocalM = [];

// 🟢 VIRTUALIŲ SEKCIJŲ ERDVINIS TINKLELIS (0.5 m raiška)
const COVERAGE_CELL_INV = 2;
const BOOM_OFFSET_BACK_M = 2.1;
const SELF_SWATH_GRACE_STEPS = 7;
let coverageGrid = new Map();
let swathStepCounter = 0;
let lastEmittedSectionsKey = '';

let originalOpenedField = null;
let boundaryRecState = {
    active: false,
    edgeMode: 'center',
    ptsLatLng: [],
    ptsLocalM: [],
    totalDistM: 0,
    lastRawXY: null
};
let quickAbState = { pointA: null };

// 🎮 RANKINIO VAIRAVIMO (SIMULIATORIAUS) BŪSENA
let manualDrive = {
    active: false,
    keys: { up: false, down: false, left: false, right: false },
    timer: null,
    speedMs: 0,
    keyListenersBound: false
};

let navState = {
    viewMode: '3d',
    mode: 'rtk',
    soundEnabled: true,
    followTractor: true,
    isPainting: true,
    demoIncludeHeadland: true,
    isDemoRunning: false,
    isDemoPaused: false,
    field: null,
    widthM: 6.0,
    angleDeg: 90,
    headlandRings: 1,
    shiftOffsetM: 0,
    tramlineEveryN: 0,
    category: 'Sėja',
    title: 'Lauko darbas',
    segments: [],
    currentPassIdx: -1,
    coveredAreaHa: 0,
    savedOverlapHa: 0,
    speedKmh: 0,
    headingDeg: 90,
    targetHeadingDeg: 90,
    crossTrackM: 0,
    gpsAccuracyM: 0.02,
    tractorX: 0,
    tractorY: 0,
    prevX: null,
    prevY: null,
    lastPaintPt: null,
    lastPaintXY: null,
    kalmanLat: null,
    kalmanLng: null,
    lastOffTrackBeepMs: 0,
    lastSectionBeepMs: 0,
    zoom3d: 1.0,
    sectionCount: 5,
    sectionAutoControl: true,
    sectionManualMask: [true, true, true, true, true],
    sectionStates: [true, true, true, true, true],
    sectionReasons: ['on', 'on', 'on', 'on', 'on'],
    costPerHaEur: 120,
    isPublicDemo: false,
    activePresetId: 'sprayer24',
    demoPresets: [],
    prepaintHeadland: false,
    demoStartBeforeEndM: 0,
    onSelectDemoPreset: null,
    onOpenHardwareCta: null
};

function getDefaultSectionCount(widthM) {
    if (widthM >= 24) return 7;
    if (widthM >= 18) return 5;
    if (widthM >= 12) return 5;
    if (widthM >= 6) return 4;
    return 2;
}

function initSectionsState(count) {
    const safeCount = Math.max(1, Math.min(12, Math.round(Number(count) || 5)));
    navState.sectionCount = safeCount;
    navState.sectionManualMask = new Array(safeCount).fill(true);
    navState.sectionStates = new Array(safeCount).fill(navState.isPainting);
    navState.sectionReasons = new Array(safeCount).fill(navState.isPainting ? 'on' : 'master_off');
    lastEmittedSectionsKey = '';
    renderSectionsBarUi();
    updateSectionCountLabelUi();
    emitSectionStatesToHardware(navState.sectionStates);
}

function clearCoverageData() {
    paintedSwathsLocalM = [];
    coverageGrid.clear();
    swathStepCounter = 0;
    navCoverageLayer?.clearLayers();
    navState.coveredAreaHa = 0;
    navState.savedOverlapHa = 0;
    navState.lastPaintPt = null;
    navState.lastPaintXY = null;
}

function getCoverageCellKey(x, y) {
    const cx = Math.floor(x * COVERAGE_CELL_INV) + 100000;
    const cy = Math.floor(y * COVERAGE_CELL_INV) + 100000;
    return cx * 200000 + cy;
}

function isPointInLocalPoly(px, py, poly) {
    if (!poly || poly.length < 3) return true;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i].x, yi = poly[i].y;
        const xj = poly[j].x, yj = poly[j].y;
        const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

function emitSectionStatesToHardware(statesBoolArray) {
    const bitArray = statesBoolArray.map(v => (v ? 1 : 0));
    const key = bitArray.join('');
    if (key === lastEmittedSectionsKey) return;
    lastEmittedSectionsKey = key;

    if (window.JurgisAndroidBridge && typeof window.JurgisAndroidBridge.setSectionRelays === 'function') {
        try { window.JurgisAndroidBridge.setSectionRelays(JSON.stringify(bitArray)); } catch (e) {}
    }
    try {
        window.dispatchEvent(new CustomEvent('jurgis:sections-changed', {
            detail: {
                states: bitArray,
                reasons: [...navState.sectionReasons],
                activeCount: bitArray.reduce((a, b) => a + b, 0),
                totalCount: bitArray.length
            }
        }));
    } catch (e) {}
}

function evaluateVirtualSections(tractorX, tractorY, headingDeg) {
    const count = navState.sectionCount;
    const widthM = navState.widthM;
    const secW = widthM / count;

    const rad = (headingDeg * Math.PI) / 180;
    const fwdX = Math.sin(rad), fwdY = Math.cos(rad);
    const rightX = Math.cos(rad), rightY = -Math.sin(rad);

    const boomCx = tractorX - fwdX * (BOOM_OFFSET_BACK_M - 0.35);
    const boomCy = tractorY - fwdY * (BOOM_OFFSET_BACK_M - 0.35);

    const prevStates = navState.sectionStates;
    const newStates = new Array(count);
    const newReasons = new Array(count);
    let anyAutoChanged = false;
    let turnedOffByAuto = false;

    const checkPoly = fieldPolyLocalM.length >= 3 && !boundaryRecState.active;

    for (let i = 0; i < count; i++) {
        if (!navState.isPainting) {
            newStates[i] = false; newReasons[i] = 'master_off'; continue;
        }
        if (navState.sectionManualMask[i] === false) {
            newStates[i] = false; newReasons[i] = 'manual'; continue;
        }
        if (!navState.sectionAutoControl || count <= 1) {
            newStates[i] = true; newReasons[i] = 'on'; continue;
        }

        const offLeft = -widthM * 0.5 + i * secW;
        const samples = [0.22, 0.5, 0.78];
        let coveredHits = 0, outsideHits = 0;

        for (let s = 0; s < samples.length; s++) {
            const latOff = offLeft + secW * samples[s];
            const px = boomCx + rightX * latOff;
            const py = boomCy + rightY * latOff;

            if (checkPoly && !isPointInLocalPoly(px, py, fieldPolyLocalM)) outsideHits++;

            const stampedStep = coverageGrid.get(getCoverageCellKey(px, py));
            if (stampedStep !== undefined && (swathStepCounter - stampedStep) > SELF_SWATH_GRACE_STEPS) {
                coveredHits++;
            }
        }

        if (outsideHits >= 2) {
            newStates[i] = false; newReasons[i] = 'outside';
        } else if (coveredHits >= 2) {
            newStates[i] = false; newReasons[i] = 'overlap';
        } else {
            newStates[i] = true; newReasons[i] = 'on';
        }

        if (prevStates[i] !== newStates[i]) {
            anyAutoChanged = true;
            if (!newStates[i]) turnedOffByAuto = true;
        }
    }

    navState.sectionStates = newStates;
    navState.sectionReasons = newReasons;

    if (anyAutoChanged && Date.now() - navState.lastSectionBeepMs > 450) {
        navState.lastSectionBeepMs = Date.now();
        playCabinTone(turnedOffByAuto ? 'section_off' : 'section_on');
    }

    updateSectionsBarStatesUi();
    emitSectionStatesToHardware(newStates);
}

function renderSectionsBarUi() {
    const wrap = document.getElementById('nav-sec-pills-wrap');
    if (!wrap) return;
    wrap.innerHTML = Array.from({ length: navState.sectionCount }, (_, idx) => `
        <button type="button" id="btn-nav-sec-pill-${idx}" class="jd-sec-pill is-on" data-sec-idx="${idx}" title="Sekcija #${idx + 1}">
            ${idx + 1}
        </button>
    `).join('');

    wrap.querySelectorAll('.jd-sec-pill').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.getAttribute('data-sec-idx'), 10);
            if (!Number.isFinite(idx)) return;
            navState.sectionManualMask[idx] = !navState.sectionManualMask[idx];
            evaluateVirtualSections(navState.tractorX, navState.tractorY, navState.headingDeg);
        });
    });

    updateSectionAutoBtnUi();
    updateSectionsBarStatesUi();
}

function updateSectionAutoBtnUi() {
    const btn = document.getElementById('btn-nav-sec-auto');
    if (!btn) return;
    if (navState.sectionAutoControl) {
        btn.textContent = 'AUTO: ON';
        btn.style.background = '#15803D'; btn.style.color = '#FFFFFF'; btn.style.borderColor = '#4ADE80';
    } else {
        btn.textContent = 'AUTO: OFF';
        btn.style.background = '#1C241E'; btn.style.color = '#94A3B8'; btn.style.borderColor = '#354539';
    }
}

function updateSectionCountLabelUi() {
    const lbl = document.getElementById('lbl-nav-sec-count');
    if (lbl) lbl.textContent = String(navState.sectionCount);
}

function updateSectionsBarStatesUi() {
    let activeCount = 0;
    for (let i = 0; i < navState.sectionCount; i++) {
        const el = document.getElementById(`btn-nav-sec-pill-${i}`);
        if (!el) continue;
        const reason = navState.sectionReasons[i] || 'on';
        el.className = 'jd-sec-pill';
        if (reason === 'on') { el.classList.add('is-on'); activeCount++; }
        else if (reason === 'overlap') el.classList.add('is-overlap');
        else if (reason === 'outside') el.classList.add('is-outside');
        else if (reason === 'manual') el.classList.add('is-manual');
        else el.classList.add('is-master-off');
    }
    const sumEl = document.getElementById('lbl-nav-sec-summary');
    if (sumEl) {
        const activeWidth = (navState.widthM * (activeCount / Math.max(1, navState.sectionCount))).toFixed(1);
        sumEl.textContent = `${activeCount}/${navState.sectionCount} • ${activeWidth}m`;
    }
}

function getAudioCtx() {
    if (!navState.soundEnabled) return null;
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
        if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume();
        return sharedAudioCtx;
    } catch (e) { return null; }
}

function playCabinTone(type = 'pass') {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
        if (type === 'tramline') {
            [580, 780, 980].forEach((freq, i) => {
                const osc = ctx.createOscillator(), gain = ctx.createGain();
                osc.type = 'triangle'; osc.frequency.value = freq; gain.gain.value = 0.22;
                osc.connect(gain); gain.connect(ctx.destination);
                osc.start(ctx.currentTime + i * 0.13); osc.stop(ctx.currentTime + i * 0.13 + 0.11);
            });
        } else if (type === 'offtrack') {
            const osc = ctx.createOscillator(), gain = ctx.createGain();
            osc.type = 'sawtooth'; osc.frequency.value = 320; gain.gain.value = 0.14;
            osc.connect(gain); gain.connect(ctx.destination);
            osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.12);
        } else if (type === 'section_off' || type === 'section_on') {
            const osc = ctx.createOscillator(), gain = ctx.createGain();
            osc.type = 'sine'; osc.frequency.value = type === 'section_off' ? 460 : 880; gain.gain.value = 0.08;
            osc.connect(gain); gain.connect(ctx.destination);
            osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.055);
        } else {
            const osc = ctx.createOscillator(), gain = ctx.createGain();
            osc.type = 'sine'; osc.frequency.value = 740; gain.gain.value = 0.15;
            osc.connect(gain); gain.connect(ctx.destination);
            osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.09);
        }
    } catch (e) {}
}

async function requestScreenWakeLock() {
    try { if ('wakeLock' in navigator) wakeLockRef = await navigator.wakeLock.request('screen'); } catch (e) {}
}

function releaseScreenWakeLock() {
    if (wakeLockRef) { wakeLockRef.release().catch(() => {}); wakeLockRef = null; }
}

function latLngToLocalXY(lat, lng) {
    return { x: (lng - fieldOrigin.lng) * 111320 * fieldOrigin.cosLat, y: (lat - fieldOrigin.lat) * 111320 };
}

function localXYToLatLng(x, y) {
    return [fieldOrigin.lat + y / 111320, fieldOrigin.lng + x / (111320 * fieldOrigin.cosLat)];
}

export function openTractorCabinNavigator(config) {
    stopAllLoopsIncludingRender();
    const field = config.field;
    if (!field || !Array.isArray(field.polygonCoordinates) || field.polygonCoordinates.length < 3) {
        showBottomToast("Pirmiausia pasirinkite lauką su ribomis!", "warning");
        return;
    }

    originalOpenedField = field;
    resetBoundaryRecordingState();
    quickAbState = { pointA: null };

    const widthM = Math.max(1.5, Number(config.widthM || 6.0));
    const angleDeg = Number(config.angleDeg ?? 90);
    const headlandRings = Number(config.headlandRings ?? 1);
    const shiftOffsetM = Number(config.shiftM ?? 0);
    const tramlineEveryN = Number(config.tramlineEveryN || 0);
    const initialSectionCount = Number(config.sectionCount || getDefaultSectionCount(widthM));

    navState.tramlineEveryN = tramlineEveryN;
    navState.headlandRings = headlandRings;
    navState.shiftOffsetM = shiftOffsetM;

    const segments = buildFieldAbSegments(field, widthM, angleDeg, shiftOffsetM, headlandRings);
    clearCoverageData();

    const startX = headlandRingsLocalM[0]?.[0]?.x ?? abSegmentsLocalM[0]?.ax ?? fieldPolyLocalM[0]?.x ?? 0;
    const startY = headlandRingsLocalM[0]?.[0]?.y ?? abSegmentsLocalM[0]?.ay ?? fieldPolyLocalM[0]?.y ?? 0;

    navState = {
        ...navState,
        viewMode: '3d',
        followTractor: true,
        isPainting: true,
        isDemoRunning: false,
        isDemoPaused: false,
        field,
        widthM,
        angleDeg,
        headlandRings,
        shiftOffsetM,
        tramlineEveryN,
        category: config.category || 'Lauko darbas',
        title: config.title || `${config.category || 'Darbas'} • ${field.name}`,
        segments,
        currentPassIdx: -1,
        coveredAreaHa: 0,
        savedOverlapHa: 0,
        speedKmh: 0,
        headingDeg: angleDeg,
        targetHeadingDeg: angleDeg,
        crossTrackM: 0,
        gpsAccuracyM: 0.02,
        tractorX: startX,
        tractorY: startY,
        prevX: null,
        prevY: null,
        lastPaintPt: null,
        lastPaintXY: null,
        kalmanLat: null,
        kalmanLng: null,
        lastOffTrackBeepMs: 0,
        lastSectionBeepMs: 0,
        zoom3d: 1.0,
        sectionAutoControl: true,
        costPerHaEur: Number(config.costPerHaEur || 120),
        isPublicDemo: !!config.isPublicDemo,
        activePresetId: config.activePresetId || 'sprayer24',
        demoPresets: Array.isArray(config.demoPresets) ? config.demoPresets : [],
        prepaintHeadland: !!config.prepaintHeadland,
        demoStartBeforeEndM: Number(config.demoStartBeforeEndM || 0),
        onSelectDemoPreset: typeof config.onSelectDemoPreset === 'function' ? config.onSelectDemoPreset : null,
        onOpenHardwareCta: typeof config.onOpenHardwareCta === 'function' ? config.onOpenHardwareCta : null
    };

    ensureNavigatorDom();
    initSectionsState(initialSectionCount);

    const modal = document.getElementById('tractor-cabin-nav-modal');
    if (modal) modal.style.display = 'flex';
    document.getElementById('nav-extra-controls-bar')?.classList.remove('is-open');
    requestScreenWakeLock();
    getAudioCtx();

    updateNavigatorHeaderUi();
    updateBoundaryRecBarUi();
    updateQuickAbButtonUi();
    renderPublicDemoToolbarUi();
    applyViewModeUi();

    setTimeout(() => {
        initCabinMap();
        resize3DCanvas();
        startDemoDrive();
        start3DRenderLoop();
    }, 80);
}

function resetBoundaryRecordingState() {
    boundaryRecState = { active: false, edgeMode: 'center', ptsLatLng: [], ptsLocalM: [], totalDistM: 0, lastRawXY: null };
    navBoundaryRecLayer?.clearLayers();
}

function ensureNavigatorDom() {
    if (document.getElementById('tractor-cabin-nav-modal')) return;

    const jdTicks = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7].map(idx => {
        const dirCls = idx < 0 ? 'jd-arrow-left' : (idx > 0 ? 'jd-arrow-right' : 'jd-tick-center');
        return `<div id="nav-led-${idx}" class="jd-tick ${dirCls}"></div>`;
    }).join('');

    const html = `
        <style>
            #tractor-cabin-nav-modal { position:fixed; inset:0; width:100%; height:100dvh; box-sizing:border-box; background:#0A0E0A; color:#FFFFFF !important; z-index:99999; display:none; flex-direction:column; justify-content:space-between; user-select:none; overflow:hidden; font-family:system-ui,-apple-system,sans-serif; }
            #tractor-cabin-nav-modal #cabin-nav-title, #tractor-cabin-nav-modal #nav-hud-speed { color:#FFFFFF !important; }
            .jd-top-chrome { background:#111612; border-bottom:1.5px solid #263329; padding:6px 10px; z-index:40; box-shadow:0 4px 18px rgba(0,0,0,0.85); box-sizing:border-box; width:100%; }
            .jd-top-row { display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:nowrap; }
            .jd-title-wrap { min-width:0; flex:1 1 auto; display:flex; align-items:center; gap:6px; }
            .jd-calm-btn { height:30px; padding:0 9px; border-radius:8px; background:#1C241E; border:1px solid #324035; color:#CBD5E1 !important; font-size:11px; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:4px; white-space:nowrap; }
            .jd-calm-btn:active { background:#2A362D; }
            .jd-extra-settings { display:none; flex-wrap:wrap; align-items:center; gap:6px; margin-top:6px; padding:8px; background:#161D18; border:1px solid #2C3A2F; border-radius:10px; }
            .jd-extra-settings.is-open { display:flex; }
            .jd-rec-banner { display:none; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; margin-top:6px; padding:6px 8px; border-radius:10px; background:#1C241E; border:1.5px solid #4ADE80; }
            .jd-rec-banner.is-active { display:flex; }
            .jd-lightbar-frame { background:#080B09; border:2px solid #2A382D; border-radius:12px; padding:6px 8px 7px 8px; margin-top:6px; position:relative; }
            .jd-lightbar-header { display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:5px; }
            .jd-steer-side { font-family:monospace; font-size:13px; font-weight:900; padding:2px 6px; border-radius:6px; white-space:nowrap; }
            .jd-center-readout { background:#15803D; color:#FFFFFF !important; border:2px solid #86EFAC; border-radius:10px; padding:3px 14px; font-family:monospace; font-weight:900; font-size:16px; letter-spacing:0.02em; box-shadow:0 0 14px rgba(34,197,94,0.45); white-space:nowrap; }
            .jd-center-readout.is-warn { background:#EAB308; color:#0F172A !important; border-color:#FEF08A; box-shadow:0 0 18px rgba(234,179,8,0.7); }
            .jd-center-readout.is-danger { background:#DC2626; color:#FFFFFF !important; border-color:#FECACA; box-shadow:0 0 20px rgba(239,68,68,0.8); }
            .jd-tick-strip { display:flex; align-items:center; gap:3px; background:#121814; padding:4px; border-radius:8px; border:1px solid #243027; }
            .jd-tick { flex:1; height:22px; background:#1E2620; }
            .jd-tick-center { flex:1.6; height:24px; border-radius:6px; border:2px solid #334237; }
            .jd-arrow-left { clip-path:polygon(28% 0%, 100% 0%, 72% 50%, 100% 100%, 28% 100%, 0% 50%); }
            .jd-arrow-right { clip-path:polygon(0% 0%, 72% 0%, 100% 50%, 72% 100%, 0% 100%, 28% 50%); }
            .jd-tick.on-green { background:#22C55E; border-color:#FFFFFF; filter:drop-shadow(0 0 10px #22C55E); }
            .jd-tick.on-yellow { background:#FACC15; filter:drop-shadow(0 0 10px #FACC15); }
            .jd-tick.on-red { background:#EF4444; filter:drop-shadow(0 0 12px #EF4444); }
            .jd-viewport-wrap { position:relative; flex:1 1 auto; width:100%; min-height:0; background:#1a2634; overflow:hidden; }
            #cabin-nav-3d-canvas { display:block; width:100%; height:100%; }
            #cabin-nav-leaflet-map { position:absolute; inset:0; width:100%; height:100%; display:none; }
            .jd-float-panel { position:absolute; z-index:1000; background:rgba(14,19,15,0.86); border:1px solid rgba(255,255,255,0.16); border-radius:12px; padding:6px 9px; color:#FFFFFF !important; box-shadow:0 6px 20px rgba(0,0,0,0.65); backdrop-filter:blur(6px); box-sizing:border-box; }
            .jd-speed-card { top:8px; left:8px; min-width:118px; pointer-events:none; }
            .jd-shift-card { top:8px; right:8px; width:auto; max-width:144px; }
            .jd-shift-body { display:none; margin-top:6px; width:128px; }
            .jd-shift-body.is-open { display:block; }
            #btn-toggle-shift-mobile { display:flex; align-items:center; justify-content:center; gap:4px; height:28px; padding:0 10px; background:#1C241E; border:1px solid #354539; color:#CBD5E1; border-radius:8px; font-size:11px; font-weight:800; cursor:pointer; white-space:nowrap; }
            .jd-shift-btn { height:32px; background:#1C241E; border:1px solid #354539; color:#FFFFFF !important; border-radius:8px; font-weight:800; font-size:11px; cursor:pointer; display:flex; align-items:center; justify-content:center; padding:0 6px; white-space:nowrap; }
            .jd-drive-pad { position:absolute; bottom:10px; right:10px; z-index:1005; display:none; grid-template-columns:repeat(3,44px); grid-template-rows:repeat(2,44px); gap:5px; background:rgba(14,19,15,0.84); border:1.5px solid #2E7D32; border-radius:14px; padding:6px; backdrop-filter:blur(6px); box-shadow:0 8px 24px rgba(0,0,0,0.6); }
            .jd-drive-pad.is-active { display:grid; }
            .jd-pad-btn { border-radius:10px; border:1px solid #354539; background:#1C241E; color:#FFFFFF; font-size:18px; font-weight:900; cursor:pointer; display:flex; align-items:center; justify-content:center; touch-action:none; user-select:none; }
            .jd-pad-btn:active, .jd-pad-btn.is-pressed { background:#2E7D32; border-color:#86EFAC; }
            .jd-sections-bar { background:#0D130E; border-top:1.5px solid #263329; padding:5px 8px; display:flex; align-items:center; gap:6px; z-index:40; box-sizing:border-box; width:100%; }
            .jd-sec-auto-btn { height:30px; padding:0 8px; border-radius:8px; font-size:10px; font-weight:900; cursor:pointer; white-space:nowrap; border:1px solid #354539; flex-shrink:0; }
            .jd-sec-pills-wrap { display:flex; align-items:center; gap:4px; flex:1 1 auto; min-width:0; }
            .jd-sec-pill { flex:1 1 0; height:30px; min-width:20px; border-radius:7px; font-family:monospace; font-size:12px; font-weight:900; cursor:pointer; display:flex; align-items:center; justify-content:center; border:1.5px solid transparent; transition:background 0.12s, border-color 0.12s, transform 0.08s; }
            .jd-sec-pill:active { transform:scale(0.94); }
            .jd-sec-pill.is-on { background:#16A34A; border-color:#86EFAC; color:#FFFFFF; box-shadow:0 0 10px rgba(34,197,94,0.45); }
            .jd-sec-pill.is-overlap { background:#DC2626; border-color:#FCA5A5; color:#FFFFFF; box-shadow:0 0 10px rgba(239,68,68,0.55); }
            .jd-sec-pill.is-outside { background:#D97706; border-color:#FDE68A; color:#0F172A; }
            .jd-sec-pill.is-manual { background:#1E293B; border-color:#475569; color:#64748B; text-decoration:line-through; }
            .jd-sec-pill.is-master-off { background:#161C18; border-color:#263329; color:#475569; }
            .jd-sec-summary { font-family:monospace; font-size:11px; font-weight:800; color:#94A3B8; white-space:nowrap; flex-shrink:0; }
            .jd-bottom-dock { background:#111612; border-top:1px solid #222E25; padding:6px 8px; display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; z-index:40; box-sizing:border-box; width:100%; }
            .jd-dock-btn { height:40px; border-radius:10px; font-weight:800; font-size:11px; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:4px; padding:0 4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
            @media (min-width: 640px) {
                .jd-center-readout { font-size:19px; padding:4px 18px; }
                .jd-tick { height:26px; }
                .jd-tick-center { height:28px; }
                .jd-float-panel { padding:8px 11px; border-radius:14px; }
                .jd-speed-card { top:12px; left:14px; min-width:168px; }
                .jd-shift-card { top:12px; right:16px; width:148px; max-width:none; }
                .jd-shift-body { display:block !important; margin-top:0; width:100%; }
                #btn-toggle-shift-mobile { display:none !important; }
                .jd-sections-bar { padding:6px 12px; gap:10px; }
                .jd-sec-pill { height:34px; font-size:13px; }
                .jd-sec-auto-btn { height:34px; font-size:11px; padding:0 12px; }
                .jd-bottom-dock { padding:8px 12px; gap:8px; }
                .jd-dock-btn { height:44px; font-size:12px; gap:6px; padding:0 10px; }
            }
        </style>

        <div id="tractor-cabin-nav-modal">
            <div class="jd-top-chrome">
                <div class="jd-top-row">
                    <div class="jd-title-wrap">
                        <span class="text-base sm:text-lg flex-shrink-0">🚜</span>
                        <div style="min-width:0;">
                            <strong id="cabin-nav-title" class="font-oswald text-xs sm:text-sm font-bold uppercase block leading-tight truncate">KABINOS 3D GPS</strong>
                            <span id="nav-hud-gps-badge" class="text-[10px] font-mono text-slate-400 font-bold block truncate">▶️ Demo</span>
                        </div>
                    </div>

                    <div class="flex items-center gap-1.5 flex-shrink-0">
                        <div class="flex items-center gap-0.5" style="background:#161C18;padding:2px;border-radius:8px;border:1px solid #2C382F;">
                            <button type="button" id="btn-nav-view-3d" class="px-2 py-1 rounded-md text-[11px] font-black cursor-pointer" style="background:#2E7D32;color:#FFFFFF;">3D</button>
                            <button type="button" id="btn-nav-view-2d" class="px-2 py-1 rounded-md text-[11px] font-black cursor-pointer" style="background:transparent;color:#94A3B8;">2D</button>
                        </div>
                        <button type="button" id="btn-nav-toggle-sound" class="jd-calm-btn" title="Garsas">🔊</button>
                        <button type="button" id="btn-nav-mobile-settings" class="jd-calm-btn" title="Įrankiai">⚙️ Įrankiai</button>
                        <button type="button" id="btn-close-cabin-nav" class="jd-calm-btn" title="Uždaryti">✕</button>
                    </div>
                </div>

                <div id="nav-extra-controls-bar" class="jd-extra-settings">
                    <button type="button" id="btn-nav-demo-pause" class="jd-calm-btn">⏸️ Pauzė</button>
                    <button type="button" id="btn-nav-start-boundary-rec" class="jd-calm-btn">📍 Apvažiuoti lauką</button>
                    <button type="button" id="btn-nav-quick-ab" class="jd-calm-btn">🅰️ Taškas A</button>
                    <button type="button" id="btn-nav-restore-field" class="hidden jd-calm-btn">↩️ Pradinis</button>
                    <button type="button" id="btn-nav-demo-headland" class="jd-calm-btn">🔄 Galulaukė: ON</button>
                    <div class="flex items-center gap-1" style="background:#101511;padding:2px 6px;border-radius:7px;border:1px solid #2C382F;">
                        <span class="text-[11px] font-bold text-slate-300">Sekcijos:</span>
                        <button type="button" id="btn-nav-sec-minus" class="px-2 py-0.5 rounded text-xs font-black cursor-pointer" style="background:#1C241E;color:#FFFFFF;">−</button>
                        <strong id="lbl-nav-sec-count" class="font-mono text-xs text-green-400 px-1">5</strong>
                        <button type="button" id="btn-nav-sec-plus" class="px-2 py-0.5 rounded text-xs font-black cursor-pointer" style="background:#1C241E;color:#FFFFFF;">+</button>
                    </div>
                    <div class="flex items-center gap-0.5" style="background:#101511;padding:2px;border-radius:7px;border:1px solid #2C382F;">
                        <button type="button" id="btn-nav-mode-phone" class="px-2 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:transparent;color:#94A3B8;">Tel. ±0.6m</button>
                        <button type="button" id="btn-nav-mode-rtk" class="px-2 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:#2E7D32;color:#FFFFFF;">RTK ±2cm</button>
                    </div>
                </div>

                <div id="nav-boundary-rec-bar" class="jd-rec-banner">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-[11px] font-black text-green-400">● ĮRAŠOMA RIBA</span>
                        <span id="lbl-rec-stats" class="text-[11px] font-mono text-white">0 tšk. • 0 m</span>
                        <div class="flex items-center gap-1" style="background:#111612;padding:2px;border-radius:7px;border:1px solid #334237;">
                            <button type="button" data-rec-edge="left" class="btn-rec-edge px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer" style="color:#94A3B8;">Kairė (-W/2)</button>
                            <button type="button" data-rec-edge="center" class="btn-rec-edge px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer" style="background:#2E7D32;color:#FFFFFF;">Centras</button>
                            <button type="button" data-rec-edge="right" class="btn-rec-edge px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer" style="color:#94A3B8;">Dešinė (+W/2)</button>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5">
                        <button type="button" id="btn-rec-finish" class="px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer" style="background:#2E7D32;color:#FFFFFF;">✅ Subraižyti vagas</button>
                        <button type="button" id="btn-rec-cancel" class="px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer" style="background:#263029;color:#CBD5E1;">✕</button>
                    </div>
                </div>

                <div class="jd-lightbar-frame">
                    <div class="jd-lightbar-header">
                        <span id="nav-steer-left" class="jd-steer-side" style="color:#334139;">◀◀</span>
                        <div class="flex items-center gap-2">
                            <div id="nav-cross-track-text" class="jd-center-readout">🎯 TIESIAI • 0 cm</div>
                            <span id="nav-hud-pass-mini" class="font-mono text-xs font-bold text-slate-300 whitespace-nowrap hidden sm:inline">VAGA #1</span>
                        </div>
                        <span id="nav-steer-right" class="jd-steer-side" style="color:#334139;">▶▶</span>
                    </div>
                    <div class="jd-tick-strip">${jdTicks}</div>
                </div>

                <div id="nav-tramline-alert" class="hidden font-black text-xs uppercase tracking-wider py-1 px-2.5 rounded-lg text-center shadow-lg" style="margin-top:5px;background:#F59E0B;color:#0F172A;">
                    🛤️ TECHNOLOGINĖ VĖŽĖ – PALIKITE VĖŽES PURKŠTUVUI!
                </div>
            </div>

            <div class="jd-viewport-wrap" id="cabin-nav-viewport-wrap">
                <canvas id="cabin-nav-3d-canvas"></canvas>
                <div id="cabin-nav-leaflet-map"></div>

                <div class="jd-float-panel jd-speed-card">
                    <div class="text-[9px] text-slate-400 uppercase font-bold">Greitis & Vaga</div>
                    <div id="nav-hud-speed" class="font-oswald text-2xl sm:text-3xl font-black leading-tight" style="color:#FFFFFF !important;">9.6 <span class="text-xs font-sans text-slate-300">km/h</span></div>
                    <div class="mt-0.5 pt-0.5 border-t border-white/10 space-y-0.5 text-[10px] sm:text-[11px] font-mono">
                        <div class="flex justify-between gap-2"><span class="text-slate-400">Vaga:</span><strong id="nav-hud-pass" class="text-green-400">#1 / 1</strong></div>
                        <div class="flex justify-between gap-2"><span class="text-slate-400">Plotis:</span><strong id="nav-hud-width" class="text-slate-200">6.0 m</strong></div>
                        <div class="flex justify-between gap-2"><span class="text-slate-400">Plotas:</span><strong id="nav-hud-area" class="text-amber-400">0.00 ha</strong></div>
                        <div class="flex justify-between gap-2"><span class="text-slate-400">Sutaupyta:</span><strong id="nav-hud-saved" class="text-green-400">0.00 ha (~0 €)</strong></div>
                    </div>
                </div>

                <div class="jd-float-panel jd-shift-card">
                    <button type="button" id="btn-toggle-shift-mobile">
                        <span>Shift</span> <span id="lbl-shift-badge-mobile" class="font-mono text-[10px] text-slate-400">0</span>
                    </button>
                    <div id="nav-shift-panel-body" class="jd-shift-body">
                        <div class="text-[10px] text-slate-300 uppercase font-bold text-center mb-1.5 hidden sm:block">Shift Track (Linija)</div>
                        <div class="grid grid-cols-2 gap-1.5 mb-1.5">
                            <button type="button" id="btn-shift-left" class="jd-shift-btn">◀ -5cm</button>
                            <button type="button" id="btn-shift-right" class="jd-shift-btn">+5cm ▶</button>
                        </div>
                        <button type="button" id="btn-shift-zero" class="jd-shift-btn w-full mb-1.5" style="border-color:#2E7D32;color:#86EFAC !important;">🎯 Centruoti (0)</button>
                        <div id="lbl-shift-offset" class="text-[10px] font-mono text-center text-slate-400 mb-1.5">Poslinkis: 0 cm</div>
                        <div id="box-3d-zoom-btns" class="grid grid-cols-2 gap-1.5 pt-1.5 border-t border-white/10">
                            <button type="button" id="btn-3d-zoom-out" class="jd-shift-btn" style="height:28px;">➖</button>
                            <button type="button" id="btn-3d-zoom-in" class="jd-shift-btn" style="height:28px;">➕</button>
                        </div>
                    </div>
                </div>

                <!-- 🎮 RANKINIO VAIRAVIMO PULTELIS (telefonui ir pelei) -->
                <div id="nav-manual-drive-pad" class="jd-drive-pad">
                    <div></div>
                    <button type="button" class="jd-pad-btn" data-drive-key="up" title="Į priekį (W / ↑)">⬆️</button>
                    <div></div>
                    <button type="button" class="jd-pad-btn" data-drive-key="left" title="Kairėn (A / ←)">⬅️</button>
                    <button type="button" class="jd-pad-btn" data-drive-key="down" title="Atgal (S / ↓)">⬇️</button>
                    <button type="button" class="jd-pad-btn" data-drive-key="right" title="Dešinėn (D / →)">➡️</button>
                </div>
            </div>

            <!-- 🎮 DEMO PADARGŲ, RANKINIO VAIRAVIMO IR CTA JUOSTELĖ -->
            <div id="nav-public-demo-bar" style="display:none;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;background:#101B12;border-top:1px solid #2E7D32;padding:5px 8px;z-index:40;">
                <div id="nav-demo-presets-wrap" style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;"></div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <button type="button" id="btn-nav-manual-drive" style="height:28px;padding:0 10px;border-radius:8px;border:1px solid #38BDF8;background:#1E293B;color:#E0F2FE;font-size:11px;font-weight:900;cursor:pointer;white-space:nowrap;">
                        🎮 Vairuoti pačiam
                    </button>
                    <button type="button" id="btn-nav-demo-hardware-cta" style="height:28px;padding:0 10px;border-radius:8px;border:1px solid #86EFAC;background:#15803D;color:#FFFFFF;font-size:11px;font-weight:900;cursor:pointer;white-space:nowrap;">
                        🛰️ Nori šito savo traktoriuje?
                    </button>
                </div>
            </div>

            <!-- 🟢 VIRTUALIŲ SEKCIJŲ JUOSTA -->
            <div class="jd-sections-bar" id="nav-sections-bar">
                <button type="button" id="btn-nav-sec-auto" class="jd-sec-auto-btn" style="background:#15803D;color:#FFFFFF;border-color:#4ADE80;">
                    AUTO: ON
                </button>
                <div class="jd-sec-pills-wrap" id="nav-sec-pills-wrap"></div>
                <span class="jd-sec-summary hidden sm:inline" id="lbl-nav-sec-summary">5/5 • 6.0m</span>
            </div>

            <div class="jd-bottom-dock">
                <button type="button" id="btn-nav-toggle-gps" class="jd-dock-btn" style="background:#1C241E;color:#E2E8F0;border:1px solid #354539;">
                    <span>📡</span> <span id="lbl-nav-gps-btn">Tikras GPS</span>
                </button>
                <button type="button" id="btn-nav-toggle-paint" class="jd-dock-btn" style="background:#2E7D32;color:#FFFFFF;">
                    <span id="icon-nav-paint">🟢</span> <span id="lbl-nav-paint">Darbas: ON</span>
                </button>
                <button type="button" id="btn-nav-clear-paint" class="jd-dock-btn" style="background:#1C241E;color:#CBD5E1;border:1px solid #324035;">
                    <span>🧹</span> <span>Valyti</span>
                </button>
                <button type="button" id="btn-nav-center-tractor" class="jd-dock-btn" style="background:#1C241E;color:#CBD5E1;border:1px solid #324035;">
                    <span id="icon-nav-camera">🗺️</span> <span id="lbl-nav-camera">Laukas (2D)</span>
                </button>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', html);
    window.addEventListener('resize', resize3DCanvas);

    document.getElementById('btn-close-cabin-nav')?.addEventListener('click', () => {
        stopAllLoopsIncludingRender();
        releaseScreenWakeLock();
        const modal = document.getElementById('tractor-cabin-nav-modal');
        if (modal) modal.style.display = 'none';
    });

    document.getElementById('btn-nav-mobile-settings')?.addEventListener('click', () => {
        const bar = document.getElementById('nav-extra-controls-bar');
        const willOpen = !bar?.classList.contains('is-open');
        bar?.classList.toggle('is-open');
        if (willOpen && navState.isDemoRunning && !navState.isDemoPaused) {
            navState.isDemoPaused = true;
            updateDemoPauseBtnUi();
        }
    });

    document.getElementById('btn-toggle-shift-mobile')?.addEventListener('click', () => {
        document.getElementById('nav-shift-panel-body')?.classList.toggle('is-open');
    });

    document.getElementById('btn-nav-demo-pause')?.addEventListener('click', () => {
        if (!navState.isDemoRunning) return;
        navState.isDemoPaused = !navState.isDemoPaused;
        updateDemoPauseBtnUi();
    });

    document.getElementById('btn-nav-sec-minus')?.addEventListener('click', () => initSectionsState(navState.sectionCount - 1));
    document.getElementById('btn-nav-sec-plus')?.addEventListener('click', () => initSectionsState(navState.sectionCount + 1));
    document.getElementById('btn-nav-sec-auto')?.addEventListener('click', () => {
        navState.sectionAutoControl = !navState.sectionAutoControl;
        updateSectionAutoBtnUi();
        evaluateVirtualSections(navState.tractorX, navState.tractorY, navState.headingDeg);
        showBottomToast(navState.sectionAutoControl ? "🟢 Automatinės sekcijos ĮJUNGTOS" : "✋ Sekcijos rankiniame režime");
    });

    document.getElementById('btn-nav-demo-hardware-cta')?.addEventListener('click', () => {
        if (typeof navState.onOpenHardwareCta === 'function') navState.onOpenHardwareCta();
    });

    document.getElementById('btn-nav-manual-drive')?.addEventListener('click', () => {
        if (manualDrive.active) startDemoDrive();
        else startManualDriveMode();
    });

    bindManualDriveControls();

    document.getElementById('btn-nav-view-3d')?.addEventListener('click', () => { navState.viewMode = '3d'; applyViewModeUi(); });
    document.getElementById('btn-nav-view-2d')?.addEventListener('click', () => { navState.viewMode = '2d'; applyViewModeUi(); });

    document.getElementById('btn-nav-demo-headland')?.addEventListener('click', (e) => {
        navState.demoIncludeHeadland = !navState.demoIncludeHeadland;
        e.currentTarget.textContent = navState.demoIncludeHeadland ? "🔄 Galulaukė: ON" : "🔄 Galulaukė: OFF";
        if (navState.isDemoRunning) startDemoDrive();
    });

    document.getElementById('btn-nav-start-boundary-rec')?.addEventListener('click', () => {
        resetBoundaryRecordingState();
        boundaryRecState.active = true;
        document.getElementById('nav-extra-controls-bar')?.classList.remove('is-open');
        if (navState.isDemoRunning || manualDrive.active) startRealPhoneGps();
        updateBoundaryRecBarUi();
        showBottomToast("📍 Įjungtas Tikras GPS! Pasirinkite kraštą ir apvažiuokite lauką.", "info");
    });

    document.querySelectorAll('.btn-rec-edge').forEach(btn => {
        btn.addEventListener('click', () => {
            boundaryRecState.edgeMode = btn.getAttribute('data-rec-edge') || 'center';
            document.querySelectorAll('.btn-rec-edge').forEach(b => {
                const isActive = b === btn;
                b.style.background = isActive ? '#2E7D32' : 'transparent';
                b.style.color = isActive ? '#FFFFFF' : '#94A3B8';
            });
        });
    });

    document.getElementById('btn-rec-cancel')?.addEventListener('click', () => {
        resetBoundaryRecordingState();
        updateBoundaryRecBarUi();
        showBottomToast("Ribos įrašymas atšauktas");
    });

    document.getElementById('btn-rec-finish')?.addEventListener('click', finishRecordedBoundaryAndDrawLines);
    document.getElementById('btn-nav-quick-ab')?.addEventListener('click', handleQuickAbClick);

    document.getElementById('btn-nav-restore-field')?.addEventListener('click', () => {
        if (!originalOpenedField) return;
        resetBoundaryRecordingState();
        quickAbState = { pointA: null };
        navState.field = originalOpenedField;
        navState.shiftOffsetM = 0;
        navState.angleDeg = calcLongestEdgeDeg(originalOpenedField.polygonCoordinates);
        navState.title = `${navState.category} • ${originalOpenedField.name}`;
        navState.segments = buildFieldAbSegments(navState.field, navState.widthM, navState.angleDeg, 0, navState.headlandRings);
        clearCoverageData();
        redraw2DLines();
        updateNavigatorHeaderUi();
        updateQuickAbButtonUi();
        document.getElementById('btn-nav-restore-field')?.classList.add('hidden');
        document.getElementById('nav-extra-controls-bar')?.classList.remove('is-open');
        if (navState.isDemoRunning) startDemoDrive();
        showBottomToast(`↩️ Grąžintas pradinis laukas „${originalOpenedField.name}“`);
    });

    document.getElementById('btn-nav-toggle-sound')?.addEventListener('click', (e) => {
        navState.soundEnabled = !navState.soundEnabled;
        e.currentTarget.textContent = navState.soundEnabled ? "🔊" : "🔇";
        if (navState.soundEnabled) playCabinTone('pass');
    });

    document.getElementById('btn-nav-mode-phone')?.addEventListener('click', () => {
        navState.mode = 'phone';
        updateModeButtonsUi();
        showBottomToast("📱 1 Lygis: Telefono GPS (±0.6 m)");
    });

    document.getElementById('btn-nav-mode-rtk')?.addEventListener('click', () => {
        navState.mode = 'rtk';
        updateModeButtonsUi();
        showBottomToast("🛰️ 3 Lygis: RTK Pro (±2 cm LitPOS • 10 Hz)");
    });

    document.getElementById('btn-shift-left')?.addEventListener('click', () => shiftTrackLines(-0.05));
    document.getElementById('btn-shift-right')?.addEventListener('click', () => shiftTrackLines(0.05));
    document.getElementById('btn-shift-zero')?.addEventListener('click', () => {
        shiftTrackLines(-navState.crossTrackM);
        showBottomToast("🎯 AB linija pricentruota po traktoriumi (0 cm)!");
    });

    document.getElementById('btn-3d-zoom-in')?.addEventListener('click', () => {
        navState.zoom3d = Math.min(1.8, +(navState.zoom3d + 0.15).toFixed(2));
    });
    document.getElementById('btn-3d-zoom-out')?.addEventListener('click', () => {
        navState.zoom3d = Math.max(0.45, +(navState.zoom3d - 0.15).toFixed(2));
    });

    document.getElementById('btn-nav-toggle-paint')?.addEventListener('click', () => {
        navState.isPainting = !navState.isPainting;
        navState.lastPaintPt = null;
        navState.lastPaintXY = null;
        updatePaintButtonUi();
        evaluateVirtualSections(navState.tractorX, navState.tractorY, navState.headingDeg);
    });

    document.getElementById('btn-nav-clear-paint')?.addEventListener('click', () => {
        clearCoverageData();
        if (navState.prepaintHeadland) prepaintHeadlandRingForDemo();
        evaluateVirtualSections(navState.tractorX, navState.tractorY, navState.headingDeg);
        showBottomToast("🧹 Nudirbto ploto žymėjimas išvalytas");
    });

    document.getElementById('btn-nav-toggle-gps')?.addEventListener('click', () => {
        if (navState.isDemoRunning || manualDrive.active) startRealPhoneGps();
        else startDemoDrive();
    });

    document.getElementById('btn-nav-center-tractor')?.addEventListener('click', () => {
        if (navState.viewMode === '3d') {
            navState.viewMode = '2d';
            navState.followTractor = false;
            applyViewModeUi();
            if (navMap && navFieldBounds) navMap.fitBounds(navFieldBounds, { padding: [30, 30], maxZoom: 18 });
            return;
        }
        navState.followTractor = !navState.followTractor;
        updateCameraButtonUi();
        if (!navMap) return;
        if (navState.followTractor && navTractorMarker) {
            navMap.setView(navTractorMarker.getLatLng(), 19, { animate: true });
        } else if (navFieldBounds) {
            navMap.fitBounds(navFieldBounds, { padding: [30, 30], maxZoom: 18, animate: true });
        }
    });
}

function updateDemoPauseBtnUi() {
    const btn = document.getElementById('btn-nav-demo-pause');
    if (!btn) return;
    btn.style.display = navState.isDemoRunning ? 'inline-flex' : 'none';
    btn.textContent = navState.isDemoPaused ? "▶️ Tęsti Demo" : "⏸️ Pauzė";
}

function updateBoundaryRecBarUi() {
    const bar = document.getElementById('nav-boundary-rec-bar');
    const lbl = document.getElementById('lbl-rec-stats');
    if (bar) bar.classList.toggle('is-active', boundaryRecState.active);
    if (lbl) lbl.textContent = `${boundaryRecState.ptsLatLng.length} tšk. • ${Math.round(boundaryRecState.totalDistM)} m`;
}

function updateQuickAbButtonUi() {
    const btn = document.getElementById('btn-nav-quick-ab');
    if (btn) btn.textContent = quickAbState.pointA ? "🅱️ Taškas B (Subraižyti)" : "🅰️ Taškas A";
}

function recordBoundaryPoint(lat, lng, xy) {
    if (!boundaryRecState.active) return;
    if (boundaryRecState.lastRawXY) {
        const dx = xy.x - boundaryRecState.lastRawXY.x, dy = xy.y - boundaryRecState.lastRawXY.y;
        const step = Math.hypot(dx, dy);
        if (step < 3.0) return;

        let ox = xy.x, oy = xy.y;
        if (boundaryRecState.edgeMode === 'left') {
            ox += (-dy / step) * (navState.widthM * 0.5); oy += (dx / step) * (navState.widthM * 0.5);
        } else if (boundaryRecState.edgeMode === 'right') {
            ox += (dy / step) * (navState.widthM * 0.5); oy += (-dx / step) * (navState.widthM * 0.5);
        }

        const ptLL = localXYToLatLng(ox, oy);
        boundaryRecState.ptsLatLng.push(ptLL);
        boundaryRecState.ptsLocalM.push({ x: ox, y: oy });
        boundaryRecState.totalDistM += step;
        boundaryRecState.lastRawXY = { x: xy.x, y: xy.y };

        if (navBoundaryRecLayer) {
            navBoundaryRecLayer.clearLayers();
            if (boundaryRecState.ptsLatLng.length >= 2) {
                L.polyline(boundaryRecState.ptsLatLng, { color: '#4ADE80', weight: 3.5, dashArray: '8, 5' }).addTo(navBoundaryRecLayer);
            }
        }
        updateBoundaryRecBarUi();
    } else {
        boundaryRecState.lastRawXY = { x: xy.x, y: xy.y };
        boundaryRecState.ptsLatLng.push([lat, lng]);
        boundaryRecState.ptsLocalM.push({ x: xy.x, y: xy.y });
        updateBoundaryRecBarUi();
    }
}

function simplifyPointsDP(pts, eps = 1.2) {
    if (pts.length <= 4) return pts;
    const sqDistToSeg = (p, a, b) => {
        let x = a[0], y = a[1], dx = b[0] - x, dy = b[1] - y;
        if (dx !== 0 || dy !== 0) {
            const t = Math.max(0, Math.min(1, ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy)));
            x += dx * t; y += dy * t;
        }
        return (p[0] - x) * (p[0] - x) + (p[1] - y) * (p[1] - y);
    };
    const dp = (arr, start, end, epsSq, keep) => {
        let maxD = 0, idx = 0;
        for (let i = start + 1; i < end; i++) {
            const d = sqDistToSeg(arr[i], arr[start], arr[end]);
            if (d > maxD) { maxD = d; idx = i; }
        }
        if (maxD > epsSq && idx !== 0) {
            keep[idx] = true; dp(arr, start, idx, epsSq, keep); dp(arr, idx, end, epsSq, keep);
        }
    };
    const keep = new Array(pts.length).fill(false);
    keep[0] = true; keep[pts.length - 1] = true;
    dp(pts, 0, pts.length - 1, eps * eps, keep);
    return pts.filter((_, i) => keep[i]);
}

function calcLongestEdgeDeg(coords) {
    const pts = coords.map(p => [Number(Array.isArray(p) ? p[0] : p.lat), Number(Array.isArray(p) ? p[1] : p.lng)]).filter(c => c[0] && c[1]);
    if (pts.length < 2) return 90;
    let maxDist = -1, bestAngle = 90;
    const cosLat = Math.cos((pts[0][0] * Math.PI) / 180);
    for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
        const dY = (p2[0] - p1[0]) * 111320, dX = (p2[1] - p1[1]) * 111320 * cosLat;
        const dist = Math.hypot(dX, dY);
        if (dist > maxDist) {
            maxDist = dist;
            let deg = (Math.atan2(dX, dY) * 180) / Math.PI;
            while (deg < 0) deg += 180; while (deg >= 180) deg -= 180;
            bestAngle = Math.round(deg);
        }
    }
    return bestAngle;
}

function finishRecordedBoundaryAndDrawLines() {
    if (boundaryRecState.ptsLatLng.length < 4) {
        showBottomToast("Per mažai taškų – apvažiuokite didesnį plotą (bent 4 taškai)!", "warning");
        return;
    }
    const rawM = boundaryRecState.ptsLocalM.map(p => [p.x, p.y]);
    const cleanM = simplifyPointsDP(rawM, 1.2);
    if (cleanM.length < 3) {
        showBottomToast("Nepavyko sudaryti lauko kontūro – apvažiuokite plačiau!", "warning");
        return;
    }
    let area2 = 0;
    for (let i = 0; i < cleanM.length; i++) {
        const a = cleanM[i], b = cleanM[(i + 1) % cleanM.length];
        area2 += a[0] * b[1] - b[0] * a[1];
    }
    const areaHa = Math.max(0.05, +(Math.abs(area2) / 2 / 10000).toFixed(2));
    const cleanCoords = cleanM.map(([x, y]) => localXYToLatLng(x, y));

    const newField = { ...navState.field, id: 'recorded_' + Date.now(), name: 'Apvažiuotas laukas', areaHa, polygonCoordinates: cleanCoords };
    const optAngle = calcLongestEdgeDeg(cleanCoords);
    resetBoundaryRecordingState();
    updateBoundaryRecBarUi();

    navState.field = newField;
    navState.angleDeg = optAngle;
    navState.shiftOffsetM = 0;
    navState.title = `${navState.category} • Apvažiuotas (${areaHa} ha)`;
    navState.segments = buildFieldAbSegments(newField, navState.widthM, optAngle, 0, navState.headlandRings);
    clearCoverageData();
    navState.currentPassIdx = -1;

    redraw2DLines();
    updateNavigatorHeaderUi();
    document.getElementById('btn-nav-restore-field')?.classList.remove('hidden');

    if (navState.isDemoRunning) startDemoDrive();
    else if (navMap && navFieldBounds) navMap.fitBounds(navFieldBounds, { padding: [25, 25], maxZoom: 18 });

    playCabinTone('tramline');
    showBottomToast(`✅ Subraižytas apvažiuotas laukas (${areaHa} ha • ${navState.segments.length} vagos)!`);
}

function handleQuickAbClick() {
    const curLL = localXYToLatLng(navState.tractorX, navState.tractorY);
    if (!quickAbState.pointA) {
        quickAbState.pointA = { lat: curLL[0], lng: curLL[1] };
        updateQuickAbButtonUi();
        playCabinTone('pass');
        showBottomToast("🅰️ Taškas A pažymėtas! Pavažiuokite tiesiai ir spauskite „🅱️ Taškas B“.", "info");
        return;
    }

    const a = quickAbState.pointA, b = { lat: curLL[0], lng: curLL[1] };
    const dY = (b.lat - a.lat) * 111320, dX = (b.lng - a.lng) * 111320 * fieldOrigin.cosLat;
    if (Math.hypot(dX, dY) < 5.0) {
        showBottomToast("Pavažiuokite bent 5 metrus nuo taško A!", "warning");
        return;
    }

    let deg = (Math.atan2(dX, dY) * 180) / Math.PI;
    while (deg < 0) deg += 180; while (deg >= 180) deg -= 180;
    const newAngle = Math.round(deg);

    quickAbState.pointA = null;
    updateQuickAbButtonUi();
    document.getElementById('nav-extra-controls-bar')?.classList.remove('is-open');

    navState.angleDeg = newAngle;
    navState.shiftOffsetM = 0;
    navState.segments = buildFieldAbSegments(navState.field, navState.widthM, newAngle, 0, navState.headlandRings);

    if (navState.segments.length > 0) {
        let bestAbs = Infinity, bestSigned = 0;
        navState.segments.forEach(seg => {
            const sdx = (seg.ptB[1] - seg.ptA[1]) * 111320 * fieldOrigin.cosLat;
            const sdy = (seg.ptB[0] - seg.ptA[0]) * 111320;
            const len = Math.max(0.1, Math.hypot(sdx, sdy));
            const px = (a.lng - seg.ptA[1]) * 111320 * fieldOrigin.cosLat;
            const py = (a.lat - seg.ptA[0]) * 111320;
            const segH = (Math.atan2(sdx, sdy) * 180) / Math.PI;
            const angDiff = Math.abs(((deg - segH + 540) % 360) - 180);
            const dirSign = angDiff > 90 ? -1 : 1;
            const sc = ((px * sdy - py * sdx) / len) * dirSign;
            if (Math.abs(sc) < bestAbs) { bestAbs = Math.abs(sc); bestSigned = sc; }
        });
        shiftTrackLines(-bestSigned);
    } else {
        redraw2DLines();
    }

    document.getElementById('btn-nav-restore-field')?.classList.remove('hidden');
    if (navState.isDemoRunning) startDemoDrive();
    playCabinTone('tramline');
    showBottomToast(`🅱️ A–B linija nustatyta (${newAngle}°)!`);
}

function shiftTrackLines(deltaM) {
    navState.shiftOffsetM = +(navState.shiftOffsetM + deltaM).toFixed(3);
    navState.segments = buildFieldAbSegments(navState.field, navState.widthM, navState.angleDeg, navState.shiftOffsetM, navState.headlandRings);
    redraw2DLines();

    if (navState.isDemoRunning && demoState.steps[demoState.stepIdx]?.type === 'pass' && abSegmentsLocalM.length > 0) {
        let bestIdx = 0, bestD = Infinity;
        abSegmentsLocalM.forEach((s, idx) => {
            const dx = s.bx - s.ax, dy = s.by - s.ay;
            const len2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((navState.tractorX - s.ax) * dx + (navState.tractorY - s.ay) * dy) / len2));
            const px = navState.tractorX - (s.ax + t * dx), py = navState.tractorY - (s.ay + t * dy);
            const d = px * px + py * py;
            if (d < bestD) { bestD = d; bestIdx = idx; }
        });
        demoState.steps[demoState.stepIdx].passIdx = bestIdx;
        navState.currentPassIdx = bestIdx;
    }

    const cm = Math.round(navState.shiftOffsetM * 100);
    const lbl = document.getElementById('lbl-shift-offset');
    if (lbl) lbl.textContent = `Poslinkis: ${cm > 0 ? '+' : ''}${cm} cm`;
    const badgeMob = document.getElementById('lbl-shift-badge-mobile');
    if (badgeMob) badgeMob.textContent = cm === 0 ? '0' : `${cm > 0 ? '+' : ''}${cm}cm`;
}

function applyViewModeUi() {
    const c3d = document.getElementById('cabin-nav-3d-canvas');
    const m2d = document.getElementById('cabin-nav-leaflet-map');
    const b3d = document.getElementById('btn-nav-view-3d');
    const b2d = document.getElementById('btn-nav-view-2d');
    const zoomBox = document.getElementById('box-3d-zoom-btns');

    if (navState.viewMode === '3d') {
        if (c3d) c3d.style.display = 'block';
        if (m2d) m2d.style.display = 'none';
        if (b3d) { b3d.style.background = '#2E7D32'; b3d.style.color = '#ffffff'; }
        if (b2d) { b2d.style.background = 'transparent'; b2d.style.color = '#94a3b8'; }
        if (zoomBox) zoomBox.style.display = 'grid';
        resize3DCanvas();
    } else {
        if (c3d) c3d.style.display = 'none';
        if (m2d) m2d.style.display = 'block';
        if (b2d) { b2d.style.background = '#2E7D32'; b2d.style.color = '#ffffff'; }
        if (b3d) { b3d.style.background = 'transparent'; b3d.style.color = '#94a3b8'; }
        if (zoomBox) zoomBox.style.display = 'none';
        setTimeout(() => navMap?.invalidateSize(), 60);
    }
    updateCameraButtonUi();
}

function resize3DCanvas() {
    const canvas = document.getElementById('cabin-nav-3d-canvas');
    const wrap = document.getElementById('cabin-nav-viewport-wrap');
    if (!canvas || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round((wrap.clientWidth || window.innerWidth) * dpr);
    canvas.height = Math.round((wrap.clientHeight || 400) * dpr);
}

function updateCameraButtonUi() {
    const icon = document.getElementById('icon-nav-camera');
    const lbl = document.getElementById('lbl-nav-camera');
    const btn = document.getElementById('btn-nav-center-tractor');
    if (!icon || !lbl || !btn) return;
    if (navState.viewMode === '3d') {
        icon.textContent = "🗺️"; lbl.textContent = "Laukas (2D)"; btn.style.background = "#1C241E";
    } else if (navState.followTractor) {
        icon.textContent = "🗺️"; lbl.textContent = "Visas Laukas"; btn.style.background = "#1C241E";
    } else {
        icon.textContent = "🚜"; lbl.textContent = "Sekti"; btn.style.background = "#2E7D32";
    }
}

function updateModeButtonsUi() {
    const bPhone = document.getElementById('btn-nav-mode-phone');
    const bRtk = document.getElementById('btn-nav-mode-rtk');
    if (!bPhone || !bRtk) return;
    if (navState.mode === 'rtk') {
        bRtk.style.background = '#2E7D32'; bRtk.style.color = '#FFFFFF';
        bPhone.style.background = 'transparent'; bPhone.style.color = '#94A3B8';
    } else {
        bPhone.style.background = '#2E7D32'; bPhone.style.color = '#FFFFFF';
        bRtk.style.background = 'transparent'; bRtk.style.color = '#94A3B8';
    }
    updateLightbarHud(navState.crossTrackM);
}

function updatePaintButtonUi() {
    const btn = document.getElementById('btn-nav-toggle-paint');
    const icon = document.getElementById('icon-nav-paint');
    const lbl = document.getElementById('lbl-nav-paint');
    if (!btn || !icon || !lbl) return;
    if (navState.isPainting) {
        btn.style.background = '#2E7D32'; btn.style.color = '#FFFFFF';
        icon.textContent = "🟢"; lbl.textContent = "Darbas: ON";
    } else {
        btn.style.background = '#1C241E'; btn.style.color = '#94A3B8';
        icon.textContent = "⚪"; lbl.textContent = "Išjungta";
    }
}

function updateNavigatorHeaderUi() {
    const tEl = document.getElementById('cabin-nav-title');
    if (tEl) tEl.textContent = `${navState.title} (${navState.widthM} m)`;
    const wEl = document.getElementById('nav-hud-width');
    if (wEl) wEl.textContent = `${navState.widthM.toFixed(1)} m`;
    const cm = Math.round(navState.shiftOffsetM * 100);
    const shiftEl = document.getElementById('lbl-shift-offset');
    if (shiftEl) shiftEl.textContent = `Poslinkis: ${cm > 0 ? '+' : ''}${cm} cm`;
    const badgeMob = document.getElementById('lbl-shift-badge-mobile');
    if (badgeMob) badgeMob.textContent = cm === 0 ? '0' : `${cm > 0 ? '+' : ''}${cm}cm`;
    updateModeButtonsUi();
    updatePaintButtonUi();
    updateCameraButtonUi();
    updateDemoPauseBtnUi();
    updateSectionCountLabelUi();
}

function renderPublicDemoToolbarUi() {
    const bar = document.getElementById('nav-public-demo-bar');
    const wrap = document.getElementById('nav-demo-presets-wrap');
    const ctaBtn = document.getElementById('btn-nav-demo-hardware-cta');
    if (!bar || !wrap) return;

    bar.style.display = 'flex';
    if (ctaBtn) ctaBtn.style.display = navState.isPublicDemo ? 'inline-flex' : 'none';

    if (!navState.isPublicDemo || !navState.demoPresets.length) {
        wrap.innerHTML = `<span style="font-size:11px;color:#94A3B8;font-weight:700;">🎮 Klaviatūra (W/A/S/D) arba:</span>`;
        return;
    }

    wrap.innerHTML = navState.demoPresets.map(p => {
        const active = p.id === navState.activePresetId;
        return `<button type="button" data-demo-preset="${p.id}" style="height:28px;padding:0 9px;border-radius:8px;font-size:11px;font-weight:800;cursor:pointer;white-space:nowrap;border:1px solid ${active ? '#4ADE80' : '#334237'};background:${active ? '#2E7D32' : '#1C241E'};color:${active ? '#FFFFFF' : '#CBD5E1'};">${p.label}</button>`;
    }).join('');

    wrap.querySelectorAll('[data-demo-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const pid = btn.getAttribute('data-demo-preset');
            if (pid && typeof navState.onSelectDemoPreset === 'function') navState.onSelectDemoPreset(pid);
        });
    });
}

function start3DRenderLoop() {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    const loop = () => {
        const modal = document.getElementById('tractor-cabin-nav-modal');
        if (!modal || modal.style.display === 'none') { animFrameId = null; return; }
        if (navState.viewMode === '3d') render3DJohnDeereFrame();
        animFrameId = requestAnimationFrame(loop);
    };
    animFrameId = requestAnimationFrame(loop);
}

function render3DJohnDeereFrame() {
    const canvas = document.getElementById('cabin-nav-3d-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (canvas.width < 20 || canvas.height < 20) resize3DCanvas();
    const W = canvas.width, H = canvas.height;
    if (W < 20 || H < 20) return;

    let diffH = navState.targetHeadingDeg - navState.headingDeg;
    while (diffH > 180) diffH -= 360;
    while (diffH < -180) diffH += 360;
    navState.headingDeg = (navState.headingDeg + diffH * 0.22 + 360) % 360;

    // 🎥 Pakeltas horizontas + atitraukta kamera, kad aiškiai matytųsi už padargo sijos!
    const horizonY = H * 0.15;
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, '#092452'); skyGrad.addColorStop(0.65, '#1d69c4'); skyGrad.addColorStop(1, '#9cd3ff');
    ctx.fillStyle = skyGrad; ctx.fillRect(0, 0, W, horizonY);

    const groundGrad = ctx.createLinearGradient(0, horizonY, 0, H);
    groundGrad.addColorStop(0, '#5a6d7e'); groundGrad.addColorStop(0.08, '#46545d'); groundGrad.addColorStop(0.35, '#2b3634'); groundGrad.addColorStop(1, '#1a2420');
    ctx.fillStyle = groundGrad; ctx.fillRect(0, horizonY, W, H - horizonY);

    ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, horizonY); ctx.lineTo(W, horizonY); ctx.stroke();

    const headingRad = (navState.headingDeg * Math.PI) / 180;
    const fwdX = Math.sin(headingRad), fwdY = Math.cos(headingRad);
    const rightX = Math.cos(headingRad), rightY = -Math.sin(headingRad);

    const widthFactor = Math.max(1.0, navState.widthM / 11.0);
    const camBackM = (16.5 + (widthFactor - 1.0) * 6.5) / navState.zoom3d;
    const camHeightM = (9.2 + (widthFactor - 1.0) * 3.4) / navState.zoom3d;
    const focalPx = Math.min(W, H) * 0.92;

    const worldToCam = (wx, wy) => {
        const dx = wx - navState.tractorX, dy = wy - navState.tractorY;
        return { rx: dx * rightX + dy * rightY, rz: (dx * fwdX + dy * fwdY) + camBackM };
    };

    const projectCamPt = (rx, rz) => {
        const z = Math.max(0.4, rz);
        return { sx: W * 0.5 + (rx / z) * focalPx, sy: horizonY + (camHeightM / z) * focalPx, z };
    };

    const drawClippedLine3D = (ax, ay, bx, by, strokeStyle, lineWidth, dash = []) => {
        let p1 = worldToCam(ax, ay), p2 = worldToCam(bx, by);
        const zMin = 0.6;
        if (p1.rz < zMin && p2.rz < zMin) return;
        if (p1.rz < zMin) {
            const t = (zMin - p1.rz) / (p2.rz - p1.rz);
            p1 = { rx: p1.rx + (p2.rx - p1.rx) * t, rz: zMin };
        } else if (p2.rz < zMin) {
            const t = (zMin - p2.rz) / (p1.rz - p2.rz);
            p2 = { rx: p2.rx + (p1.rx - p2.rx) * t, rz: zMin };
        }
        const s1 = projectCamPt(p1.rx, p1.rz), s2 = projectCamPt(p2.rx, p2.rz);
        ctx.save(); ctx.strokeStyle = strokeStyle; ctx.lineWidth = lineWidth;
        if (dash.length) ctx.setLineDash(dash);
        ctx.beginPath(); ctx.moveTo(s1.sx, s1.sy); ctx.lineTo(s2.sx, s2.sy); ctx.stroke(); ctx.restore();
    };

    const drawClippedPoly3D = (ptsWorld, fillStyle, strokeStyle = null, lineWidth = 1) => {
        const zMin = 0.6;
        const camPts = ptsWorld.map(p => worldToCam(p.x, p.y));
        const clipped = [];
        for (let i = 0; i < camPts.length; i++) {
            const curr = camPts[i], next = camPts[(i + 1) % camPts.length];
            const currIn = curr.rz >= zMin, nextIn = next.rz >= zMin;
            if (currIn) clipped.push(curr);
            if (currIn !== nextIn) {
                const t = (zMin - curr.rz) / (next.rz - curr.rz);
                clipped.push({ rx: curr.rx + (next.rx - curr.rx) * t, rz: zMin });
            }
        }
        if (clipped.length < 3) return;
        ctx.save(); ctx.beginPath();
        clipped.forEach((cp, idx) => {
            const sp = projectCamPt(cp.rx, cp.rz);
            if (idx === 0) ctx.moveTo(sp.sx, sp.sy); else ctx.lineTo(sp.sx, sp.sy);
        });
        ctx.closePath();
        if (fillStyle) { ctx.fillStyle = fillStyle; ctx.fill(); }
        if (strokeStyle) { ctx.strokeStyle = strokeStyle; ctx.lineWidth = lineWidth; ctx.stroke(); }
        ctx.restore();
    };

    if (fieldPolyLocalM.length >= 3) drawClippedPoly3D(fieldPolyLocalM, 'rgba(34, 92, 54, 0.34)', '#FACC15', 3);

    headlandRingsLocalM.forEach(ring => {
        for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length];
            drawClippedLine3D(a.x, a.y, b.x, b.y, '#38BDF8', 2.6, [10, 6]);
        }
    });

    if (boundaryRecState.active && boundaryRecState.ptsLocalM.length >= 2) {
        for (let i = 0; i < boundaryRecState.ptsLocalM.length - 1; i++) {
            const a = boundaryRecState.ptsLocalM[i], b = boundaryRecState.ptsLocalM[i + 1];
            drawClippedLine3D(a.x, a.y, b.x, b.y, '#4ADE80', 4, [10, 5]);
        }
    }

    for (let i = 0; i < paintedSwathsLocalM.length; i++) {
        const sw = paintedSwathsLocalM[i];
        const dx = sw.p1.x - navState.tractorX, dy = sw.p1.y - navState.tractorY;
        if (dx * dx + dy * dy > 260 * 260) continue;
        const fillCol = sw.isTramline ? 'rgba(245, 158, 11, 0.55)' : 'rgba(56, 189, 248, 0.54)';
        drawClippedPoly3D([sw.p1, sw.p2, sw.p3, sw.p4], fillCol, 'rgba(125, 211, 252, 0.22)', 0.8);
    }

    abSegmentsLocalM.forEach((seg, idx) => {
        if (idx === navState.currentPassIdx) {
            drawClippedLine3D(seg.ax, seg.ay, seg.bx, seg.by, 'rgba(255, 255, 255, 0.28)', 11);
            drawClippedLine3D(seg.ax, seg.ay, seg.bx, seg.by, '#FFFFFF', 4);
        } else if (seg.isTramline) {
            drawClippedLine3D(seg.ax, seg.ay, seg.bx, seg.by, '#F59E0B', 3, [12, 8]);
        } else {
            drawClippedLine3D(seg.ax, seg.ay, seg.bx, seg.by, 'rgba(203, 213, 225, 0.45)', 1.6);
        }
    });

    const tractorScreen = projectCamPt(0, camBackM);
    const boomCenterScreen = projectCamPt(0, camBackM - BOOM_OFFSET_BACK_M);
    const tx = tractorScreen.sx, ty = tractorScreen.sy;
    const scale = Math.max(0.62, Math.min(1.35, (W / 1050) * navState.zoom3d));

    ctx.save();
    // 🟢 PADARGO SIJA SU SUNUMERUOTOMIS SEKCIJOMIS (3D)
    const secCount = Math.max(1, navState.sectionCount);
    const secW = navState.widthM / secCount;
    const boomZ = camBackM - BOOM_OFFSET_BACK_M;
    const barThickness = Math.max(7, 10 * scale);

    for (let s = 0; s < secCount; s++) {
        const xLeft = -navState.widthM * 0.5 + s * secW + 0.06;
        const xRight = -navState.widthM * 0.5 + (s + 1) * secW - 0.06;
        const pL = projectCamPt(xLeft, boomZ);
        const pR = projectCamPt(xRight, boomZ);

        const reason = navState.sectionReasons[s] || 'on';
        let secColor = '#22C55E', glowColor = '#22C55E';
        if (reason === 'overlap') { secColor = '#EF4444'; glowColor = '#EF4444'; }
        else if (reason === 'outside') { secColor = '#F59E0B'; glowColor = '#F59E0B'; }
        else if (reason === 'manual' || reason === 'master_off') { secColor = '#64748B'; glowColor = 'transparent'; }

        ctx.strokeStyle = secColor;
        ctx.lineWidth = barThickness;
        ctx.lineCap = 'butt';
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = glowColor === 'transparent' ? 0 : 14;
        ctx.beginPath(); ctx.moveTo(pL.sx, pL.sy); ctx.lineTo(pR.sx, pR.sy); ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `900 ${Math.max(9, Math.round(10 * scale))}px monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(s + 1), (pL.sx + pR.sx) * 0.5, (pL.sy + pR.sy) * 0.5);
    }

    ctx.shadowBlur = 0; ctx.strokeStyle = '#94A3B8'; ctx.lineWidth = Math.max(3, 4 * scale);
    ctx.beginPath(); ctx.moveTo(tx, ty + 14 * scale); ctx.lineTo(tx, boomCenterScreen.sy); ctx.stroke();

    ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
    ctx.beginPath(); ctx.ellipse(tx, ty + 6 * scale, 26 * scale, 32 * scale, 0, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = '#0f172a'; ctx.strokeStyle = '#334155'; ctx.lineWidth = 2;
    const rw = 11 * scale, rh = 26 * scale;
    ctx.fillRect(tx - 24 * scale, ty - 4 * scale, rw, rh); ctx.strokeRect(tx - 24 * scale, ty - 4 * scale, rw, rh);
    ctx.fillRect(tx + 13 * scale, ty - 4 * scale, rw, rh); ctx.strokeRect(tx + 13 * scale, ty - 4 * scale, rw, rh);

    const fw = 7 * scale, fh = 16 * scale;
    ctx.fillRect(tx - 18 * scale, ty - 28 * scale, fw, fh); ctx.fillRect(tx + 11 * scale, ty - 28 * scale, fw, fh);

    ctx.fillStyle = '#16a34a'; ctx.strokeStyle = '#86efac'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(tx - 10 * scale, ty - 34 * scale, 20 * scale, 30 * scale, 5 * scale); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#facc15'; ctx.fillRect(tx - 10 * scale, ty - 26 * scale, 20 * scale, 3 * scale);

    ctx.fillStyle = '#14532d'; ctx.strokeStyle = '#4ade80'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(tx - 14 * scale, ty - 10 * scale, 28 * scale, 24 * scale, 6 * scale); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#38bdf8'; ctx.fillRect(tx - 11 * scale, ty - 7 * scale, 22 * scale, 6 * scale);

    ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(tx, ty + 2 * scale, 5.5 * scale, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#14532d'; ctx.lineWidth = 1.5; ctx.stroke();

    if (Math.abs(navState.crossTrackM) > 0.02) {
        const lineTarget = projectCamPt(-navState.crossTrackM, camBackM + 6);
        ctx.strokeStyle = Math.abs(navState.crossTrackM) > (navState.mode === 'rtk' ? 0.25 : 0.8) ? '#ef4444' : '#facc15';
        ctx.lineWidth = 2.5; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(tx, ty - 34 * scale); ctx.lineTo(lineTarget.sx, lineTarget.sy); ctx.stroke();
    }
    ctx.restore();
}

function initCabinMap() {
    const el = document.getElementById('cabin-nav-leaflet-map');
    if (!el || !window.L) return;
    if (navMap) { navMap.remove(); navMap = null; }

    const coords = navState.field.polygonCoordinates.map(p => [Number(Array.isArray(p) ? p[0] : p.lat), Number(Array.isArray(p) ? p[1] : p.lng)]).filter(c => c[0] && c[1]);
    navMap = L.map('cabin-nav-leaflet-map', { center: coords[0], zoom: 19, maxZoom: 22, zoomControl: true });

    navMap.on('dragstart', () => {
        if (navState.followTractor) { navState.followTractor = false; updateCameraButtonUi(); }
    });

    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 18, maxZoom: 22 }).addTo(navMap);

    navCoverageLayer = L.layerGroup().addTo(navMap);
    navLinesLayer = L.layerGroup().addTo(navMap);
    navBoundaryRecLayer = L.layerGroup().addTo(navMap);

    redraw2DLines();

    const startPt = headlandRingsLatLng[0]?.[0] || navState.segments[0]?.ptA || coords[0];
    navTractorMarker = L.marker(startPt, {
        icon: L.divIcon({
            className: 'cabin-tractor-icon',
            html: `<div style="width:42px;height:42px;border-radius:50%;background:#16A34A;border:3px solid #FACC15;box-shadow:0 0 20px rgba(34,197,94,0.95);display:flex;align-items:center;justify-content:center;font-size:22px;transform:translate(-50%,-50%);">🚜</div>`,
            iconSize: [0, 0]
        }),
        zIndexOffset: 1000
    }).addTo(navMap);

    navMap.setView(startPt, 19);
}

function redraw2DLines() {
    if (!navLinesLayer || !navState.field) return;
    navLinesLayer.clearLayers();
    const coords = navState.field.polygonCoordinates.map(p => [Number(Array.isArray(p) ? p[0] : p.lat), Number(Array.isArray(p) ? p[1] : p.lng)]).filter(c => c[0] && c[1]);
    const fieldPoly = L.polygon(coords, { color: '#FACC15', weight: 3, fillOpacity: 0.04 }).addTo(navLinesLayer);
    navFieldBounds = fieldPoly.getBounds();

    headlandRingsLatLng.forEach(ring => {
        L.polyline(ring, { color: '#38BDF8', weight: 2.4, opacity: 0.9, dashArray: '6, 4' }).addTo(navLinesLayer);
    });
    navState.segments.forEach(seg => {
        L.polyline([seg.ptA, seg.ptB], { color: seg.isTramline ? '#F59E0B' : '#4ADE80', weight: seg.isTramline ? 3.5 : 2.0, dashArray: seg.isTramline ? '10, 5' : null }).addTo(navLinesLayer);
    });
}

function buildInsetPolygonMeters(poly, insetM) {
    if (!poly || poly.length < 3 || insetM <= 0) return poly;
    let area2 = 0;
    for (let i = 0; i < poly.length; i++) {
        const p1 = poly[i], p2 = poly[(i + 1) % poly.length];
        area2 += p1[0] * p2[1] - p2[0] * p1[1];
    }
    const sign = area2 >= 0 ? 1 : -1;
    const n = poly.length, offsetLines = [];
    for (let i = 0; i < n; i++) {
        const p1 = poly[i], p2 = poly[(i + 1) % n];
        const dx = p2[0] - p1[0], dy = p2[1] - p1[1], len = Math.hypot(dx, dy);
        if (len < 0.01) continue;
        const nx = (-dy / len) * sign, ny = (dx / len) * sign;
        offsetLines.push({ p1: [p1[0] + nx * insetM, p1[1] + ny * insetM], p2: [p2[0] + nx * insetM, p2[1] + ny * insetM] });
    }
    if (offsetLines.length < 3) return [];
    const result = [], m = offsetLines.length;
    for (let i = 0; i < m; i++) {
        const l1 = offsetLines[(i - 1 + m) % m], l2 = offsetLines[i];
        const a1 = l1.p2[1] - l1.p1[1], b1 = l1.p1[0] - l1.p2[0], c1 = a1 * l1.p1[0] + b1 * l1.p1[1];
        const a2 = l2.p2[1] - l2.p1[1], b2 = l2.p1[0] - l2.p2[0], c2 = a2 * l2.p1[0] + b2 * l2.p1[1];
        const det = a1 * b2 - a2 * b1;
        if (Math.abs(det) < 1e-6) {
            result.push(l2.p1);
        } else {
            const ix = (b2 * c1 - b1 * c2) / det, iy = (a1 * c2 - a2 * c1) / det;
            if (Math.hypot(ix - l2.p1[0], iy - l2.p1[1]) > insetM * 2.5) {
                result.push(l1.p2); result.push(l2.p1);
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
        const p1 = rotatedPoly[i], p2 = rotatedPoly[(i + 1) % rotatedPoly.length];
        if ((p1[1] <= v && p2[1] > v) || (p2[1] <= v && p1[1] > v)) {
            xs.push(p1[0] + ((v - p1[1]) / (p2[1] - p1[1])) * (p2[0] - p1[0]));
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
            const s = Math.max(a1, b1), e = Math.min(a2, b2);
            if (e > s) res.push([s, e]);
        }
    }
    return res;
}

function buildFieldAbSegments(field, widthM, angleDeg, shiftOffsetM = 0, headlandRings = 1) {
    const coords = field.polygonCoordinates.map(p => [Number(Array.isArray(p) ? p[0] : p.lat), Number(Array.isArray(p) ? p[1] : p.lng)]).filter(c => c[0] && c[1]);
    const centerLat = coords.reduce((s, c) => s + c[0], 0) / coords.length;
    const centerLng = coords.reduce((s, c) => s + c[1], 0) / coords.length;
    const cosLat = Math.cos((centerLat * Math.PI) / 180);
    fieldOrigin = { lat: centerLat, lng: centerLng, cosLat };

    const toMeters = ([lat, lng]) => [(lng - centerLng) * 111320 * cosLat, (lat - centerLat) * 111320];
    const toLatLng = ([x, y]) => [centerLat + y / 111320, centerLng + x / (111320 * cosLat)];

    const polyMeters = coords.map(toMeters);
    fieldPolyLocalM = polyMeters.map(m => ({ x: m[0], y: m[1] }));

    headlandRingsLocalM = []; headlandRingsLatLng = [];
    for (let r = 0; r < headlandRings; r++) {
        const ringPoly = buildInsetPolygonMeters(polyMeters, (r + 0.5) * widthM);
        if (ringPoly.length >= 3) {
            headlandRingsLocalM.push(ringPoly.map(p => ({ x: p[0], y: p[1] })));
            headlandRingsLatLng.push([...ringPoly.map(toLatLng), toLatLng(ringPoly[0])]);
        }
    }

    const innerWorkPolyMeters = headlandRings > 0 ? buildInsetPolygonMeters(polyMeters, (headlandRings - 0.5) * widthM) : polyMeters;
    const workPoly = innerWorkPolyMeters.length >= 3 ? innerWorkPolyMeters : polyMeters;

    const rad = ((90 - angleDeg) * Math.PI) / 180;
    const cosA = Math.cos(-rad), sinA = Math.sin(-rad);
    const rot = ([x, y]) => [x * cosA - y * sinA, x * sinA + y * cosA];
    const unrot = ([u, v]) => [u * cosA + v * sinA, -u * sinA + v * cosA];

    const rotatedWorkPoly = workPoly.map(rot);
    const outerSafePoly = buildInsetPolygonMeters(polyMeters, 0.05);
    const rotatedOuterSafePoly = (outerSafePoly.length >= 3 ? outerSafePoly : polyMeters).map(rot);

    let minV = Infinity, maxV = -Infinity;
    rotatedOuterSafePoly.forEach(([, v]) => { if (v < minV) minV = v; if (v > maxV) maxV = v; });

    const tramEvery = navState.tramlineEveryN;
    const tramOffset = tramEvery > 0 ? Math.floor(tramEvery / 2) : 0;
    const halfSafe = widthM * 0.49;
    const segments = [];
    abSegmentsLocalM = [];
    let pIdx = 0, rowIdx = 0;

    const baseV = minV + widthM * 0.5;
    const maxK = Math.ceil((maxV - baseV) / widthM) + 1;

    for (let k = -1; k <= maxK; k++) {
        const v = baseV + k * widthM + shiftOffsetM;
        const ivCenter = getLineIntervalsInPoly(rotatedWorkPoly, v);
        if (ivCenter.length === 0) continue;
        const ivTop = getLineIntervalsInPoly(rotatedOuterSafePoly, v + halfSafe);
        const ivBot = getLineIntervalsInPoly(rotatedOuterSafePoly, v - halfSafe);
        const safeIntervals = intersectIntervals(ivCenter, intersectIntervals(ivTop, ivBot));

        let rowHasValidSeg = false;
        const stableFlip = Math.abs(k) % 2 === 1;
        for (const [u1, u2] of safeIntervals) {
            if (u2 > u1 + 2.0) {
                rowHasValidSeg = true;
                const xyA = unrot([u1, v]), xyB = unrot([u2, v]);
                const a = toLatLng(xyA), b = toLatLng(xyB);
                const isTramline = tramEvery > 0 && ((rowIdx - tramOffset) % tramEvery === 0);
                segments.push({ passNumber: pIdx + 1, ptA: stableFlip ? b : a, ptB: stableFlip ? a : b, isTramline });
                abSegmentsLocalM.push({
                    passNumber: pIdx + 1,
                    ax: stableFlip ? xyB[0] : xyA[0], ay: stableFlip ? xyB[1] : xyA[1],
                    bx: stableFlip ? xyA[0] : xyB[0], by: stableFlip ? xyA[1] : xyB[1],
                    isTramline
                });
                pIdx++;
            }
        }
        if (rowHasValidSeg) rowIdx++;
    }
    return segments;
}

function processTractorPosition(lat, lng, speedKmh, forcedPassIdx = null, gpsHeadingDeg = null) {
    if (navState.segments.length === 0 && forcedPassIdx !== 'headland') return;

    if (navState.mode === 'phone' && navState.kalmanLat !== null && forcedPassIdx === null && !manualDrive.active) {
        lat = navState.kalmanLat + 0.45 * (lat - navState.kalmanLat);
        lng = navState.kalmanLng + 0.45 * (lng - navState.kalmanLng);
    }
    navState.kalmanLat = lat; navState.kalmanLng = lng; navState.speedKmh = speedKmh;

    const xy = latLngToLocalXY(lat, lng);
    if (gpsHeadingDeg !== null && Number.isFinite(gpsHeadingDeg) && (speedKmh > 1.5 || manualDrive.active)) {
        navState.targetHeadingDeg = gpsHeadingDeg;
    } else if (navState.prevX !== null && navState.prevY !== null) {
        const moveDx = xy.x - navState.prevX, moveDy = xy.y - navState.prevY;
        if (Math.hypot(moveDx, moveDy) >= 0.15) {
            let deg = (Math.atan2(moveDx, moveDy) * 180) / Math.PI;
            if (deg < 0) deg += 360;
            navState.targetHeadingDeg = deg;
            navState.prevX = xy.x; navState.prevY = xy.y;
        }
    } else {
        navState.prevX = xy.x; navState.prevY = xy.y;
    }

    navState.tractorX = xy.x; navState.tractorY = xy.y;
    if (boundaryRecState.active) recordBoundaryPoint(lat, lng, xy);

    navTractorMarker?.setLatLng([lat, lng]);
    if (navState.viewMode === '2d' && navState.followTractor && navMap) {
        navMap.panTo([lat, lng], { animate: true, duration: 0.18 });
    }

    const isHeadlandLeg = forcedPassIdx === 'headland';
    let activeSeg = null, bestSignedCrossM = 0;

    if (isHeadlandLeg) {
        navState.currentPassIdx = -1;
    } else {
        const cosLat = fieldOrigin.cosLat;
        let bestIdx = forcedPassIdx !== null ? forcedPassIdx : 0;
        const calcSignedCross = (seg) => {
            const dx = (seg.ptB[1] - seg.ptA[1]) * 111320 * cosLat;
            const dy = (seg.ptB[0] - seg.ptA[0]) * 111320;
            const len = Math.max(0.1, Math.hypot(dx, dy));
            const px = (lng - seg.ptA[1]) * 111320 * cosLat;
            const py = (lat - seg.ptA[0]) * 111320;
            const segHeading = (Math.atan2(dx, dy) * 180) / Math.PI;
            const angleDiff = Math.abs(((navState.targetHeadingDeg - segHeading + 540) % 360) - 180);
            const dirSign = angleDiff > 90 ? -1 : 1;
            return ((px * dy - py * dx) / len) * dirSign;
        };

        if (forcedPassIdx !== null && navState.segments[forcedPassIdx]) {
            bestSignedCrossM = calcSignedCross(navState.segments[forcedPassIdx]);
        } else {
            let bestAbsDist = Infinity;
            navState.segments.forEach((seg, idx) => {
                const sc = calcSignedCross(seg);
                if (Math.abs(sc) < bestAbsDist) {
                    bestAbsDist = Math.abs(sc); bestSignedCrossM = sc; bestIdx = idx;
                }
            });
        }
        activeSeg = navState.segments[bestIdx];
        if (bestIdx !== navState.currentPassIdx) {
            if (!manualDrive.active) { navState.lastPaintPt = null; navState.lastPaintXY = null; }
            navState.currentPassIdx = bestIdx;
            if (activeSeg) playCabinTone(activeSeg.isTramline ? 'tramline' : 'pass');
        }
    }

    navState.crossTrackM = bestSignedCrossM;
    evaluateVirtualSections(xy.x, xy.y, navState.targetHeadingDeg);

    if (navState.isPainting) {
        if (navState.lastPaintPt && navState.lastPaintXY) {
            const stepM = Math.hypot(xy.x - navState.lastPaintXY.x, xy.y - navState.lastPaintXY.y);
            if (stepM >= 0.4 && stepM < 20) {
                const { activeWidthM, savedWidthM } = paintGroundSwathBySections(
                    navState.lastPaintXY, xy, navState.widthM, activeSeg?.isTramline
                );
                navState.coveredAreaHa += (stepM * activeWidthM) / 10000;
                navState.savedOverlapHa += (stepM * savedWidthM) / 10000;
                navState.lastPaintPt = [lat, lng]; navState.lastPaintXY = { x: xy.x, y: xy.y };
            }
        } else {
            navState.lastPaintPt = [lat, lng]; navState.lastPaintXY = { x: xy.x, y: xy.y };
        }
    }

    const tramBanner = document.getElementById('nav-tramline-alert');
    if (activeSeg?.isTramline) {
        tramBanner?.classList.remove('hidden');
        tramBanner.textContent = `🛤️ TECHNOLOGINĖ VĖŽĖ (#${activeSeg.passNumber} VAGA) – PALIKITE VĖŽES PURKŠTUVUI!`;
    } else {
        tramBanner?.classList.add('hidden');
    }

    updateLightbarHud(bestSignedCrossM, isHeadlandLeg);

    const totalHa = Math.max(0.1, Number(navState.field.areaHa || 1));
    const clampedHa = Math.min(totalHa, navState.coveredAreaHa);
    const pct = Math.min(100, Math.round((clampedHa / totalHa) * 100));

    const passEl = document.getElementById('nav-hud-pass');
    if (passEl) passEl.textContent = isHeadlandLeg ? `Galulaukė` : `#${activeSeg?.passNumber || 1} / ${navState.segments.length}`;
    const passMini = document.getElementById('nav-hud-pass-mini');
    if (passMini) {
        passMini.style.display = isHeadlandLeg ? 'none' : '';
        passMini.textContent = `VAGA #${activeSeg?.passNumber || 1}`;
    }
    const spdEl = document.getElementById('nav-hud-speed');
    if (spdEl) spdEl.innerHTML = `${speedKmh.toFixed(1)} <span class="text-xs font-sans text-slate-300">km/h</span>`;
    const areaEl = document.getElementById('nav-hud-area');
    if (areaEl) areaEl.textContent = `${clampedHa.toFixed(2)} ha (${pct}%)`;
    const savedEl = document.getElementById('nav-hud-saved');
    if (savedEl) {
        const savedEur = Math.round(navState.savedOverlapHa * (navState.costPerHaEur || 120));
        savedEl.textContent = `${navState.savedOverlapHa.toFixed(2)} ha (~${savedEur} €)`;
    }
}

function paintGroundSwathBySections(xy1, xy2, widthM, isTramline) {
    const dx = xy2.x - xy1.x, dy = xy2.y - xy1.y, len = Math.hypot(dx, dy);
    if (len < 0.08) return { activeWidthM: 0, savedWidthM: 0 };

    const ux = dx / len, uy = dy / len;
    const rx = uy, ry = -ux;
    const b1x = xy1.x - ux * BOOM_OFFSET_BACK_M, b1y = xy1.y - uy * BOOM_OFFSET_BACK_M;
    const b2x = xy2.x - ux * BOOM_OFFSET_BACK_M, b2y = xy2.y - uy * BOOM_OFFSET_BACK_M;

    const count = Math.max(1, navState.sectionCount);
    const secW = widthM / count;
    swathStepCounter++;

    let activeWidthM = 0, savedWidthM = 0, runStart = -1;
    const flushRun = (startIdx, endIdx) => {
        const offL = -widthM * 0.5 + startIdx * secW;
        const offR = -widthM * 0.5 + (endIdx + 1) * secW;
        const p1 = { x: b1x + rx * offL, y: b1y + ry * offL };
        const p2 = { x: b1x + rx * offR, y: b1y + ry * offR };
        const p3 = { x: b2x + rx * offR, y: b2y + ry * offR };
        const p4 = { x: b2x + rx * offL, y: b2y + ry * offL };

        paintedSwathsLocalM.push({ p1, p2, p3, p4, isTramline: !!isTramline });
        if (paintedSwathsLocalM.length > 6000) paintedSwathsLocalM.shift();

        if (navCoverageLayer) {
            L.polygon([
                localXYToLatLng(p1.x, p1.y), localXYToLatLng(p2.x, p2.y),
                localXYToLatLng(p3.x, p3.y), localXYToLatLng(p4.x, p4.y)
            ], { stroke: false, fillColor: isTramline ? '#F59E0B' : '#38BDF8', fillOpacity: 0.48, interactive: false }).addTo(navCoverageLayer);
        }

        const longSteps = Math.max(1, Math.ceil(len / 0.45));
        const latSpan = offR - offL;
        const latSteps = Math.max(1, Math.ceil(latSpan / 0.45));
        for (let a = 0; a <= longSteps; a++) {
            const tf = a / longSteps;
            const cx = b1x + dx * tf, cy = b1y + dy * tf;
            for (let b = 0; b <= latSteps; b++) {
                const off = offL + (latSpan * b) / latSteps;
                coverageGrid.set(getCoverageCellKey(cx + rx * off, cy + ry * off), swathStepCounter);
            }
        }
    };

    for (let i = 0; i < count; i++) {
        const isOn = navState.sectionStates[i];
        const reason = navState.sectionReasons[i];
        if (isOn) {
            activeWidthM += secW;
            if (runStart === -1) runStart = i;
        } else {
            if (reason === 'overlap' || reason === 'outside') savedWidthM += secW;
            if (runStart !== -1) { flushRun(runStart, i - 1); runStart = -1; }
        }
    }
    if (runStart !== -1) flushRun(runStart, count - 1);
    return { activeWidthM, savedWidthM };
}

function prepaintHeadlandRingForDemo() {
    const ring = headlandRingsLocalM[0];
    if (!ring || ring.length < 3) return;
    const widthM = navState.widthM, halfW = widthM * 0.5;
    swathStepCounter = 1;

    for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
        if (len < 0.5) continue;
        const ux = dx / len, uy = dy / len, rx = uy, ry = -ux;
        const chunks = Math.max(1, Math.ceil(len / 18));

        for (let c = 0; c < chunks; c++) {
            const t1 = c / chunks, t2 = (c + 1) / chunks;
            const x1 = a.x + dx * t1, y1 = a.y + dy * t1;
            const x2 = a.x + dx * t2, y2 = a.y + dy * t2;
            const p1 = { x: x1 - rx * halfW, y: y1 - ry * halfW };
            const p2 = { x: x1 + rx * halfW, y: y1 + ry * halfW };
            const p3 = { x: x2 + rx * halfW, y: y2 + ry * halfW };
            const p4 = { x: x2 - rx * halfW, y: y2 - ry * halfW };

            paintedSwathsLocalM.push({ p1, p2, p3, p4, isTramline: false });
            if (navCoverageLayer) {
                L.polygon([
                    localXYToLatLng(p1.x, p1.y), localXYToLatLng(p2.x, p2.y),
                    localXYToLatLng(p3.x, p3.y), localXYToLatLng(p4.x, p4.y)
                ], { stroke: false, fillColor: '#38BDF8', fillOpacity: 0.42, interactive: false }).addTo(navCoverageLayer);
            }

            const segLen = Math.hypot(x2 - x1, y2 - y1);
            const longSteps = Math.max(1, Math.ceil(segLen / 0.45));
            const latSteps = Math.max(1, Math.ceil(widthM / 0.45));
            for (let ls = 0; ls <= longSteps; ls++) {
                const tf = ls / longSteps;
                const cx = x1 + (x2 - x1) * tf, cy = y1 + (y2 - y1) * tf;
                for (let bs = 0; bs <= latSteps; bs++) {
                    const off = -halfW + (widthM * bs) / latSteps;
                    coverageGrid.set(getCoverageCellKey(cx + rx * off, cy + ry * off), 1);
                }
            }
        }
    }
    swathStepCounter = 50;
}

function updateLightbarHud(crossTrackM, isHeadland = false) {
    const txtEl = document.getElementById('nav-cross-track-text');
    const leftEl = document.getElementById('nav-steer-left');
    const rightEl = document.getElementById('nav-steer-right');

    if (isHeadland) {
        for (let i = -7; i <= 7; i++) {
            const el = document.getElementById(`nav-led-${i}`);
            if (!el) continue;
            const dirCls = i < 0 ? 'jd-arrow-left' : (i > 0 ? 'jd-arrow-right' : 'jd-tick-center');
            el.className = `jd-tick ${dirCls}`;
            if (i === 0) el.classList.add('on-green');
        }
        if (txtEl) { txtEl.className = 'jd-center-readout'; txtEl.textContent = `🔄 GALULAUKĖ`; }
        if (leftEl) { leftEl.style.color = "#334139"; leftEl.style.background = "transparent"; }
        if (rightEl) { rightEl.style.color = "#334139"; rightEl.style.background = "transparent"; }
        return;
    }

    const stepM = navState.mode === 'rtk' ? 0.05 : 0.25;
    const steerSteps = Math.max(-7, Math.min(7, Math.round(-crossTrackM / stepM)));

    if (Math.abs(steerSteps) >= 5 && Date.now() - navState.lastOffTrackBeepMs > 2800) {
        navState.lastOffTrackBeepMs = Date.now();
        playCabinTone('offtrack');
    }

    for (let i = -7; i <= 7; i++) {
        const el = document.getElementById(`nav-led-${i}`);
        if (!el) continue;
        const dirCls = i < 0 ? 'jd-arrow-left' : (i > 0 ? 'jd-arrow-right' : 'jd-tick-center');
        el.className = `jd-tick ${dirCls}`;
        if (i === 0 && Math.abs(steerSteps) <= 1) el.classList.add('on-green');
        else if (steerSteps < 0 && i < 0 && i >= steerSteps) el.classList.add(Math.abs(i) >= 5 ? 'on-red' : 'on-yellow');
        else if (steerSteps > 0 && i > 0 && i <= steerSteps) el.classList.add(Math.abs(i) >= 5 ? 'on-red' : 'on-yellow');
    }

    const absCm = Math.round(Math.abs(crossTrackM) * 100);
    const valStr = absCm < 100 ? `${absCm} cm` : `${Math.abs(crossTrackM).toFixed(2)} m`;

    if (txtEl) {
        txtEl.className = 'jd-center-readout';
        if (Math.abs(steerSteps) <= 1) {
            txtEl.textContent = `🎯 TIESIAI • ${valStr}`;
            if (leftEl) { leftEl.style.color = "#334139"; leftEl.style.background = "transparent"; }
            if (rightEl) { rightEl.style.color = "#334139"; rightEl.style.background = "transparent"; }
        } else if (steerSteps < 0) {
            txtEl.classList.add(Math.abs(steerSteps) >= 5 ? 'is-danger' : 'is-warn');
            txtEl.textContent = `⬅️ KAIRĖN ${valStr}`;
            if (leftEl) { leftEl.style.color = "#0F172A"; leftEl.style.background = "#FACC15"; }
            if (rightEl) { rightEl.style.color = "#334139"; rightEl.style.background = "transparent"; }
        } else {
            txtEl.classList.add(Math.abs(steerSteps) >= 5 ? 'is-danger' : 'is-warn');
            txtEl.textContent = `${valStr} DEŠINĖN ➡️`;
            if (leftEl) { leftEl.style.color = "#334139"; leftEl.style.background = "transparent"; }
            if (rightEl) { rightEl.style.color = "#0F172A"; rightEl.style.background = "#FACC15"; }
        }
    }
}

function startDemoDrive() {
    stopGpsAndDemoOnly();
    navState.isDemoRunning = true;
    navState.isDemoPaused = false;
    navState.prevX = null;
    navState.prevY = null;
    navState.currentPassIdx = -1;
    clearCoverageData();
    if (navState.prepaintHeadland) prepaintHeadlandRingForDemo();

    updateDemoPauseBtnUi();

    const btnLbl = document.getElementById('lbl-nav-gps-btn');
    const badge = document.getElementById('nav-hud-gps-badge');
    if (btnLbl) btnLbl.textContent = "Tikras GPS";
    if (badge) { badge.textContent = "▶️ Demo važiavimas"; badge.style.color = '#94A3B8'; }

    const steps = [];
    const cosLat = fieldOrigin.cosLat;

    if (navState.demoIncludeHeadland && !navState.prepaintHeadland && headlandRingsLatLng.length > 0) {
        headlandRingsLatLng.forEach(ring => {
            for (let i = 0; i < ring.length - 1; i++) {
                const a = ring[i], b = ring[i + 1];
                const lenM = Math.hypot((b[1] - a[1]) * 111320 * cosLat, (b[0] - a[0]) * 111320);
                if (lenM > 0.4) steps.push({ type: 'headland', ptA: a, ptB: b, lenM, newGroup: i === 0 });
            }
        });
    }

    navState.segments.forEach((seg, idx) => {
        steps.push({ type: 'pass', passIdx: idx, newGroup: true });
    });

    if (steps.length === 0) return;

    demoState = { steps, stepIdx: 0, distOnStep: 0 };

    if (navState.prepaintHeadland && navState.demoStartBeforeEndM > 0 && navState.segments.length > 0) {
        const mid = Math.floor(navState.segments.length * 0.45);
        let chosenStepIdx = steps.findIndex((st, idx) => idx >= mid && st.type === 'pass' && navState.segments[st.passIdx].ptB[0] > navState.segments[st.passIdx].ptA[0]);
        if (chosenStepIdx < 0) chosenStepIdx = steps.findIndex(st => st.type === 'pass' && navState.segments[st.passIdx].ptB[0] > navState.segments[st.passIdx].ptA[0]);
        if (chosenStepIdx >= 0) {
            const seg = navState.segments[steps[chosenStepIdx].passIdx];
            const lenM = Math.hypot((seg.ptB[1] - seg.ptA[1]) * 111320 * cosLat, (seg.ptB[0] - seg.ptA[0]) * 111320);
            demoState.stepIdx = chosenStepIdx;
            demoState.distOnStep = Math.max(0, lenM - navState.demoStartBeforeEndM);
        }
    }

    const speedMetersPerTick = 0.85;

    navDemoTimer = setInterval(() => {
        if (navState.isDemoPaused) return;
        const st = demoState.steps[demoState.stepIdx];
        if (!st) return;

        let ptA, ptB, lenM;
        if (st.type === 'headland') {
            ptA = st.ptA; ptB = st.ptB; lenM = st.lenM;
        } else {
            const seg = navState.segments[st.passIdx];
            if (!seg) {
                demoState.distOnStep = 0;
                demoState.stepIdx = (demoState.stepIdx + 1) % demoState.steps.length;
                return;
            }
            ptA = seg.ptA; ptB = seg.ptB;
            lenM = Math.max(1, Math.hypot((ptB[1] - ptA[1]) * 111320 * cosLat, (ptB[0] - ptA[0]) * 111320));
        }

        demoState.distOnStep += speedMetersPerTick;
        if (demoState.distOnStep > lenM) {
            demoState.distOnStep = 0;
            demoState.stepIdx = (demoState.stepIdx + 1) % demoState.steps.length;
            const nextSt = demoState.steps[demoState.stepIdx];
            if (demoState.stepIdx === 0) {
                clearCoverageData();
                if (navState.prepaintHeadland) prepaintHeadlandRingForDemo();
                navState.prevX = null; navState.prevY = null;
            } else if (nextSt.newGroup) {
                navState.lastPaintPt = null; navState.lastPaintXY = null;
                navState.prevX = null; navState.prevY = null;
            }
            return;
        }

        const t = Math.min(1, demoState.distOnStep / lenM);
        const lat = ptA[0] + (ptB[0] - ptA[0]) * t;
        const lng = ptA[1] + (ptB[1] - ptA[1]) * t;
        const wobbleDeg = st.type === 'headland'
            ? 0
            : Math.sin(t * Math.PI * 4) * (navState.mode === 'rtk' ? 0.0000004 : 0.000004);

        processTractorPosition(lat + wobbleDeg, lng, 9.6, st.type === 'headland' ? 'headland' : st.passIdx);
    }, 55);
}

// 🎮 RANKINIO VAIRAVIMO REŽIMAS (W/A/S/D, rodyklės, pelė, pirštas telefone)
function updateManualDriveBtnUi() {
    const btn = document.getElementById('btn-nav-manual-drive');
    const pad = document.getElementById('nav-manual-drive-pad');
    if (btn) {
        btn.textContent = manualDrive.active ? '🤖 Auto-Demo' : '🎮 Vairuoti pačiam';
        btn.style.background = manualDrive.active ? '#0284C7' : '#1E293B';
        btn.style.color = '#FFFFFF';
    }
    if (pad) pad.classList.toggle('is-active', manualDrive.active);
}

function stopManualDrive() {
    manualDrive.active = false;
    manualDrive.speedMs = 0;
    manualDrive.keys = { up: false, down: false, left: false, right: false };
    if (manualDrive.timer) { clearInterval(manualDrive.timer); manualDrive.timer = null; }
    updateManualDriveBtnUi();
}

function startManualDriveMode() {
    stopGpsAndDemoOnly();
    navState.isDemoRunning = false;
    navState.isDemoPaused = false;
    manualDrive.active = true;
    manualDrive.speedMs = 0;
    updateDemoPauseBtnUi();
    updateManualDriveBtnUi();

    const badge = document.getElementById('nav-hud-gps-badge');
    if (badge) {
        badge.textContent = '🎮 Rankinis vairavimas (W/A/S/D arba rodyklės)';
        badge.style.color = '#38BDF8';
    }

    const dt = 0.045;
    manualDrive.timer = setInterval(() => {
        if (!manualDrive.active) return;

        let targetSpeed = 0;
        if (manualDrive.keys.up) targetSpeed = 3.8;
        else if (manualDrive.keys.down) targetSpeed = -1.9;

        manualDrive.speedMs += (targetSpeed - manualDrive.speedMs) * 0.28;
        if (Math.abs(manualDrive.speedMs) < 0.03 && targetSpeed === 0) manualDrive.speedMs = 0;

        const turnRateDeg = Math.abs(manualDrive.speedMs) > 0.2 ? 38 : 24;
        const steerSign = manualDrive.speedMs < -0.15 ? -1 : 1;
        if (manualDrive.keys.left) {
            navState.targetHeadingDeg = (navState.targetHeadingDeg - turnRateDeg * dt * steerSign + 360) % 360;
        }
        if (manualDrive.keys.right) {
            navState.targetHeadingDeg = (navState.targetHeadingDeg + turnRateDeg * dt * steerSign + 360) % 360;
        }

        const hdgRad = (navState.targetHeadingDeg * Math.PI) / 180;
        const stepM = manualDrive.speedMs * dt;
        const nextX = navState.tractorX + Math.sin(hdgRad) * stepM;
        const nextY = navState.tractorY + Math.cos(hdgRad) * stepM;
        const [nextLat, nextLng] = localXYToLatLng(nextX, nextY);

        // Važiuojant atbulai purkštuvas nustoja purkšti
        const savedPaintState = navState.isPainting;
        if (manualDrive.speedMs < -0.1) navState.isPainting = false;
        processTractorPosition(nextLat, nextLng, Math.abs(manualDrive.speedMs) * 3.6, null, navState.targetHeadingDeg);
        navState.isPainting = savedPaintState;
    }, 45);
}

function bindManualDriveControls() {
    if (manualDrive.keyListenersBound) return;
    manualDrive.keyListenersBound = true;

    const mapKey = (e) => {
        const k = e.key.toLowerCase();
        if (k === 'arrowup' || k === 'w') return 'up';
        if (k === 'arrowdown' || k === 's') return 'down';
        if (k === 'arrowleft' || k === 'a') return 'left';
        if (k === 'arrowright' || k === 'd') return 'right';
        return null;
    };

    window.addEventListener('keydown', (e) => {
        const modal = document.getElementById('tractor-cabin-nav-modal');
        if (!modal || modal.style.display === 'none') return;
        if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;

        const dir = mapKey(e);
        if (!dir) return;
        e.preventDefault();
        if (!manualDrive.active) startManualDriveMode();
        manualDrive.keys[dir] = true;
    });

    window.addEventListener('keyup', (e) => {
        const dir = mapKey(e);
        if (dir) manualDrive.keys[dir] = false;
    });

    document.querySelectorAll('.jd-pad-btn').forEach(btn => {
        const dir = btn.getAttribute('data-drive-key');
        const setDown = (ev) => {
            ev.preventDefault();
            if (!manualDrive.active) startManualDriveMode();
            manualDrive.keys[dir] = true;
            btn.classList.add('is-pressed');
        };
        const setUp = (ev) => {
            ev.preventDefault();
            manualDrive.keys[dir] = false;
            btn.classList.remove('is-pressed');
        };
        btn.addEventListener('pointerdown', setDown);
        btn.addEventListener('pointerup', setUp);
        btn.addEventListener('pointerleave', setUp);
        btn.addEventListener('pointercancel', setUp);
    });
}

window.onJurgisNativeGps = (lat, lng, acc, spdKmh, headingDeg, fixLabel) => {
    if (!isNativeRtkActive) return;
    const numLat = Number(lat), numLng = Number(lng);
    if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return;

    lastNativeGpsMs = Date.now();
    const numAcc = Number(acc || 1.5);
    const numSpd = Number(spdKmh || 0);
    const numHead = (headingDeg !== null && headingDeg !== undefined) ? Number(headingDeg) : null;

    navState.gpsAccuracyM = numAcc;
    if (numAcc <= 0.15 && navState.mode !== 'rtk') {
        navState.mode = 'rtk';
        updateModeButtonsUi();
    }

    const badge = document.getElementById('nav-hud-gps-badge');
    if (badge) {
        if (numAcc <= 0.05) {
            badge.textContent = `🟢 USB RTK FIX • ±${Math.max(1, Math.round(numAcc * 100))} cm (10 Hz)`;
            badge.style.color = '#4ADE80';
        } else if (numAcc <= 0.5) {
            badge.textContent = `🟡 USB RTK FLOAT • ±${Math.round(numAcc * 100)} cm`;
            badge.style.color = '#FBBF24';
        } else {
            badge.textContent = `🔌 USB GPS (${fixLabel || '3D'}) • ±${numAcc.toFixed(1)} m`;
            badge.style.color = '#38BDF8';
        }
    }

    processTractorPosition(numLat, numLng, numSpd, null, numHead);
};

function startRealPhoneGps() {
    stopGpsAndDemoOnly();
    const hasNativeBridge = !!(window.JurgisAndroidBridge && typeof window.JurgisAndroidBridge.startRtkUsb === 'function');
    if (!navigator.geolocation && !hasNativeBridge) {
        showBottomToast("Jūsų įrenginys nepalaiko GPS!", "error");
        return;
    }

    navState.isDemoRunning = false;
    navState.isDemoPaused = false;
    isNativeRtkActive = true;
    lastNativeGpsMs = 0;
    navState.prevX = null;
    navState.prevY = null;
    navState.currentPassIdx = -1;
    clearCoverageData();

    updateDemoPauseBtnUi();

    const btnLbl = document.getElementById('lbl-nav-gps-btn');
    const badge = document.getElementById('nav-hud-gps-badge');
    if (btnLbl) btnLbl.textContent = "▶️ Demo";
    if (badge) {
        badge.textContent = hasNativeBridge ? "🔌 Laukiama USB RTK / GPS..." : "📡 Laukiama GPS...";
        badge.style.color = '#38BDF8';
    }

    if (hasNativeBridge) {
        try { window.JurgisAndroidBridge.startRtkUsb(); } catch (e) {}
    }

    if (navigator.geolocation) {
        navWatchId = navigator.geolocation.watchPosition(
            (pos) => {
                if (Date.now() - lastNativeGpsMs < 2000) return;

                const acc = Number(pos.coords.accuracy || 2.0);
                const spdKmh = pos.coords.speed ? pos.coords.speed * 3.6 : 0;
                const heading = pos.coords.heading;

                navState.gpsAccuracyM = acc;
                if (acc <= 0.15 && navState.mode !== 'rtk') {
                    navState.mode = 'rtk';
                    updateModeButtonsUi();
                }

                if (badge) {
                    if (acc <= 0.05) {
                        badge.textContent = `🟢 RTK FIX • ±${Math.max(1, Math.round(acc * 100))} cm (10 Hz)`;
                        badge.style.color = '#4ADE80';
                    } else if (acc <= 0.5) {
                        badge.textContent = `🟡 RTK FLOAT • ±${Math.round(acc * 100)} cm`;
                        badge.style.color = '#FBBF24';
                    } else {
                        badge.textContent = `📡 Gyvas GPS • ±${acc.toFixed(1)} m`;
                        badge.style.color = '#38BDF8';
                    }
                }

                processTractorPosition(pos.coords.latitude, pos.coords.longitude, spdKmh, null, heading);
            },
            () => {
                if (!hasNativeBridge) showBottomToast("Nepavyko gauti GPS signalo. Patikrinkite leidimus.", "warning");
            },
            { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
        );
    }
}

function stopGpsAndDemoOnly() {
    isNativeRtkActive = false;
    stopManualDrive();
    if (navDemoTimer) { clearInterval(navDemoTimer); navDemoTimer = null; }
    if (navWatchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(navWatchId);
        navWatchId = null;
    }
}

function stopAllLoopsIncludingRender() {
    stopGpsAndDemoOnly();
    if (animFrameId) { cancelAnimationFrame(animFrameId); animFrameId = null; }
}