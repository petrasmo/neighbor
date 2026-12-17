// js/ukis/traktoriai/cabin/cabinGeometry.js

export function latLngToLocalXY(lat, lng, fieldOrigin) {
    return {
        x: (lng - fieldOrigin.lng) * 111320 * fieldOrigin.cosLat,
        y: (lat - fieldOrigin.lat) * 111320
    };
}

export function localXYToLatLng(x, y, fieldOrigin) {
    return [
        fieldOrigin.lat + y / 111320,
        fieldOrigin.lng + x / (111320 * fieldOrigin.cosLat)
    ];
}

export function isPointInLocalPoly(px, py, poly) {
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

export function buildInsetPolygonMeters(poly, insetM) {
    if (!poly || poly.length < 3 || insetM <= 0) return poly;
    let area2 = 0;
    for (let i = 0; i < poly.length; i++) {
        const p1 = poly[i], p2 = poly[(i + 1) % poly.length];
        area2 += p1[0] * p2[1] - p2[0] * p1[1];
    }
    const sign = area2 >= 0 ? 1 : -1;
    const n = poly.length;
    const offsetLines = [];
    for (let i = 0; i < n; i++) {
        const p1 = poly[i], p2 = poly[(i + 1) % n];
        const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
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
        const a1 = l1.p2[1] - l1.p1[1], b1 = l1.p1[0] - l1.p2[0], c1 = a1 * l1.p1[0] + b1 * l1.p1[1];
        const a2 = l2.p2[1] - l2.p1[1], b2 = l2.p1[0] - l2.p2[0], c2 = a2 * l2.p1[0] + b2 * l2.p1[1];
        const det = a1 * b2 - a2 * b1;
        if (Math.abs(det) < 1e-6) {
            result.push(l2.p1);
        } else {
            const ix = (b2 * c1 - b1 * c2) / det;
            const iy = (a1 * c2 - a2 * c1) / det;
            if (Math.hypot(ix - l2.p1[0], iy - l2.p1[1]) > insetM * 2.5) {
                result.push(l1.p2);
                result.push(l2.p1);
            } else {
                result.push([ix, iy]);
            }
        }
    }
    return result;
}

export function getLineIntervalsInPoly(rotatedPoly, v) {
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

export function intersectIntervals(aList, bList) {
    const res = [];
    for (const [a1, a2] of aList) {
        for (const [b1, b2] of bList) {
            const s = Math.max(a1, b1), e = Math.min(a2, b2);
            if (e > s) res.push([s, e]);
        }
    }
    return res;
}

export function buildFieldAbSegments(field, widthM, angleDeg, shiftOffsetM = 0, headlandRings = 1, tramlineEveryN = 0) {
    const coords = (field?.polygonCoordinates || [])
        .map(p => [Number(Array.isArray(p) ? p[0] : p.lat), Number(Array.isArray(p) ? p[1] : p.lng)])
        .filter(c => Number.isFinite(c[0]) && Number.isFinite(c[1]) && (c[0] !== 0 || c[1] !== 0));

    const centerLat = coords.reduce((s, c) => s + c[0], 0) / Math.max(1, coords.length);
    const centerLng = coords.reduce((s, c) => s + c[1], 0) / Math.max(1, coords.length);
    const cosLat = Math.cos((centerLat * Math.PI) / 180);
    const fieldOrigin = { lat: centerLat, lng: centerLng, cosLat };

    const toMeters = ([lat, lng]) => [(lng - centerLng) * 111320 * cosLat, (lat - centerLat) * 111320];
    const toLatLng = ([x, y]) => [centerLat + y / 111320, centerLng + x / (111320 * cosLat)];

    const polyMeters = coords.map(toMeters);
    const fieldPolyLocalM = polyMeters.map(m => ({ x: m[0], y: m[1] }));

    const headlandRingsLocalM = [];
    const headlandRingsLatLng = [];
    for (let r = 0; r < headlandRings; r++) {
        const ringPoly = buildInsetPolygonMeters(polyMeters, (r + 0.5) * widthM);
        if (ringPoly.length >= 3) {
            headlandRingsLocalM.push(ringPoly.map(p => ({ x: p[0], y: p[1] })));
            headlandRingsLatLng.push([...ringPoly.map(toLatLng), toLatLng(ringPoly[0])]);
        }
    }

    const innerWorkPolyMeters = headlandRings > 0
        ? buildInsetPolygonMeters(polyMeters, (headlandRings - 0.5) * widthM)
        : polyMeters;
    const workPoly = innerWorkPolyMeters.length >= 3 ? innerWorkPolyMeters : polyMeters;

    const rad = ((90 - angleDeg) * Math.PI) / 180;
    const cosA = Math.cos(-rad), sinA = Math.sin(-rad);
    const rot = ([x, y]) => [x * cosA - y * sinA, x * sinA + y * cosA];
    const unrot = ([u, v]) => [u * cosA + v * sinA, -u * sinA + v * cosA];

    const rotatedWorkPoly = workPoly.map(rot);
    const outerSafePoly = buildInsetPolygonMeters(polyMeters, 0.05);
    const rotatedOuterSafePoly = (outerSafePoly.length >= 3 ? outerSafePoly : polyMeters).map(rot);

    let minV = Infinity, maxV = -Infinity;
    rotatedOuterSafePoly.forEach(([, v]) => {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
    });

    const tramOffset = tramlineEveryN > 0 ? Math.floor(tramlineEveryN / 2) : 0;
    const halfSafe = widthM * 0.49;
    const segments = [];
    const abSegmentsLocalM = [];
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
                const isTramline = tramlineEveryN > 0 && ((rowIdx - tramOffset) % tramlineEveryN === 0);
                segments.push({
                    passNumber: pIdx + 1,
                    ptA: stableFlip ? b : a,
                    ptB: stableFlip ? a : b,
                    isTramline
                });
                abSegmentsLocalM.push({
                    passNumber: pIdx + 1,
                    ax: stableFlip ? xyB[0] : xyA[0],
                    ay: stableFlip ? xyB[1] : xyA[1],
                    bx: stableFlip ? xyA[0] : xyB[0],
                    by: stableFlip ? xyA[1] : xyB[1],
                    isTramline
                });
                pIdx++;
            }
        }
        if (rowHasValidSeg) rowIdx++;
    }

    return {
        fieldOrigin,
        fieldPolyLocalM,
        headlandRingsLocalM,
        headlandRingsLatLng,
        segments,
        abSegmentsLocalM
    };
}

export function simplifyPointsDP(pts, eps = 1.2) {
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
            keep[idx] = true;
            dp(arr, start, idx, epsSq, keep);
            dp(arr, idx, end, epsSq, keep);
        }
    };
    const keep = new Array(pts.length).fill(false);
    keep[0] = true;
    keep[pts.length - 1] = true;
    dp(pts, 0, pts.length - 1, eps * eps, keep);
    return pts.filter((_, i) => keep[i]);
}

export function calcLongestEdgeDeg(coords) {
    const pts = (coords || [])
        .map(p => [Number(Array.isArray(p) ? p[0] : p.lat), Number(Array.isArray(p) ? p[1] : p.lng)])
        .filter(c => c[0] && c[1]);
    if (pts.length < 2) return 90;
    let maxDist = -1, bestAngle = 90;
    const cosLat = Math.cos((pts[0][0] * Math.PI) / 180);
    for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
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

export function calcSignedCrossTrack(lat, lng, seg, targetHeadingDeg, cosLat) {
    const dx = (seg.ptB[1] - seg.ptA[1]) * 111320 * cosLat;
    const dy = (seg.ptB[0] - seg.ptA[0]) * 111320;
    const len = Math.max(0.1, Math.hypot(dx, dy));
    const px = (lng - seg.ptA[1]) * 111320 * cosLat;
    const py = (lat - seg.ptA[0]) * 111320;
    const segHeading = (Math.atan2(dx, dy) * 180) / Math.PI;
    const angleDiff = Math.abs(((targetHeadingDeg - segHeading + 540) % 360) - 180);
    const dirSign = angleDiff > 90 ? -1 : 1;
    return ((px * dy - py * dx) / len) * dirSign;
}