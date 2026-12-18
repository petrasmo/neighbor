// js/ukis/traktoriai/cabin/cabinDomTemplate.js

/**
 * Sukuria pilno ekrano kabinos GPS navigatoriaus DOM struktūrą (tik 1 kartą).
 * Grąžina true, jei DOM ką tik įkeltas (reikia prikabinti įvykius), arba false, jei jau egzistuoja.
 */
export function ensureNavigatorDomStructure() {
    if (document.getElementById('tractor-cabin-nav-modal')) return false;

    const jdTicks = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7].map(idx => {
        const dirCls = idx < 0 ? 'jd-arrow-left' : (idx > 0 ? 'jd-arrow-right' : 'jd-tick-center');
        return `<div id="nav-led-${idx}" class="jd-tick ${dirCls}"></div>`;
    }).join('');

    const html = `
        <style>
            #tractor-cabin-nav-modal { position:fixed; inset:0; width:100%; height:100dvh; box-sizing:border-box; background:#0A0E0A; color:#FFFFFF !important; z-index:99999; display:none; flex-direction:column; justify-content:space-between; user-select:none; overflow:hidden; font-family:system-ui,-apple-system,sans-serif; }
            #tractor-cabin-nav-modal #cabin-nav-title, #tractor-cabin-nav-modal #nav-hud-speed { color:#FFFFFF !important; }
            .jd-top-chrome { background:#101511; border-bottom:1.5px solid #263329; padding:7px 10px; z-index:40; box-shadow:0 4px 18px rgba(0,0,0,0.85); box-sizing:border-box; width:100%; }
            .jd-top-row { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:nowrap; }
            .jd-title-wrap { min-width:0; flex:1 1 auto; display:flex; align-items:center; gap:8px; }
            .jd-mode-pill { font-size:10px; font-weight:900; letter-spacing:0.04em; text-transform:uppercase; padding:2px 7px; border-radius:6px; white-space:nowrap; flex-shrink:0; }
            .jd-mode-pill.is-real { background:rgba(22,163,74,0.22); color:#86EFAC; border:1px solid #4ADE80; }
            .jd-mode-pill.is-demo { background:rgba(14,165,233,0.18); color:#7DD3FC; border:1px solid #38BDF8; }
            .jd-calm-btn { height:32px; padding:0 10px; border-radius:8px; background:#1C241E; border:1px solid #324035; color:#CBD5E1 !important; font-size:11px; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:5px; white-space:nowrap; }
            .jd-calm-btn.hidden { display:none !important; }
            .jd-calm-btn:active { background:#2A362D; }
            .jd-extra-settings { display:none; flex-wrap:wrap; align-items:center; gap:7px; margin-top:7px; padding:8px 10px; background:#151C17; border:1px solid #2C3A2F; border-radius:10px; }
            .jd-extra-settings.is-open { display:flex; }
            .jd-tool-group { display:flex; align-items:center; gap:4px; background:#0F1410; padding:3px 6px; border-radius:8px; border:1px solid #2C3A2F; }
            .jd-rec-banner { display:none; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; margin-top:6px; padding:7px 10px; border-radius:10px; background:#18241B; border:1.5px solid #4ADE80; }
            .jd-rec-banner.is-active { display:flex; }
            .jd-lightbar-frame { background:#080B09; border:2px solid #2A382D; border-radius:12px; padding:6px 8px 7px 8px; margin-top:6px; position:relative; }
            .jd-lightbar-header { display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:5px; }
            .jd-steer-side { font-family:monospace; font-size:13px; font-weight:900; padding:2px 7px; border-radius:6px; white-space:nowrap; transition:background 0.15s, color 0.15s; }
            .jd-center-readout { background:#15803D; color:#FFFFFF !important; border:2px solid #86EFAC; border-radius:10px; padding:3px 14px; font-family:monospace; font-weight:900; font-size:16px; letter-spacing:0.02em; box-shadow:0 0 14px rgba(34,197,94,0.42); white-space:nowrap; transition:background 0.15s, border-color 0.15s; }
            .jd-center-readout.is-warn { background:#EAB308; color:#0F172A !important; border-color:#FEF08A; box-shadow:0 0 16px rgba(234,179,8,0.6); }
            .jd-center-readout.is-danger { background:#DC2626; color:#FFFFFF !important; border-color:#FECACA; box-shadow:0 0 18px rgba(239,68,68,0.75); }
            .jd-tick-strip { display:flex; align-items:center; gap:3px; background:#121814; padding:4px; border-radius:8px; border:1px solid #243027; }
            .jd-tick { flex:1; height:22px; background:#1E2620; transition:background 0.1s; }
            .jd-tick-center { flex:1.6; height:24px; border-radius:6px; border:2px solid #334237; }
            .jd-arrow-left { clip-path:polygon(28% 0%, 100% 0%, 72% 50%, 100% 100%, 28% 100%, 0% 50%); }
            .jd-arrow-right { clip-path:polygon(0% 0%, 72% 0%, 100% 50%, 72% 100%, 0% 100%, 28% 50%); }
            .jd-tick.on-green { background:#22C55E; border-color:#FFFFFF; filter:drop-shadow(0 0 8px #22C55E); }
            .jd-tick.on-yellow { background:#FACC15; filter:drop-shadow(0 0 8px #FACC15); }
            .jd-tick.on-red { background:#EF4444; filter:drop-shadow(0 0 10px #EF4444); }
            .jd-viewport-wrap { position:relative; flex:1 1 auto; width:100%; min-height:0; background:#1a2634; overflow:hidden; }
            #cabin-nav-3d-canvas { display:block; width:100%; height:100%; }
            #cabin-nav-leaflet-map { position:absolute; inset:0; width:100%; height:100%; display:none; }
            .jd-float-panel { position:absolute; z-index:1000; background:rgba(12,17,14,0.86); border:1px solid rgba(255,255,255,0.16); border-radius:13px; padding:7px 10px; color:#FFFFFF !important; box-shadow:0 6px 20px rgba(0,0,0,0.65); backdrop-filter:blur(6px); box-sizing:border-box; }
            .jd-speed-card { top:8px; left:8px; min-width:124px; pointer-events:none; }
            .jd-shift-card { top:8px; right:8px; width:auto; max-width:152px; }
            .jd-shift-body { display:none; margin-top:6px; width:136px; }
            .jd-shift-body.is-open { display:block; }
            #btn-toggle-shift-mobile { display:flex; align-items:center; justify-content:center; gap:5px; height:30px; padding:0 10px; background:#1C241E; border:1px solid #354539; color:#E2E8F0; border-radius:8px; font-size:11px; font-weight:800; cursor:pointer; white-space:nowrap; }
            .jd-shift-btn { height:34px; background:#1C241E; border:1px solid #354539; color:#FFFFFF !important; border-radius:8px; font-weight:800; font-size:11px; cursor:pointer; display:flex; align-items:center; justify-content:center; padding:0 6px; white-space:nowrap; }
            .jd-shift-btn:active { background:#2A3A2F; }
            .jd-drive-pad { position:absolute; bottom:10px; right:10px; z-index:1005; display:none; grid-template-columns:repeat(3,44px); grid-template-rows:repeat(2,44px); gap:5px; background:rgba(14,19,15,0.86); border:1.5px solid #38BDF8; border-radius:14px; padding:6px; backdrop-filter:blur(6px); box-shadow:0 8px 24px rgba(0,0,0,0.6); }
            .jd-drive-pad.is-active { display:grid; }
            .jd-pad-btn { border-radius:10px; border:1px solid #354539; background:#1C241E; color:#FFFFFF; font-size:18px; font-weight:900; cursor:pointer; display:flex; align-items:center; justify-content:center; touch-action:none; user-select:none; }
            .jd-pad-btn:active, .jd-pad-btn.is-pressed { background:#0284C7; border-color:#7DD3FC; }
            .jd-sections-bar { background:#0D130E; border-top:1.5px solid #263329; padding:6px 10px; display:flex; align-items:center; gap:7px; z-index:40; box-sizing:border-box; width:100%; }
            .jd-sec-auto-btn { height:32px; padding:0 9px; border-radius:8px; font-size:10px; font-weight:900; cursor:pointer; white-space:nowrap; border:1px solid #354539; flex-shrink:0; }
            .jd-sec-pills-wrap { display:flex; align-items:center; gap:4px; flex:1 1 auto; min-width:0; }
            .jd-sec-pill { flex:1 1 0; height:32px; min-width:22px; border-radius:7px; font-family:monospace; font-size:12px; font-weight:900; cursor:pointer; display:flex; align-items:center; justify-content:center; border:1.5px solid transparent; transition:background 0.12s, border-color 0.12s, transform 0.08s; }
            .jd-sec-pill:active { transform:scale(0.94); }
            .jd-sec-pill.is-on { background:#16A34A; border-color:#86EFAC; color:#FFFFFF; box-shadow:0 0 10px rgba(34,197,94,0.45); }
            .jd-sec-pill.is-overlap { background:#DC2626; border-color:#FCA5A5; color:#FFFFFF; box-shadow:0 0 10px rgba(239,68,68,0.55); }
            .jd-sec-pill.is-outside { background:#D97706; border-color:#FDE68A; color:#0F172A; }
            .jd-sec-pill.is-manual { background:#1E293B; border-color:#475569; color:#64748B; text-decoration:line-through; }
            .jd-sec-pill.is-master-off { background:#161C18; border-color:#263329; color:#475569; }
            .jd-sec-summary { font-family:monospace; font-size:11px; font-weight:800; color:#94A3B8; white-space:nowrap; flex-shrink:0; }
            .jd-bottom-dock { background:#101511; border-top:1px solid #243228; padding:7px 9px; display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:7px; z-index:40; box-sizing:border-box; width:100%; }
            .jd-dock-btn { height:44px; border-radius:11px; font-weight:800; font-size:11.5px; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:5px; padding:0 6px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; transition:transform 0.08s ease, background 0.15s ease; }
            .jd-dock-btn:active { transform:scale(0.97); }
            @media (min-width: 640px) {
                .jd-center-readout { font-size:19px; padding:4px 18px; }
                .jd-tick { height:26px; }
                .jd-tick-center { height:28px; }
                .jd-float-panel { padding:9px 12px; border-radius:14px; }
                .jd-speed-card { top:12px; left:14px; min-width:176px; }
                .jd-shift-card { top:12px; right:16px; width:156px; max-width:none; }
                .jd-shift-body { display:block !important; margin-top:0; width:100%; }
                #btn-toggle-shift-mobile { display:none !important; }
                .jd-sections-bar { padding:7px 14px; gap:10px; }
                .jd-sec-pill { height:35px; font-size:13px; }
                .jd-sec-auto-btn { height:35px; font-size:11px; padding:0 12px; }
                .jd-bottom-dock { padding:9px 14px; gap:9px; }
                .jd-dock-btn { height:48px; font-size:12.5px; gap:6px; padding:0 12px; }
            }
        </style>

        <div id="tractor-cabin-nav-modal">
            <div class="jd-top-chrome">
                <div class="jd-top-row">
                    <div class="jd-title-wrap">
                        <span class="text-base sm:text-lg flex-shrink-0">🚜</span>
                        <div style="min-width:0;flex:1;">
                            <div class="flex items-center gap-1.5 min-w-0">
                                <span id="nav-mode-pill" class="jd-mode-pill is-demo">🎮 DEMO</span>
                                <strong id="cabin-nav-title" class="font-oswald text-xs sm:text-sm font-bold uppercase leading-tight truncate">KABINOS 3D GPS</strong>
                            </div>
                            <span id="nav-hud-gps-badge" class="text-[10.5px] font-mono text-slate-400 font-bold block truncate">▶️ Demo</span>
                        </div>
                    </div>

                    <div class="flex items-center gap-1.5 flex-shrink-0">
                        <div class="flex items-center gap-0.5" style="background:#161C18;padding:2px;border-radius:8px;border:1px solid #2C382F;">
                            <button type="button" id="btn-nav-view-3d" class="px-2.5 py-1 rounded-md text-[11px] font-black cursor-pointer" style="background:#2E7D32;color:#FFFFFF;">3D</button>
                            <button type="button" id="btn-nav-view-2d" class="px-2.5 py-1 rounded-md text-[11px] font-black cursor-pointer" style="background:transparent;color:#94A3B8;">2D</button>
                        </div>
                        <button type="button" id="btn-nav-toggle-sound" class="jd-calm-btn" title="Garsas">🔊</button>
                        <button type="button" id="btn-nav-mobile-settings" class="jd-calm-btn" title="Įrankiai">⚙️ Įrankiai</button>
                        <button type="button" id="btn-close-cabin-nav" class="jd-calm-btn" style="border-color:#475569;" title="Uždaryti">✕</button>
                    </div>
                </div>

                <!-- ⚙️ IŠSKLEIDŽIAMI ĮRANKIAI -->
                <div id="nav-extra-controls-bar" class="jd-extra-settings">
                    <button type="button" id="btn-nav-start-boundary-rec" class="jd-calm-btn" data-only-mode="real">📍 Apvažiuoti lauką</button>
                    <button type="button" id="btn-nav-restore-field" class="hidden jd-calm-btn">↩️ Pradinis laukas</button>
                    <button type="button" id="btn-nav-demo-headland" class="jd-calm-btn" data-only-mode="demo">🔄 Galulaukė: ON</button>

                    <div class="jd-tool-group">
                        <span class="text-[11px] font-bold text-slate-300">Sekcijos:</span>
                        <button type="button" id="btn-nav-sec-minus" class="px-2 py-0.5 rounded text-xs font-black cursor-pointer" style="background:#1C241E;color:#FFFFFF;">−</button>
                        <strong id="lbl-nav-sec-count" class="font-mono text-xs text-green-400 px-1">5</strong>
                        <button type="button" id="btn-nav-sec-plus" class="px-2 py-0.5 rounded text-xs font-black cursor-pointer" style="background:#1C241E;color:#FFFFFF;">+</button>
                    </div>

                    <!-- 📏 PADARGO ATSTUMAS NUO ANTENOS (TIK DEMO SIMULIATORIUI) -->
                    <div class="jd-tool-group" data-only-mode="demo" title="Atstumas nuo RTK antenos iki padargo (+ už galo, − priekyje kombainui)">
                        <span class="text-[11px] font-bold text-sky-300">Nuo ant.:</span>
                        <button type="button" id="btn-nav-offset-minus" class="px-2 py-0.5 rounded text-xs font-black cursor-pointer" style="background:#1C241E;color:#FFFFFF;">−</button>
                        <strong id="lbl-nav-boom-offset" class="font-mono text-xs text-sky-400 px-1">+5.5m</strong>
                        <button type="button" id="btn-nav-offset-plus" class="px-2 py-0.5 rounded text-xs font-black cursor-pointer" style="background:#1C241E;color:#FFFFFF;">+</button>
                    </div>

                    <div id="box-nav-lightbar-profile" class="jd-tool-group">
                        <span class="text-[11px] font-bold text-slate-300">Švieslentė:</span>
                        <button type="button" id="btn-nav-lb-smooth" class="px-2 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:#2E7D32;color:#FFFFFF;">Ramus ±8cm</button>
                        <button type="button" id="btn-nav-lb-precise" class="px-2 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:transparent;color:#94A3B8;">Tikslus ±4cm</button>
                    </div>

                    <div class="jd-tool-group">
                        <button type="button" id="btn-nav-mode-phone" class="px-2 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:transparent;color:#94A3B8;">4G / Tel.</button>
                        <button type="button" id="btn-nav-mode-rtk" class="px-2 py-1 rounded text-[11px] font-bold cursor-pointer" style="background:#2E7D32;color:#FFFFFF;">RTK ±2cm</button>
                    </div>
                </div>

                <!-- 📍 LAUKO RIBOS APVAŽIAVIMO JUOSTA (TIK REALIAM REŽIMUI) -->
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

                <!-- 🟢 PROGRESYVI VAGŲ ŠVIESLENTĖ (LIGHTBAR) -->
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
                    <div class="text-[9px] text-slate-400 uppercase font-bold tracking-wider">Greitis & Vaga</div>
                    <div id="nav-hud-speed" class="font-oswald text-2xl sm:text-3xl font-black leading-tight" style="color:#FFFFFF !important;">0.0 <span class="text-xs font-sans text-slate-300">km/h</span></div>
                    <div class="mt-1 pt-1 border-t border-white/10 space-y-0.5 text-[10px] sm:text-[11px] font-mono">
                        <div class="flex justify-between gap-2"><span class="text-slate-400">Vaga:</span><strong id="nav-hud-pass" class="text-green-400">#1 / 1</strong></div>
                        <div class="flex justify-between gap-2"><span class="text-slate-400">Plotis:</span><strong id="nav-hud-width" class="text-slate-200">6.0 m</strong></div>
                        <div class="flex justify-between gap-2"><span class="text-slate-400">Plotas:</span><strong id="nav-hud-area" class="text-amber-400">0.00 ha</strong></div>
                        <div class="flex justify-between gap-2"><span class="text-slate-400">Sutaupyta:</span><strong id="nav-hud-saved" class="text-green-400">0.00 ha (~0 €)</strong></div>
                    </div>
                </div>

                <div class="jd-float-panel jd-shift-card">
                    <button type="button" id="btn-toggle-shift-mobile">
                        <span>↔️ Shift</span> <span id="lbl-shift-badge-mobile" class="font-mono text-[10px] text-slate-400">0</span>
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

                <!-- 🎮 RANKINIO VAIRAVIMO PULTELIS (TIK DEMO REŽIMUI) -->
                <div id="nav-manual-drive-pad" class="jd-drive-pad">
                    <div></div>
                    <button type="button" class="jd-pad-btn" data-drive-key="up" title="Į priekį (W / ↑)">⬆️</button>
                    <div></div>
                    <button type="button" class="jd-pad-btn" data-drive-key="left" title="Kairėn (A / ←)">⬅️</button>
                    <button type="button" class="jd-pad-btn" data-drive-key="down" title="Atgal (S / ↓)">⬇️</button>
                    <button type="button" class="jd-pad-btn" data-drive-key="right" title="Dešinėn (D / →)">➡️</button>
                </div>
            </div>

            <!-- 🎮 DEMO SIMULIATORIAUS JUOSTA (VISIŠKAI PASLĖPTA REALIAME REŽIME) -->
            <div id="nav-public-demo-bar" style="display:none;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;background:#0F1820;border-top:1px solid #1E3A5F;padding:6px 10px;z-index:40;">
                <div id="nav-demo-presets-wrap" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;"></div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <button type="button" id="btn-nav-demo-quick-ab" style="height:30px;padding:0 11px;border-radius:8px;border:1px solid #FACC15;background:#1C241E;color:#FEF08A;font-size:11px;font-weight:900;cursor:pointer;white-space:nowrap;">
                        🅰️ Taškas A
                    </button>
                    <button type="button" id="btn-nav-manual-drive" style="height:30px;padding:0 11px;border-radius:8px;border:1px solid #38BDF8;background:#1E293B;color:#E0F2FE;font-size:11px;font-weight:900;cursor:pointer;white-space:nowrap;">
                        🎮 Vairuoti pačiam
                    </button>
                    <button type="button" id="btn-nav-demo-hardware-cta" style="height:30px;padding:0 11px;border-radius:8px;border:1px solid #86EFAC;background:#15803D;color:#FFFFFF;font-size:11px;font-weight:900;cursor:pointer;white-space:nowrap;">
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

            <!-- APATINĖ VALDYMO JUOSTA (4 PATOGŪS PIRŠTUI MYGTUKAI) -->
            <div class="jd-bottom-dock">
                <button type="button" id="btn-nav-primary-action" class="jd-dock-btn" style="background:#1C241E;color:#E2E8F0;border:1px solid #354539;">
                    <span id="icon-nav-primary-act">🅰️</span> <span id="lbl-nav-primary-act">Taškas A</span>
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
    return true;
}