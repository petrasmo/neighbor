// js/ukis/traktoriai/cabin/cabinSections.js
import { isPointInLocalPoly, localXYToLatLng } from './cabinGeometry.js';
import { playCabinTone } from './cabinLightbarAndAudio.js';

export const COVERAGE_CELL_INV = 2; // 0.5 m raiška
export const BOOM_OFFSET_BACK_M = 2.1; // numatytoji atsarginė reikšmė
export const SELF_SWATH_GRACE_STEPS = 7;

/**
 * Grąžina padargo darbinės linijos atstumą nuo RTK antenos metrais:
 *  > 0  = už kabinos (pvz. +2.5 m pakabinamas, +6.0 m prikabinamas purkštuvas)
 *  < 0  = prieš kabiną (pvz. -2.8 m kombaino pjaunamoji)
 */
export function getImplementOffsetM(ctx) {
    const v = Number(ctx?.state?.boomOffsetM);
    return Number.isFinite(v) ? v : BOOM_OFFSET_BACK_M;
}

export function getDefaultSectionCount(widthM) {
    if (widthM >= 24) return 7;
    if (widthM >= 18) return 5;
    if (widthM >= 12) return 5;
    if (widthM >= 6) return 4;
    return 2;
}

export function getCoverageCellKey(x, y) {
    const cx = Math.floor(x * COVERAGE_CELL_INV) + 100000;
    const cy = Math.floor(y * COVERAGE_CELL_INV) + 100000;
    return cx * 200000 + cy;
}

export function clearCoverageData(ctx) {
    ctx.coverage.paintedSwathsLocalM = [];
    ctx.coverage.coverageGrid.clear();
    ctx.coverage.swathStepCounter = 0;
    ctx.map2d.navCoverageLayer?.clearLayers();
    ctx.state.coveredAreaHa = 0;
    ctx.state.savedOverlapHa = 0;
    ctx.state.lastPaintPt = null;
    ctx.state.lastPaintXY = null;
}

export function emitSectionStatesToHardware(ctx, statesBoolArray) {
    const bitArray = statesBoolArray.map(v => (v ? 1 : 0));
    const key = bitArray.join('');
    if (key === ctx.coverage.lastEmittedSectionsKey) return;
    ctx.coverage.lastEmittedSectionsKey = key;

    if (ctx.state.launchMode === 'real' && window.JurgisAndroidBridge && typeof window.JurgisAndroidBridge.setSectionRelays === 'function') {
        try { window.JurgisAndroidBridge.setSectionRelays(JSON.stringify(bitArray)); } catch (e) {}
    }
    try {
        window.dispatchEvent(new CustomEvent('jurgis:sections-changed', {
            detail: {
                launchMode: ctx.state.launchMode,
                states: bitArray,
                reasons: [...ctx.state.sectionReasons],
                activeCount: bitArray.reduce((a, b) => a + b, 0),
                totalCount: bitArray.length
            }
        }));
    } catch (e) {}
}

export function initSectionsState(ctx, count) {
    const s = ctx.state;
    const safeCount = Math.max(1, Math.min(12, Math.round(Number(count) || 5)));
    s.sectionCount = safeCount;
    s.sectionManualMask = new Array(safeCount).fill(true);
    s.sectionStates = new Array(safeCount).fill(s.isPainting);
    s.sectionReasons = new Array(safeCount).fill(s.isPainting ? 'on' : 'master_off');
    ctx.coverage.lastEmittedSectionsKey = '';
    renderSectionsBarUi(ctx);
    updateSectionCountLabelUi(ctx);
    emitSectionStatesToHardware(ctx, s.sectionStates);
}

export function evaluateVirtualSections(ctx, tractorX, tractorY, headingDeg) {
    const s = ctx.state;
    const count = s.sectionCount;
    const widthM = s.widthM;
    const secW = widthM / count;
    const boomOffsetM = getImplementOffsetM(ctx);

    const rad = (headingDeg * Math.PI) / 180;
    const fwdX = Math.sin(rad), fwdY = Math.cos(rad);
    const rightX = Math.cos(rad), rightY = -Math.sin(rad);

    // 0.35 m į priekį nuo padargo linijos – kad sekcija tiksliai spėtų suveikti ties riba
    const checkOffsetBackM = boomOffsetM - 0.35;
    const boomCx = tractorX - fwdX * checkOffsetBackM;
    const boomCy = tractorY - fwdY * checkOffsetBackM;

    const prevStates = s.sectionStates;
    const newStates = new Array(count);
    const newReasons = new Array(count);
    let anyAutoChanged = false;
    let turnedOffByAuto = false;

    const polyLocal = ctx.geo.fieldPolyLocalM;
    const checkPoly = polyLocal.length >= 3 && !ctx.boundaryRec.active;

    for (let i = 0; i < count; i++) {
        if (!s.isPainting) {
            newStates[i] = false; newReasons[i] = 'master_off'; continue;
        }
        if (s.sectionManualMask[i] === false) {
            newStates[i] = false; newReasons[i] = 'manual'; continue;
        }
        if (!s.sectionAutoControl || count <= 1) {
            newStates[i] = true; newReasons[i] = 'on'; continue;
        }

        const offLeft = -widthM * 0.5 + i * secW;
        const samples = [0.22, 0.5, 0.78];
        let coveredHits = 0, outsideHits = 0;

        for (let k = 0; k < samples.length; k++) {
            const latOff = offLeft + secW * samples[k];
            const px = boomCx + rightX * latOff;
            const py = boomCy + rightY * latOff;

            if (checkPoly && !isPointInLocalPoly(px, py, polyLocal)) outsideHits++;

            const stampedStep = ctx.coverage.coverageGrid.get(getCoverageCellKey(px, py));
            if (stampedStep !== undefined && (ctx.coverage.swathStepCounter - stampedStep) > SELF_SWATH_GRACE_STEPS) {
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

    s.sectionStates = newStates;
    s.sectionReasons = newReasons;

    if (anyAutoChanged && Date.now() - s.lastSectionBeepMs > 450) {
        s.lastSectionBeepMs = Date.now();
        playCabinTone(turnedOffByAuto ? 'section_off' : 'section_on', s.soundEnabled);
    }

    updateSectionsBarStatesUi(ctx);
    emitSectionStatesToHardware(ctx, newStates);
}

export function paintGroundSwathBySections(ctx, xy1, xy2, widthM, isTramline) {
    const s = ctx.state;
    const dx = xy2.x - xy1.x, dy = xy2.y - xy1.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.08) return { activeWidthM: 0, savedWidthM: 0 };

    const boomOffsetM = getImplementOffsetM(ctx);
    const ux = dx / len, uy = dy / len;
    const rx = uy, ry = -ux;
    const b1x = xy1.x - ux * boomOffsetM, b1y = xy1.y - uy * boomOffsetM;
    const b2x = xy2.x - ux * boomOffsetM, b2y = xy2.y - uy * boomOffsetM;

    const count = Math.max(1, s.sectionCount);
    const secW = widthM / count;
    ctx.coverage.swathStepCounter++;

    let activeWidthM = 0, savedWidthM = 0, runStart = -1;
    const origin = ctx.geo.fieldOrigin;

    const flushRun = (startIdx, endIdx) => {
        const offL = -widthM * 0.5 + startIdx * secW;
        const offR = -widthM * 0.5 + (endIdx + 1) * secW;
        const p1 = { x: b1x + rx * offL, y: b1y + ry * offL };
        const p2 = { x: b1x + rx * offR, y: b1y + ry * offR };
        const p3 = { x: b2x + rx * offR, y: b2y + ry * offR };
        const p4 = { x: b2x + rx * offL, y: b2y + ry * offL };

        ctx.coverage.paintedSwathsLocalM.push({ p1, p2, p3, p4, isTramline: !!isTramline });
        if (ctx.coverage.paintedSwathsLocalM.length > 6000) ctx.coverage.paintedSwathsLocalM.shift();

        if (ctx.map2d.navCoverageLayer && window.L) {
            L.polygon([
                localXYToLatLng(p1.x, p1.y, origin),
                localXYToLatLng(p2.x, p2.y, origin),
                localXYToLatLng(p3.x, p3.y, origin),
                localXYToLatLng(p4.x, p4.y, origin)
            ], {
                stroke: false,
                fillColor: isTramline ? '#F59E0B' : '#38BDF8',
                fillOpacity: 0.48,
                interactive: false
            }).addTo(ctx.map2d.navCoverageLayer);
        }

        const longSteps = Math.max(1, Math.ceil(len / 0.45));
        const latSpan = offR - offL;
        const latSteps = Math.max(1, Math.ceil(latSpan / 0.45));
        for (let a = 0; a <= longSteps; a++) {
            const tf = a / longSteps;
            const cx = b1x + dx * tf, cy = b1y + dy * tf;
            for (let b = 0; b <= latSteps; b++) {
                const off = offL + (latSpan * b) / latSteps;
                ctx.coverage.coverageGrid.set(getCoverageCellKey(cx + rx * off, cy + ry * off), ctx.coverage.swathStepCounter);
            }
        }
    };

    for (let i = 0; i < count; i++) {
        const isOn = s.sectionStates[i];
        const reason = s.sectionReasons[i];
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

export function prepaintHeadlandRingForDemo(ctx) {
    const ring = ctx.geo.headlandRingsLocalM[0];
    if (!ring || ring.length < 3) return;
    const widthM = ctx.state.widthM, halfW = widthM * 0.5;
    const origin = ctx.geo.fieldOrigin;
    ctx.coverage.swathStepCounter = 1;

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

            ctx.coverage.paintedSwathsLocalM.push({ p1, p2, p3, p4, isTramline: false });
            if (ctx.map2d.navCoverageLayer && window.L) {
                L.polygon([
                    localXYToLatLng(p1.x, p1.y, origin),
                    localXYToLatLng(p2.x, p2.y, origin),
                    localXYToLatLng(p3.x, p3.y, origin),
                    localXYToLatLng(p4.x, p4.y, origin)
                ], { stroke: false, fillColor: '#38BDF8', fillOpacity: 0.42, interactive: false }).addTo(ctx.map2d.navCoverageLayer);
            }

            const segLen = Math.hypot(x2 - x1, y2 - y1);
            const longSteps = Math.max(1, Math.ceil(segLen / 0.45));
            const latSteps = Math.max(1, Math.ceil(widthM / 0.45));
            for (let ls = 0; ls <= longSteps; ls++) {
                const tf = ls / longSteps;
                const cx = x1 + (x2 - x1) * tf, cy = y1 + (y2 - y1) * tf;
                for (let bs = 0; bs <= latSteps; bs++) {
                    const off = -halfW + (widthM * bs) / latSteps;
                    ctx.coverage.coverageGrid.set(getCoverageCellKey(cx + rx * off, cy + ry * off), 1);
                }
            }
        }
    }
    ctx.coverage.swathStepCounter = 50;
}

export function renderSectionsBarUi(ctx) {
    const wrap = document.getElementById('nav-sec-pills-wrap');
    if (!wrap) return;
    wrap.innerHTML = Array.from({ length: ctx.state.sectionCount }, (_, idx) => `
        <button type="button" id="btn-nav-sec-pill-${idx}" class="jd-sec-pill is-on" data-sec-idx="${idx}" title="Sekcija #${idx + 1}">
            ${idx + 1}
        </button>
    `).join('');

    wrap.querySelectorAll('.jd-sec-pill').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.getAttribute('data-sec-idx'), 10);
            if (!Number.isFinite(idx)) return;
            ctx.state.sectionManualMask[idx] = !ctx.state.sectionManualMask[idx];
            evaluateVirtualSections(ctx, ctx.state.tractorX, ctx.state.tractorY, ctx.state.headingDeg);
        });
    });

    updateSectionAutoBtnUi(ctx);
    updateSectionsBarStatesUi(ctx);
}

export function updateSectionAutoBtnUi(ctx) {
    const btn = document.getElementById('btn-nav-sec-auto');
    if (!btn) return;
    if (ctx.state.sectionAutoControl) {
        btn.textContent = 'AUTO: ON';
        btn.style.background = '#15803D'; btn.style.color = '#FFFFFF'; btn.style.borderColor = '#4ADE80';
    } else {
        btn.textContent = 'AUTO: OFF';
        btn.style.background = '#1C241E'; btn.style.color = '#94A3B8'; btn.style.borderColor = '#354539';
    }
}

export function updateSectionCountLabelUi(ctx) {
    const lbl = document.getElementById('lbl-nav-sec-count');
    if (lbl) lbl.textContent = String(ctx.state.sectionCount);
}

export function updateSectionsBarStatesUi(ctx) {
    const s = ctx.state;
    let activeCount = 0;
    for (let i = 0; i < s.sectionCount; i++) {
        const el = document.getElementById(`btn-nav-sec-pill-${i}`);
        if (!el) continue;
        const reason = s.sectionReasons[i] || 'on';
        el.className = 'jd-sec-pill';
        if (reason === 'on') { el.classList.add('is-on'); activeCount++; }
        else if (reason === 'overlap') el.classList.add('is-overlap');
        else if (reason === 'outside') el.classList.add('is-outside');
        else if (reason === 'manual') el.classList.add('is-manual');
        else el.classList.add('is-master-off');
    }
    const sumEl = document.getElementById('lbl-nav-sec-summary');
    if (sumEl) {
        const activeWidth = (s.widthM * (activeCount / Math.max(1, s.sectionCount))).toFixed(1);
        sumEl.textContent = `${activeCount}/${s.sectionCount} • ${activeWidth}m`;
    }
}