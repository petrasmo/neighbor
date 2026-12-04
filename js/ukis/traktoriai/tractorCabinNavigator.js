// js/ukis/traktoriai/tractorCabinNavigator.js
import { showBottomToast, showDialog } from '../../core/ui.js';

let navMap = null;
let navTractorMarker = null;
let navCoverageLayer = null;
let navLinesLayer = null;
let navFieldBounds = null;
let navWatchId = null;
let navDemoTimer = null;
let wakeLockRef = null;
let sharedAudioCtx = null;

let navState = {
    mode: 'phone', // 'phone' | 'rtk'
    soundEnabled: true,
    followTractor: true,
    isPainting: true,
    isDemoRunning: false,
    field: null,
    widthM: 6.0,
    angleDeg: 90,
    tramlineEveryN: 0,
    category: 'Sėja',
    title: 'Lauko darbas',
    segments: [],
    currentPassIdx: -1,
    coveredAreaHa: 0,
    speedKmh: 0,
    crossTrackM: 0,
    lastPaintPt: null,
    kalmanLat: null,
    kalmanLng: null,
    lastBeepedPass: -1,
    lastOffTrackBeepMs: 0
};

function getAudioCtx() {
    if (!navState.soundEnabled) return null;
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
        if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume();
        return sharedAudioCtx;
    } catch (e) {
        return null;
    }
}

function playCabinTone(type = 'pass') {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
        if (type === 'tramline') {
            // Technologinė vėžė: ryškus 3 tonų akordas
            [580, 780, 980].forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.value = freq;
                gain.gain.value = 0.22;
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(ctx.currentTime + i * 0.13);
                osc.stop(ctx.currentTime + i * 0.13 + 0.11);
            });
        } else if (type === 'offtrack') {
            // Nukrypimas nuo vagos: žemas įspėjamasis pyptelėjimas
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.value = 320;
            gain.gain.value = 0.14;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.12);
        } else {
            // Naujos vagos pradžia: švelnus trumpas kabinos "pypt"
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = 740;
            gain.gain.value = 0.15;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.09);
        }
    } catch (e) {}
}

async function requestScreenWakeLock() {
    try {
        if ('wakeLock' in navigator) wakeLockRef = await navigator.wakeLock.request('screen');
    } catch (e) {}
}

function releaseScreenWakeLock() {
    if (wakeLockRef) {
        wakeLockRef.release().catch(() => {});
        wakeLockRef = null;
    }
}

export function openTractorCabinNavigator(config) {
    stopNavigatorLoops();
    const field = config.field;
    if (!field || !Array.isArray(field.polygonCoordinates) || field.polygonCoordinates.length < 3) {
        showBottomToast("Pirmiausia pasirinkite lauką su ribomis!", "warning");
        return;
    }

    const widthM = Math.max(1.5, Number(config.widthM || 6.0));
    const angleDeg = Number(config.angleDeg ?? 90);
    const tramlineEveryN = Number(config.tramlineEveryN || 0);

    navState.tramlineEveryN = tramlineEveryN;
    const segments = buildFieldAbSegments(field, widthM, angleDeg);

    navState = {
        ...navState,
        followTractor: true,
        isPainting: true,
        isDemoRunning: false,
        field,
        widthM,
        angleDeg,
        tramlineEveryN,
        category: config.category || 'Lauko darbas',
        title: config.title || `${config.category || 'Darbas'} • ${field.name}`,
        segments,
        currentPassIdx: -1,
        coveredAreaHa: 0,
        speedKmh: 0,
        crossTrackM: 0,
        lastPaintPt: null,
        kalmanLat: null,
        kalmanLng: null,
        lastBeepedPass: -1,
        lastOffTrackBeepMs: 0
    };

    ensureNavigatorDom();
    const modal = document.getElementById('tractor-cabin-nav-modal');
    if (modal) modal.style.display = 'flex';
    requestScreenWakeLock();
    getAudioCtx(); // Aktyvuojame garsą paspaudimo metu

    updateNavigatorHeaderUi();
    setTimeout(() => {
        initCabinMap();
        startDemoDrive();
    }, 100);
}

function ensureNavigatorDom() {
    if (document.getElementById('tractor-cabin-nav-modal')) return;

    const ledBars = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map(idx =>
        `<div id="nav-led-${idx}" class="cnav-led"></div>`
    ).join('');

    const html = `
        <style>
            #tractor-cabin-nav-modal {
                position: fixed;
                inset: 0;
                width: 100vw;
                height: 100dvh;
                background: #080C08;
                z-index: 99999;
                display: none;
                flex-direction: column;
                justify-content: space-between;
                user-select: none;
                overflow: hidden;
            }
            .cnav-top-bar {
                background: #0F150F;
                border-bottom: 2px solid #2E7D32;
                padding: 10px 14px;
                z-index: 30;
                box-shadow: 0 8px 25px rgba(0,0,0,0.85);
            }
            .cnav-lightbar-box {
                background: #050705;
                border: 1.5px solid #263326;
                border-radius: 14px;
                padding: 8px 10px;
                margin-top: 8px;
            }
            .cnav-led-row {
                display: flex;
                gap: 5px;
                margin-top: 6px;
            }
            .cnav-led {
                flex: 1;
                height: 24px;
                border-radius: 6px;
                background: #1A211A;
                border: 1px solid #2D382D;
                transition: all 0.1s ease;
            }
            .cnav-led.is-center-on {
                background: #22C55E;
                border: 2px solid #FFFFFF;
                box-shadow: 0 0 16px #22C55E;
            }
            .cnav-led.is-warn-on {
                background: #F59E0B;
                border: 1.5px solid #FEF3C7;
                box-shadow: 0 0 12px #F59E0B;
            }
            .cnav-led.is-danger-on {
                background: #EF4444;
                border: 1.5px solid #FEE2E2;
                box-shadow: 0 0 12px #EF4444;
            }
            .cnav-map-wrap {
                position: relative;
                flex: 1 1 auto;
                width: 100%;
                background: #080C08;
            }
            .cnav-hud-card {
                position: absolute;
                top: 12px;
                z-index: 1000;
                background: rgba(10, 15, 10, 0.92);
                border: 1.5px solid #2E7D32;
                border-radius: 14px;
                padding: 8px 12px;
                color: #FFFFFF;
                box-shadow: 0 6px 20px rgba(0,0,0,0.8);
                pointer-events: none;
            }
            .cnav-bottom-bar {
                background: #0F150F;
                border-top: 2px solid #263326;
                padding: 10px 12px;
                display: grid;
                grid-template-columns: repeat(3, 1fr);
                gap: 10px;
                z-index: 30;
            }
        </style>

        <div id="tractor-cabin-nav-modal">
            <!-- 1. VIRŠUTINĖ KABINOS ŠVIESLENTĖ (LIGHTBAR HUD) -->
            <div class="cnav-top-bar">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                        <span class="text-xl">🚜</span>
                        <strong id="cabin-nav-title" class="font-oswald text-sm sm:text-lg font-bold uppercase text-white">KABINOS GPS</strong>
                    </div>

                    <div class="flex items-center gap-1.5" style="background:#161F16;padding:4px;border-radius:12px;border:1px solid #2D3D2D;">
                        <button type="button" id="btn-nav-mode-phone" class="px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition" style="background:#2E7D32;color:#FFFFFF;">
                            📱 1. Telefonas (±0.6m)
                        </button>
                        <button type="button" id="btn-nav-mode-rtk" class="px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition" style="background:transparent;color:#94A3B8;">
                            🛰️ 3. RTK Pro (±2cm)
                        </button>
                        <button type="button" id="btn-nav-rtk-info" class="w-7 h-7 rounded-lg font-black text-xs cursor-pointer" style="background:rgba(245,158,11,0.2);color:#FBBF24;border:1px solid rgba(245,158,11,0.5);" title="Kaip gauti ±2 cm RTK tikslumą?">?</button>
                    </div>

                    <div class="flex items-center gap-2">
                        <button type="button" id="btn-nav-toggle-sound" class="h-9 px-3 rounded-xl text-xs font-extrabold cursor-pointer" style="background:#1E291E;color:#4ADE80;border:1px solid #2E7D32;" title="Kabinos garsiniai signalai">
                            🔊 Garsas ON
                        </button>
                        <button type="button" id="btn-close-cabin-nav" class="h-9 px-4 rounded-xl text-xs font-extrabold uppercase cursor-pointer" style="background:#DC2626;color:#FFFFFF;">
                            ✕ Uždaryti
                        </button>
                    </div>
                </div>

                <!-- 11 SEGMENTŲ LED ŠVIESLENTĖ -->
                <div class="cnav-lightbar-box">
                    <div class="flex items-center justify-between text-xs sm:text-sm font-black px-1">
                        <span id="nav-steer-left" class="font-mono" style="color:#475569;">◀◀ KAIRĖN</span>
                        <span id="nav-cross-track-text" class="font-mono text-sm sm:text-lg tracking-wider" style="color:#4ADE80;">🎯 VAGOJE (0.00 m)</span>
                        <span id="nav-steer-right" class="font-mono" style="color:#475569;">DEŠINĖN ▶▶</span>
                    </div>
                    <div class="cnav-led-row">
                        ${ledBars}
                    </div>
                </div>

                <!-- 🔔 TECHNOLOGINĖS VĖŽĖS ALiarMAS -->
                <div id="nav-tramline-alert" class="hidden font-black text-xs sm:text-sm uppercase tracking-wider py-2 px-3 rounded-xl text-center shadow-lg animate-pulse" style="margin-top:8px;background:#F59E0B;color:#0F172A;">
                    🛤️ TECHNOLOGINĖ VĖŽĖ – UŽDARYKITE SĖJAMOSIOS VĖŽIŲ SKLENDES PURKŠTUVUI!
                </div>
            </div>

            <!-- 2. PALYDOVINIS ŽEMĖLAPIS SU VAGOMIS -->
            <div class="cnav-map-wrap">
                <div id="cabin-nav-leaflet-map" style="width: 100%; height: 100%;"></div>

                <div class="cnav-hud-card" style="left: 12px;">
                    <div class="text-[10px] text-slate-400 uppercase font-bold">Dabartinė vaga</div>
                    <div id="nav-hud-pass" class="font-oswald text-xl sm:text-2xl font-black text-green-400 leading-tight">VAGA #1 / 1</div>
                    <div id="nav-hud-gps-badge" class="text-[11px] font-mono text-amber-400">▶️ Demo važiavimas</div>
                </div>

                <div class="cnav-hud-card" style="right: 12px; text-align: right;">
                    <div class="text-[10px] text-slate-400 uppercase font-bold">Greitis ir Plotas</div>
                    <div id="nav-hud-speed" class="font-oswald text-xl sm:text-2xl font-black text-white leading-tight">9.5 <span class="text-xs font-sans text-slate-400">km/h</span></div>
                    <div id="nav-hud-area" class="text-[11px] font-mono text-green-400 font-bold">0.00 / 0.00 ha (0%)</div>
                </div>
            </div>

            <!-- 3. APATINĖ DIDELIŲ MYGTUKŲ JUOSTA -->
            <div class="cnav-bottom-bar">
                <button type="button" id="btn-nav-toggle-gps" class="h-12 rounded-xl font-black text-xs sm:text-sm uppercase tracking-wider shadow-lg cursor-pointer flex items-center justify-center gap-1.5" style="background:#0284C7;color:#FFFFFF;">
                    <span>📡</span> <span id="lbl-nav-gps-btn">Įjungti Tikrą GPS</span>
                </button>

                <button type="button" id="btn-nav-toggle-paint" class="h-12 rounded-xl font-black text-xs sm:text-sm uppercase tracking-wider shadow-lg cursor-pointer flex items-center justify-center gap-1.5" style="background:#16A34A;color:#FFFFFF;">
                    <span id="icon-nav-paint">🟢</span> <span id="lbl-nav-paint">Dažo vagą (ON)</span>
                </button>

                <button type="button" id="btn-nav-center-tractor" class="h-12 rounded-xl font-extrabold text-xs sm:text-sm uppercase tracking-wider cursor-pointer flex items-center justify-center gap-1.5" style="background:#1E291E;color:#FFFFFF;border:1px solid #3A4D3A;">
                    <span id="icon-nav-camera">🗺️</span> <span id="lbl-nav-camera">Visas Laukas</span>
                </button>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', html);

    document.getElementById('btn-close-cabin-nav')?.addEventListener('click', () => {
        stopNavigatorLoops();
        releaseScreenWakeLock();
        const modal = document.getElementById('tractor-cabin-nav-modal');
        if (modal) modal.style.display = 'none';
    });

    document.getElementById('btn-nav-toggle-sound')?.addEventListener('click', (e) => {
        navState.soundEnabled = !navState.soundEnabled;
        const btn = e.currentTarget;
        if (navState.soundEnabled) {
            btn.textContent = "🔊 Garsas ON";
            btn.style.color = "#4ADE80";
            playCabinTone('pass');
        } else {
            btn.textContent = "🔇 Garsas OFF";
            btn.style.color = "#94A3B8";
        }
    });

    document.getElementById('btn-nav-mode-phone')?.addEventListener('click', () => {
        navState.mode = 'phone';
        updateModeButtonsUi();
        showBottomToast("📱 Įjungtas 1 Lygis: Išmanusis telefonas su Kalmano filtru (±0.6 m)");
    });

    document.getElementById('btn-nav-mode-rtk')?.addEventListener('click', () => {
        navState.mode = 'rtk';
        updateModeButtonsUi();
        showBottomToast("🛰️ Įjungtas 3 Lygis: RTK Pro centimetrinis režimas (±2 cm LitPOS)");
    });

    document.getElementById('btn-nav-rtk-info')?.addEventListener('click', () => {
        showDialog(
            "🛰️ 3 Lygis: Kaip gauti ±2 cm RTK tikslumą?",
            `
            <div class="text-left space-y-3 text-xs leading-relaxed">
                <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder space-y-1">
                    <strong class="text-green-400 block">📱 1 Lygis: Telefonas ant priekinio stiklo (0 €)</strong>
                    <p class="text-slate-300">Naudoja telefono L1+L5 GPS lustą ir JurgisAgro Kalmano filtrą (~0.5–1.0 m tikslumas). Idealiai tinka purškimui (12–24 m), trąšų barstymui ir technologinių vėžių skaičiavimui.</p>
                </div>
                <div class="p-3 bg-amber-500/10 rounded-xl border border-amber-500/40 space-y-1">
                    <strong class="text-amber-400 block">🛰️ 3 Lygis: Išorinė Bluetooth RTK antena + Nemokamas LitPOS (±2 cm)</strong>
                    <p class="text-slate-300">Jei sėjai ar kultivavimui norite chirurginio <strong>±2 cm</strong> tikslumo, ant traktoriaus stogo magnetu uždedama Bluetooth RTK antena (pvz. <em>u-blox ZED-F9P</em>) ir sujungiama su nemokamu valstybiniu <strong>LitPOS</strong> tinklu. Švieslentė automatiškai persijungia į centimetrus!</p>
                </div>
            </div>
            `,
            "🛰️"
        );
    });

    document.getElementById('btn-nav-toggle-paint')?.addEventListener('click', () => {
        navState.isPainting = !navState.isPainting;
        navState.lastPaintPt = null;
        updatePaintButtonUi();
    });

    document.getElementById('btn-nav-toggle-gps')?.addEventListener('click', () => {
        if (navState.isDemoRunning) startRealPhoneGps();
        else startDemoDrive();
    });

    document.getElementById('btn-nav-center-tractor')?.addEventListener('click', () => {
        navState.followTractor = !navState.followTractor;
        updateCameraButtonUi();
        if (!navMap) return;
        if (navState.followTractor && navTractorMarker) {
            navMap.setView(navTractorMarker.getLatLng(), 19, { animate: true });
            showBottomToast("🚜 Kamera seka traktorių iš arti");
        } else if (navFieldBounds) {
            navMap.fitBounds(navFieldBounds, { padding: [35, 35], maxZoom: 18, animate: true });
            showBottomToast("🗺️ Rodomas visas laukas iš viršaus");
        }
    });
}

function updateCameraButtonUi() {
    const icon = document.getElementById('icon-nav-camera');
    const lbl = document.getElementById('lbl-nav-camera');
    const btn = document.getElementById('btn-nav-center-tractor');
    if (!icon || !lbl || !btn) return;
    if (navState.followTractor) {
        icon.textContent = "🗺️";
        lbl.textContent = "Visas Laukas";
        btn.style.background = "#1E291E";
    } else {
        icon.textContent = "🚜";
        lbl.textContent = "Sekti Traktorių";
        btn.style.background = "#D97706";
    }
}

function updateModeButtonsUi() {
    const bPhone = document.getElementById('btn-nav-mode-phone');
    const bRtk = document.getElementById('btn-nav-mode-rtk');
    if (!bPhone || !bRtk) return;
    if (navState.mode === 'rtk') {
        bRtk.style.background = '#F59E0B';
        bRtk.style.color = '#0F172A';
        bPhone.style.background = 'transparent';
        bPhone.style.color = '#94A3B8';
    } else {
        bPhone.style.background = '#2E7D32';
        bPhone.style.color = '#FFFFFF';
        bRtk.style.background = 'transparent';
        bRtk.style.color = '#94A3B8';
    }
    updateLightbarHud(navState.crossTrackM);
}

function updatePaintButtonUi() {
    const btn = document.getElementById('btn-nav-toggle-paint');
    const icon = document.getElementById('icon-nav-paint');
    const lbl = document.getElementById('lbl-nav-paint');
    if (!btn || !icon || !lbl) return;
    if (navState.isPainting) {
        btn.style.background = '#16A34A';
        btn.style.color = '#FFFFFF';
        icon.textContent = "🟢";
        lbl.textContent = "Dažo vagą (ON)";
    } else {
        btn.style.background = '#1E291E';
        btn.style.color = '#94A3B8';
        icon.textContent = "⚪";
        lbl.textContent = "Galulaukė (Pauzė)";
    }
}

function updateNavigatorHeaderUi() {
    const tEl = document.getElementById('cabin-nav-title');
    if (tEl) tEl.textContent = `${navState.title} (${navState.widthM} m)`;
    updateModeButtonsUi();
    updatePaintButtonUi();
    updateCameraButtonUi();
}

function initCabinMap() {
    const el = document.getElementById('cabin-nav-leaflet-map');
    if (!el || !window.L) return;

    if (navMap) {
        navMap.remove();
        navMap = null;
    }

    const coords = navState.field.polygonCoordinates.map(p => [
        Number(Array.isArray(p) ? p[0] : p.lat),
        Number(Array.isArray(p) ? p[1] : p.lng)
    ]).filter(c => c[0] && c[1]);

    navMap = L.map('cabin-nav-leaflet-map', {
        center: coords[0],
        zoom: 19,
        maxZoom: 22,
        zoomControl: true
    });

    // Jei vartotojas pats patempia žemėlapį – sustabdome auto-sekimą, kad galėtų apžiūrėti lauką
    navMap.on('dragstart', () => {
        if (navState.followTractor) {
            navState.followTractor = false;
            updateCameraButtonUi();
        }
    });

    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxNativeZoom: 18,
        maxZoom: 22
    }).addTo(navMap);

    navCoverageLayer = L.layerGroup().addTo(navMap);
    navLinesLayer = L.layerGroup().addTo(navMap);

    const fieldPoly = L.polygon(coords, {
        color: '#FACC15',
        weight: 3,
        fillOpacity: 0.04
    }).addTo(navLinesLayer);
    navFieldBounds = fieldPoly.getBounds();

    navState.segments.forEach(seg => {
        L.polyline([seg.ptA, seg.ptB], {
            color: seg.isTramline ? '#F59E0B' : 'rgba(255,255,255,0.55)',
            weight: seg.isTramline ? 3.5 : 1.8,
            dashArray: seg.isTramline ? '10, 5' : '5, 5'
        }).addTo(navLinesLayer);
    });

    const startPt = navState.segments[0]?.ptA || coords[0];
    navTractorMarker = L.marker(startPt, {
        icon: L.divIcon({
            className: 'cabin-tractor-icon',
            html: `<div style="width:42px;height:42px;border-radius:50%;background:#16A34A;border:3px solid #FACC15;box-shadow:0 0 20px rgba(34,197,94,0.95);display:flex;align-items:center;justify-content:center;font-size:22px;transform:translate(-50%,-50%);">🚜</div>`,
            iconSize: [0, 0]
        }),
        zIndexOffset: 1000
    }).addTo(navMap);

    navMap.setView(startPt, 19);
    setTimeout(() => navMap?.invalidateSize(), 120);
}

function buildFieldAbSegments(field, widthM, angleDeg) {
    const coords = field.polygonCoordinates.map(p => [
        Number(Array.isArray(p) ? p[0] : p.lat),
        Number(Array.isArray(p) ? p[1] : p.lng)
    ]).filter(c => c[0] && c[1]);

    const centerLat = coords.reduce((s, c) => s + c[0], 0) / coords.length;
    const centerLng = coords.reduce((s, c) => s + c[1], 0) / coords.length;
    const cosLat = Math.cos((centerLat * Math.PI) / 180);

    const toMeters = ([lat, lng]) => [(lng - centerLng) * 111320 * cosLat, (lat - centerLat) * 111320];
    const toLatLng = ([x, y]) => [centerLat + y / 111320, centerLng + x / (111320 * cosLat)];

    const rad = ((90 - angleDeg) * Math.PI) / 180;
    const cosA = Math.cos(-rad);
    const sinA = Math.sin(-rad);
    const rot = ([x, y]) => [x * cosA - y * sinA, x * sinA + y * cosA];
    const unrot = ([u, v]) => [u * cosA + v * sinA, -u * sinA + v * cosA];

    const rotatedPoly = coords.map(toMeters).map(rot);
    let minV = Infinity, maxV = -Infinity;
    rotatedPoly.forEach(([, v]) => {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
    });

    const tramEvery = navState.tramlineEveryN;
    const tramOffset = tramEvery > 0 ? Math.floor(tramEvery / 2) : 0;
    const margin = Math.min(2.5, widthM * 0.35);
    const segments = [];
    let pIdx = 0;

    for (let v = minV + widthM * 0.5; v <= maxV - widthM * 0.5; v += widthM) {
        const hits = [];
        for (let i = 0; i < rotatedPoly.length; i++) {
            const p1 = rotatedPoly[i];
            const p2 = rotatedPoly[(i + 1) % rotatedPoly.length];
            if ((p1[1] <= v && p2[1] > v) || (p2[1] <= v && p1[1] > v)) {
                hits.push(p1[0] + ((v - p1[1]) / (p2[1] - p1[1])) * (p2[0] - p1[0]));
            }
        }
        hits.sort((a, b) => a - b);
        for (let k = 0; k + 1 < hits.length; k += 2) {
            const u1 = hits[k] + margin;
            const u2 = hits[k + 1] - margin;
            if (u2 > u1 + 2) {
                const a = toLatLng(unrot([u1, v]));
                const b = toLatLng(unrot([u2, v]));
                const isTramline = tramEvery > 0 && ((pIdx - tramOffset) % tramEvery === 0);
                segments.push({
                    passNumber: pIdx + 1,
                    ptA: pIdx % 2 === 0 ? a : b,
                    ptB: pIdx % 2 === 0 ? b : a,
                    isTramline
                });
                pIdx++;
            }
        }
    }
    return segments;
}

function processTractorPosition(lat, lng, speedKmh, forcedPassIdx = null) {
    if (!navMap || navState.segments.length === 0) return;

    if (navState.mode === 'phone' && navState.kalmanLat !== null && forcedPassIdx === null) {
        const alpha = 0.45;
        lat = navState.kalmanLat + alpha * (lat - navState.kalmanLat);
        lng = navState.kalmanLng + alpha * (lng - navState.kalmanLng);
    }
    navState.kalmanLat = lat;
    navState.kalmanLng = lng;
    navState.speedKmh = speedKmh;

    navTractorMarker?.setLatLng([lat, lng]);
    if (navState.followTractor) {
        navMap.panTo([lat, lng], { animate: true, duration: 0.2 });
    }

    const cosLat = Math.cos((lat * Math.PI) / 180);
    let bestIdx = forcedPassIdx !== null ? forcedPassIdx : 0;
    let bestSignedCrossM = 0;

    if (forcedPassIdx !== null && navState.segments[forcedPassIdx]) {
        const seg = navState.segments[forcedPassIdx];
        const dx = (seg.ptB[1] - seg.ptA[1]) * 111320 * cosLat;
        const dy = (seg.ptB[0] - seg.ptA[0]) * 111320;
        const len = Math.max(0.1, Math.hypot(dx, dy));
        const px = (lng - seg.ptA[1]) * 111320 * cosLat;
        const py = (lat - seg.ptA[0]) * 111320;
        bestSignedCrossM = (px * dy - py * dx) / len;
    } else {
        let bestAbsDist = Infinity;
        navState.segments.forEach((seg, idx) => {
            const dx = (seg.ptB[1] - seg.ptA[1]) * 111320 * cosLat;
            const dy = (seg.ptB[0] - seg.ptA[0]) * 111320;
            const len = Math.max(0.1, Math.hypot(dx, dy));
            const px = (lng - seg.ptA[1]) * 111320 * cosLat;
            const py = (lat - seg.ptA[0]) * 111320;
            const signedCross = (px * dy - py * dx) / len;
            const absCross = Math.abs(signedCross);
            if (absCross < bestAbsDist) {
                bestAbsDist = absCross;
                bestSignedCrossM = signedCross;
                bestIdx = idx;
            }
        });
    }

    const activeSeg = navState.segments[bestIdx];

    if (bestIdx !== navState.currentPassIdx) {
        navState.lastPaintPt = null;
        navState.currentPassIdx = bestIdx;
        if (activeSeg) {
            playCabinTone(activeSeg.isTramline ? 'tramline' : 'pass');
        }
    }

    navState.crossTrackM = bestSignedCrossM;

    if (navState.isPainting) {
        if (navState.lastPaintPt) {
            const stepM = Math.hypot(
                (lat - navState.lastPaintPt[0]) * 111320,
                (lng - navState.lastPaintPt[1]) * 111320 * cosLat
            );
            if (stepM >= 0.8 && stepM < 20) {
                paintGroundSwathPolygon(navState.lastPaintPt, [lat, lng], navState.widthM, activeSeg?.isTramline);
                navState.coveredAreaHa += (stepM * navState.widthM) / 10000;
                navState.lastPaintPt = [lat, lng];
            }
        } else {
            navState.lastPaintPt = [lat, lng];
        }
    }

    const tramBanner = document.getElementById('nav-tramline-alert');
    if (activeSeg?.isTramline) {
        tramBanner?.classList.remove('hidden');
        tramBanner.textContent = `🛤️ TECHNOLOGINĖ VĖŽĖ (#${activeSeg.passNumber} VAGA) – UŽDARYKITE VĖŽES PURKŠTUVUI!`;
    } else {
        tramBanner?.classList.add('hidden');
    }

    updateLightbarHud(bestSignedCrossM);
    const totalHa = Math.max(0.1, Number(navState.field.areaHa || 1));
    const clampedHa = Math.min(totalHa, navState.coveredAreaHa);
    const pct = Math.min(100, Math.round((clampedHa / totalHa) * 100));

    const passEl = document.getElementById('nav-hud-pass');
    if (passEl) passEl.textContent = `VAGA #${activeSeg?.passNumber || 1} / ${navState.segments.length}`;
    const spdEl = document.getElementById('nav-hud-speed');
    if (spdEl) spdEl.innerHTML = `${speedKmh.toFixed(1)} <span class="text-xs font-sans text-slate-400">km/h</span>`;
    const areaEl = document.getElementById('nav-hud-area');
    if (areaEl) areaEl.textContent = `${clampedHa.toFixed(2)} / ${totalHa.toFixed(2)} ha (${pct}%)`;
}

function paintGroundSwathPolygon(pt1, pt2, widthM, isTramline) {
    if (!navCoverageLayer) return;
    const cosLat = Math.cos((pt1[0] * Math.PI) / 180);
    const dx = (pt2[1] - pt1[1]) * 111320 * cosLat;
    const dy = (pt2[0] - pt1[0]) * 111320;
    const len = Math.hypot(dx, dy);
    if (len < 0.1) return;

    const halfW = widthM * 0.48;
    const nx = (-dy / len) * halfW;
    const ny = (dx / len) * halfW;

    const dLat = ny / 111320;
    const dLng = nx / (111320 * cosLat);

    const polyCoords = [
        [pt1[0] + dLat, pt1[1] + dLng],
        [pt1[0] - dLat, pt1[1] - dLng],
        [pt2[0] - dLat, pt2[1] - dLng],
        [pt2[0] + dLat, pt2[1] + dLng]
    ];

    L.polygon(polyCoords, {
        stroke: false,
        fillColor: isTramline ? '#F59E0B' : '#22C55E',
        fillOpacity: 0.45,
        interactive: false
    }).addTo(navCoverageLayer);
}

function updateLightbarHud(crossTrackM) {
    const isRtk = navState.mode === 'rtk';
    const stepM = isRtk ? 0.02 : 0.20;
    const stepsOff = Math.max(-5, Math.min(5, Math.round(crossTrackM / stepM)));

    if (Math.abs(stepsOff) >= 3 && Date.now() - navState.lastOffTrackBeepMs > 2800) {
        navState.lastOffTrackBeepMs = Date.now();
        playCabinTone('offtrack');
    }

    for (let i = -5; i <= 5; i++) {
        const el = document.getElementById(`nav-led-${i}`);
        if (!el) continue;
        el.className = 'cnav-led';
        if (i === 0 && Math.abs(stepsOff) <= 1) {
            el.classList.add('is-center-on');
        } else if (stepsOff < 0 && i < 0 && i >= stepsOff) {
            el.classList.add(Math.abs(i) >= 4 ? 'is-danger-on' : 'is-warn-on');
        } else if (stepsOff > 0 && i > 0 && i <= stepsOff) {
            el.classList.add(Math.abs(i) >= 4 ? 'is-danger-on' : 'is-warn-on');
        }
    }

    const txtEl = document.getElementById('nav-cross-track-text');
    const leftEl = document.getElementById('nav-steer-left');
    const rightEl = document.getElementById('nav-steer-right');

    const absValStr = isRtk
        ? `${Math.round(Math.abs(crossTrackM) * 100)} cm`
        : `${Math.abs(crossTrackM).toFixed(2)} m`;

    if (Math.abs(stepsOff) <= 1) {
        if (txtEl) txtEl.innerHTML = `<span style="color:#4ADE80;">🎯 TIKSLIAI VAGOJE (${absValStr})</span>`;
        if (leftEl) leftEl.style.color = "#475569";
        if (rightEl) rightEl.style.color = "#475569";
    } else if (crossTrackM > 0) {
        if (txtEl) txtEl.innerHTML = `<span style="color:#FBBF24;">◀◀ SUKITE KAIRĖN ${absValStr}</span>`;
        if (leftEl) leftEl.style.color = "#FBBF24";
        if (rightEl) rightEl.style.color = "#475569";
    } else {
        if (txtEl) txtEl.innerHTML = `<span style="color:#FBBF24;">SUKITE DEŠINĖN ${absValStr} ▶▶</span>`;
        if (leftEl) leftEl.style.color = "#475569";
        if (rightEl) rightEl.style.color = "#FBBF24";
    }
}

function startDemoDrive() {
    stopNavigatorLoops();
    navState.isDemoRunning = true;
    navState.lastPaintPt = null;
    navState.currentPassIdx = -1;
    navCoverageLayer?.clearLayers();
    navState.coveredAreaHa = 0;

    const btnLbl = document.getElementById('lbl-nav-gps-btn');
    const badge = document.getElementById('nav-hud-gps-badge');
    if (btnLbl) btnLbl.textContent = "Įjungti Tikrą GPS";
    if (badge) badge.textContent = "▶️ Demo važiavimas";

    let passIdx = 0;
    let progress = 0;

    navDemoTimer = setInterval(() => {
        const seg = navState.segments[passIdx];
        if (!seg) return;

        progress += 0.025;
        if (progress > 1) {
            progress = 0;
            passIdx = (passIdx + 1) % navState.segments.length;
            if (passIdx === 0) {
                navCoverageLayer?.clearLayers();
                navState.coveredAreaHa = 0;
            }
            navState.lastPaintPt = null;
            return;
        }

        const lat = seg.ptA[0] + (seg.ptB[0] - seg.ptA[0]) * progress;
        const lng = seg.ptA[1] + (seg.ptB[1] - seg.ptA[1]) * progress;
        const wobbleDeg = Math.sin(progress * Math.PI * 3) * (navState.mode === 'rtk' ? 0.0000007 : 0.000006);
        processTractorPosition(lat + wobbleDeg, lng, 9.6, passIdx);
    }, 120);
}

function startRealPhoneGps() {
    stopNavigatorLoops();
    if (!navigator.geolocation) {
        showBottomToast("Jūsų įrenginys nepalaiko GPS!", "error");
        return;
    }

    navState.isDemoRunning = false;
    navState.lastPaintPt = null;
    navState.currentPassIdx = -1;
    navCoverageLayer?.clearLayers();
    navState.coveredAreaHa = 0;

    const btnLbl = document.getElementById('lbl-nav-gps-btn');
    const badge = document.getElementById('nav-hud-gps-badge');
    if (btnLbl) btnLbl.textContent = "▶️ Demo Režimas";
    if (badge) badge.textContent = "📡 Jungiamas GPS...";

    navWatchId = navigator.geolocation.watchPosition(
        (pos) => {
            const acc = Number(pos.coords.accuracy || 2.0);
            const spdKmh = pos.coords.speed ? pos.coords.speed * 3.6 : 0;

            if (acc <= 0.08 && navState.mode !== 'rtk') {
                navState.mode = 'rtk';
                updateModeButtonsUi();
            }

            if (badge) {
                badge.textContent = acc <= 0.08
                    ? `🟢 RTK FIX (±${Math.round(acc * 100)} cm)`
                    : `📡 Gyvas GPS (±${acc.toFixed(1)} m)`;
            }

            processTractorPosition(pos.coords.latitude, pos.coords.longitude, spdKmh, null);
        },
        () => {
            showBottomToast("Nepavyko gauti GPS signalo. Patikrinkite leidimus.", "warning");
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
    );
}

function stopNavigatorLoops() {
    if (navDemoTimer) {
        clearInterval(navDemoTimer);
        navDemoTimer = null;
    }
    if (navWatchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(navWatchId);
        navWatchId = null;
    }
}