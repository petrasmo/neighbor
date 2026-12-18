// js/ukis/traktoriai/tractorCabinNavigator.js
import { showBottomToast } from '../../core/ui.js';
import {
    latLngToLocalXY,
    localXYToLatLng,
    buildFieldAbSegments,
    simplifyPointsDP,
    calcLongestEdgeDeg,
    calcSignedCrossTrack
} from './cabin/cabinGeometry.js';
import {
    getAudioCtx,
    playCabinTone,
    requestScreenWakeLock,
    releaseScreenWakeLock,
    updateLightbarHud
} from './cabin/cabinLightbarAndAudio.js';
import {
    getDefaultSectionCount,
    clearCoverageData,
    initSectionsState,
    evaluateVirtualSections,
    paintGroundSwathBySections,
    prepaintHeadlandRingForDemo,
    updateSectionAutoBtnUi
} from './cabin/cabinSections.js';
import {
    resize3DCanvas,
    render3DJohnDeereFrame,
    initCabin2DMap,
    redraw2DLines,
    redraw2DQuickAbOverlay
} from './cabin/cabinRenderer3D.js';
import { ensureNavigatorDomStructure } from './cabin/cabinDomTemplate.js';
import {
    renderPublicDemoToolbarUi,
    stopManualDrive,
    stopDemoDrive,
    startDemoDrive,
    startManualDriveMode,
    bindManualDriveControls
} from './cabin/cabinDemoController.js';

let navWatchId = null;
let isNativeRtkActive = false;
let lastNativeGpsMs = 0;
let latestNativeRtkFix = null;
let teltonikaListenerRef = null;
let animFrameId = null;
let originalOpenedField = null;

const cabinCtx = {
    state: {
        launchMode: 'demo',         // 'real' | 'demo'
        gpsSource: 'rtk',           // 'rtk' | 'teltonika' | 'phone'
        gpsSourceLabel: 'RTK',
        tractorName: '',
        lightbarProfile: 'smooth',  // 'smooth' (±8 cm) | 'precise' (±4 cm)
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
        boomOffsetM: 2.5,           // + už antenos (m), - prieš anteną (kombainui)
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
        smoothedCrossTrackM: 0,
        lastLightbarUiMs: 0,
        lastLightbarDir: 0,
        lastLightbarHeadland: false,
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
    },
    geo: {
        fieldOrigin: { lat: 55.2885, lng: 23.9745, cosLat: 0.569 },
        fieldPolyLocalM: [],
        headlandRingsLocalM: [],
        headlandRingsLatLng: [],
        abSegmentsLocalM: []
    },
    coverage: {
        paintedSwathsLocalM: [],
        coverageGrid: new Map(),
        swathStepCounter: 0,
        lastEmittedSectionsKey: ''
    },
    map2d: {
        navMap: null,
        navTractorMarker: null,
        navCoverageLayer: null,
        navLinesLayer: null,
        navBoundaryRecLayer: null,
        navQuickAbLayer: null,
        navFieldBounds: null
    },
    boundaryRec: {
        active: false,
        edgeMode: 'center',
        ptsLatLng: [],
        ptsLocalM: [],
        totalDistM: 0,
        lastRawXY: null
    },
    quickAb: {
        pointA: null
    },
    manualDrive: {
        active: false,
        keys: { up: false, down: false, left: false, right: false },
        timer: null,
        speedMs: 0,
        keyListenersBound: false
    },
    demo: {
        timer: null,
        steps: [],
        stepIdx: 0,
        distOnStep: 0
    }
};

export function getLatestNativeRtkFix() {
    return latestNativeRtkFix;
}

function getDemoHooks() {
    return {
        stopAllStreams: stopGpsAndDemoOnly,
        processTractorPosition,
        updatePrimaryDockButtonUi
    };
}

function rebuildGeometryIntoCtx(field, widthM, angleDeg, shiftOffsetM, headlandRings, tramlineEveryN) {
    const built = buildFieldAbSegments(field, widthM, angleDeg, shiftOffsetM, headlandRings, tramlineEveryN);
    cabinCtx.geo.fieldOrigin = built.fieldOrigin;
    cabinCtx.geo.fieldPolyLocalM = built.fieldPolyLocalM;
    cabinCtx.geo.headlandRingsLocalM = built.headlandRingsLocalM;
    cabinCtx.geo.headlandRingsLatLng = built.headlandRingsLatLng;
    cabinCtx.geo.abSegmentsLocalM = built.abSegmentsLocalM;
    cabinCtx.state.segments = built.segments;
}

export function openTractorCabinNavigator(config) {
    stopAllLoopsIncludingRender();
    const field = config.field;
    if (!field || !Array.isArray(field.polygonCoordinates) || field.polygonCoordinates.length < 3) {
        showBottomToast("Pirmiausia pasirinkite lauką su ribomis!", "warning");
        return;
    }

    const launchMode = config.launchMode === 'real' ? 'real' : 'demo';

    originalOpenedField = field;
    resetBoundaryRecordingState();
    cabinCtx.quickAb.pointA = null;
    cabinCtx.map2d.navQuickAbLayer?.clearLayers();

    const widthM = Math.max(1.5, Number(config.widthM || 6.0));
    const parsedBoomOffset = (config.boomOffsetM !== undefined && config.boomOffsetM !== null)
        ? Number(config.boomOffsetM)
        : NaN;
    const smartDefaultOffset = config.category === 'Kūlimas'
        ? -2.8
        : (widthM >= 20 ? 5.5 : (config.category === 'Sėja' ? 4.5 : 2.5));
    const boomOffsetM = Number.isFinite(parsedBoomOffset) ? parsedBoomOffset : smartDefaultOffset;

    const angleDeg = Number(config.angleDeg ?? 90);
    const headlandRings = Number(config.headlandRings ?? 1);
    const shiftOffsetM = Number(config.shiftM ?? 0);
    const tramlineEveryN = Number(config.tramlineEveryN || 0);
    const initialSectionCount = Number(config.sectionCount || getDefaultSectionCount(widthM));

    rebuildGeometryIntoCtx(field, widthM, angleDeg, shiftOffsetM, headlandRings, tramlineEveryN);
    clearCoverageData(cabinCtx);

    let startX = cabinCtx.geo.headlandRingsLocalM[0]?.[0]?.x ?? cabinCtx.geo.abSegmentsLocalM[0]?.ax ?? cabinCtx.geo.fieldPolyLocalM[0]?.x ?? 0;
    let startY = cabinCtx.geo.headlandRingsLocalM[0]?.[0]?.y ?? cabinCtx.geo.abSegmentsLocalM[0]?.ay ?? cabinCtx.geo.fieldPolyLocalM[0]?.y ?? 0;

    if (launchMode === 'real' && config.initialPosition && Number.isFinite(config.initialPosition.lat) && Number.isFinite(config.initialPosition.lng)) {
        const initXY = latLngToLocalXY(config.initialPosition.lat, config.initialPosition.lng, cabinCtx.geo.fieldOrigin);
        startX = initXY.x;
        startY = initXY.y;
    }

    const initGpsSource = config.gpsSource || 'rtk';
    const initAccuracyMode = (launchMode === 'real' && initGpsSource !== 'rtk') ? 'phone' : 'rtk';

    Object.assign(cabinCtx.state, {
        launchMode,
        gpsSource: initGpsSource,
        gpsSourceLabel: config.gpsSourceLabel || (launchMode === 'real' ? 'RTK / GPS' : 'Demo'),
        tractorName: config.tractorName || '',
        lightbarProfile: 'smooth',
        viewMode: '3d',
        mode: initAccuracyMode,
        followTractor: true,
        isPainting: true,
        isDemoRunning: false,
        isDemoPaused: false,
        field,
        widthM,
        boomOffsetM,
        angleDeg,
        headlandRings,
        shiftOffsetM,
        tramlineEveryN,
        category: config.category || 'Lauko darbas',
        title: config.title || `${config.category || 'Darbas'} • ${field.name}`,
        currentPassIdx: -1,
        coveredAreaHa: 0,
        savedOverlapHa: 0,
        speedKmh: 0,
        headingDeg: angleDeg,
        targetHeadingDeg: angleDeg,
        crossTrackM: 0,
        smoothedCrossTrackM: 0,
        lastLightbarUiMs: 0,
        lastLightbarDir: 0,
        lastLightbarHeadland: false,
        gpsAccuracyM: config.initialPosition?.acc ?? 0.02,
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
        isPublicDemo: launchMode === 'demo' && !!config.isPublicDemo,
        activePresetId: config.activePresetId || 'sprayer24',
        demoPresets: Array.isArray(config.demoPresets) ? config.demoPresets : [],
        prepaintHeadland: launchMode === 'demo' && !!config.prepaintHeadland,
        demoStartBeforeEndM: Number(config.demoStartBeforeEndM || 0),
        onSelectDemoPreset: typeof config.onSelectDemoPreset === 'function' ? config.onSelectDemoPreset : null,
        onOpenHardwareCta: typeof config.onOpenHardwareCta === 'function' ? config.onOpenHardwareCta : null
    });

    const freshlyCreated = ensureNavigatorDomStructure();
    if (freshlyCreated) bindNavigatorDomEvents();

    initSectionsState(cabinCtx, initialSectionCount);

    const modal = document.getElementById('tractor-cabin-nav-modal');
    if (modal) modal.style.display = 'flex';
    // Paslepiame Android viršutinę juostą, kad nebūtų dvigubos antraštės
    try { window.JurgisAndroidBridge?.setCabinFullscreen?.(true); } catch (e) {}

    document.getElementById('nav-extra-controls-bar')?.classList.remove('is-open');
    document.getElementById('btn-nav-restore-field')?.classList.add('hidden');

    requestScreenWakeLock();
    getAudioCtx(cabinCtx.state.soundEnabled);

    applyLaunchModeUi();
    updateNavigatorHeaderUi();
    updateBoundaryRecBarUi();
    updatePrimaryDockButtonUi();
    renderPublicDemoToolbarUi(cabinCtx);
    applyViewModeUi();

    setTimeout(() => {
        initCabin2DMap(cabinCtx, () => {
            if (cabinCtx.state.followTractor) {
                cabinCtx.state.followTractor = false;
                updateCameraButtonUi();
            }
        });
        resize3DCanvas();
        if (cabinCtx.state.launchMode === 'real') {
            startRealCabinGps(config.initialPosition || null);
        } else {
            startDemoDrive(cabinCtx, getDemoHooks());
        }
        start3DRenderLoop();
    }, 80);
}

function bindNavigatorDomEvents() {
    window.addEventListener('resize', resize3DCanvas);

    document.getElementById('btn-close-cabin-nav')?.addEventListener('click', () => {
        stopAllLoopsIncludingRender();
        releaseScreenWakeLock();
        const modal = document.getElementById('tractor-cabin-nav-modal');
        if (modal) modal.style.display = 'none';
        try { window.JurgisAndroidBridge?.setCabinFullscreen?.(false); } catch (e) {}
    });

    // Paspaudus ant GPS/RTK eilutės viršuje – atidaro Android RTK / Bluetooth / LitPOS / Giroskopo langą
    document.getElementById('nav-hud-gps-badge')?.addEventListener('click', () => {
        if (cabinCtx.state.launchMode === 'real' && window.JurgisAndroidBridge?.openRtkSheet) {
            try { window.JurgisAndroidBridge.openRtkSheet(); } catch (e) {}
        }
    });

    document.getElementById('btn-nav-mobile-settings')?.addEventListener('click', () => {
        const bar = document.getElementById('nav-extra-controls-bar');
        const willOpen = !bar?.classList.contains('is-open');
        bar?.classList.toggle('is-open');
        if (willOpen && cabinCtx.state.launchMode === 'demo' && cabinCtx.state.isDemoRunning && !cabinCtx.state.isDemoPaused) {
            cabinCtx.state.isDemoPaused = true;
            updatePrimaryDockButtonUi();
        }
    });

    document.getElementById('btn-toggle-shift-mobile')?.addEventListener('click', () => {
        document.getElementById('nav-shift-panel-body')?.classList.toggle('is-open');
    });

    document.getElementById('btn-nav-sec-minus')?.addEventListener('click', () => initSectionsState(cabinCtx, cabinCtx.state.sectionCount - 1));
    document.getElementById('btn-nav-sec-plus')?.addEventListener('click', () => initSectionsState(cabinCtx, cabinCtx.state.sectionCount + 1));

    // 📏 Tik DEMO režime: gyvas padargo atstumo nuo antenos reguliavimas
    document.getElementById('btn-nav-offset-minus')?.addEventListener('click', () => {
        if (cabinCtx.state.launchMode !== 'demo') return;
        cabinCtx.state.boomOffsetM = Math.max(-5.0, +(cabinCtx.state.boomOffsetM - 0.5).toFixed(1));
        updateBoomOffsetLabelUi();
        evaluateVirtualSections(cabinCtx, cabinCtx.state.tractorX, cabinCtx.state.tractorY, cabinCtx.state.headingDeg);
    });
    document.getElementById('btn-nav-offset-plus')?.addEventListener('click', () => {
        if (cabinCtx.state.launchMode !== 'demo') return;
        cabinCtx.state.boomOffsetM = Math.min(12.0, +(cabinCtx.state.boomOffsetM + 0.5).toFixed(1));
        updateBoomOffsetLabelUi();
        evaluateVirtualSections(cabinCtx, cabinCtx.state.tractorX, cabinCtx.state.tractorY, cabinCtx.state.headingDeg);
    });

    document.getElementById('btn-nav-sec-auto')?.addEventListener('click', () => {
        cabinCtx.state.sectionAutoControl = !cabinCtx.state.sectionAutoControl;
        updateSectionAutoBtnUi(cabinCtx);
        evaluateVirtualSections(cabinCtx, cabinCtx.state.tractorX, cabinCtx.state.tractorY, cabinCtx.state.headingDeg);
        showBottomToast(cabinCtx.state.sectionAutoControl ? "🟢 Automatinės sekcijos ĮJUNGTOS" : "✋ Sekcijos rankiniame režime");
    });

    document.getElementById('btn-nav-lb-smooth')?.addEventListener('click', () => {
        cabinCtx.state.lightbarProfile = 'smooth';
        updateLightbarProfileButtonsUi();
        updateLightbarHud(cabinCtx, cabinCtx.state.smoothedCrossTrackM, cabinCtx.state.lastLightbarHeadland, true);
        showBottomToast("🟢 Ramus švieslentės režimas (±8 cm centras, sklandžios padalos)");
    });
    document.getElementById('btn-nav-lb-precise')?.addEventListener('click', () => {
        cabinCtx.state.lightbarProfile = 'precise';
        updateLightbarProfileButtonsUi();
        updateLightbarHud(cabinCtx, cabinCtx.state.smoothedCrossTrackM, cabinCtx.state.lastLightbarHeadland, true);
        showBottomToast("🎯 Tikslus RTK švieslentės režimas (±4 cm centras)");
    });

    document.getElementById('btn-nav-demo-hardware-cta')?.addEventListener('click', () => {
        if (typeof cabinCtx.state.onOpenHardwareCta === 'function') cabinCtx.state.onOpenHardwareCta();
    });

    document.getElementById('btn-nav-demo-quick-ab')?.addEventListener('click', handleQuickAbClick);

    document.getElementById('btn-nav-manual-drive')?.addEventListener('click', () => {
        if (cabinCtx.state.launchMode !== 'demo') return;
        if (cabinCtx.manualDrive.active) startDemoDrive(cabinCtx, getDemoHooks());
        else startManualDriveMode(cabinCtx, getDemoHooks());
    });

    bindManualDriveControls(cabinCtx, getDemoHooks());

    document.getElementById('btn-nav-view-3d')?.addEventListener('click', () => { cabinCtx.state.viewMode = '3d'; applyViewModeUi(); });
    document.getElementById('btn-nav-view-2d')?.addEventListener('click', () => { cabinCtx.state.viewMode = '2d'; applyViewModeUi(); });

    document.getElementById('btn-nav-demo-headland')?.addEventListener('click', (e) => {
        if (cabinCtx.state.launchMode !== 'demo') return;
        cabinCtx.state.demoIncludeHeadland = !cabinCtx.state.demoIncludeHeadland;
        e.currentTarget.textContent = cabinCtx.state.demoIncludeHeadland ? "🔄 Galulaukė: ON" : "🔄 Galulaukė: OFF";
        if (cabinCtx.state.isDemoRunning) startDemoDrive(cabinCtx, getDemoHooks());
    });

    document.getElementById('btn-nav-start-boundary-rec')?.addEventListener('click', () => {
        if (cabinCtx.state.launchMode !== 'real') return;
        resetBoundaryRecordingState();
        cabinCtx.boundaryRec.active = true;
        document.getElementById('nav-extra-controls-bar')?.classList.remove('is-open');
        updateBoundaryRecBarUi();
        showBottomToast("📍 Įrašoma lauko riba! Pasirinkite kraštą ir apvažiuokite lauką.", "info");
    });

    document.querySelectorAll('.btn-rec-edge').forEach(btn => {
        btn.addEventListener('click', () => {
            cabinCtx.boundaryRec.edgeMode = btn.getAttribute('data-rec-edge') || 'center';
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

    // 1-asis apatinės juostos mygtukas: REAL = 🅰️ Taškas A / B, DEMO = ⏸️ Pauzė / ▶️ Tęsti
    document.getElementById('btn-nav-primary-action')?.addEventListener('click', () => {
        if (cabinCtx.state.launchMode === 'real') {
            handleQuickAbClick();
        } else {
            if (cabinCtx.manualDrive.active) {
                startDemoDrive(cabinCtx, getDemoHooks());
            } else if (cabinCtx.state.isDemoRunning) {
                cabinCtx.state.isDemoPaused = !cabinCtx.state.isDemoPaused;
                updatePrimaryDockButtonUi();
            } else {
                startDemoDrive(cabinCtx, getDemoHooks());
            }
        }
    });

    document.getElementById('btn-nav-restore-field')?.addEventListener('click', () => {
        if (!originalOpenedField) return;
        const s = cabinCtx.state;
        const wasDemoRunning = s.isDemoRunning;
        resetBoundaryRecordingState();
        cabinCtx.quickAb.pointA = null;
        cabinCtx.map2d.navQuickAbLayer?.clearLayers();
        s.field = originalOpenedField;
        s.shiftOffsetM = 0;
        s.angleDeg = calcLongestEdgeDeg(originalOpenedField.polygonCoordinates);
        s.title = `${s.category} • ${originalOpenedField.name}`;
        rebuildGeometryIntoCtx(s.field, s.widthM, s.angleDeg, 0, s.headlandRings, s.tramlineEveryN);
        clearCoverageData(cabinCtx);
        redraw2DLines(cabinCtx);
        updateNavigatorHeaderUi();
        updatePrimaryDockButtonUi();
        document.getElementById('btn-nav-restore-field')?.classList.add('hidden');
        document.getElementById('nav-extra-controls-bar')?.classList.remove('is-open');
        if (wasDemoRunning) startDemoDrive(cabinCtx, getDemoHooks());
        showBottomToast(`↩️ Grąžintas pradinis laukas „${originalOpenedField.name}“`);
    });

    document.getElementById('btn-nav-toggle-sound')?.addEventListener('click', (e) => {
        cabinCtx.state.soundEnabled = !cabinCtx.state.soundEnabled;
        e.currentTarget.textContent = cabinCtx.state.soundEnabled ? "🔊" : "🔇";
        if (cabinCtx.state.soundEnabled) playCabinTone('pass', true);
    });

    document.getElementById('btn-nav-mode-phone')?.addEventListener('click', () => {
        cabinCtx.state.mode = 'phone';
        updateModeButtonsUi();
        showBottomToast("📡 4G / Standartinio GPS skalė (±20 cm centras)");
    });

    document.getElementById('btn-nav-mode-rtk')?.addEventListener('click', () => {
        cabinCtx.state.mode = 'rtk';
        updateModeButtonsUi();
        showBottomToast("🛰️ RTK Pro skalė (±2 cm imtuvas • 10 Hz)");
    });

    document.getElementById('btn-shift-left')?.addEventListener('click', () => shiftTrackLines(-0.05));
    document.getElementById('btn-shift-right')?.addEventListener('click', () => shiftTrackLines(0.05));
    document.getElementById('btn-shift-zero')?.addEventListener('click', () => {
        shiftTrackLines(-cabinCtx.state.crossTrackM);
        showBottomToast("🎯 AB linija pricentruota po traktoriumi (0 cm)!");
    });

    document.getElementById('btn-3d-zoom-in')?.addEventListener('click', () => {
        cabinCtx.state.zoom3d = Math.min(1.8, +(cabinCtx.state.zoom3d + 0.15).toFixed(2));
    });
    document.getElementById('btn-3d-zoom-out')?.addEventListener('click', () => {
        cabinCtx.state.zoom3d = Math.max(0.45, +(cabinCtx.state.zoom3d - 0.15).toFixed(2));
    });

    document.getElementById('btn-nav-toggle-paint')?.addEventListener('click', () => {
        cabinCtx.state.isPainting = !cabinCtx.state.isPainting;
        cabinCtx.state.lastPaintPt = null;
        cabinCtx.state.lastPaintXY = null;
        updatePaintButtonUi();
        evaluateVirtualSections(cabinCtx, cabinCtx.state.tractorX, cabinCtx.state.tractorY, cabinCtx.state.headingDeg);
    });

    document.getElementById('btn-nav-clear-paint')?.addEventListener('click', () => {
        clearCoverageData(cabinCtx);
        if (cabinCtx.state.launchMode === 'demo' && cabinCtx.state.prepaintHeadland) {
            prepaintHeadlandRingForDemo(cabinCtx);
        }
        evaluateVirtualSections(cabinCtx, cabinCtx.state.tractorX, cabinCtx.state.tractorY, cabinCtx.state.headingDeg);
        showBottomToast("🧹 Nudirbto ploto žymėjimas išvalytas");
    });

    document.getElementById('btn-nav-center-tractor')?.addEventListener('click', () => {
        if (cabinCtx.state.viewMode === '3d') {
            cabinCtx.state.viewMode = '2d';
            cabinCtx.state.followTractor = false;
            applyViewModeUi();
            if (cabinCtx.map2d.navMap && cabinCtx.map2d.navFieldBounds) {
                cabinCtx.map2d.navMap.fitBounds(cabinCtx.map2d.navFieldBounds, { padding: [30, 30], maxZoom: 18 });
            }
            return;
        }
        cabinCtx.state.followTractor = !cabinCtx.state.followTractor;
        updateCameraButtonUi();
        if (!cabinCtx.map2d.navMap) return;
        if (cabinCtx.state.followTractor && cabinCtx.map2d.navTractorMarker) {
            cabinCtx.map2d.navMap.setView(cabinCtx.map2d.navTractorMarker.getLatLng(), 19, { animate: true });
        } else if (cabinCtx.map2d.navFieldBounds) {
            cabinCtx.map2d.navMap.fitBounds(cabinCtx.map2d.navFieldBounds, { padding: [30, 30], maxZoom: 18, animate: true });
        }
    });
}

function resetBoundaryRecordingState() {
    cabinCtx.boundaryRec = { active: false, edgeMode: 'center', ptsLatLng: [], ptsLocalM: [], totalDistM: 0, lastRawXY: null };
    cabinCtx.map2d.navBoundaryRecLayer?.clearLayers();
}

function applyLaunchModeUi() {
    const isReal = cabinCtx.state.launchMode === 'real';

    const pill = document.getElementById('nav-mode-pill');
    if (pill) {
        pill.className = `jd-mode-pill ${isReal ? 'is-real' : 'is-demo'}`;
        pill.textContent = isReal ? '📡 REALUS' : '🎮 DEMO';
    }

    const gpsBadge = document.getElementById('nav-hud-gps-badge');
    if (gpsBadge) {
        gpsBadge.style.display = isReal ? 'block' : 'none';
        gpsBadge.style.cursor = (isReal && window.JurgisAndroidBridge?.openRtkSheet) ? 'pointer' : 'default';
    }

    document.querySelectorAll('#nav-extra-controls-bar [data-only-mode]').forEach(el => {
        const target = el.getAttribute('data-only-mode');
        el.style.display = (target === cabinCtx.state.launchMode) ? 'inline-flex' : 'none';
    });

    const demoBar = document.getElementById('nav-public-demo-bar');
    if (demoBar) demoBar.style.display = isReal ? 'none' : 'flex';

    const pad = document.getElementById('nav-manual-drive-pad');
    if (pad) {
        pad.classList.remove('is-active');
        pad.style.display = isReal ? 'none' : '';
    }

    updateLightbarProfileButtonsUi();
    updatePrimaryDockButtonUi();
}

function updateLightbarProfileButtonsUi() {
    const bSmooth = document.getElementById('btn-nav-lb-smooth');
    const bPrecise = document.getElementById('btn-nav-lb-precise');
    if (!bSmooth || !bPrecise) return;
    if (cabinCtx.state.lightbarProfile === 'precise') {
        bPrecise.style.background = '#2E7D32'; bPrecise.style.color = '#FFFFFF';
        bSmooth.style.background = 'transparent'; bSmooth.style.color = '#94A3B8';
    } else {
        bSmooth.style.background = '#2E7D32'; bSmooth.style.color = '#FFFFFF';
        bPrecise.style.background = 'transparent'; bPrecise.style.color = '#94A3B8';
    }
}

function updateBoomOffsetLabelUi() {
    const s = cabinCtx.state;
    const off = Number(s.boomOffsetM ?? 2.5);
    const lbl = document.getElementById('lbl-nav-boom-offset');
    if (lbl) {
        lbl.textContent = `${off > 0 ? '+' : ''}${off.toFixed(1)}m`;
    }
    const wEl = document.getElementById('nav-hud-width');
    if (wEl) {
        const offTxt = off < -0.05 ? `priek. ${Math.abs(off).toFixed(1)}m` : `+${off.toFixed(1)}m`;
        wEl.textContent = `${s.widthM.toFixed(1)} m (${offTxt})`;
    }
}

function updatePrimaryDockButtonUi() {
    const btn = document.getElementById('btn-nav-primary-action');
    const iconEl = document.getElementById('icon-nav-primary-act');
    const lblEl = document.getElementById('lbl-nav-primary-act');

    if (btn && iconEl && lblEl) {
        if (cabinCtx.state.launchMode === 'real') {
            if (cabinCtx.quickAb.pointA) {
                const distM = Math.hypot(
                    cabinCtx.state.tractorX - cabinCtx.quickAb.pointA.x,
                    cabinCtx.state.tractorY - cabinCtx.quickAb.pointA.y
                );
                const ready = distM >= 5.0;
                iconEl.textContent = '🅱️';
                lblEl.textContent = `Taškas B (${Math.round(distM)} m)`;
                btn.style.background = ready ? '#15803D' : '#92400E';
                btn.style.color = '#FFFFFF';
                btn.style.border = ready ? '1.5px solid #86EFAC' : '1.5px solid #FACC15';
            } else {
                iconEl.textContent = '🅰️';
                lblEl.textContent = 'Taškas A';
                btn.style.background = '#1C241E';
                btn.style.color = '#E2E8F0';
                btn.style.border = '1px solid #354539';
            }
        } else {
            if (cabinCtx.manualDrive.active) {
                iconEl.textContent = '🤖';
                lblEl.textContent = 'Auto-Demo';
                btn.style.background = '#0369A1';
                btn.style.color = '#FFFFFF';
                btn.style.border = '1px solid #38BDF8';
            } else if (cabinCtx.state.isDemoPaused) {
                iconEl.textContent = '▶️';
                lblEl.textContent = 'Tęsti Demo';
                btn.style.background = '#15803D';
                btn.style.color = '#FFFFFF';
                btn.style.border = '1px solid #4ADE80';
            } else {
                iconEl.textContent = '⏸️';
                lblEl.textContent = 'Pauzė';
                btn.style.background = '#1C241E';
                btn.style.color = '#E2E8F0';
                btn.style.border = '1px solid #354539';
            }
        }
    }

    const demoAbBtn = document.getElementById('btn-nav-demo-quick-ab');
    if (demoAbBtn) {
        if (cabinCtx.quickAb.pointA) {
            const distM = Math.hypot(
                cabinCtx.state.tractorX - cabinCtx.quickAb.pointA.x,
                cabinCtx.state.tractorY - cabinCtx.quickAb.pointA.y
            );
            const ready = distM >= 5.0;
            demoAbBtn.textContent = `🅱️ Taškas B (${Math.round(distM)} m)`;
            demoAbBtn.style.background = ready ? '#15803D' : '#92400E';
            demoAbBtn.style.color = '#FFFFFF';
            demoAbBtn.style.borderColor = ready ? '#86EFAC' : '#FACC15';
        } else {
            demoAbBtn.textContent = '🅰️ Taškas A';
            demoAbBtn.style.background = '#1C241E';
            demoAbBtn.style.color = '#FEF08A';
            demoAbBtn.style.borderColor = '#FACC15';
        }
    }
}

function updateBoundaryRecBarUi() {
    const bar = document.getElementById('nav-boundary-rec-bar');
    const lbl = document.getElementById('lbl-rec-stats');
    if (bar) bar.classList.toggle('is-active', cabinCtx.boundaryRec.active && cabinCtx.state.launchMode === 'real');
    if (lbl) lbl.textContent = `${cabinCtx.boundaryRec.ptsLatLng.length} tšk. • ${Math.round(cabinCtx.boundaryRec.totalDistM)} m`;
}

function recordBoundaryPoint(lat, lng, xy) {
    const rec = cabinCtx.boundaryRec;
    if (!rec.active) return;
    if (rec.lastRawXY) {
        const dx = xy.x - rec.lastRawXY.x, dy = xy.y - rec.lastRawXY.y;
        const step = Math.hypot(dx, dy);
        if (step < 3.0) return;

        let ox = xy.x, oy = xy.y;
        if (rec.edgeMode === 'left') {
            ox += (-dy / step) * (cabinCtx.state.widthM * 0.5);
            oy += (dx / step) * (cabinCtx.state.widthM * 0.5);
        } else if (rec.edgeMode === 'right') {
            ox += (dy / step) * (cabinCtx.state.widthM * 0.5);
            oy += (-dx / step) * (cabinCtx.state.widthM * 0.5);
        }

        const ptLL = localXYToLatLng(ox, oy, cabinCtx.geo.fieldOrigin);
        rec.ptsLatLng.push(ptLL);
        rec.ptsLocalM.push({ x: ox, y: oy });
        rec.totalDistM += step;
        rec.lastRawXY = { x: xy.x, y: xy.y };

        if (cabinCtx.map2d.navBoundaryRecLayer && window.L) {
            cabinCtx.map2d.navBoundaryRecLayer.clearLayers();
            if (rec.ptsLatLng.length >= 2) {
                L.polyline(rec.ptsLatLng, { color: '#4ADE80', weight: 3.5, dashArray: '8, 5' }).addTo(cabinCtx.map2d.navBoundaryRecLayer);
            }
        }
        updateBoundaryRecBarUi();
    } else {
        rec.lastRawXY = { x: xy.x, y: xy.y };
        rec.ptsLatLng.push([lat, lng]);
        rec.ptsLocalM.push({ x: xy.x, y: xy.y });
        updateBoundaryRecBarUi();
    }
}

function finishRecordedBoundaryAndDrawLines() {
    const rec = cabinCtx.boundaryRec;
    if (rec.ptsLatLng.length < 4) {
        showBottomToast("Per mažai taškų – apvažiuokite didesnį plotą (bent 4 taškai)!", "warning");
        return;
    }
    const rawM = rec.ptsLocalM.map(p => [p.x, p.y]);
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
    const cleanCoords = cleanM.map(([x, y]) => localXYToLatLng(x, y, cabinCtx.geo.fieldOrigin));

    const s = cabinCtx.state;
    const newField = { ...s.field, id: 'recorded_' + Date.now(), name: 'Apvažiuotas laukas', areaHa, polygonCoordinates: cleanCoords };
    const optAngle = calcLongestEdgeDeg(cleanCoords);
    resetBoundaryRecordingState();
    updateBoundaryRecBarUi();

    s.field = newField;
    s.angleDeg = optAngle;
    s.shiftOffsetM = 0;
    s.title = `${s.category} • Apvažiuotas (${areaHa} ha)`;
    rebuildGeometryIntoCtx(newField, s.widthM, optAngle, 0, s.headlandRings, s.tramlineEveryN);
    clearCoverageData(cabinCtx);
    s.currentPassIdx = -1;

    redraw2DLines(cabinCtx);
    updateNavigatorHeaderUi();
    document.getElementById('btn-nav-restore-field')?.classList.remove('hidden');

    if (cabinCtx.map2d.navMap && cabinCtx.map2d.navFieldBounds) {
        cabinCtx.map2d.navMap.fitBounds(cabinCtx.map2d.navFieldBounds, { padding: [25, 25], maxZoom: 18 });
    }
    playCabinTone('tramline', s.soundEnabled);
    showBottomToast(`✅ Subraižytas apvažiuotas laukas (${areaHa} ha • ${s.segments.length} vagos)!`);
}

function handleQuickAbClick() {
    const s = cabinCtx.state;
    const curLL = localXYToLatLng(s.tractorX, s.tractorY, cabinCtx.geo.fieldOrigin);

    if (!cabinCtx.quickAb.pointA) {
        cabinCtx.quickAb.pointA = { lat: curLL[0], lng: curLL[1], x: s.tractorX, y: s.tractorY };
        updatePrimaryDockButtonUi();
        redraw2DQuickAbOverlay(cabinCtx);
        playCabinTone('pass', s.soundEnabled);
        showBottomToast("🅰️ Taškas A užfiksuotas! Važiuokite tiesiai 15–30 m ir spauskite „🅱️ Taškas B“.", "info");
        return;
    }

    const a = cabinCtx.quickAb.pointA;
    const b = { lat: curLL[0], lng: curLL[1] };
    const dY = (b.lat - a.lat) * 111320;
    const dX = (b.lng - a.lng) * 111320 * cabinCtx.geo.fieldOrigin.cosLat;
    const baseDist = Math.hypot(dX, dY);
    if (baseDist < 5.0) {
        showBottomToast(`Pavažiuokite dar bent ${Math.ceil(5 - baseDist)} m tiesiai (rekomenduojama 15–30 m)!`, "warning");
        return;
    }

    let deg = (Math.atan2(dX, dY) * 180) / Math.PI;
    while (deg < 0) deg += 180;
    while (deg >= 180) deg -= 180;
    const newAngle = Math.round(deg);

    cabinCtx.quickAb.pointA = null;
    cabinCtx.map2d.navQuickAbLayer?.clearLayers();
    updatePrimaryDockButtonUi();

    s.angleDeg = newAngle;
    s.shiftOffsetM = 0;
    rebuildGeometryIntoCtx(s.field, s.widthM, newAngle, 0, s.headlandRings, s.tramlineEveryN);

    if (s.segments.length > 0) {
        let bestAbs = Infinity, bestSigned = 0;
        s.segments.forEach(seg => {
            const sc = calcSignedCrossTrack(b.lat, b.lng, seg, deg, cabinCtx.geo.fieldOrigin.cosLat);
            if (Math.abs(sc) < bestAbs) {
                bestAbs = Math.abs(sc);
                bestSigned = sc;
            }
        });
        shiftTrackLines(-bestSigned);
    } else {
        redraw2DLines(cabinCtx);
    }

    document.getElementById('btn-nav-restore-field')?.classList.remove('hidden');
    if (s.isDemoRunning) startDemoDrive(cabinCtx, getDemoHooks());
    playCabinTone('tramline', s.soundEnabled);
    showBottomToast(`🅱️ A–B linijos perbraižytos (${newAngle}° • ${Math.round(baseDist)} m bazė)!`);
}

function shiftTrackLines(deltaM) {
    const s = cabinCtx.state;
    s.shiftOffsetM = +(s.shiftOffsetM + deltaM).toFixed(3);
    rebuildGeometryIntoCtx(s.field, s.widthM, s.angleDeg, s.shiftOffsetM, s.headlandRings, s.tramlineEveryN);
    redraw2DLines(cabinCtx);

    s.smoothedCrossTrackM = 0;
    s.lastLightbarDir = 0;

    if (s.isDemoRunning && cabinCtx.demo.steps[cabinCtx.demo.stepIdx]?.type === 'pass' && cabinCtx.geo.abSegmentsLocalM.length > 0) {
        let bestIdx = 0, bestD = Infinity;
        cabinCtx.geo.abSegmentsLocalM.forEach((seg, idx) => {
            const dx = seg.bx - seg.ax, dy = seg.by - seg.ay;
            const len2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((s.tractorX - seg.ax) * dx + (s.tractorY - seg.ay) * dy) / len2));
            const px = s.tractorX - (seg.ax + t * dx), py = s.tractorY - (seg.ay + t * dy);
            const d = px * px + py * py;
            if (d < bestD) { bestD = d; bestIdx = idx; }
        });
        cabinCtx.demo.steps[cabinCtx.demo.stepIdx].passIdx = bestIdx;
        s.currentPassIdx = bestIdx;
    }

    const cm = Math.round(s.shiftOffsetM * 100);
    const lbl = document.getElementById('lbl-shift-offset');
    if (lbl) lbl.textContent = `Poslinkis: ${cm > 0 ? '+' : ''}${cm} cm`;
    const badgeMob = document.getElementById('lbl-shift-badge-mobile');
    if (badgeMob) badgeMob.textContent = cm === 0 ? '0' : `${cm > 0 ? '+' : ''}${cm}cm`;

    updateLightbarHud(cabinCtx, s.smoothedCrossTrackM, s.lastLightbarHeadland, true);
}

function applyViewModeUi() {
    const c3d = document.getElementById('cabin-nav-3d-canvas');
    const m2d = document.getElementById('cabin-nav-leaflet-map');
    const b3d = document.getElementById('btn-nav-view-3d');
    const b2d = document.getElementById('btn-nav-view-2d');
    const zoomBox = document.getElementById('box-3d-zoom-btns');

    if (cabinCtx.state.viewMode === '3d') {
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
        setTimeout(() => cabinCtx.map2d.navMap?.invalidateSize(), 60);
    }
    updateCameraButtonUi();
}

function updateCameraButtonUi() {
    const icon = document.getElementById('icon-nav-camera');
    const lbl = document.getElementById('lbl-nav-camera');
    const btn = document.getElementById('btn-nav-center-tractor');
    if (!icon || !lbl || !btn) return;
    if (cabinCtx.state.viewMode === '3d') {
        icon.textContent = "🗺️"; lbl.textContent = "Laukas (2D)"; btn.style.background = "#1C241E";
    } else if (cabinCtx.state.followTractor) {
        icon.textContent = "🗺️"; lbl.textContent = "Visas Laukas"; btn.style.background = "#1C241E";
    } else {
        icon.textContent = "🚜"; lbl.textContent = "Sekti"; btn.style.background = "#2E7D32";
    }
}

function updateModeButtonsUi() {
    const bPhone = document.getElementById('btn-nav-mode-phone');
    const bRtk = document.getElementById('btn-nav-mode-rtk');
    if (!bPhone || !bRtk) return;
    if (cabinCtx.state.mode === 'rtk') {
        bRtk.style.background = '#2E7D32'; bRtk.style.color = '#FFFFFF';
        bPhone.style.background = 'transparent'; bPhone.style.color = '#94A3B8';
    } else {
        bPhone.style.background = '#2E7D32'; bPhone.style.color = '#FFFFFF';
        bRtk.style.background = 'transparent'; bRtk.style.color = '#94A3B8';
    }
    updateLightbarHud(cabinCtx, cabinCtx.state.smoothedCrossTrackM, cabinCtx.state.lastLightbarHeadland, true);
}

function updatePaintButtonUi() {
    const btn = document.getElementById('btn-nav-toggle-paint');
    const icon = document.getElementById('icon-nav-paint');
    const lbl = document.getElementById('lbl-nav-paint');
    if (!btn || !icon || !lbl) return;
    if (cabinCtx.state.isPainting) {
        btn.style.background = '#2E7D32'; btn.style.color = '#FFFFFF';
        icon.textContent = "🟢"; lbl.textContent = "Darbas: ON";
    } else {
        btn.style.background = '#1C241E'; btn.style.color = '#94A3B8';
        icon.textContent = "⚪"; lbl.textContent = "Išjungta";
    }
}

function updateNavigatorHeaderUi() {
    const s = cabinCtx.state;
    const tEl = document.getElementById('cabin-nav-title');
    if (tEl) tEl.textContent = `${s.title} (${s.widthM} m)`;
    updateBoomOffsetLabelUi();
    const cm = Math.round(s.shiftOffsetM * 100);
    const shiftEl = document.getElementById('lbl-shift-offset');
    if (shiftEl) shiftEl.textContent = `Poslinkis: ${cm > 0 ? '+' : ''}${cm} cm`;
    const badgeMob = document.getElementById('lbl-shift-badge-mobile');
    if (badgeMob) badgeMob.textContent = cm === 0 ? '0' : `${cm > 0 ? '+' : ''}${cm}cm`;
    updateModeButtonsUi();
    updatePaintButtonUi();
    updateCameraButtonUi();
    updatePrimaryDockButtonUi();
}

function blendAngleDeg(curDeg, targetDeg, alpha) {
    let d = targetDeg - curDeg;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    return (curDeg + d * alpha + 360) % 360;
}

function processTractorPosition(lat, lng, speedKmh, forcedPassIdx = null, gpsHeadingDeg = null) {
    const s = cabinCtx.state;
    if (s.segments.length === 0 && forcedPassIdx !== 'headland') return;

    const isRealLive = s.launchMode === 'real' && forcedPassIdx === null && !cabinCtx.manualDrive.active;

    if (isRealLive && s.kalmanLat !== null && s.kalmanLng !== null) {
        const posAlpha = s.gpsAccuracyM <= 0.25 ? 0.65 : 0.40;
        lat = s.kalmanLat + posAlpha * (lat - s.kalmanLat);
        lng = s.kalmanLng + posAlpha * (lng - s.kalmanLng);
    }
    s.kalmanLat = lat;
    s.kalmanLng = lng;
    s.speedKmh = speedKmh;

    const xy = latLngToLocalXY(lat, lng, cabinCtx.geo.fieldOrigin);

    if (gpsHeadingDeg !== null && Number.isFinite(gpsHeadingDeg) && (speedKmh >= 1.8 || cabinCtx.manualDrive.active)) {
        const hAlpha = isRealLive ? 0.30 : 1.0;
        s.targetHeadingDeg = blendAngleDeg(s.targetHeadingDeg, gpsHeadingDeg, hAlpha);
        s.prevX = xy.x;
        s.prevY = xy.y;
    } else if (s.prevX !== null && s.prevY !== null) {
        const moveDx = xy.x - s.prevX, moveDy = xy.y - s.prevY;
        const minStepForHeading = isRealLive ? (speedKmh >= 2.5 ? 0.30 : 0.55) : 0.15;
        if (Math.hypot(moveDx, moveDy) >= minStepForHeading) {
            let deg = (Math.atan2(moveDx, moveDy) * 180) / Math.PI;
            if (deg < 0) deg += 360;
            s.targetHeadingDeg = blendAngleDeg(s.targetHeadingDeg, deg, isRealLive ? 0.32 : 1.0);
            s.prevX = xy.x;
            s.prevY = xy.y;
        }
    } else {
        s.prevX = xy.x;
        s.prevY = xy.y;
    }

    s.tractorX = xy.x;
    s.tractorY = xy.y;

    if (cabinCtx.boundaryRec.active) recordBoundaryPoint(lat, lng, xy);
    if (cabinCtx.quickAb.pointA) {
        updatePrimaryDockButtonUi();
        redraw2DQuickAbOverlay(cabinCtx);
    }

    cabinCtx.map2d.navTractorMarker?.setLatLng([lat, lng]);
    if (s.viewMode === '2d' && s.followTractor && cabinCtx.map2d.navMap) {
        cabinCtx.map2d.navMap.panTo([lat, lng], { animate: true, duration: 0.18 });
    }

    const isHeadlandLeg = forcedPassIdx === 'headland';
    let activeSeg = null, bestSignedCrossM = 0;

    if (isHeadlandLeg) {
        s.currentPassIdx = -1;
    } else {
        const cosLat = cabinCtx.geo.fieldOrigin.cosLat;
        let bestIdx = forcedPassIdx !== null ? forcedPassIdx : 0;

        if (forcedPassIdx !== null && s.segments[forcedPassIdx]) {
            bestSignedCrossM = calcSignedCrossTrack(lat, lng, s.segments[forcedPassIdx], s.targetHeadingDeg, cosLat);
        } else {
            let bestAbsDist = Infinity;
            s.segments.forEach((seg, idx) => {
                const sc = calcSignedCrossTrack(lat, lng, seg, s.targetHeadingDeg, cosLat);
                if (Math.abs(sc) < bestAbsDist) {
                    bestAbsDist = Math.abs(sc);
                    bestSignedCrossM = sc;
                    bestIdx = idx;
                }
            });

            if (isRealLive && s.currentPassIdx >= 0 && s.currentPassIdx < s.segments.length && bestIdx !== s.currentPassIdx) {
                const curSc = calcSignedCrossTrack(lat, lng, s.segments[s.currentPassIdx], s.targetHeadingDeg, cosLat);
                const curAbs = Math.abs(curSc);
                if (bestAbsDist >= curAbs - 0.35 && curAbs <= s.widthM * 0.55) {
                    bestIdx = s.currentPassIdx;
                    bestSignedCrossM = curSc;
                }
            }
        }

        activeSeg = s.segments[bestIdx];
        if (bestIdx !== s.currentPassIdx) {
            if (!cabinCtx.manualDrive.active) {
                s.lastPaintPt = null;
                s.lastPaintXY = null;
            }
            s.currentPassIdx = bestIdx;
            s.smoothedCrossTrackM = bestSignedCrossM;
            if (activeSeg) playCabinTone(activeSeg.isTramline ? 'tramline' : 'pass', s.soundEnabled);
        }
    }

    s.crossTrackM = bestSignedCrossM;
    s.smoothedCrossTrackM = isRealLive
        ? s.smoothedCrossTrackM + 0.30 * (bestSignedCrossM - s.smoothedCrossTrackM)
        : bestSignedCrossM;

    evaluateVirtualSections(cabinCtx, xy.x, xy.y, s.targetHeadingDeg);

    if (s.isPainting) {
        if (s.lastPaintPt && s.lastPaintXY) {
            const stepM = Math.hypot(xy.x - s.lastPaintXY.x, xy.y - s.lastPaintXY.y);
            if (stepM >= 0.4 && stepM < 20) {
                const { activeWidthM, savedWidthM } = paintGroundSwathBySections(
                    cabinCtx, s.lastPaintXY, xy, s.widthM, activeSeg?.isTramline
                );
                s.coveredAreaHa += (stepM * activeWidthM) / 10000;
                s.savedOverlapHa += (stepM * savedWidthM) / 10000;
                s.lastPaintPt = [lat, lng];
                s.lastPaintXY = { x: xy.x, y: xy.y };
            }
        } else {
            s.lastPaintPt = [lat, lng];
            s.lastPaintXY = { x: xy.x, y: xy.y };
        }
    }

    const tramBanner = document.getElementById('nav-tramline-alert');
    if (activeSeg?.isTramline) {
        tramBanner?.classList.remove('hidden');
        tramBanner.textContent = `🛤️ TECHNOLOGINĖ VĖŽĖ (#${activeSeg.passNumber} VAGA) – PALIKITE VĖŽES PURKŠTUVUI!`;
    } else {
        tramBanner?.classList.add('hidden');
    }

    updateLightbarHud(cabinCtx, s.smoothedCrossTrackM, isHeadlandLeg);

    const totalHa = Math.max(0.01, Number(s.field.areaHa || 1));
    const clampedHa = Math.min(totalHa, s.coveredAreaHa);
    const pct = Math.min(100, Math.round((clampedHa / totalHa) * 100));

    const passEl = document.getElementById('nav-hud-pass');
    if (passEl) passEl.textContent = isHeadlandLeg ? 'Galulaukė' : `#${activeSeg?.passNumber || 1} / ${s.segments.length}`;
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
        const savedEur = Math.round(s.savedOverlapHa * (s.costPerHaEur || 120));
        savedEl.textContent = `${s.savedOverlapHa.toFixed(2)} ha (~${savedEur} €)`;
    }
}

window.onJurgisNativeGps = (lat, lng, acc, spdKmh, headingDeg, fixLabel) => {
    const numLat = Number(lat), numLng = Number(lng);
    if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return;
    if (Math.abs(numLat) < 0.001 && Math.abs(numLng) < 0.001) return;

    const numAcc = Number(acc || 1.5);
    const numSpd = Number(spdKmh || 0);
    const numHead = (headingDeg !== null && headingDeg !== undefined && Number.isFinite(Number(headingDeg)))
        ? Number(headingDeg)
        : null;

    latestNativeRtkFix = {
        lat: numLat,
        lng: numLng,
        acc: numAcc,
        spdKmh: numSpd,
        headingDeg: numHead,
        fixLabel: fixLabel || '',
        ts: Date.now()
    };

    if (!isNativeRtkActive || cabinCtx.state.launchMode !== 'real') return;

    lastNativeGpsMs = Date.now();
    cabinCtx.state.gpsSource = 'rtk';
    cabinCtx.state.gpsAccuracyM = numAcc;
    if (numAcc <= 0.15 && cabinCtx.state.mode !== 'rtk') {
        cabinCtx.state.mode = 'rtk';
        updateModeButtonsUi();
    }

    const rtkHint = window.JurgisAndroidBridge?.openRtkSheet ? ' ⚙' : '';
    const badge = document.getElementById('nav-hud-gps-badge');
    if (badge) {
        if (numAcc <= 0.05) {
            badge.textContent = `🟢 RTK FIX • ±${Math.max(1, Math.round(numAcc * 100))} cm (10 Hz)${rtkHint}`;
            badge.style.color = '#4ADE80';
        } else if (numAcc <= 0.5) {
            badge.textContent = `🟡 RTK FLOAT • ±${Math.round(numAcc * 100)} cm${rtkHint}`;
            badge.style.color = '#FBBF24';
        } else {
            badge.textContent = `🛰️ RTK GPS (${fixLabel || '3D'}) • ±${numAcc.toFixed(1)} m${rtkHint}`;
            badge.style.color = '#38BDF8';
        }
    }

    processTractorPosition(numLat, numLng, numSpd, null, numHead);
};

function startRealCabinGps(initialPos = null) {
    stopGpsAndDemoOnly();
    const s = cabinCtx.state;
    s.isDemoRunning = false;
    s.isDemoPaused = false;
    isNativeRtkActive = true;
    lastNativeGpsMs = initialPos?.source === 'rtk' ? Date.now() : 0;
    s.prevX = null;
    s.prevY = null;
    s.kalmanLat = null;
    s.kalmanLng = null;
    s.currentPassIdx = -1;
    clearCoverageData(cabinCtx);

    const rtkHint = window.JurgisAndroidBridge?.openRtkSheet ? ' ⚙' : '';
    const badge = document.getElementById('nav-hud-gps-badge');
    if (badge) {
        if (s.gpsSource === 'teltonika') {
            badge.textContent = `📡 Teltonika 4G GPS (~3–5 m • tik orientacijai)${rtkHint}`;
            badge.style.color = '#FBBF24';
        } else if (s.gpsSource === 'phone') {
            badge.textContent = `⚠️ Telefono GPS (~3–5 m • tik orientacijai)${rtkHint}`;
            badge.style.color = '#FBBF24';
        } else {
            badge.textContent = `🛰️ RTK prisijungęs • Laukiama judėjimo...${rtkHint}`;
            badge.style.color = '#4ADE80';
        }
    }

    if (initialPos && Number.isFinite(initialPos.lat) && Number.isFinite(initialPos.lng)) {
        const savedPaint = s.isPainting;
        s.isPainting = false;
        processTractorPosition(initialPos.lat, initialPos.lng, initialPos.speedKmh || 0, null, initialPos.headingDeg ?? null);
        s.isPainting = savedPaint;
        s.lastPaintPt = null;
        s.lastPaintXY = null;
        updateLightbarHud(cabinCtx, s.smoothedCrossTrackM, false, true);
    }

    teltonikaListenerRef = (ev) => {
        if (!isNativeRtkActive || cabinCtx.state.launchMode !== 'real') return;
        if (Date.now() - lastNativeGpsMs < 3000) return;
        const d = ev?.detail;
        if (!d || !Number.isFinite(d.lat) || !Number.isFinite(d.lng)) return;
        if (cabinCtx.state.tractorName && d.tractorName && d.tractorName !== cabinCtx.state.tractorName) return;

        cabinCtx.state.gpsAccuracyM = Number(d.acc || 3.5);
        if (badge) {
            badge.textContent = `📡 Teltonika 4G GPS (${d.tractorName}) • ${Number(d.speedKmh || 0).toFixed(1)} km/h${rtkHint}`;
            badge.style.color = '#FBBF24';
        }
        processTractorPosition(d.lat, d.lng, Number(d.speedKmh || 0), null, d.headingDeg ?? null);
    };
    window.addEventListener('jurgis:teltonika-gps', teltonikaListenerRef);

    if (s.gpsSource === 'phone' && navigator.geolocation) {
        navWatchId = navigator.geolocation.watchPosition(
            (pos) => {
                if (!isNativeRtkActive || cabinCtx.state.launchMode !== 'real') return;
                if (Date.now() - lastNativeGpsMs < 3000) return;
                const acc = Number(pos.coords.accuracy || 4.0);
                const spdKmh = pos.coords.speed ? pos.coords.speed * 3.6 : 0;
                const heading = (pos.coords.heading !== null && Number.isFinite(pos.coords.heading)) ? pos.coords.heading : null;
                cabinCtx.state.gpsAccuracyM = acc;
                if (badge) {
                    badge.textContent = `⚠️ Telefono GPS (±${Math.max(3, Math.round(acc))} m • tik orientacijai)${rtkHint}`;
                    badge.style.color = '#FBBF24';
                }
                processTractorPosition(pos.coords.latitude, pos.coords.longitude, spdKmh, null, heading);
            },
            () => {},
            { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
        );
    }
}

function start3DRenderLoop() {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    const loop = () => {
        const modal = document.getElementById('tractor-cabin-nav-modal');
        if (!modal || modal.style.display === 'none') {
            animFrameId = null;
            return;
        }
        if (cabinCtx.state.viewMode === '3d') render3DJohnDeereFrame(cabinCtx);
        animFrameId = requestAnimationFrame(loop);
    };
    animFrameId = requestAnimationFrame(loop);
}

function stopGpsAndDemoOnly() {
    isNativeRtkActive = false;
    stopManualDrive(cabinCtx);
    stopDemoDrive(cabinCtx);
    if (navWatchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(navWatchId);
        navWatchId = null;
    }
    if (teltonikaListenerRef) {
        window.removeEventListener('jurgis:teltonika-gps', teltonikaListenerRef);
        teltonikaListenerRef = null;
    }
}

function stopAllLoopsIncludingRender() {
    stopGpsAndDemoOnly();
    if (animFrameId) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
    }
}