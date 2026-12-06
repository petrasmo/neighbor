// js/ukis/traktoriai/tractorBrandsHub.js
import { showBottomToast, showDialog } from '../../core/ui.js';

let phoneBeaconInterval = null;
let activeBeaconImei = null;

export function renderTractorBrandsHubSection(deereState, userFields, userData = null) {
    const currentEmail = window.firebase?.auth?.()?.currentUser?.email || userData?.email || '';
    const isAdmin = userData?.role === 'admin' || currentEmail === 'petrasmo@gmail.com';

    const isDeereConnected = deereState?.isConnected && !deereState?.needsOrgConnection;
    const orgName = deereState?.organization?.name || "JurgisAgro";
    const orgId = deereState?.organization?.id || "10592620";
    const deereFieldsCount = (deereState?.fields || []).length;

    const isClaasConnected = !!deereState?.claas?.isConnected;
    const claasOrgName = deereState?.claas?.organization?.name || "JurgisAgro";
    const claasOrgId = deereState?.claas?.organization?.id || "0300045998";
    const claasFieldsCount = (deereState?.claas?.fields || []).length;

    const returnUri = encodeURIComponent(`${window.location.origin}/?tab=14&jd=connected`);
    const rawConnUrl = deereState?.connectionsUrl || deereState?.manageConnectionsUrl || "https://connections.deere.com/connections/0oay3prpfukTojw365d7/select-organizations";
    const fullConnUrl = rawConnUrl.includes('?') ? `${rawConnUrl}&redirect_uri=${returnUri}` : `${rawConnUrl}?redirect_uri=${returnUri}`;

    const jurgisTractors = (deereState?.machines || []).filter(m => m.isJurgisGps);
    const pendingTractors = jurgisTractors.filter(t => t.deliveryConfirmed === false);

    const pendingDeliveryBannerHtml = pendingTractors.map(t => `
        <div class="p-4 bg-green-500/15 border-2 border-green-500 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-lg">
            <div class="space-y-1">
                <span class="px-2 py-0.5 rounded bg-green-500 text-slate-950 font-black text-[10px] uppercase">📦 Jums atsiųstas JurgisAgro GPS trekeris!</span>
                <strong class="block text-sm font-bold" style="color: var(--text-main);">🚜 ${t.name} (${t.model}) • IMEI: ${t.imei}</strong>
                <p class="text-[11px] text-slate-300">Viskas jau sukonfigūruota! Prijunkite 2 laidus prie akumuliatoriaus (arba 3 su degimu) ir paspauskite patvirtinimą.</p>
            </div>
            <button type="button" data-confirm-delivery="${t.id}" style="background-color: #2E7D32; color: #FFFFFF;" class="btn-confirm-gps-delivery h-11 px-5 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow cursor-pointer transition shrink-0">
                ✅ Gavau trekerį ir prijungiau!
            </button>
        </div>
    `).join('');

    const jurgisListHtml = jurgisTractors.length === 0
        ? `<div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder text-xs text-slate-400">Dar nepridėtas nė vienas JurgisAgro GPS trekeris. Užsisakykite paruoštą komplektą arba prijunkite savo trekerį!</div>`
        : jurgisTractors.map(t => {
            const isBeaconing = activeBeaconImei === t.imei;
            const statusPill = t.deliveryConfirmed === false
                ? `<span class="px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/40 text-[10px] font-bold">📦 Laukiama gavimo</span>`
                : `<span class="px-2 py-0.5 rounded bg-green-500/20 text-green-400 border border-green-500/40 text-[10px] font-bold">🟢 Aktyvuota</span>`;
            return `
                <div class="p-3.5 bg-tractorBg rounded-xl border ${isBeaconing ? 'border-green-500' : 'border-tractorBorder'} flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div class="flex items-center gap-2.5">
                        <span class="text-2xl">${t.category === 'Combine' ? '🌾' : '🚜'}</span>
                        <div>
                            <div class="flex items-center gap-2 flex-wrap">
                                <strong class="font-bold text-sm" style="color: var(--text-main);">${t.name} (${t.model})</strong>
                                ${statusPill}
                            </div>
                            <span class="font-mono text-[11px] text-green-400">IMEI: ${t.imei} • Moto-val.: ${t.engineHours} h ${t.location ? `• 📍 ${t.location.lat.toFixed(5)}, ${t.location.lng.toFixed(5)}` : '• Laukiama 1-o GPS signalo'}</span>
                        </div>
                    </div>
                    <div class="flex items-center gap-2">
                        <button type="button" data-beacon-imei="${t.imei}" class="btn-toggle-phone-beacon px-3 py-1.5 rounded-lg font-extrabold text-[11px] cursor-pointer transition ${isBeaconing ? 'bg-amber-500 text-slate-950 animate-pulse' : 'bg-tractorPrimary text-white'}">
                            ${isBeaconing ? '⏹️ Stabdyti Telefono GPS' : '📱 Testuoti su Telefono GPS'}
                        </button>
                        <button type="button" data-del-tracker="${t.id}" data-del-name="${t.name}" class="btn-delete-jurgis-tracker px-2.5 py-1.5 bg-red-500/15 hover:bg-red-500 text-red-400 hover:text-white border border-red-500/30 rounded-lg font-bold cursor-pointer transition" title="Pašalinti trekerį">🗑️</button>
                    </div>
                </div>`;
        }).join('');

    return `
        <div class="space-y-5">
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <!-- 1. JOHN DEERE -->
                <div class="bg-tractorSurface border-2 ${isDeereConnected ? 'border-green-500' : 'border-tractorBorder'} rounded-2xl p-5 shadow-xl flex flex-col justify-between space-y-4">
                    <div class="space-y-2">
                        <div class="flex items-start justify-between gap-2">
                            <div class="flex items-center gap-3">
                                <div class="w-12 h-12 rounded-2xl bg-green-500/20 border border-green-500 flex items-center justify-center text-2xl shrink-0">🦌</div>
                                <div>
                                    <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">1. John Deere Operations Center™</h3>
                                    <span class="text-xs text-slate-400 block">6R, 7R, 8R, 9R traktoriai • S ir T kombainai (JDLink™)</span>
                                </div>
                            </div>
                            <span class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${isDeereConnected ? 'bg-green-500/20 text-green-400 border border-green-500/40' : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'}">
                                ${isDeereConnected ? `🟢 Sujungta (ID: ${orgId})` : '🟡 Neprijungta'}
                            </span>
                        </div>
                        <p class="text-xs text-slate-300 leading-relaxed">Tiesioginis dvipusis OAuth2 ryšys: NMA laukų ribų sinchronizavimas, belaidis VRA Shapefile (.ZIP) siuntimas į CommandCenter™ kabiną ir gyva GPS telemetrija.</p>
                        ${deereState?.isConnected ? `
                            <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder flex items-center justify-between text-xs">
                                <span>Organizacija: <strong class="text-green-400">${orgName}</strong></span>
                                <span>Laukai debesyje: <strong class="text-amber-400 font-mono">JurgisAgro: ${userFields.length} | Deere: ${deereFieldsCount}</strong></span>
                            </div>` : ''}
                    </div>
                    <div class="space-y-2 pt-2 border-t border-tractorBorder/60">
                        <div class="flex flex-wrap gap-2">
                            <button type="button" id="btn-hub-connect-deere" class="flex-1 h-10 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center justify-center gap-1.5">
                                <span>🦌</span> <span>${deereState?.isConnected ? 'Perjungti Paskyrą' : 'Prijungti John Deere'}</span>
                            </button>
                            <a href="${fullConnUrl}" target="_blank" class="h-10 px-3.5 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition" style="color: var(--text-main);">
                                <span>🔗</span> <span>Organizacijos leidimai</span>
                            </a>
                            ${deereState?.isConnected ? `<button type="button" id="btn-hub-disconnect-deere" class="h-10 px-3.5 bg-red-500/15 hover:bg-red-500 text-red-400 hover:text-white border border-red-500/40 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center justify-center gap-1.5"><span>🔌</span> <span>Atjungti</span></button>` : ''}
                        </div>
                        ${isDeereConnected ? `<button type="button" id="btn-hub-push-fields-deere" class="w-full h-10 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center justify-center gap-2"><span>📡</span> <span>Sinchronizuoti JurgisAgro laukus į John Deere (${userFields.length} vnt.)</span></button>` : ''}
                    </div>
                </div>

                <!-- 2. CLAAS CONNECT / TELEMATICS -->
                <div class="bg-tractorSurface border-2 ${isClaasConnected ? 'border-lime-500' : 'border-tractorBorder'} rounded-2xl p-5 shadow-xl flex flex-col justify-between space-y-4">
                    <div class="space-y-2">
                        <div class="flex items-start justify-between gap-2">
                            <div class="flex items-center gap-3">
                                <div class="w-12 h-12 rounded-2xl bg-lime-500/20 border border-lime-500/60 flex items-center justify-center text-2xl shrink-0">🟢</div>
                                <div>
                                    <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">2. CLAAS Connect / Telematics™</h3>
                                    <span class="text-xs text-slate-400 block">Arion, Axion, Xerion traktoriai • Lexion, Trion kombainai (CEMIS™ 1200)</span>
                                </div>
                            </div>
                            <span class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${isClaasConnected ? 'bg-lime-500/20 text-lime-400 border border-lime-500/40' : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'}">
                                ${isClaasConnected ? `🟢 Sujungta (${claasOrgId})` : '🟡 Neprijungta'}
                            </span>
                        </div>
                        <p class="text-xs text-slate-300 leading-relaxed">CLAAS CEMIS™ 1200 ir CEBIS terminalų sąsaja: NMA laukų ribų perdavimas, ISOXML ir Shapefile (.ZIP) VRA tręšimo/kalkinimo užduotys bei gyva telemetrija.</p>
                        ${isClaasConnected ? `
                            <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder flex items-center justify-between text-xs">
                                <span>Organizacija: <strong class="text-lime-400">${claasOrgName}</strong></span>
                                <span>Laukai debesyje: <strong class="text-amber-400 font-mono">JurgisAgro: ${userFields.length} | CLAAS: ${claasFieldsCount}</strong></span>
                            </div>` : ''}
                    </div>
                    <div class="space-y-2 pt-2 border-t border-tractorBorder/60">
                        <div class="flex flex-wrap gap-2">
                            <button type="button" id="btn-hub-connect-claas" class="flex-1 h-10 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center justify-center gap-1.5">
                                <span>🟢</span> <span>${isClaasConnected ? 'Atnaujinti CLAAS Connect' : 'Prijungti CLAAS Connect'}</span>
                            </button>
                            ${isClaasConnected ? `<button type="button" id="btn-hub-disconnect-claas" class="h-10 px-3.5 bg-red-500/15 hover:bg-red-500 text-red-400 hover:text-white border border-red-500/40 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center justify-center gap-1.5"><span>🔌</span> <span>Atjungti</span></button>` : ''}
                        </div>
                        ${isClaasConnected ? `<button type="button" id="btn-hub-push-fields-claas" class="w-full h-10 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center justify-center gap-2"><span>📡</span> <span>Sinchronizuoti JurgisAgro laukus į CLAAS Connect (${userFields.length} vnt.)</span></button>` : ''}
                    </div>
                </div>

                <!-- 3. AGCO -->
                <div class="bg-tractorSurface border-2 border-tractorBorder rounded-2xl p-5 shadow-xl flex flex-col justify-between space-y-4">
                    <div class="space-y-2">
                        <div class="flex items-start justify-between gap-2">
                            <div class="flex items-center gap-3">
                                <div class="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-500/50 flex items-center justify-center text-2xl shrink-0">🛡️</div>
                                <div>
                                    <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">3. AGCO Fuse® (Fendt • Valtra • Massey Ferguson)</h3>
                                    <span class="text-xs text-slate-400 block">FendtONE™ • Valtra SmartTouch™ • MF Connect™</span>
                                </div>
                            </div>
                            <span class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-500/15 text-emerald-400 border border-emerald-500/40">🔜 Paruošta integracijai</span>
                        </div>
                        <p class="text-xs text-slate-300 leading-relaxed">Vieninga AGCO korporacijos telemetrijos ir TaskDoc™ Server sąsaja Fendt, Valtra ir Massey Ferguson traktoriams.</p>
                    </div>
                    <div class="pt-2 border-t border-tractorBorder/60">
                        <button type="button" data-coming-brand="AGCO Fuse (Fendt / Valtra / MF)" class="btn-coming-brand-info w-full h-10 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-extrabold uppercase tracking-wider transition cursor-pointer" style="color: var(--text-main);">🛡️ Prijungti Fendt / Valtra / MF</button>
                    </div>
                </div>

                <!-- 4. CNH -->
                <div class="bg-tractorSurface border-2 border-tractorBorder rounded-2xl p-5 shadow-xl flex flex-col justify-between space-y-4">
                    <div class="space-y-2">
                        <div class="flex items-start justify-between gap-2">
                            <div class="flex items-center gap-3">
                                <div class="w-12 h-12 rounded-2xl bg-red-500/20 border border-red-500/50 flex items-center justify-center text-2xl shrink-0">🔴</div>
                                <div>
                                    <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">4. CNH FieldOps™ (Case IH • New Holland)</h3>
                                    <span class="text-xs text-slate-400 block">AFS Connect™ (Puma, Optum, Magnum) • MyPLM® Connect</span>
                                </div>
                            </div>
                            <span class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-red-500/15 text-red-400 border border-red-500/40">🔜 Paruošta integracijai</span>
                        </div>
                        <p class="text-xs text-slate-300 leading-relaxed">Case IH AFS Pro 1200 ir New Holland IntelliView™ 12 monitorių sinchronizacija.</p>
                    </div>
                    <div class="pt-2 border-t border-tractorBorder/60">
                        <button type="button" data-coming-brand="CNH FieldOps (Case IH / New Holland)" class="btn-coming-brand-info w-full h-10 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-extrabold uppercase tracking-wider transition cursor-pointer" style="color: var(--text-main);">🔴 Prijungti Case IH / New Holland</button>
                    </div>
                </div>
            </div>

            <!-- 5. JURGISAGRO UNIVERSALUS GPS TREKERIS -->
            <div class="bg-tractorSurface border-2 border-green-500 rounded-2xl p-5 shadow-xl space-y-4">
                <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-tractorBorder/60 pb-4">
                    <div class="flex items-start sm:items-center gap-3.5">
                        <div class="w-12 h-12 rounded-2xl bg-green-500/20 border border-green-500 flex items-center justify-center text-2xl shrink-0">📡</div>
                        <div>
                            <div class="flex items-center gap-2 flex-wrap">
                                <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">5. JurgisAgro Universalus GPS & Telemetrija (Belarus • MTZ • Zetor • Teltonika 4G)</h3>
                                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-green-500/20 text-green-400 border border-green-500/40">🟢 Nuosavas gps.jurgisagro.com serveris</span>
                            </div>
                            <p class="text-xs text-slate-300 mt-1">Prijunkite <strong>Teltonika FMC920</strong> 4G GPS trekerį prie bet kurio traktoriaus – matysite gyvą vietą žemėlapyje, greitį, akumuliatoriaus įtampą (V) ir moto-valandas!</p>
                        </div>
                    </div>

                    <div class="flex flex-wrap items-center gap-2 shrink-0">
                        ${isAdmin ? `
                            <button type="button" id="btn-open-admin-assign-gps" class="h-11 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow-lg cursor-pointer transition flex items-center gap-1.5">
                                <span>👑</span> <span>Admin: Paruošti Ūkininkui</span>
                            </button>
                        ` : ''}
                        <button type="button" id="btn-open-jurgis-gps-modal" style="background-color: #2E7D32; color: #FFFFFF;" class="h-11 px-5 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow-lg cursor-pointer transition flex items-center gap-2">
                            <span>➕</span> <span>Pridėti Traktorių</span>
                        </button>
                    </div>
                </div>

                ${pendingDeliveryBannerHtml}
                <div class="space-y-2">${jurgisListHtml}</div>

                <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2">
                    <span>🛰️ <strong>Oficialus JurgisAgro GPS Serveris (Teltonika 4G TCP):</strong></span>
                    <code class="font-mono text-green-400 bg-tractorSurface px-2.5 py-1 rounded border border-tractorBorder select-all">gps.jurgisagro.com : 5027 (TCP)</code>
                </div>
            </div>

            <!-- BOTTOM SHEET #1: ŪKININKUI PRIDĖTI SAVO / UŽSISAKYTI KOMPLEKTĄ -->
            <div id="modal-add-jurgis-gps" class="fixed inset-0 bg-black/80 z-[10005] hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm">
                <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-tractorPrimary rounded-t-3xl rounded-b-none max-w-xl w-full shadow-2xl relative text-xs" style="max-height: 92dvh; display: flex; flex-direction: column; overflow: hidden;">
                    <div class="shrink-0 flex items-center justify-between border-b border-tractorBorder px-5 sm:px-6 pt-4 pb-3">
                        <div class="flex items-center gap-2">
                            <span class="text-2xl">🚜</span>
                            <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">Prijungti Traktorių (JurgisAgro GPS)</h3>
                        </div>
                        <button type="button" id="btn-close-jurgis-gps-modal" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none p-1">&times;</button>
                    </div>

                    <form id="form-add-jurgis-gps" style="display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden;">
                        <div class="px-5 sm:px-6 py-4 space-y-3" style="flex: 1 1 auto; overflow-y: auto;">
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-slate-300 block">1. Kuriuo būdu jungiate GPS trekerį? *</label>
                                <select id="jgps-sim-source" class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                    <option value="jurgisagro">🟢 Noriu paruošto JurgisAgro komplekto (10 m. ryšys + visi tinklai)</option>
                                    <option value="tele2">⚪ Jau turiu savo trekerį su SIM: Tele2 / Pildyk</option>
                                    <option value="telia">⚪ Jau turiu savo trekerį su SIM: Telia / Ežys</option>
                                    <option value="bite">⚪ Jau turiu savo trekerį su SIM: Bitė / Labas</option>
                                </select>
                            </div>

                            <!-- A) JURGISAGRO PARUOŠTAS KOMPLEKTAS (VISA REKLAMA VIETOJE!) -->
                            <div id="box-jgps-jurgis-easy" class="p-4 bg-green-500/10 border border-green-500/40 rounded-2xl space-y-2.5">
                                <div class="flex items-start gap-2.5">
                                    <span class="text-xl shrink-0">🌐</span>
                                    <div class="space-y-1.5">
                                        <strong class="text-green-400 text-xs block">JurgisAgro Komplektas – 10 metų ryšio BE MĖNESINIŲ MOKESČIŲ!</strong>
                                        <p class="text-[11px] text-slate-200 leading-relaxed">🎁 <strong>0 €/mėn. abonementas:</strong> SIM kortelės veikimas numatytas net <strong>iki 10 metų nemokamai</strong> (be jokių sutarčių ir kasmetinių papildymų).</p>
                                        <p class="text-[11px] text-slate-200 leading-relaxed">📡 <strong>Veikia VISUOSE tinkluose (Bitė + Telia + Tele2):</strong> automatiškai jungiasi prie to bokšto, kieno ryšys jūsų laukuose ar pamiškėje tuo metu geriausias – kad ir kur būtumėte!</p>
                                        <p class="text-[11px] text-slate-300 leading-relaxed">📦 <strong>Jokio vargo:</strong> viską suprogramuosime ir ištestuosime prieš išsiųsdami! Gavę trekerį prijungsite tik 2 laidus ir paspausite 1 mygtuką: <strong>„✅ Gavau trekerį!“</strong>.</p>
                                    </div>
                                </div>
                                <button type="button" onclick="window.openJurgisContactModal && window.openJurgisContactModal()" style="background-color: #2E7D32; color: #FFFFFF;" class="w-full h-11 hover:opacity-90 rounded-xl text-xs font-extrabold uppercase tracking-wider shadow cursor-pointer transition">🛒 Užsisakyti paruoštą JurgisAgro GPS komplektą (10 m. + visi tinklai) ➔</button>
                            </div>

                            <!-- B) SAVARANKIŠKAS PAJUNGIMAS (DIY) -->
                            <div id="box-jgps-diy-fields" class="hidden space-y-3">
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-slate-300 block">Traktoriaus pavadinimas ūkyje *</label>
                                    <input id="jgps-name" type="text" value="Belarus MTZ-82.1" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                                </div>
                                <div class="grid grid-cols-2 gap-2.5">
                                    <div class="space-y-1">
                                        <label class="font-bold uppercase text-slate-300 block">Modelis ir Galia</label>
                                        <input id="jgps-model" type="text" value="MTZ-82.1 (82 AG)" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 outline-none" style="color: var(--text-main);">
                                    </div>
                                    <div class="space-y-1">
                                        <label class="font-bold uppercase text-slate-300 block">Esamos Moto-valandos</label>
                                        <input id="jgps-hours" type="number" step="0.1" value="300.0" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                                    </div>
                                </div>
                                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div class="space-y-1">
                                        <label class="font-bold uppercase text-green-400 block">Teltonika IMEI (15 skaitm.) *</label>
                                        <input id="jgps-imei" type="text" placeholder="86669108..." class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                                    </div>
                                    <div class="space-y-1">
                                        <label class="font-bold uppercase text-slate-300 block">Laidų pajungimas traktoriuje</label>
                                        <select id="jgps-wiring-mode" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                            <option value="2wire">⚡ 2 laidai (akumuliatorius • 12.8 V)</option>
                                            <option value="3wire">🔑 3 laidai (su geltonu degimo)</option>
                                        </select>
                                    </div>
                                </div>

                                <div class="p-3.5 bg-amber-500/10 border border-amber-500/40 rounded-2xl space-y-2.5 text-[11px]" style="overflow: hidden;">
                                    <strong class="text-amber-400 block uppercase">⚠️ Savarankiško paruošimo instrukcija (vieno operatoriaus SIM):</strong>
                                    <ol class="list-decimal pl-4 space-y-1.5 text-slate-300 leading-relaxed">
                                        <li>Įdėkite SIM į telefoną, <strong>išjunkite PIN kodą</strong>, aktyvuokite internetą ir įstatykite į FMC920 su <strong>Micro-SIM</strong> rėmeliu.</li>
                                        <li>„Google Žinutėse“ prie šio numerio <strong>išjunkite RCS pokalbius</strong> (<em>⋮ ➔ Išsami informacija ➔ Siųsti tik SMS ir MMS</em>), kitaip Teltonika žinutės negaus!</li>
                                        <li style="min-width: 0;">Iš savo telefono nusiųskite šią tikslią SMS (<strong>⚠️ privalomi 2 tarpai pradžioje ir mažoji s!</strong>):
                                            <code id="jgps-diy-sms-code" style="display: block; width: 100%; max-width: 100%; box-sizing: border-box; white-space: pre-wrap; word-break: break-all; overflow-wrap: anywhere;" class="mt-1 p-2.5 bg-tractorBg border border-tractorBorder rounded-lg font-mono text-[10px] text-amber-300 select-all leading-relaxed"></code>
                                            <button type="button" onclick="navigator.clipboard.writeText(document.getElementById('jgps-diy-sms-code').textContent); this.textContent='✅ Nukopijuota!'; setTimeout(()=>this.textContent='📋 Kopijuoti SMS komandą', 2000);" class="mt-1.5 px-2.5 py-1 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-lg text-[10px] font-bold text-amber-300 cursor-pointer">📋 Kopijuoti SMS komandą</button>
                                        </li>
                                        <li>Gavę atsakymą <code>New value...</code>, nusiųskite perkrovimo SMS: <code class="px-1.5 py-0.5 bg-tractorBg rounded font-mono text-amber-300">&nbsp;&nbsp;cpureset</code> ir išneškite trekerį į lauką.</li>
                                    </ol>
                                </div>
                            </div>
                        </div>

                        <div id="box-jgps-diy-submit-footer" class="hidden shrink-0 px-5 sm:px-6 py-3.5 border-t border-tractorBorder bg-tractorSurface">
                            <button type="submit" style="background-color: #2E7D32; color: #FFFFFF;" class="w-full h-11 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow cursor-pointer transition">💾 Išsaugoti Traktorių (Sukonfigūruosiu pats)</button>
                        </div>
                    </form>
                </div>
            </div>

            <!-- BOTTOM SHEET #2: 👑 ADMINO PANELĖ (PAIEŠKA PAGAL 3 RAIDES + SMS SUGENERAVIMAS) -->
            ${isAdmin ? `
            <div id="modal-admin-assign-gps" class="fixed inset-0 bg-black/80 z-[10006] hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm">
                <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-amber-500 rounded-t-3xl rounded-b-none max-w-xl w-full shadow-2xl relative text-xs" style="max-height: 92dvh; display: flex; flex-direction: column; overflow: hidden;">
                    <div class="shrink-0 flex items-center justify-between border-b border-tractorBorder px-5 sm:px-6 pt-4 pb-3">
                        <div class="flex items-center gap-2">
                            <span class="text-2xl">👑</span>
                            <h3 class="font-oswald text-lg font-bold uppercase text-amber-400">Admin: Paruošti & Priskirti Trekerį Ūkininkui</h3>
                        </div>
                        <button type="button" id="btn-close-admin-assign-gps" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none p-1">&times;</button>
                    </div>

                    <form id="form-admin-assign-gps" style="display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden;">
                        <div class="px-5 sm:px-6 py-4 space-y-3" style="flex: 1 1 auto; overflow-y: auto;">
                            <div class="space-y-1.5">
                                <label class="font-bold uppercase text-amber-400 block">1. Ūkininko paieška pagal el. paštą (įveskite bent 3 raides) *</label>
                                <input id="adm-gps-user-search" type="text" autocomplete="off" placeholder="🔍 Pvz.: jonas arba @gmail..." class="w-full h-10 bg-tractorBg border border-tractorBorder focus:border-amber-500 rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                                <input id="adm-gps-selected-uid" type="hidden" value="">
                                <div id="adm-gps-selected-badge" class="hidden p-2.5 bg-green-500/15 border border-green-500/40 rounded-xl flex items-center justify-between gap-2 text-xs"></div>
                                <div id="adm-gps-search-results" class="hidden max-h-44 overflow-y-auto bg-tractorBg border border-tractorBorder rounded-xl divide-y divide-tractorBorder/50"></div>
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-slate-300 block">2. Traktorius ūkyje *</label>
                                    <input id="adm-gps-name" type="text" required value="Belarus MTZ-82.1" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                                </div>
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-slate-300 block">Modelis / Galia</label>
                                    <input id="adm-gps-model" type="text" value="MTZ-82.1 (82 AG)" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 outline-none" style="color: var(--text-main);">
                                </div>
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-green-400 block">3. IMEI (15 sk.) *</label>
                                    <input id="adm-gps-imei" type="text" required placeholder="86669108..." class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                                </div>
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-amber-400 block">4. SIM numeris *</label>
                                    <input id="adm-gps-phone" type="tel" required placeholder="+3706..." class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                                </div>
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-slate-300 block">Moto-val.</label>
                                    <input id="adm-gps-hours" type="number" step="0.1" value="0.0" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                                </div>
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-slate-300 block">5. Įdėta SIM kortelė (APN)</label>
                                    <select id="adm-gps-operator" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                        <option value="jurgisagro_1nce">🟢 JurgisAgro 1NCE (iot.1nce.net • 10 m.)</option>
                                        <option value="tele2">⚪ Tele2 / Pildyk (internet.tele2.lt)</option>
                                        <option value="telia">⚪ Telia / Ežys (omnitel)</option>
                                        <option value="bite">⚪ Bitė / Labas (banga)</option>
                                    </select>
                                </div>
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-slate-300 block">6. Laidų pajungimas</label>
                                    <select id="adm-gps-wiring" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                        <option value="2wire">⚡ 2 laidai (12.8 V riba)</option>
                                        <option value="3wire">🔑 3 laidai (geltonas DI1)</option>
                                    </select>
                                </div>
                            </div>

                            <div id="adm-gps-result-box" class="hidden p-3.5 bg-green-500/10 border border-green-500/40 rounded-2xl space-y-2.5"></div>
                        </div>

                        <div class="shrink-0 px-5 sm:px-6 py-3.5 border-t border-tractorBorder bg-tractorSurface">
                            <button type="submit" class="w-full h-11 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow cursor-pointer transition">👑 Priskirti Ūkininkui ir Parodyti SMS Komandas</button>
                        </div>
                    </form>
                </div>
            </div>
            ` : ''}

            <!-- BOTTOM SHEET #3: 🗑️ PATVIRTINTI TREKERIO PAŠALINIMĄ -->
            <div id="sheet-delete-jurgis-tractor" class="fixed inset-0 bg-black/80 z-[10008] hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm">
                <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-red-500 rounded-t-3xl rounded-b-none max-w-xl w-full shadow-2xl relative text-xs p-5 sm:p-6 space-y-4">
                    <div class="flex items-center justify-between border-b border-tractorBorder pb-3">
                        <div class="flex items-center gap-2.5">
                            <span class="text-2xl">🗑️</span>
                            <h3 class="font-oswald text-lg font-bold uppercase text-red-400">Pašalinti GPS Trekerį?</h3>
                        </div>
                        <button type="button" id="btn-close-delete-jurgis-sheet" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none p-1">&times;</button>
                    </div>
                    <p class="text-slate-300 leading-relaxed">
                        Ar tikrai norite pašalinti techniką <strong id="del-jgps-tractor-name" class="text-white">---</strong> iš JurgisAgro GPS sąrašo?
                    </p>
                    <input type="hidden" id="del-jgps-doc-id">
                    <div class="flex gap-2.5 pt-2">
                        <button type="button" id="btn-cancel-delete-jurgis-sheet" class="flex-1 h-11 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl font-bold uppercase cursor-pointer" style="color: var(--text-main);">Atšaukti</button>
                        <button type="button" id="btn-confirm-delete-jurgis-sheet" class="flex-1 h-11 bg-red-600 hover:bg-red-500 text-white font-extrabold rounded-xl uppercase tracking-wider shadow cursor-pointer transition">🗑️ Taip, pašalinti</button>
                    </div>
                </div>
            </div>
        </div>
    `;
}

export function bindBrandsHubEvents(currentUser, deereState, userFields, onRefreshCallback) {
    const connectBtn = document.getElementById('btn-hub-connect-deere');
    if (connectBtn) {
        connectBtn.onclick = async () => {
            if (!currentUser) return;
            connectBtn.textContent = "⏳ Nukreipiama į John Deere...";
            try {
                const res = await fetch(`https://us-central1-neighborpm-b9968.cloudfunctions.net/getJohnDeereAuthUrl?userId=${currentUser.uid}&origin=${encodeURIComponent(window.location.origin)}`);
                const data = await res.json();
                if (data?.url) window.location.href = data.url;
            } catch (err) {
                showBottomToast("Klaida: " + err.message, "error");
            }
        };
    }

    document.getElementById('btn-hub-disconnect-deere')?.addEventListener('click', () => {
        if (!currentUser) return;
        showDialog("Atjungti John Deere paskyrą?", "Ar tikrai norite atjungti savo John Deere paskyrą?", "🔌", async () => {
            const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/disconnectJohnDeere", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: currentUser.uid })
            });
            const data = await res.json();
            if (data.success) {
                showBottomToast("🔌 John Deere paskyra atjungta!");
                if (typeof onRefreshCallback === 'function') onRefreshCallback();
            }
        }, true);
    });

    document.getElementById('btn-hub-push-fields-deere')?.addEventListener('click', async () => {
        if (!deereState?.organization?.id || deereState.needsOrgConnection) return;
        showBottomToast(`Siunčiama ${userFields.length} laukų į John Deere... 📡`, "info");
        try {
            const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/syncFieldsToJohnDeere", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: currentUser.uid, orgId: deereState.organization.id, fields: userFields })
            });
            const data = await res.json();
            if (data.success) {
                showBottomToast(`✅ Sukurta/atkurta laukų John Deere: ${data.createdCount} (Dublikatų: ${data.skippedCount})`);
                if (typeof onRefreshCallback === 'function') onRefreshCallback();
            }
        } catch (err) {
            showBottomToast("Klaida: " + err.message, "error");
        }
    });

    const connectClaasBtn = document.getElementById('btn-hub-connect-claas');
    if (connectClaasBtn) {
        connectClaasBtn.onclick = async () => {
            if (!currentUser) return;
            connectClaasBtn.textContent = "⏳ Jungiamasi prie CLAAS Connect...";
            try {
                const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/connectClaasAccount", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ userId: currentUser.uid, origin: window.location.origin })
                });
                const data = await res.json();
                if (data?.requiresRedirect && data.url) { window.location.href = data.url; return; }
                if (data?.success) {
                    showBottomToast("🟢 CLAAS Connect (CEMIS 1200) sėkmingai prijungtas!");
                    if (typeof onRefreshCallback === 'function') onRefreshCallback();
                } else {
                    showBottomToast("Klaida: " + (data?.error || "Nepavyko"), "error");
                }
            } catch (err) {
                showBottomToast("Klaida: " + err.message, "error");
            }
        };
    }

    document.getElementById('btn-hub-disconnect-claas')?.addEventListener('click', () => {
        if (!currentUser) return;
        showDialog("Atjungti CLAAS Connect paskyrą?", "Ar tikrai norite atjungti savo CLAAS Connect paskyrą?", "🔌", async () => {
            const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/disconnectClaasAccount", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: currentUser.uid })
            });
            const data = await res.json();
            if (data.success) {
                showBottomToast("🔌 CLAAS Connect paskyra atjungta!");
                if (typeof onRefreshCallback === 'function') onRefreshCallback();
            }
        }, true);
    });

    document.getElementById('btn-hub-push-fields-claas')?.addEventListener('click', async () => {
        if (!currentUser) return;
        showBottomToast(`Siunčiama ${userFields.length} laukų į CLAAS Connect (CEMIS 1200)... 📡`, "info");
        try {
            const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/syncFieldsToClaas", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: currentUser.uid, fields: userFields })
            });
            const data = await res.json();
            if (data.success) {
                showBottomToast(`🟢 CLAAS Connect laukai sinchronizuoti: +${data.createdCount} (Dublikatų: ${data.skippedCount})`);
                if (typeof onRefreshCallback === 'function') onRefreshCallback();
            }
        } catch (err) {
            showBottomToast("Klaida: " + err.message, "error");
        }
    });

    document.querySelectorAll('.btn-coming-brand-info').forEach(btn => {
        btn.onclick = () => {
            const brand = btn.getAttribute('data-coming-brand');
            showDialog(`${brand} Cloud API`, `Tiesioginis <strong>${brand}</strong> debesies OAuth2 sujungimas paruoštas ir bus aktyvuotas gavus gamintojo API raktus.`, "🚜");
        };
    });

    document.querySelectorAll('.btn-confirm-gps-delivery').forEach(btn => {
        btn.onclick = async () => {
            if (!currentUser) return;
            const docId = btn.getAttribute('data-confirm-delivery');
            btn.textContent = "⏳ Aktyvuojama...";
            try {
                const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/confirmJurgisGpsDelivery", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ userId: currentUser.uid, docId })
                });
                const data = await res.json();
                if (data.success) {
                    showBottomToast("🎉 Puiku! Jūsų JurgisAgro GPS trekeris sėkmingai patvirtintas!");
                    if (typeof onRefreshCallback === 'function') onRefreshCallback();
                } else {
                    showBottomToast("Klaida: " + data.error, "error");
                }
            } catch (err) {
                showBottomToast("Klaida: " + err.message, "error");
            }
        };
    });

    // BOTTOM SHEET #1: ŪKININKO SAVARANKIŠKAS / UŽSAKYMO MODALAS
    const gpsModal = document.getElementById('modal-add-jurgis-gps');
    document.getElementById('btn-open-jurgis-gps-modal')?.addEventListener('click', () => gpsModal?.classList.remove('hidden'));
    document.getElementById('btn-close-jurgis-gps-modal')?.addEventListener('click', () => gpsModal?.classList.add('hidden'));
    gpsModal?.addEventListener('click', (e) => { if (e.target === gpsModal) gpsModal.classList.add('hidden'); });

    const simSourceSel = document.getElementById('jgps-sim-source');
    const wiringModeSel = document.getElementById('jgps-wiring-mode');
    const updateJgpsModalModeUi = () => {
        const src = simSourceSel?.value || 'jurgisagro';
        const wire = wiringModeSel?.value || '2wire';
        const isJurgis = src === 'jurgisagro';
        document.getElementById('box-jgps-jurgis-easy')?.classList.toggle('hidden', !isJurgis);
        document.getElementById('box-jgps-diy-fields')?.classList.toggle('hidden', isJurgis);
        document.getElementById('box-jgps-diy-submit-footer')?.classList.toggle('hidden', isJurgis);

        const imeiInp = document.getElementById('jgps-imei');
        const nameInp = document.getElementById('jgps-name');
        if (imeiInp) imeiInp.required = !isJurgis;
        if (nameInp) nameInp.required = !isJurgis;

        const apnMap = { tele2: 'internet.tele2.lt', telia: 'omnitel', bite: 'banga' };
        const apn = apnMap[src] || 'internet.tele2.lt';
        const ign = wire === '3wire' ? '101:1;50000:2;50170:2' : '101:4;104:12800;105:12600;50170:2';
        const codeEl = document.getElementById('jgps-diy-sms-code');
        if (codeEl) {
            codeEl.textContent = `  setparam 2001:${apn};2004:gps.jurgisagro.com;2005:5027;2006:0;${ign};1000:2;10000:30;10005:30;10050:5;10055:5`;
        }
    };
    simSourceSel?.addEventListener('change', updateJgpsModalModeUi);
    wiringModeSel?.addEventListener('change', updateJgpsModalModeUi);
    updateJgpsModalModeUi();

    document.getElementById('form-add-jurgis-gps')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!currentUser) return;
        const name = document.getElementById('jgps-name')?.value.trim();
        const model = document.getElementById('jgps-model')?.value.trim();
        const engineHours = parseFloat(document.getElementById('jgps-hours')?.value || '0');
        const imei = document.getElementById('jgps-imei')?.value.trim();
        const srcVal = simSourceSel?.value || 'tele2';
        const wiringMode = wiringModeSel?.value || '2wire';

        const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/registerJurgisGpsTracker", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: currentUser.uid, assignedByAdmin: false, name, model, engineHours, imei, simOperator: srcVal, wiringMode })
        });
        const data = await res.json();
        if (data.success) {
            gpsModal?.classList.add('hidden');
            showBottomToast(`🚜 „${name}“ (IMEI: ${imei}) išsaugotas! Nepamirškite nusiųsti SMS komandų į savo trekerį.`);
            if (typeof onRefreshCallback === 'function') onRefreshCallback();
        } else {
            showBottomToast("Klaida: " + data.error, "error");
        }
    });

    // BOTTOM SHEET #2: 👑 ADMINO PANELĖ (PAIEŠKA NUO 3 RAIDŽIŲ + SMS SUGENERAVIMAS)
    const adminModal = document.getElementById('modal-admin-assign-gps');
    const adminSearchInp = document.getElementById('adm-gps-user-search');
    const adminSelectedUidInp = document.getElementById('adm-gps-selected-uid');
    const adminSelectedBadge = document.getElementById('adm-gps-selected-badge');
    const adminResultsBox = document.getElementById('adm-gps-search-results');
    let adminSearchTimer = null;

    const clearSelectedFarmer = () => {
        if (adminSelectedUidInp) adminSelectedUidInp.value = '';
        adminSelectedBadge?.classList.add('hidden');
        if (adminSearchInp) {
            adminSearchInp.classList.remove('hidden');
            adminSearchInp.value = '';
            adminSearchInp.focus();
        }
    };

    document.getElementById('btn-open-admin-assign-gps')?.addEventListener('click', () => {
        adminModal?.classList.remove('hidden');
        document.getElementById('adm-gps-result-box')?.classList.add('hidden');
        adminResultsBox?.classList.add('hidden');
        if (!adminSelectedUidInp?.value) adminSearchInp?.focus();
    });

    document.getElementById('btn-close-admin-assign-gps')?.addEventListener('click', () => adminModal?.classList.add('hidden'));
    adminModal?.addEventListener('click', (e) => { if (e.target === adminModal) adminModal.classList.add('hidden'); });

    adminSearchInp?.addEventListener('input', (e) => {
        const q = e.target.value.trim();
        if (adminSearchTimer) clearTimeout(adminSearchTimer);
        if (q.length < 3) {
            if (adminResultsBox) {
                if (q.length > 0) {
                    adminResultsBox.classList.remove('hidden');
                    adminResultsBox.innerHTML = `<div class="p-2.5 text-[11px] text-slate-400">Įveskite bent 3 simbolius...</div>`;
                } else {
                    adminResultsBox.classList.add('hidden');
                }
            }
            return;
        }

        adminSearchTimer = setTimeout(async () => {
            if (!currentUser || !adminResultsBox) return;
            adminResultsBox.classList.remove('hidden');
            adminResultsBox.innerHTML = `<div class="p-2.5 text-[11px] text-slate-400">⏳ Ieškoma...</div>`;
            try {
                const res = await fetch(`https://us-central1-neighborpm-b9968.cloudfunctions.net/getAdminGpsUsers?userId=${currentUser.uid}&q=${encodeURIComponent(q)}`);
                const data = await res.json();
                const qLow = q.toLowerCase();
                const users = (data?.users || []).filter(u =>
                    (u.email || '').toLowerCase().includes(qLow) || (u.name || '').toLowerCase().includes(qLow)
                ).slice(0, 15);

                if (users.length === 0) {
                    adminResultsBox.innerHTML = `<div class="p-2.5 text-[11px] text-amber-400">Pagal „${q}“ ūkininkų nerasta.</div>`;
                    return;
                }
                adminResultsBox.innerHTML = users.map(u => `
                    <button type="button" data-pick-uid="${u.uid}" data-pick-email="${u.email}" data-pick-name="${u.name}" class="btn-pick-adm-farmer w-full text-left p-2.5 hover:bg-tractorSurface transition cursor-pointer flex items-center justify-between gap-2">
                        <div>
                            <strong class="text-green-400 font-mono text-xs block">${u.email}</strong>
                            <span class="text-[11px] text-slate-300">${u.name}${u.region ? ` • ${u.region}` : ''}</span>
                        </div>
                        <span class="text-[10px] font-bold text-amber-400">Pasirinkti ➔</span>
                    </button>
                `).join('');

                adminResultsBox.querySelectorAll('.btn-pick-adm-farmer').forEach(btn => {
                    btn.onclick = () => {
                        const uid = btn.getAttribute('data-pick-uid');
                        const email = btn.getAttribute('data-pick-email');
                        const fname = btn.getAttribute('data-pick-name');
                        if (adminSelectedUidInp) adminSelectedUidInp.value = uid;
                        adminResultsBox.classList.add('hidden');
                        adminSearchInp.classList.add('hidden');
                        if (adminSelectedBadge) {
                            adminSelectedBadge.classList.remove('hidden');
                            adminSelectedBadge.innerHTML = `
                                <div>
                                    <span class="text-[10px] uppercase font-bold text-green-400 block">✅ Pasirinktas ūkininkas:</span>
                                    <strong class="font-mono text-xs" style="color: var(--text-main);">${email}</strong> <span class="text-slate-300">(${fname})</span>
                                </div>
                                <button type="button" id="btn-adm-clear-farmer" class="px-2.5 py-1 bg-tractorBg border border-tractorBorder rounded-lg text-[11px] font-bold text-slate-300 hover:text-white cursor-pointer">✕ Pakeisti</button>
                            `;
                            document.getElementById('btn-adm-clear-farmer')?.addEventListener('click', clearSelectedFarmer);
                        }
                    };
                });
            } catch (err) {
                adminResultsBox.innerHTML = `<div class="p-2.5 text-[11px] text-red-400">Paieškos klaida</div>`;
            }
        }, 250);
    });

    document.getElementById('form-admin-assign-gps')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!currentUser) return;
        const targetUserId = adminSelectedUidInp?.value;
        const name = document.getElementById('adm-gps-name')?.value.trim();
        const model = document.getElementById('adm-gps-model')?.value.trim();
        const imei = document.getElementById('adm-gps-imei')?.value.trim();
        const simPhone = document.getElementById('adm-gps-phone')?.value.trim();
        const engineHours = parseFloat(document.getElementById('adm-gps-hours')?.value || '0');
        const simOperator = document.getElementById('adm-gps-operator')?.value || 'jurgisagro_1nce';
        const wiringMode = document.getElementById('adm-gps-wiring')?.value || '2wire';

        if (!targetUserId) { showBottomToast("Pirmiausia paieškoje įveskite bent 3 raides ir pasirinkite ūkininką!", "warning"); return; }

        const res = await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/registerJurgisGpsTracker", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: currentUser.uid, targetUserId, assignedByAdmin: true, name, model, engineHours, imei, simPhone, simOperator, wiringMode })
        });
        const data = await res.json();
        if (data.success && data.tracker) {
            const tr = data.tracker;
            const phone = tr.simPhoneFormatted || simPhone;
            const smsHref = `sms:${phone}?body=${encodeURIComponent(tr.smsCommand)}`;
            const rstHref = `sms:${phone}?body=${encodeURIComponent(tr.resetCommand)}`;
            const resBox = document.getElementById('adm-gps-result-box');
            if (resBox) {
                resBox.classList.remove('hidden');
                resBox.innerHTML = `
                    <strong class="text-green-400 block">✅ Trekeris (IMEI: ${tr.imei}) priskirtas ūkininkui!</strong>
                    <div class="space-y-1">
                        <span class="text-slate-300 font-bold block">1. Nusiųsk iš savo telefono į ${phone}:</span>
                        <code id="adm-out-sms" style="display:block;width:100%;box-sizing:border-box;white-space:pre-wrap;word-break:break-all;overflow-wrap:anywhere;" class="p-2 bg-tractorBg border border-tractorBorder rounded-lg font-mono text-[10px] text-amber-300 select-all">${tr.smsCommand}</code>
                        <div class="flex gap-2 pt-1">
                            <button type="button" onclick="navigator.clipboard.writeText(document.getElementById('adm-out-sms').textContent); this.textContent='✅ Nukopijuota!';" class="px-3 py-1.5 bg-tractorSurface border border-tractorBorder rounded-lg font-bold text-amber-300 cursor-pointer">📋 Kopijuoti</button>
                            <a href="${smsHref}" class="px-3 py-1.5 bg-green-600 text-white rounded-lg font-bold no-underline">📱 Atidaryti telefono SMS</a>
                        </div>
                    </div>
                    <div class="space-y-1 pt-2 border-t border-green-500/30">
                        <span class="text-slate-300 font-bold block">2. Gavus „New value...“, nusiųsk perkrovimą:</span>
                        <div class="flex items-center gap-2 flex-wrap">
                            <code class="px-2 py-1 bg-tractorBg border border-tractorBorder rounded font-mono text-amber-300 select-all">${tr.resetCommand}</code>
                            <button type="button" onclick="navigator.clipboard.writeText('  cpureset'); this.textContent='✅ Nukopijuota!';" class="px-2.5 py-1 bg-tractorSurface border border-tractorBorder rounded-lg font-bold text-amber-300 cursor-pointer">📋 Kopijuoti</button>
                            <a href="${rstHref}" class="px-2.5 py-1 bg-sky-600 text-white rounded-lg font-bold no-underline">📱 Siųsti cpureset</a>
                        </div>
                    </div>
                `;
            }
            showBottomToast(`👑 Trekeris priskirtas! Nusiųsk parodytas SMS iš savo telefono.`);
            if (typeof onRefreshCallback === 'function') onRefreshCallback();
        } else {
            showBottomToast("Klaida: " + (data.error || "Nepavyko"), "error");
        }
    });

    // BOTTOM SHEET #3: 🗑️ PAŠALINTI TREKERĮ (BE DIALOGO!)
    const delSheet = document.getElementById('sheet-delete-jurgis-tractor');
    const closeDelSheet = () => delSheet?.classList.add('hidden');
    document.getElementById('btn-close-delete-jurgis-sheet')?.addEventListener('click', closeDelSheet);
    document.getElementById('btn-cancel-delete-jurgis-sheet')?.addEventListener('click', closeDelSheet);
    delSheet?.addEventListener('click', (e) => { if (e.target === delSheet) closeDelSheet(); });

    document.querySelectorAll('.btn-delete-jurgis-tracker').forEach(btn => {
        btn.onclick = () => {
            const docId = btn.getAttribute('data-del-tracker');
            const tName = btn.getAttribute('data-del-name') || 'Traktorius';
            if (!delSheet) return;
            document.getElementById('del-jgps-doc-id').value = docId;
            document.getElementById('del-jgps-tractor-name').textContent = `„${tName}“`;
            delSheet.classList.remove('hidden');
        };
    });

    document.getElementById('btn-confirm-delete-jurgis-sheet')?.addEventListener('click', async () => {
        if (!currentUser) return;
        const docId = document.getElementById('del-jgps-doc-id')?.value;
        if (!docId) return;
        const confirmBtn = document.getElementById('btn-confirm-delete-jurgis-sheet');
        if (confirmBtn) confirmBtn.textContent = "⏳ Šalinama...";
        try {
            await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/deleteJurgisGpsTracker", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: currentUser.uid, docId })
            });
            closeDelSheet();
            showBottomToast("🗑️ Traktorius pašalintas.");
            if (typeof onRefreshCallback === 'function') onRefreshCallback();
        } catch (err) {
            showBottomToast("Klaida šalinant: " + err.message, "error");
        } finally {
            if (confirmBtn) confirmBtn.textContent = "🗑️ Taip, pašalinti";
        }
    });

    document.querySelectorAll('.btn-toggle-phone-beacon').forEach(btn => {
        btn.onclick = () => {
            const imei = btn.getAttribute('data-beacon-imei');
            if (activeBeaconImei === imei) {
                clearInterval(phoneBeaconInterval);
                phoneBeaconInterval = null;
                activeBeaconImei = null;
                showBottomToast("⏹️ Telefono GPS siųstuvas sustabdytas.");
                if (typeof onRefreshCallback === 'function') onRefreshCallback();
                return;
            }
            if (!navigator.geolocation) { showBottomToast("Jūsų naršyklė nepalaiko GPS.", "error"); return; }
            activeBeaconImei = imei;
            showBottomToast(`📡 Telefonas tapo „${imei}“ GPS trekeriu! Siunčiamos gyvos koordinatės...`);

            const sendPing = () => {
                navigator.geolocation.getCurrentPosition(async (pos) => {
                    await fetch("https://us-central1-neighborpm-b9968.cloudfunctions.net/jurgisGpsWebhook", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            imei: imei,
                            lat: pos.coords.latitude,
                            lng: pos.coords.longitude,
                            speedKmh: pos.coords.speed ? pos.coords.speed * 3.6 : 8.5,
                            heading: pos.coords.heading || 90,
                            voltageV: 14.2,
                            ignition: true
                        })
                    });
                    if (typeof onRefreshCallback === 'function') onRefreshCallback();
                });
            };
            sendPing();
            if (phoneBeaconInterval) clearInterval(phoneBeaconInterval);
            phoneBeaconInterval = setInterval(sendPing, 6000);
        };
    });
}