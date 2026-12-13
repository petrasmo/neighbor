// js/ukis/traktoriai/tractorBrandsHub.js
import { showBottomToast, showDialog } from '../../core/ui.js';

export function renderTractorBrandsHubSection(deereState, userFields, userData = null) {
    const currentEmail = window.firebase?.auth?.()?.currentUser?.email || userData?.email || '';
    const isAdmin = userData?.role === 'admin' || currentEmail === 'petrasmo@gmail.com';

    const isDeereConnected = deereState?.isConnected && !deereState?.needsOrgConnection;
    const orgName = deereState?.organization?.name || "Ūkis";
    const orgId = deereState?.organization?.id || "---";
    const deereFieldsCount = (deereState?.fields || []).length;

    const isClaasConnected = isAdmin && !!deereState?.claas?.isConnected;
    const claasOrgName = deereState?.claas?.organization?.name || "Ūkis";
    const claasOrgId = deereState?.claas?.organization?.id || "---";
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
                <p class="text-[11px] text-slate-300">Viskas jau sukonfigūruota! Prijunkite 2 laidus prie akumuliatoriaus (arba 3 su degimu) ir paspauskite patvirtinimą – tada traktorius atsiras jūsų technikos parke.</p>
            </div>
            <button type="button" data-confirm-delivery="${t.id}" style="background-color: #2E7D32; color: #FFFFFF;" class="btn-confirm-gps-delivery h-11 px-5 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow cursor-pointer transition shrink-0">
                ✅ Gavau trekerį ir prijungiau!
            </button>
        </div>
    `).join('');

    const comingSoonPillStyle = 'background: rgba(245,158,11,0.14); color: #D97706; border: 1px solid rgba(245,158,11,0.4);';

    return `
        <div class="space-y-5">
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <!-- 1. JOHN DEERE (AKTYVUS VISIEMS) -->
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
                            <span class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${isDeereConnected ? 'bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/40' : 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/40'}">
                                ${isDeereConnected ? `🟢 Sujungta (ID: ${orgId})` : '🟡 Neprijungta'}
                            </span>
                        </div>
                        <p class="text-xs text-slate-300 leading-relaxed">Tiesioginis dvipusis OAuth2 ryšys: NMA laukų ribų sinchronizavimas, belaidis VRA Shapefile (.ZIP) siuntimas į CommandCenter™ kabiną ir gyva GPS telemetrija.</p>
                        ${deereState?.isConnected ? `
                            <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder flex items-center justify-between text-xs">
                                <span>Organizacija: <strong class="text-green-600 dark:text-green-400">${orgName}</strong></span>
                                <span>Laukai debesyje: <strong class="text-amber-500 font-mono">JurgisAgro: ${userFields.length} | Deere: ${deereFieldsCount}</strong></span>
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
                            ${deereState?.isConnected ? `<button type="button" id="btn-hub-disconnect-deere" class="h-10 px-3.5 bg-red-500/15 hover:bg-red-500 text-red-500 hover:text-white border border-red-500/40 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center justify-center gap-1.5"><span>🔌</span> <span>Atjungti</span></button>` : ''}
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
                            ${isAdmin ? `
                                <span class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${isClaasConnected ? 'bg-lime-500/20 text-lime-500 border border-lime-500/40' : 'bg-amber-500/20 text-amber-500 border border-amber-500/40'}">
                                    ${isClaasConnected ? `🟢 Sujungta (${claasOrgId})` : '🟡 Neprijungta (Admin)'}
                                </span>
                            ` : `
                                <span style="${comingSoonPillStyle}" class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase shrink-0">🔜 Sąsaja ruošiama</span>
                            `}
                        </div>
                        <p class="text-xs text-slate-300 leading-relaxed">CLAAS CEMIS™ 1200 ir CEBIS terminalų sąsaja: NMA laukų ribų perdavimas, ISOXML ir Shapefile (.ZIP) VRA tręšimo/kalkinimo užduotys bei gyva telemetrija.</p>
                        ${isClaasConnected ? `
                            <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder flex items-center justify-between text-xs">
                                <span>Organizacija: <strong class="text-lime-500">${claasOrgName}</strong></span>
                                <span>Laukai debesyje: <strong class="text-amber-500 font-mono">JurgisAgro: ${userFields.length} | CLAAS: ${claasFieldsCount}</strong></span>
                            </div>` : ''}
                    </div>
                    <div class="space-y-2 pt-2 border-t border-tractorBorder/60">
                        ${isAdmin ? `
                            <div class="flex flex-wrap gap-2">
                                <button type="button" id="btn-hub-connect-claas" class="flex-1 h-10 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center justify-center gap-1.5">
                                    <span>🟢</span> <span>${isClaasConnected ? 'Atnaujinti CLAAS Connect' : 'Prijungti CLAAS Connect'}</span>
                                </button>
                                ${isClaasConnected ? `<button type="button" id="btn-hub-disconnect-claas" class="h-10 px-3.5 bg-red-500/15 hover:bg-red-500 text-red-500 hover:text-white border border-red-500/40 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center justify-center gap-1.5"><span>🔌</span> <span>Atjungti</span></button>` : ''}
                            </div>
                            ${isClaasConnected ? `<button type="button" id="btn-hub-push-fields-claas" class="w-full h-10 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow transition cursor-pointer flex items-center justify-center gap-2"><span>📡</span> <span>Sinchronizuoti JurgisAgro laukus į CLAAS Connect (${userFields.length} vnt.)</span></button>` : ''}
                        ` : `
                            <button type="button" data-coming-brand="CLAAS Connect / Telematics™" class="btn-coming-brand-info w-full h-10 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-extrabold uppercase tracking-wider transition cursor-pointer" style="color: var(--text-main);">🟢 Prijungti CLAAS Connect</button>
                        `}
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
                            <span style="${comingSoonPillStyle}" class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase shrink-0">🔜 Sąsaja ruošiama</span>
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
                            <span style="${comingSoonPillStyle}" class="px-2.5 py-1 rounded-full text-[10px] font-black uppercase shrink-0">🔜 Sąsaja ruošiama</span>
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
                                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/40">🟢 Nuosavas gps.jurgisagro.com serveris</span>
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
                    </div>
                </div>

                ${pendingDeliveryBannerHtml}

                <div class="p-3 bg-tractorBg rounded-xl border border-tractorBorder text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2">
                    <span>🛰️ <strong>Oficialus JurgisAgro GPS Serveris (Teltonika 4G TCP):</strong></span>
                    <code class="font-mono text-green-600 dark:text-green-400 bg-tractorSurface px-2.5 py-1 rounded border border-tractorBorder select-all">gps.jurgisagro.com : 5027 (TCP)</code>
                </div>
            </div>

            <!-- BOTTOM SHEET: 👑 ADMINO PANELĖ (PAIEŠKA PAGAL 3 RAIDES + SMS SUGENERAVIMAS) -->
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
                                    <input id="adm-gps-name" type="text" required placeholder="Pvz.: Belarus MTZ-82.1" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                                </div>
                                <div class="space-y-1">
                                    <label class="font-bold uppercase text-slate-300 block">Modelis / Galia</label>
                                    <input id="adm-gps-model" type="text" placeholder="Pvz.: MTZ-82.1 (82 AG)" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 outline-none" style="color: var(--text-main);">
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
                                    <input id="adm-gps-hours" type="number" step="0.1" min="0" value="0.0" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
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

    // PRANEŠIMAS VARTOTOJAMS: SĄSAJA RUOŠIAMA
    document.querySelectorAll('.btn-coming-brand-info').forEach(btn => {
        btn.onclick = () => {
            const brand = btn.getAttribute('data-coming-brand');
            showDialog(
                `${brand} – sąsaja ruošiama`,
                `Tiesioginė <strong>${brand}</strong> debesies sąsaja šiuo metu yra kuriama ir testuojama. Ji bus aktyvuota visiems ūkininkams artimiausiu metu!<br><br>Šiuo metu jau veikia <strong>John Deere Operations Center™</strong> bei universalus <strong>JurgisAgro GPS (Teltonika 4G)</strong> sprendimas, tinkantis bet kuriam traktoriui ar kombainui.`,
                "🛠️"
            );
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
                    showBottomToast("🎉 Puiku! Jūsų JurgisAgro GPS trekeris sėkmingai patvirtintas ir jau matomas technikos parke!");
                    if (typeof onRefreshCallback === 'function') onRefreshCallback();
                } else {
                    showBottomToast("Klaida: " + data.error, "error");
                }
            } catch (err) {
                showBottomToast("Klaida: " + err.message, "error");
            }
        };
    });

    // BOTTOM SHEET: 👑 ADMINO PANELĖ
    const adminModal = document.getElementById('modal-admin-assign-gps');
    const adminSearchInp = document.getElementById('adm-gps-user-search');
    const adminSelectedUidInp = document.getElementById('adm-gps-selected-uid');
    const adminSelectedBadge = document.getElementById('adm-gps-selected-badge');
    const adminResultsBox = document.getElementById('adm-gps-search-results');
    let adminSearchTimer = null;
    let adminAssignedNeedsRefresh = false;

    const closeAdminModal = () => {
        adminModal?.classList.add('hidden');
        if (adminAssignedNeedsRefresh) {
            adminAssignedNeedsRefresh = false;
            if (typeof onRefreshCallback === 'function') onRefreshCallback();
        }
    };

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
        adminAssignedNeedsRefresh = false;
        adminModal?.classList.remove('hidden');
        document.getElementById('adm-gps-result-box')?.classList.add('hidden');
        adminResultsBox?.classList.add('hidden');
        if (!adminSelectedUidInp?.value) adminSearchInp?.focus();
    });

    document.getElementById('btn-close-admin-assign-gps')?.addEventListener('click', closeAdminModal);
    adminModal?.addEventListener('click', (e) => { if (e.target === adminModal) closeAdminModal(); });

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
        const model = document.getElementById('adm-gps-model')?.value.trim() || 'Traktorius';
        const imei = document.getElementById('adm-gps-imei')?.value.trim();
        const simPhone = document.getElementById('adm-gps-phone')?.value.trim();
        const engineHours = parseFloat(document.getElementById('adm-gps-hours')?.value || '0') || 0;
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
                resBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
            adminAssignedNeedsRefresh = true;
            showBottomToast(`👑 Trekeris priskirtas! Nusiųsk parodytas SMS iš savo telefono.`);
        } else {
            showBottomToast("Klaida: " + (data.error || "Nepavyko"), "error");
        }
    });
}