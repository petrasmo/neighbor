// js/ukis/traktoriai/cabin/cabinRenderer3D.js
import { localXYToLatLng } from './cabinGeometry.js';
import { getImplementOffsetM } from './cabinSections.js';

export function resize3DCanvas() {
    const canvas = document.getElementById('cabin-nav-3d-canvas');
    const wrap = document.getElementById('cabin-nav-viewport-wrap');
    if (!canvas || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round((wrap.clientWidth || window.innerWidth) * dpr);
    canvas.height = Math.round((wrap.clientHeight || 400) * dpr);
}

export function render3DJohnDeereFrame(ctx) {
    const canvas = document.getElementById('cabin-nav-3d-canvas');
    if (!canvas) return;
    const g = canvas.getContext('2d');
    if (!g) return;

    if (canvas.width < 20 || canvas.height < 20) resize3DCanvas();
    const W = canvas.width, H = canvas.height;
    if (W < 20 || H < 20) return;

    const s = ctx.state;
    const geo = ctx.geo;
    const boomOffsetM = getImplementOffsetM(ctx);

    // Rami, nesiūbuojanti 3D kameros krypties interpoliacija
    let diffH = s.targetHeadingDeg - s.headingDeg;
    while (diffH > 180) diffH -= 360;
    while (diffH < -180) diffH += 360;
    const headingLerp = s.launchMode === 'real' ? 0.12 : 0.22;
    s.headingDeg = (s.headingDeg + diffH * headingLerp + 360) % 360;

    const horizonY = H * 0.15;
    const skyGrad = g.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, '#092452');
    skyGrad.addColorStop(0.65, '#1d69c4');
    skyGrad.addColorStop(1, '#9cd3ff');
    g.fillStyle = skyGrad;
    g.fillRect(0, 0, W, horizonY);

    const groundGrad = g.createLinearGradient(0, horizonY, 0, H);
    groundGrad.addColorStop(0, '#5a6d7e');
    groundGrad.addColorStop(0.08, '#46545d');
    groundGrad.addColorStop(0.35, '#2b3634');
    groundGrad.addColorStop(1, '#1a2420');
    g.fillStyle = groundGrad;
    g.fillRect(0, horizonY, W, H - horizonY);

    g.strokeStyle = 'rgba(186, 230, 253, 0.55)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, horizonY);
    g.lineTo(W, horizonY);
    g.stroke();

    const headingRad = (s.headingDeg * Math.PI) / 180;
    const fwdX = Math.sin(headingRad), fwdY = Math.cos(headingRad);
    const rightX = Math.cos(headingRad), rightY = -Math.sin(headingRad);

    // 🎥 Kamera automatiškai atsitraukia ilgiems prikabinamiems padargams, kad sija visada gražiai matytųsi!
    const extraBackForBoom = Math.max(0, boomOffsetM - 2.2) * 1.15;
    const widthFactor = Math.max(1.0, s.widthM / 11.0);
    const minSafeCamBack = Math.max(8.5, boomOffsetM + 5.2);
    const camBackM = Math.max(minSafeCamBack, (16.5 + (widthFactor - 1.0) * 6.5 + extraBackForBoom) / s.zoom3d);
    const camHeightM = (9.2 + (widthFactor - 1.0) * 3.4 + extraBackForBoom * 0.45) / s.zoom3d;
    const focalPx = Math.min(W, H) * 0.92;

    const worldToCam = (wx, wy) => {
        const dx = wx - s.tractorX, dy = wy - s.tractorY;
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
        g.save();
        g.strokeStyle = strokeStyle;
        g.lineWidth = lineWidth;
        if (dash.length) g.setLineDash(dash);
        g.beginPath();
        g.moveTo(s1.sx, s1.sy);
        g.lineTo(s2.sx, s2.sy);
        g.stroke();
        g.restore();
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
        g.save();
        g.beginPath();
        clipped.forEach((cp, idx) => {
            const sp = projectCamPt(cp.rx, cp.rz);
            if (idx === 0) g.moveTo(sp.sx, sp.sy); else g.lineTo(sp.sx, sp.sy);
        });
        g.closePath();
        if (fillStyle) { g.fillStyle = fillStyle; g.fill(); }
        if (strokeStyle) { g.strokeStyle = strokeStyle; g.lineWidth = lineWidth; g.stroke(); }
        g.restore();
    };

    if (geo.fieldPolyLocalM.length >= 3) {
        drawClippedPoly3D(geo.fieldPolyLocalM, 'rgba(34, 92, 54, 0.34)', '#FACC15', 3);
    }

    geo.headlandRingsLocalM.forEach(ring => {
        for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length];
            drawClippedLine3D(a.x, a.y, b.x, b.y, '#38BDF8', 2.6, [10, 6]);
        }
    });

    if (ctx.boundaryRec.active && ctx.boundaryRec.ptsLocalM.length >= 2) {
        for (let i = 0; i < ctx.boundaryRec.ptsLocalM.length - 1; i++) {
            const a = ctx.boundaryRec.ptsLocalM[i], b = ctx.boundaryRec.ptsLocalM[i + 1];
            drawClippedLine3D(a.x, a.y, b.x, b.y, '#4ADE80', 4, [10, 5]);
        }
    }

    const swaths = ctx.coverage.paintedSwathsLocalM;
    for (let i = 0; i < swaths.length; i++) {
        const sw = swaths[i];
        const dx = sw.p1.x - s.tractorX, dy = sw.p1.y - s.tractorY;
        if (dx * dx + dy * dy > 260 * 260) continue;
        const fillCol = sw.isTramline ? 'rgba(245, 158, 11, 0.55)' : 'rgba(56, 189, 248, 0.54)';
        drawClippedPoly3D([sw.p1, sw.p2, sw.p3, sw.p4], fillCol, 'rgba(125, 211, 252, 0.22)', 0.8);
    }

    geo.abSegmentsLocalM.forEach((seg, idx) => {
        if (idx === s.currentPassIdx) {
            drawClippedLine3D(seg.ax, seg.ay, seg.bx, seg.by, 'rgba(255, 255, 255, 0.28)', 11);
            drawClippedLine3D(seg.ax, seg.ay, seg.bx, seg.by, '#FFFFFF', 4);
        } else if (seg.isTramline) {
            drawClippedLine3D(seg.ax, seg.ay, seg.bx, seg.by, '#F59E0B', 3, [12, 8]);
        } else {
            drawClippedLine3D(seg.ax, seg.ay, seg.bx, seg.by, 'rgba(203, 213, 225, 0.45)', 1.6);
        }
    });

    // 🅰️ Jei pažymėtas Taškas A – piešiame geltoną A žymeklį ir tiesę iki traktoriaus
    if (ctx.quickAb.pointA) {
        const pA = ctx.quickAb.pointA;
        drawClippedLine3D(pA.x, pA.y, s.tractorX, s.tractorY, '#FACC15', 3.5, [10, 6]);
        const camA = worldToCam(pA.x, pA.y);
        if (camA.rz >= 0.8) {
            const spA = projectCamPt(camA.rx, camA.rz);
            g.save();
            g.fillStyle = '#F59E0B';
            g.strokeStyle = '#FFFFFF';
            g.lineWidth = 2;
            g.beginPath();
            g.arc(spA.sx, spA.sy, 11, 0, Math.PI * 2);
            g.fill();
            g.stroke();
            g.fillStyle = '#0F172A';
            g.font = '900 12px monospace';
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText('A', spA.sx, spA.sy);
            g.restore();
        }
    }

    const tractorScreen = projectCamPt(0, camBackM);
    const boomZ = Math.max(1.2, camBackM - boomOffsetM);
    const boomCenterScreen = projectCamPt(0, boomZ);
    const tx = tractorScreen.sx, ty = tractorScreen.sy;
    const scale = Math.max(0.58, Math.min(1.3, (W / 1080) * s.zoom3d));

    const drawImplementHitchAndBoom = () => {
        g.save();
        // Sukabinimo grąžulas / rėmas tarp traktoriaus ir padargo
        g.shadowBlur = 0;
        g.strokeStyle = '#94A3B8';
        g.lineWidth = Math.max(2.5, 3.8 * scale);

        if (boomOffsetM >= 3.8) {
            // Prikabinamas padargas (ilgas V formos grąžulas + ašis)
            const hitchY = ty + 12 * scale;
            const spreadPx = Math.min(28 * scale, Math.abs(boomCenterScreen.sy - hitchY) * 0.45);
            g.beginPath();
            g.moveTo(tx, hitchY);
            g.lineTo(tx - spreadPx, boomCenterScreen.sy);
            g.moveTo(tx, hitchY);
            g.lineTo(tx + spreadPx, boomCenterScreen.sy);
            g.moveTo(tx, hitchY);
            g.lineTo(tx, boomCenterScreen.sy);
            g.stroke();
        } else if (boomOffsetM >= 0) {
            // Pakabinamas padargas už galo
            g.beginPath();
            g.moveTo(tx, ty + 12 * scale);
            g.lineTo(tx, boomCenterScreen.sy);
            g.stroke();
        } else {
            // Priekinis padargas / kombaino pjaunamoji priekyje
            const frontY = ty - 28 * scale;
            g.beginPath();
            g.moveTo(tx - 6 * scale, frontY);
            g.lineTo(tx - 10 * scale, boomCenterScreen.sy);
            g.moveTo(tx + 6 * scale, frontY);
            g.lineTo(tx + 10 * scale, boomCenterScreen.sy);
            g.stroke();
        }

        // Padargo sija su sunumeruotomis sekcijomis
        const secCount = Math.max(1, s.sectionCount);
        const secW = s.widthM / secCount;
        const barThickness = Math.max(7, 10 * scale);

        for (let idx = 0; idx < secCount; idx++) {
            const xLeft = -s.widthM * 0.5 + idx * secW + 0.06;
            const xRight = -s.widthM * 0.5 + (idx + 1) * secW - 0.06;
            const pL = projectCamPt(xLeft, boomZ);
            const pR = projectCamPt(xRight, boomZ);

            const reason = s.sectionReasons[idx] || 'on';
            let secColor = '#22C55E', glowColor = '#22C55E';
            if (reason === 'overlap') { secColor = '#EF4444'; glowColor = '#EF4444'; }
            else if (reason === 'outside') { secColor = '#F59E0B'; glowColor = '#F59E0B'; }
            else if (reason === 'manual' || reason === 'master_off') { secColor = '#64748B'; glowColor = 'transparent'; }

            g.strokeStyle = secColor;
            g.lineWidth = barThickness;
            g.lineCap = 'butt';
            g.shadowColor = glowColor;
            g.shadowBlur = glowColor === 'transparent' ? 0 : 14;
            g.beginPath(); g.moveTo(pL.sx, pL.sy); g.lineTo(pR.sx, pR.sy); g.stroke();

            g.shadowBlur = 0;
            g.fillStyle = '#FFFFFF';
            g.font = `900 ${Math.max(9, Math.round(10 * scale))}px monospace`;
            g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(String(idx + 1), (pL.sx + pR.sx) * 0.5, (pL.sy + pR.sy) * 0.5);
        }
        g.restore();
    };

    const drawTractorSprite = () => {
        g.save();
        g.fillStyle = 'rgba(0, 0, 0, 0.48)';
        g.beginPath(); g.ellipse(tx, ty + 6 * scale, 26 * scale, 32 * scale, 0, 0, Math.PI * 2); g.fill();

        g.fillStyle = '#0f172a'; g.strokeStyle = '#334155'; g.lineWidth = 2;
        const rw = 11 * scale, rh = 26 * scale;
        g.fillRect(tx - 24 * scale, ty - 4 * scale, rw, rh); g.strokeRect(tx - 24 * scale, ty - 4 * scale, rw, rh);
        g.fillRect(tx + 13 * scale, ty - 4 * scale, rw, rh); g.strokeRect(tx + 13 * scale, ty - 4 * scale, rw, rh);

        const fw = 7 * scale, fh = 16 * scale;
        g.fillRect(tx - 18 * scale, ty - 28 * scale, fw, fh); g.fillRect(tx + 11 * scale, ty - 28 * scale, fw, fh);

        g.fillStyle = '#16a34a'; g.strokeStyle = '#86efac'; g.lineWidth = 1.5;
        g.beginPath(); g.roundRect(tx - 10 * scale, ty - 34 * scale, 20 * scale, 30 * scale, 5 * scale); g.fill(); g.stroke();
        g.fillStyle = '#facc15'; g.fillRect(tx - 10 * scale, ty - 26 * scale, 20 * scale, 3 * scale);

        g.fillStyle = '#14532d'; g.strokeStyle = '#4ade80'; g.lineWidth = 2;
        g.beginPath(); g.roundRect(tx - 14 * scale, ty - 10 * scale, 28 * scale, 24 * scale, 6 * scale); g.fill(); g.stroke();
        g.fillStyle = '#38bdf8'; g.fillRect(tx - 11 * scale, ty - 7 * scale, 22 * scale, 6 * scale);

        // Geltonas RTK antenos kupolas ant kabinos stogo
        g.fillStyle = '#facc15'; g.beginPath(); g.arc(tx, ty + 2 * scale, 5.5 * scale, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#14532d'; g.lineWidth = 1.5; g.stroke();
        g.restore();
    };

    // Teisinga 3D piešimo tvarka: jei padargas priekyje – pirmiausia piešiame jį, jei gale – traktorių
    if (boomOffsetM < 0) {
        drawImplementHitchAndBoom();
        drawTractorSprite();
    } else {
        drawTractorSprite();
        drawImplementHitchAndBoom();
    }

    // Rami nuokrypio krypties linija priekyje
    if (Math.abs(s.smoothedCrossTrackM) > 0.07) {
        g.save();
        const lineTarget = projectCamPt(-s.smoothedCrossTrackM, camBackM + 6.5);
        const dangerLimit = s.mode === 'rtk' ? 0.65 : 1.5;
        g.strokeStyle = Math.abs(s.smoothedCrossTrackM) > dangerLimit ? '#ef4444' : '#facc15';
        g.lineWidth = 2.5;
        g.setLineDash([5, 4]);
        g.beginPath();
        g.moveTo(tx, ty - 34 * scale);
        g.lineTo(lineTarget.sx, lineTarget.sy);
        g.stroke();
        g.restore();
    }
}

export function initCabin2DMap(ctx, onUserDragStart) {
    const el = document.getElementById('cabin-nav-leaflet-map');
    if (!el || !window.L) return;
    if (ctx.map2d.navMap) {
        ctx.map2d.navMap.remove();
        ctx.map2d.navMap = null;
    }

    const s = ctx.state;
    const coords = s.field.polygonCoordinates
        .map(p => [Number(Array.isArray(p) ? p[0] : p.lat), Number(Array.isArray(p) ? p[1] : p.lng)])
        .filter(c => c[0] && c[1]);

    const startPt = localXYToLatLng(s.tractorX, s.tractorY, ctx.geo.fieldOrigin);
    const navMap = L.map('cabin-nav-leaflet-map', {
        center: startPt || coords[0],
        zoom: 19,
        maxZoom: 22,
        zoomControl: true
    });

    navMap.on('dragstart', () => {
        if (typeof onUserDragStart === 'function') onUserDragStart();
    });

    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxNativeZoom: 18,
        maxZoom: 22
    }).addTo(navMap);

    ctx.map2d.navMap = navMap;
    ctx.map2d.navCoverageLayer = L.layerGroup().addTo(navMap);
    ctx.map2d.navLinesLayer = L.layerGroup().addTo(navMap);
    ctx.map2d.navBoundaryRecLayer = L.layerGroup().addTo(navMap);
    ctx.map2d.navQuickAbLayer = L.layerGroup().addTo(navMap);

    redraw2DLines(ctx);

    ctx.map2d.navTractorMarker = L.marker(startPt, {
        icon: L.divIcon({
            className: 'cabin-tractor-icon',
            html: `<div style="width:42px;height:42px;border-radius:50%;background:#16A34A;border:3px solid #FACC15;box-shadow:0 0 20px rgba(34,197,94,0.95);display:flex;align-items:center;justify-content:center;font-size:22px;transform:translate(-50%,-50%);">🚜</div>`,
            iconSize: [0, 0]
        }),
        zIndexOffset: 1000
    }).addTo(navMap);

    navMap.setView(startPt, 19);
}

export function redraw2DLines(ctx) {
    if (!ctx.map2d.navLinesLayer || !ctx.state.field || !window.L) return;
    ctx.map2d.navLinesLayer.clearLayers();
    const coords = ctx.state.field.polygonCoordinates
        .map(p => [Number(Array.isArray(p) ? p[0] : p.lat), Number(Array.isArray(p) ? p[1] : p.lng)])
        .filter(c => c[0] && c[1]);

    const fieldPoly = L.polygon(coords, { color: '#FACC15', weight: 3, fillOpacity: 0.04 }).addTo(ctx.map2d.navLinesLayer);
    ctx.map2d.navFieldBounds = fieldPoly.getBounds();

    ctx.geo.headlandRingsLatLng.forEach(ring => {
        L.polyline(ring, { color: '#38BDF8', weight: 2.4, opacity: 0.9, dashArray: '6, 4' }).addTo(ctx.map2d.navLinesLayer);
    });
    ctx.state.segments.forEach(seg => {
        L.polyline([seg.ptA, seg.ptB], {
            color: seg.isTramline ? '#F59E0B' : '#4ADE80',
            weight: seg.isTramline ? 3.5 : 2.0,
            dashArray: seg.isTramline ? '10, 5' : null
        }).addTo(ctx.map2d.navLinesLayer);
    });
}

export function redraw2DQuickAbOverlay(ctx) {
    if (!ctx.map2d.navQuickAbLayer || !window.L) return;
    ctx.map2d.navQuickAbLayer.clearLayers();
    if (!ctx.quickAb.pointA) return;

    const aLL = [ctx.quickAb.pointA.lat, ctx.quickAb.pointA.lng];
    const curLL = localXYToLatLng(ctx.state.tractorX, ctx.state.tractorY, ctx.geo.fieldOrigin);
    L.polyline([aLL, curLL], { color: '#FACC15', weight: 3, dashArray: '8, 6' }).addTo(ctx.map2d.navQuickAbLayer);
    L.marker(aLL, {
        icon: L.divIcon({
            className: 'ab-point-a-pin',
            html: `<div style="background:#F59E0B;color:#0F172A;border:2px solid #FFFFFF;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:12px;transform:translate(-50%,-50%);box-shadow:0 2px 8px rgba(0,0,0,0.7);">A</div>`,
            iconSize: [0, 0]
        })
    }).addTo(ctx.map2d.navQuickAbLayer);
}