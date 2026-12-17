// js/ukis/traktoriai/cabin/cabinDemoController.js
import { localXYToLatLng } from './cabinGeometry.js';
import { clearCoverageData, prepaintHeadlandRingForDemo } from './cabinSections.js';

export function renderPublicDemoToolbarUi(ctx) {
    const bar = document.getElementById('nav-public-demo-bar');
    const wrap = document.getElementById('nav-demo-presets-wrap');
    const ctaBtn = document.getElementById('btn-nav-demo-hardware-cta');
    if (!bar || !wrap) return;

    if (ctx.state.launchMode !== 'demo') {
        bar.style.display = 'none';
        return;
    }

    bar.style.display = 'flex';
    if (ctaBtn) ctaBtn.style.display = ctx.state.isPublicDemo ? 'inline-flex' : 'none';

    if (!ctx.state.isPublicDemo || !ctx.state.demoPresets.length) {
        wrap.innerHTML = `<span style="font-size:11px;color:#94A3B8;font-weight:700;">🎮 Klaviatūra (W/A/S/D) arba:</span>`;
        return;
    }

    wrap.innerHTML = ctx.state.demoPresets.map(p => {
        const active = p.id === ctx.state.activePresetId;
        return `<button type="button" data-demo-preset="${p.id}" style="height:28px;padding:0 9px;border-radius:8px;font-size:11px;font-weight:800;cursor:pointer;white-space:nowrap;border:1px solid ${active ? '#4ADE80' : '#334237'};background:${active ? '#2E7D32' : '#1C241E'};color:${active ? '#FFFFFF' : '#CBD5E1'};">${p.label}</button>`;
    }).join('');

    wrap.querySelectorAll('[data-demo-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            const pid = btn.getAttribute('data-demo-preset');
            if (pid && typeof ctx.state.onSelectDemoPreset === 'function') {
                ctx.state.onSelectDemoPreset(pid);
            }
        });
    });
}

export function updateManualDriveBtnUi(ctx) {
    const btn = document.getElementById('btn-nav-manual-drive');
    const pad = document.getElementById('nav-manual-drive-pad');
    const isDemo = ctx.state.launchMode === 'demo';
    const isActive = isDemo && ctx.manualDrive.active;

    if (btn) {
        btn.textContent = isActive ? '🤖 Auto-Demo' : '🎮 Vairuoti pačiam';
        btn.style.background = isActive ? '#0284C7' : '#1E293B';
        btn.style.color = '#FFFFFF';
    }
    if (pad) {
        pad.classList.toggle('is-active', isActive);
        if (!isDemo) pad.style.display = 'none';
    }
}

export function stopManualDrive(ctx) {
    ctx.manualDrive.active = false;
    ctx.manualDrive.speedMs = 0;
    ctx.manualDrive.keys = { up: false, down: false, left: false, right: false };
    if (ctx.manualDrive.timer) {
        clearInterval(ctx.manualDrive.timer);
        ctx.manualDrive.timer = null;
    }
    updateManualDriveBtnUi(ctx);
}

export function stopDemoDrive(ctx) {
    if (ctx.demo.timer) {
        clearInterval(ctx.demo.timer);
        ctx.demo.timer = null;
    }
    ctx.state.isDemoRunning = false;
    ctx.state.isDemoPaused = false;
}

export function startDemoDrive(ctx, hooks) {
    if (ctx.state.launchMode !== 'demo') return;

    hooks.stopAllStreams();
    const s = ctx.state;
    s.isDemoRunning = true;
    s.isDemoPaused = false;
    s.prevX = null;
    s.prevY = null;
    s.currentPassIdx = -1;
    clearCoverageData(ctx);
    if (s.prepaintHeadland) prepaintHeadlandRingForDemo(ctx);

    hooks.updatePrimaryDockButtonUi();

    const badge = document.getElementById('nav-hud-gps-badge');
    if (badge) badge.style.display = 'none';

    const steps = [];
    const cosLat = ctx.geo.fieldOrigin.cosLat;

    if (s.demoIncludeHeadland && !s.prepaintHeadland && ctx.geo.headlandRingsLatLng.length > 0) {
        ctx.geo.headlandRingsLatLng.forEach(ring => {
            for (let i = 0; i < ring.length - 1; i++) {
                const a = ring[i], b = ring[i + 1];
                const lenM = Math.hypot((b[1] - a[1]) * 111320 * cosLat, (b[0] - a[0]) * 111320);
                if (lenM > 0.4) steps.push({ type: 'headland', ptA: a, ptB: b, lenM, newGroup: i === 0 });
            }
        });
    }

    s.segments.forEach((_, idx) => {
        steps.push({ type: 'pass', passIdx: idx, newGroup: true });
    });

    if (steps.length === 0) return;

    ctx.demo.steps = steps;
    ctx.demo.stepIdx = 0;
    ctx.demo.distOnStep = 0;

    if (s.prepaintHeadland && s.demoStartBeforeEndM > 0 && s.segments.length > 0) {
        const mid = Math.floor(s.segments.length * 0.45);
        let chosenStepIdx = steps.findIndex((st, idx) => idx >= mid && st.type === 'pass' && s.segments[st.passIdx].ptB[0] > s.segments[st.passIdx].ptA[0]);
        if (chosenStepIdx < 0) {
            chosenStepIdx = steps.findIndex(st => st.type === 'pass' && s.segments[st.passIdx].ptB[0] > s.segments[st.passIdx].ptA[0]);
        }
        if (chosenStepIdx >= 0) {
            const seg = s.segments[steps[chosenStepIdx].passIdx];
            const lenM = Math.hypot((seg.ptB[1] - seg.ptA[1]) * 111320 * cosLat, (seg.ptB[0] - seg.ptA[0]) * 111320);
            ctx.demo.stepIdx = chosenStepIdx;
            ctx.demo.distOnStep = Math.max(0, lenM - s.demoStartBeforeEndM);
        }
    }

    const speedMetersPerTick = 0.85;

    ctx.demo.timer = setInterval(() => {
        if (s.isDemoPaused) return;
        const st = ctx.demo.steps[ctx.demo.stepIdx];
        if (!st) return;

        let ptA, ptB, lenM;
        if (st.type === 'headland') {
            ptA = st.ptA; ptB = st.ptB; lenM = st.lenM;
        } else {
            const seg = s.segments[st.passIdx];
            if (!seg) {
                ctx.demo.distOnStep = 0;
                ctx.demo.stepIdx = (ctx.demo.stepIdx + 1) % ctx.demo.steps.length;
                return;
            }
            ptA = seg.ptA; ptB = seg.ptB;
            lenM = Math.max(1, Math.hypot((ptB[1] - ptA[1]) * 111320 * cosLat, (ptB[0] - ptA[0]) * 111320));
        }

        ctx.demo.distOnStep += speedMetersPerTick;
        if (ctx.demo.distOnStep > lenM) {
            ctx.demo.distOnStep = 0;
            ctx.demo.stepIdx = (ctx.demo.stepIdx + 1) % ctx.demo.steps.length;
            const nextSt = ctx.demo.steps[ctx.demo.stepIdx];
            if (ctx.demo.stepIdx === 0) {
                clearCoverageData(ctx);
                if (s.prepaintHeadland) prepaintHeadlandRingForDemo(ctx);
                s.prevX = null; s.prevY = null;
            } else if (nextSt.newGroup) {
                s.lastPaintPt = null; s.lastPaintXY = null;
                s.prevX = null; s.prevY = null;
            }
            return;
        }

        const t = Math.min(1, ctx.demo.distOnStep / lenM);
        const lat = ptA[0] + (ptB[0] - ptA[0]) * t;
        const lng = ptA[1] + (ptB[1] - ptA[1]) * t;
        const wobbleDeg = st.type === 'headland'
            ? 0
            : Math.sin(t * Math.PI * 4) * (s.mode === 'rtk' ? 0.0000004 : 0.000004);

        hooks.processTractorPosition(lat + wobbleDeg, lng, 9.6, st.type === 'headland' ? 'headland' : st.passIdx);
    }, 55);
}

export function startManualDriveMode(ctx, hooks) {
    if (ctx.state.launchMode !== 'demo') return;

    hooks.stopAllStreams();
    ctx.state.isDemoRunning = false;
    ctx.state.isDemoPaused = false;
    ctx.manualDrive.active = true;
    ctx.manualDrive.speedMs = 0;
    updateManualDriveBtnUi(ctx);
    hooks.updatePrimaryDockButtonUi();

    const badge = document.getElementById('nav-hud-gps-badge');
    if (badge) badge.style.display = 'none';

    const dt = 0.045;
    ctx.manualDrive.timer = setInterval(() => {
        if (!ctx.manualDrive.active || ctx.state.launchMode !== 'demo') return;

        let targetSpeed = 0;
        if (ctx.manualDrive.keys.up) targetSpeed = 3.8;
        else if (ctx.manualDrive.keys.down) targetSpeed = -1.9;

        ctx.manualDrive.speedMs += (targetSpeed - ctx.manualDrive.speedMs) * 0.28;
        if (Math.abs(ctx.manualDrive.speedMs) < 0.03 && targetSpeed === 0) ctx.manualDrive.speedMs = 0;

        const turnRateDeg = Math.abs(ctx.manualDrive.speedMs) > 0.2 ? 38 : 24;
        const steerSign = ctx.manualDrive.speedMs < -0.15 ? -1 : 1;
        if (ctx.manualDrive.keys.left) {
            ctx.state.targetHeadingDeg = (ctx.state.targetHeadingDeg - turnRateDeg * dt * steerSign + 360) % 360;
        }
        if (ctx.manualDrive.keys.right) {
            ctx.state.targetHeadingDeg = (ctx.state.targetHeadingDeg + turnRateDeg * dt * steerSign + 360) % 360;
        }

        const hdgRad = (ctx.state.targetHeadingDeg * Math.PI) / 180;
        const stepM = ctx.manualDrive.speedMs * dt;
        const nextX = ctx.state.tractorX + Math.sin(hdgRad) * stepM;
        const nextY = ctx.state.tractorY + Math.cos(hdgRad) * stepM;
        const [nextLat, nextLng] = localXYToLatLng(nextX, nextY, ctx.geo.fieldOrigin);

        const savedPaintState = ctx.state.isPainting;
        if (ctx.manualDrive.speedMs < -0.1) ctx.state.isPainting = false;
        hooks.processTractorPosition(nextLat, nextLng, Math.abs(ctx.manualDrive.speedMs) * 3.6, null, ctx.state.targetHeadingDeg);
        ctx.state.isPainting = savedPaintState;
    }, 45);
}

export function bindManualDriveControls(ctx, hooks) {
    if (ctx.manualDrive.keyListenersBound) return;
    ctx.manualDrive.keyListenersBound = true;

    const mapKey = (e) => {
        const k = e.key.toLowerCase();
        if (k === 'arrowup' || k === 'w') return 'up';
        if (k === 'arrowdown' || k === 's') return 'down';
        if (k === 'arrowleft' || k === 'a') return 'left';
        if (k === 'arrowright' || k === 'd') return 'right';
        return null;
    };

    window.addEventListener('keydown', (e) => {
        if (ctx.state.launchMode !== 'demo') return;
        const modal = document.getElementById('tractor-cabin-nav-modal');
        if (!modal || modal.style.display === 'none') return;
        if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;

        const dir = mapKey(e);
        if (!dir) return;
        e.preventDefault();
        if (!ctx.manualDrive.active) startManualDriveMode(ctx, hooks);
        ctx.manualDrive.keys[dir] = true;
    });

    window.addEventListener('keyup', (e) => {
        const dir = mapKey(e);
        if (dir) ctx.manualDrive.keys[dir] = false;
    });

    document.querySelectorAll('.jd-pad-btn').forEach(btn => {
        const dir = btn.getAttribute('data-drive-key');
        const setDown = (ev) => {
            if (ctx.state.launchMode !== 'demo') return;
            ev.preventDefault();
            if (!ctx.manualDrive.active) startManualDriveMode(ctx, hooks);
            ctx.manualDrive.keys[dir] = true;
            btn.classList.add('is-pressed');
        };
        const setUp = (ev) => {
            ev.preventDefault();
            ctx.manualDrive.keys[dir] = false;
            btn.classList.remove('is-pressed');
        };
        btn.addEventListener('pointerdown', setDown);
        btn.addEventListener('pointerup', setUp);
        btn.addEventListener('pointerleave', setUp);
        btn.addEventListener('pointercancel', setUp);
    });
}