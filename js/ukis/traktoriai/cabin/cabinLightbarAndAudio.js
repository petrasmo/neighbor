// js/ukis/traktoriai/cabin/cabinLightbarAndAudio.js

let sharedAudioCtx = null;
let wakeLockRef = null;

export function getAudioCtx(soundEnabled) {
    if (!soundEnabled) return null;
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

export function playCabinTone(type = 'pass', soundEnabled = true) {
    const ctx = getAudioCtx(soundEnabled);
    if (!ctx) return;
    try {
        if (type === 'tramline') {
            [580, 780, 980].forEach((freq, i) => {
                const osc = ctx.createOscillator(), gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.value = freq;
                gain.gain.value = 0.22;
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(ctx.currentTime + i * 0.13);
                osc.stop(ctx.currentTime + i * 0.13 + 0.11);
            });
        } else if (type === 'offtrack') {
            const osc = ctx.createOscillator(), gain = ctx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.value = 320;
            gain.gain.value = 0.12;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.11);
        } else if (type === 'section_off' || type === 'section_on') {
            const osc = ctx.createOscillator(), gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = type === 'section_off' ? 460 : 880;
            gain.gain.value = 0.08;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.055);
        } else {
            const osc = ctx.createOscillator(), gain = ctx.createGain();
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

export async function requestScreenWakeLock() {
    try {
        if ('wakeLock' in navigator) {
            wakeLockRef = await navigator.wakeLock.request('screen');
        }
    } catch (e) {}
}

export function releaseScreenWakeLock() {
    if (wakeLockRef) {
        wakeLockRef.release().catch(() => {});
        wakeLockRef = null;
    }
}

/**
 * Progresyvi (nelinijinė) švieslentė su histereze ir prilaikymu (~5 Hz realiame režime),
 * kad 10 Hz RTK signalas nemirgėtų tarp KAIRĖN / TIESIAI / DEŠINĖN.
 */
export function updateLightbarHud(ctx, crossTrackM, isHeadland = false, forceImmediate = false) {
    const s = ctx.state;
    const txtEl = document.getElementById('nav-cross-track-text');
    const leftEl = document.getElementById('nav-steer-left');
    const rightEl = document.getElementById('nav-steer-right');

    const now = Date.now();
    if (isHeadland) {
        s.lastLightbarHeadland = true;
        s.lastLightbarDir = 0;
        s.lastLightbarUiMs = now;
        for (let i = -7; i <= 7; i++) {
            const el = document.getElementById(`nav-led-${i}`);
            if (!el) continue;
            const dirCls = i < 0 ? 'jd-arrow-left' : (i > 0 ? 'jd-arrow-right' : 'jd-tick-center');
            el.className = `jd-tick ${dirCls}`;
            if (i === 0) el.classList.add('on-green');
        }
        if (txtEl) {
            txtEl.className = 'jd-center-readout';
            txtEl.textContent = '🔄 GALULAUKĖ';
        }
        if (leftEl) { leftEl.style.color = '#334139'; leftEl.style.background = 'transparent'; }
        if (rightEl) { rightEl.style.color = '#334139'; rightEl.style.background = 'transparent'; }
        return;
    }

    const minInterval = s.launchMode === 'real' ? 180 : 60;
    if (!forceImmediate && !s.lastLightbarHeadland && (now - s.lastLightbarUiMs) < minInterval) {
        return;
    }
    s.lastLightbarUiMs = now;
    s.lastLightbarHeadland = false;

    const thresholds = s.mode === 'phone'
        ? [0.20, 0.40, 0.70, 1.10, 1.60, 2.20, 3.00]
        : (s.lightbarProfile === 'precise'
            ? [0.04, 0.09, 0.16, 0.26, 0.40, 0.60, 0.90]
            : [0.08, 0.16, 0.28, 0.45, 0.70, 1.05, 1.50]);

    const absErr = Math.abs(crossTrackM);
    const deadbandThresh = s.lastLightbarDir === 0
        ? thresholds[0] * 1.15
        : thresholds[0] * 0.85;

    let magSteps = 0;
    if (absErr >= deadbandThresh) {
        magSteps = 1;
        for (let t = 1; t < thresholds.length; t++) {
            if (absErr >= thresholds[t]) magSteps = t + 1;
        }
    }

    const steerSign = crossTrackM > 0 ? -1 : 1; // > 0 (dešinėje nuo linijos) => sukti KAIRĖN (-1)
    const steerSteps = magSteps === 0 ? 0 : steerSign * Math.min(7, magSteps);
    s.lastLightbarDir = steerSteps === 0 ? 0 : (steerSteps < 0 ? -1 : 1);

    if (Math.abs(steerSteps) >= 5 && now - s.lastOffTrackBeepMs > 2800) {
        s.lastOffTrackBeepMs = now;
        playCabinTone('offtrack', s.soundEnabled);
    }

    for (let i = -7; i <= 7; i++) {
        const el = document.getElementById(`nav-led-${i}`);
        if (!el) continue;
        const dirCls = i < 0 ? 'jd-arrow-left' : (i > 0 ? 'jd-arrow-right' : 'jd-tick-center');
        el.className = `jd-tick ${dirCls}`;
        if (i === 0 && steerSteps === 0) {
            el.classList.add('on-green');
        } else if (steerSteps < 0 && i < 0 && i >= steerSteps) {
            el.classList.add(Math.abs(i) >= 5 ? 'on-red' : 'on-yellow');
        } else if (steerSteps > 0 && i > 0 && i <= steerSteps) {
            el.classList.add(Math.abs(i) >= 5 ? 'on-red' : 'on-yellow');
        }
    }

    const absCm = Math.round(absErr * 100);
    const valStr = absCm < 100 ? `${absCm} cm` : `${absErr.toFixed(2)} m`;

    if (txtEl) {
        txtEl.className = 'jd-center-readout';
        if (steerSteps === 0) {
            txtEl.textContent = `🎯 TIESIAI • ${absCm} cm`;
            if (leftEl) { leftEl.style.color = '#334139'; leftEl.style.background = 'transparent'; }
            if (rightEl) { rightEl.style.color = '#334139'; rightEl.style.background = 'transparent'; }
        } else if (steerSteps < 0) {
            txtEl.classList.add(Math.abs(steerSteps) >= 5 ? 'is-danger' : 'is-warn');
            txtEl.textContent = `⬅️ KAIRĖN • ${valStr}`;
            if (leftEl) { leftEl.style.color = '#0F172A'; leftEl.style.background = '#FACC15'; }
            if (rightEl) { rightEl.style.color = '#334139'; rightEl.style.background = 'transparent'; }
        } else {
            txtEl.classList.add(Math.abs(steerSteps) >= 5 ? 'is-danger' : 'is-warn');
            txtEl.textContent = `${valStr} • DEŠINĖN ➡️`;
            if (leftEl) { leftEl.style.color = '#334139'; leftEl.style.background = 'transparent'; }
            if (rightEl) { rightEl.style.color = '#0F172A'; rightEl.style.background = '#FACC15'; }
        }
    }
}