// js/ukis/traktoriai/tractorHistoryCalendar.js

let historyPlaybackTimer = null;
let loadedHistoryPoints = [];
let isViewingHistoryMode = false;

const calendarState = {
    selectedDateStr: '',
    viewYear: 2026,
    viewMonth: 11, // 0-11
    availableDaysMap: {}
};

const LT_MONTH_NAMES = [
    'Sausis', 'Vasaris', 'Kovas', 'Balandis', 'Gegužė', 'Birželis',
    'Liepa', 'Rugpjūtis', 'Rugsėjis', 'Spalis', 'Lapkritis', 'Gruodis'
];

export function formatDateObjToYMD(d) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Vilnius',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(d);
    const y = parts.find(p => p.type === 'year')?.value || d.getFullYear();
    const m = parts.find(p => p.type === 'month')?.value || '01';
    const day = parts.find(p => p.type === 'day')?.value || '01';
    return `${y}-${m}-${day}`;
}

export function getTodayYMD() {
    return formatDateObjToYMD(new Date());
}

export function formatGpsTimestamp(ts) {
    if (!ts) return 'Laukiama signalo';
    try {
        const d = new Date(ts);
        if (isNaN(d.getTime())) return 'Gyvas signalas';
        const ymd = formatDateObjToYMD(d);
        const timeStr = d.toLocaleTimeString('lt-LT', {
            timeZone: 'Europe/Vilnius',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        return `${ymd} ${timeStr}`;
    } catch (e) {
        return 'Gyvas signalas';
    }
}

export function stopHistoryPlayback() {
    if (historyPlaybackTimer) {
        clearInterval(historyPlaybackTimer);
        historyPlaybackTimer = null;
    }
}

export function isInHistoryMode() {
    return isViewingHistoryMode;
}

export function setHistoryMode(val) {
    isViewingHistoryMode = !!val;
}

export function renderHistoryBarHtml(todayYmd) {
    return `
        <!-- 📅 GPS ISTORIJOS IR PLAYBACK VALDIKLIS -->
        <div id="jurgis-history-bar" class="bg-tractorSurface border-t border-tractorBorder px-3 sm:px-4 py-2.5 hidden flex-col gap-2 text-xs shrink-0 relative">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 relative">
                    <span class="font-extrabold uppercase text-green-400 text-[11px]">📅 Istorija:</span>

                    <div class="relative">
                        <button type="button" id="btn-open-ymd-calendar" class="h-8 px-2.5 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-lg font-mono font-bold text-xs flex items-center gap-1.5 cursor-pointer transition" style="color: var(--text-main);">
                            <span>📆</span>
                            <span id="lbl-selected-ymd-date">${todayYmd}</span>
                            <span class="text-slate-400 text-[10px]">▾</span>
                        </button>
                        <input type="hidden" id="inp-gps-history-date" value="${todayYmd}">
                    </div>

                    <button type="button" id="btn-load-gps-history" class="h-8 px-2.5 sm:px-3 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-lg text-[11px] uppercase cursor-pointer transition">
                        🔍 Rodyti maršrutą
                    </button>
                    <button type="button" id="btn-back-to-live-gps" class="h-8 px-2.5 bg-tractorBg hover:bg-tractorCard border border-tractorBorder text-green-400 font-bold rounded-lg text-[11px] cursor-pointer transition hidden">
                        🟢 Gyvas GPS
                    </button>
                </div>
                <div id="history-day-stats-badge" class="font-mono text-[11px] text-amber-400 font-bold hidden"></div>
            </div>

            <!-- PLAYBACK SLANKIKLIS -->
            <div id="history-playback-controls" class="hidden items-center gap-2.5 pt-1.5 border-t border-tractorBorder/50">
                <button type="button" id="btn-play-history-track" class="h-8 px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-lg text-[11px] uppercase cursor-pointer shrink-0">
                    ▶️ Atkurti
                </button>
                <input type="range" id="slider-history-playback" min="0" max="100" value="0" class="w-full accent-tractorPrimary cursor-pointer h-2 bg-zinc-800 rounded-lg">
                <span id="lbl-history-playback-time" class="font-mono font-bold text-green-400 shrink-0 text-[11px] text-right" style="min-width: 115px;">00:00:00 • 0.0 km/h</span>
            </div>
        </div>
    `;
}

export function renderCalendarPopupHtml(todayYmd) {
    return `
        <!-- 📆 FIXED IŠŠOKANTIS YYYY-MM-DD KALENDORIUS -->
        <div id="ymd-calendar-popup" class="hidden" style="position: fixed; z-index: 99999; width: 280px; background: var(--bg-surface, #131c15); border: 2px solid #22c55e; border-radius: 16px; padding: 14px; box-shadow: 0 20px 50px rgba(0,0,0,0.9);">
            <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid rgba(255,255,255,0.12); padding-bottom: 8px; margin-bottom: 8px;">
                <button type="button" id="cal-prev-month" style="width: 30px; height: 30px; border-radius: 8px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.15); color: #fff; font-weight: bold; cursor: pointer;">◀</button>
                <strong id="cal-month-year-label" class="font-oswald" style="font-size: 15px; text-transform: uppercase; letter-spacing: 0.05em; color: #fff;">Gruodis 2026</strong>
                <button type="button" id="cal-next-month" style="width: 30px; height: 30px; border-radius: 8px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.15); color: #fff; font-weight: bold; cursor: pointer;">▶</button>
            </div>
            <div style="display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; text-align: center; font-size: 11px; font-weight: 800; color: #94a3b8; margin-bottom: 6px;">
                <span>Pr</span><span>An</span><span>Tr</span><span>Kt</span><span>Pn</span><span>Št</span><span>Sk</span>
            </div>
            <div id="cal-days-grid" style="display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; text-align: center; font-size: 12px; font-family: monospace;"></div>
            <div style="padding-top: 10px; margin-top: 8px; border-top: 1px solid rgba(255,255,255,0.12); display: flex; justify-content: space-between; align-items: center; font-size: 11px;">
                <button type="button" id="cal-btn-today" style="color: #4ade80; font-weight: 800; cursor: pointer; background: none; border: none;">Šiandien (${todayYmd})</button>
                <button type="button" id="cal-btn-close" style="color: #94a3b8; font-weight: 700; cursor: pointer; background: none; border: none;">Uždaryti ✕</button>
            </div>
        </div>
    `;
}

function renderPopupCalendarGrid(onSelectDateCallback) {
    const gridEl = document.getElementById('cal-days-grid');
    const titleEl = document.getElementById('cal-month-year-label');
    if (!gridEl || !titleEl) return;

    const y = calendarState.viewYear;
    const m = calendarState.viewMonth;
    titleEl.textContent = `${LT_MONTH_NAMES[m]} ${y}`;

    const firstDayOfMonth = new Date(y, m, 1).getDay();
    const startOffset = (firstDayOfMonth + 6) % 7;
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const todayStr = getTodayYMD();

    let html = '';
    for (let i = 0; i < startOffset; i++) {
        html += `<div style="height: 32px;"></div>`;
    }

    for (let day = 1; day <= daysInMonth; day++) {
        const ymd = `${y}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const isSelected = ymd === calendarState.selectedDateStr;
        const isToday = ymd === todayStr;
        const hasTrack = !!calendarState.availableDaysMap[ymd];

        let btnStyle = 'height: 32px; border-radius: 8px; display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: pointer; position: relative; font-size: 12px; ';
        if (isSelected) {
            btnStyle += 'background: #16a34a; color: #ffffff; font-weight: 900; border: 1.5px solid #4ade80;';
        } else if (hasTrack) {
            btnStyle += 'background: rgba(34, 197, 94, 0.2); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.5); font-weight: 800;';
        } else if (isToday) {
            btnStyle += 'background: rgba(245, 158, 11, 0.15); color: #fbbf24; border: 1px solid #f59e0b; font-weight: 800;';
        } else {
            btnStyle += 'background: rgba(255, 255, 255, 0.04); color: #cbd5e1; border: 1px solid transparent;';
        }

        html += `
            <button type="button" data-cal-ymd="${ymd}" style="${btnStyle}" title="${hasTrack ? `Važiuota: ${calendarState.availableDaysMap[ymd].distanceKm || 0} km` : ymd}">
                <span>${day}</span>
                ${hasTrack ? `<span style="width: 4px; height: 4px; border-radius: 50%; background: #4ade80; position: absolute; bottom: 2px;"></span>` : ''}
            </button>
        `;
    }

    gridEl.innerHTML = html;

    gridEl.querySelectorAll('[data-cal-ymd]').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const chosenYmd = btn.getAttribute('data-cal-ymd');
            if (chosenYmd && typeof onSelectDateCallback === 'function') {
                onSelectDateCallback(chosenYmd);
            }
        };
    });
}

function positionCalendarPopupAboveButton(btnEl, popupEl) {
    if (!btnEl || !popupEl) return;
    const rect = btnEl.getBoundingClientRect();
    const popupHeight = 290;
    let topPx = rect.top - popupHeight - 8;
    if (topPx < 12) {
        topPx = rect.bottom + 8;
    }
    let leftPx = rect.left;
    if (leftPx + 285 > window.innerWidth) {
        leftPx = Math.max(10, window.innerWidth - 295);
    }
    popupEl.style.top = `${topPx}px`;
    popupEl.style.left = `${leftPx}px`;
}

export function setupJurgisHistoryControls(unit, mapCallbacks) {
    const bar = document.getElementById('jurgis-history-bar');
    const dateInp = document.getElementById('inp-gps-history-date');
    const dateBtn = document.getElementById('btn-open-ymd-calendar');
    const dateLbl = document.getElementById('lbl-selected-ymd-date');
    const calPopup = document.getElementById('ymd-calendar-popup');
    const calPrevBtn = document.getElementById('cal-prev-month');
    const calNextBtn = document.getElementById('cal-next-month');
    const calTodayBtn = document.getElementById('cal-btn-today');
    const calCloseBtn = document.getElementById('cal-btn-close');

    const loadBtn = document.getElementById('btn-load-gps-history');
    const liveBtn = document.getElementById('btn-back-to-live-gps');
    const statsBadge = document.getElementById('history-day-stats-badge');
    const playBox = document.getElementById('history-playback-controls');
    const playBtn = document.getElementById('btn-play-history-track');
    const slider = document.getElementById('slider-history-playback');
    const timeLbl = document.getElementById('lbl-history-playback-time');
    const legendEl = document.getElementById('hud-map-legend');

    if (!bar) return;
    stopHistoryPlayback();

    if (!unit.isJurgisGps || !unit.imei) {
        bar.classList.add('hidden');
        bar.classList.remove('flex');
        return;
    }

    bar.classList.remove('hidden');
    bar.classList.add('flex');
    playBox?.classList.add('hidden');
    playBox?.classList.remove('flex');
    liveBtn?.classList.add('hidden');
    calPopup?.classList.add('hidden');
    if (statsBadge) {
        statsBadge.textContent = '';
        statsBadge.classList.add('hidden');
    }

    const todayStr = getTodayYMD();
    calendarState.selectedDateStr = todayStr;
    const [initY, initM] = todayStr.split('-').map(Number);
    calendarState.viewYear = initY;
    calendarState.viewMonth = initM - 1;
    calendarState.availableDaysMap = {};

    if (dateInp) dateInp.value = todayStr;
    if (dateLbl) dateLbl.textContent = todayStr;

    const setDateAndLoad = (ymdStr, autoTriggerLoad = true) => {
        calendarState.selectedDateStr = ymdStr;
        const [y, m] = ymdStr.split('-').map(Number);
        calendarState.viewYear = y;
        calendarState.viewMonth = m - 1;
        if (dateInp) dateInp.value = ymdStr;
        if (dateLbl) dateLbl.textContent = ymdStr;
        calPopup?.classList.add('hidden');
        renderPopupCalendarGrid(setDateAndLoad);
        if (autoTriggerLoad && loadBtn) loadBtn.click();
    };

    renderPopupCalendarGrid(setDateAndLoad);

    if (dateBtn) {
        dateBtn.onclick = (e) => {
            e.stopPropagation();
            const isHidden = calPopup?.classList.contains('hidden');
            if (isHidden) {
                calPopup?.classList.remove('hidden');
                renderPopupCalendarGrid(setDateAndLoad);
                positionCalendarPopupAboveButton(dateBtn, calPopup);
            } else {
                calPopup?.classList.add('hidden');
            }
        };
    }

    if (calPrevBtn) {
        calPrevBtn.onclick = (e) => {
            e.stopPropagation();
            calendarState.viewMonth--;
            if (calendarState.viewMonth < 0) {
                calendarState.viewMonth = 11;
                calendarState.viewYear--;
            }
            renderPopupCalendarGrid(setDateAndLoad);
        };
    }

    if (calNextBtn) {
        calNextBtn.onclick = (e) => {
            e.stopPropagation();
            calendarState.viewMonth++;
            if (calendarState.viewMonth > 11) {
                calendarState.viewMonth = 0;
                calendarState.viewYear++;
            }
            renderPopupCalendarGrid(setDateAndLoad);
        };
    }

    if (calTodayBtn) {
        calTodayBtn.onclick = (e) => {
            e.stopPropagation();
            setDateAndLoad(getTodayYMD(), true);
        };
    }

    if (calCloseBtn) {
        calCloseBtn.onclick = (e) => {
            e.stopPropagation();
            calPopup?.classList.add('hidden');
        };
    }

    const moveTractorToHistoryPoint = (idx) => {
        const pt = loadedHistoryPoints[idx];
        if (!pt) return;
        const [unixSec, lat, lng, spd] = pt;
        const timeStr = new Date(unixSec * 1000).toLocaleTimeString('lt-LT', { timeZone: 'Europe/Vilnius' });

        const activeUnit = mapCallbacks.getActiveUnit();
        const tractorMarker = mapCallbacks.getMarker();

        if (activeUnit) {
            activeUnit.lat = lat;
            activeUnit.lng = lng;
        }
        if (tractorMarker) {
            tractorMarker.setLatLng([lat, lng]);
            tractorMarker.setIcon(mapCallbacks.createIcon(unit.name, spd));
        }
        if (timeLbl) {
            timeLbl.textContent = `🕒 ${timeStr} • ${Number(spd).toFixed(1)} km/h`;
        }
        const hudCoords = document.getElementById('hud-gps-coords');
        if (hudCoords) hudCoords.textContent = `📍 ${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
        const hudSpeed = document.getElementById('hud-speed');
        if (hudSpeed) hudSpeed.innerHTML = `${Number(spd).toFixed(1)} <span class="text-[11px] sm:text-xs font-sans font-bold text-slate-400">km/h</span>`;
    };

    if (loadBtn) {
        loadBtn.onclick = async () => {
            const selectedDate = dateInp?.value || calendarState.selectedDateStr;
            if (!selectedDate) return;

            stopHistoryPlayback();
            if (playBtn) playBtn.textContent = "▶️ Atkurti";

            if (statsBadge) {
                statsBadge.textContent = `⏳ Kraunamas ${selectedDate} maršrutas...`;
                statsBadge.classList.remove('hidden');
            }
            try {
                const res = await fetch(`https://us-central1-neighborpm-b9968.cloudfunctions.net/getJurgisGpsHistory?imei=${encodeURIComponent(unit.imei)}&date=${encodeURIComponent(selectedDate)}`);
                const data = await res.json();

                if (data.daysSummary) {
                    calendarState.availableDaysMap = { ...calendarState.availableDaysMap, ...data.daysSummary };
                    renderPopupCalendarGrid(setDateAndLoad);
                }

                loadedHistoryPoints = data.points || [];
                const daySum = data.daysSummary?.[selectedDate];

                if (loadedHistoryPoints.length === 0) {
                    if (statsBadge) {
                        statsBadge.textContent = `⚪ ${selectedDate}: Judėjimo taškų nėra (0 km).`;
                        statsBadge.classList.remove('hidden');
                    }
                    playBox?.classList.add('hidden');
                    playBox?.classList.remove('flex');
                    return;
                }

                isViewingHistoryMode = true;
                const activeUnit = mapCallbacks.getActiveUnit();
                const distKm = Number(daySum?.distanceKm ?? activeUnit?.distanceKm ?? 0).toFixed(2);
                const engH = Number(daySum?.engineHours ?? 0).toFixed(1);
                if (statsBadge) {
                    statsBadge.textContent = `✅ ${selectedDate}: ${distKm} km • ${engH} val. (${loadedHistoryPoints.length} tašk.)`;
                    statsBadge.classList.remove('hidden');
                }
                if (legendEl) {
                    legendEl.textContent = `Istorinis maršrutas (${selectedDate} • ${distKm} km)`;
                }

                const latLngs = loadedHistoryPoints.map(p => [p[1], p[2]]);
                const tractorTrailPolyline = mapCallbacks.getTrail();
                const tractorMap = mapCallbacks.getMap();

                if (tractorTrailPolyline) {
                    tractorTrailPolyline.setLatLngs(latLngs);
                    tractorTrailPolyline.setStyle({ color: '#F59E0B', weight: 5 });
                }
                if (tractorMap && latLngs.length > 0) {
                    tractorMap.invalidateSize();
                    if (latLngs.length > 1) {
                        tractorMap.fitBounds(L.latLngBounds(latLngs), { padding: [35, 35], maxZoom: 18 });
                    } else {
                        tractorMap.setView(latLngs[0], 17);
                    }
                }

                liveBtn?.classList.remove('hidden');
                playBox?.classList.remove('hidden');
                playBox?.classList.add('flex');

                if (slider) {
                    slider.max = Math.max(0, loadedHistoryPoints.length - 1);
                    slider.value = Math.max(0, loadedHistoryPoints.length - 1);
                }
                moveTractorToHistoryPoint(loadedHistoryPoints.length - 1);
            } catch (err) {
                if (statsBadge) {
                    statsBadge.textContent = "❌ Klaida kraunant istoriją: " + err.message;
                    statsBadge.classList.remove('hidden');
                }
            }
        };
    }

    if (slider) {
        slider.oninput = () => {
            stopHistoryPlayback();
            if (playBtn) playBtn.textContent = "▶️ Atkurti";
            moveTractorToHistoryPoint(parseInt(slider.value, 10) || 0);
        };
    }

    if (playBtn) {
        playBtn.onclick = () => {
            if (historyPlaybackTimer) {
                stopHistoryPlayback();
                playBtn.textContent = "▶️ Atkurti";
                return;
            }
            if (loadedHistoryPoints.length === 0) return;

            let curIdx = parseInt(slider?.value || '0', 10);
            if (curIdx >= loadedHistoryPoints.length - 1) curIdx = 0;

            playBtn.textContent = "⏸️ Pauzė";
            historyPlaybackTimer = setInterval(() => {
                if (curIdx >= loadedHistoryPoints.length) {
                    stopHistoryPlayback();
                    playBtn.textContent = "▶️ Atkurti";
                    return;
                }
                if (slider) slider.value = curIdx;
                moveTractorToHistoryPoint(curIdx);
                curIdx++;
            }, 120);
        };
    }

    if (liveBtn) {
        liveBtn.onclick = () => {
            isViewingHistoryMode = false;
            stopHistoryPlayback();
            if (playBtn) playBtn.textContent = "▶️ Atkurti";
            playBox?.classList.add('hidden');
            playBox?.classList.remove('flex');
            liveBtn.classList.add('hidden');

            const activeUnit = mapCallbacks.getActiveUnit();
            const tractorTrailPolyline = mapCallbacks.getTrail();
            const tractorMarker = mapCallbacks.getMarker();
            const tractorMap = mapCallbacks.getMap();
            const loc = activeUnit?.realLocation;

            if (loc && loc.lat && loc.lng) {
                activeUnit.lat = loc.lat;
                activeUnit.lng = loc.lng;
                const liveTrail = (loc.trail && loc.trail.length > 0) ? loc.trail : [[loc.lat, loc.lng]];
                if (tractorTrailPolyline) {
                    tractorTrailPolyline.setStyle({ color: '#4ADE80', weight: 6 });
                    tractorTrailPolyline.setLatLngs(liveTrail);
                }
                if (tractorMarker) {
                    tractorMarker.setLatLng([loc.lat, loc.lng]);
                    tractorMarker.setIcon(mapCallbacks.createIcon(activeUnit.name, activeUnit.speedKmh));
                }
                if (tractorMap) {
                    tractorMap.setView([loc.lat, loc.lng], 16, { animate: true });
                }
            }
            if (legendEl) legendEl.textContent = 'Gyvas GPS maršrutas (Teltonika 4G LTE)';
            if (statsBadge) {
                statsBadge.textContent = '🟢 Rodomas gyvas GPS maršrutas';
                statsBadge.classList.remove('hidden');
            }
            mapCallbacks.updateHud();
        };
    }
}