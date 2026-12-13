// js/admin/adminHardwareTab.js
import { showBottomToast, showDialog } from '../core/ui.js';

const API_BASE = "https://us-central1-neighborpm-b9968.cloudfunctions.net";

let allDevicesCache = [];
let activeFilter = 'all'; // 'all' | 'track' | 'track_rtk' | 'pending' | 'expiring' | 'expired'
let searchQuery = '';

function getTodayYMD() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Vilnius',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find(p => p.type === 'year')?.value || '2026';
    const m = parts.find(p => p.type === 'month')?.value || '01';
    const d = parts.find(p => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
}

function getDaysRemaining(validUntilYmd) {
    if (!validUntilYmd) return null;
    const today = new Date(`${getTodayYMD()}T00:00:00Z`);
    const target = new Date(`${validUntilYmd}T00:00:00Z`);
    if (isNaN(target.getTime())) return null;
    return Math.round((target - today) / (1000 * 60 * 60 * 24));
}

function getLicenseMeta(dev) {
    if (dev.licenseStatus === 'suspended') {
        return { key: 'expired', label: '⏸️ Sustabdyta', style: 'background: rgba(239,68,68,0.16); color: #DC2626; border: 1px solid rgba(239,68,68,0.45);' };
    }
    if (dev.deliveryConfirmed === false || dev.licenseStatus === 'pending_delivery') {
        return { key: 'pending', label: '📦 Laukiama gavimo', style: 'background: rgba(245,158,11,0.16); color: #D97706; border: 1px solid rgba(245,158,11,0.45);' };
    }
    const days = getDaysRemaining(dev.licenseValidUntil);
    if (days === null) {
        return { key: 'active', label: '🟢 Aktyvi (be datos)', style: 'background: rgba(34,197,94,0.16); color: #16A34A; border: 1px solid rgba(34,197,94,0.45);' };
    }
    if (days < 0) {
        return { key: 'expired', label: `🔴 Pasibaigė (${dev.licenseValidUntil})`, style: 'background: rgba(239,68,68,0.16); color: #DC2626; border: 1px solid rgba(239,68,68,0.45);' };
    }
    if (days <= 30) {
        return { key: 'expiring', label: `⚠️ Liko ${days} d. (${dev.licenseValidUntil})`, style: 'background: rgba(245,158,11,0.16); color: #D97706; border: 1px solid rgba(245,158,11,0.45);' };
    }
    return { key: 'active', label: `🟢 Iki ${dev.licenseValidUntil} (${days} d.)`, style: 'background: rgba(34,197,94,0.16); color: #16A34A; border: 1px solid rgba(34,197,94,0.45);' };
}

/**
 * 🔌 Web Serial API: nuskaito gamyklinį 5 baitų u-blox ZED-F9P Unique Chip ID (UBX-SEC-UNIQID)
 */
async function readZedF9pUniqueIdViaUsb() {
    if (!('serial' in navigator)) {
        showBottomToast("USB nuskaitymas veikia tik Chrome / Edge naršyklėje kompiuteryje.", "warning");
        return null;
    }

    let port = null;
    let reader = null;
    let writer = null;

    try {
        port = await navigator.serial.requestPort();
        await port.open({ baudRate: 38400 });

        const pollCmd = new Uint8Array([0xB5, 0x62, 0x27, 0x03, 0x00, 0x00, 0x2A, 0xA5]);
        writer = port.writable.getWriter();
        await writer.write(pollCmd);
        writer.releaseLock();
        writer = null;

        reader = port.readable.getReader();
        const collected = [];
        const deadline = Date.now() + 3500;

        while (Date.now() < deadline) {
            const readPromise = reader.read();
            const timeoutPromise = new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 400));
            const res = await Promise.race([readPromise, timeoutPromise]);

            if (res.timeout) {
                if (!writer && port.writable) {
                    const w2 = port.writable.getWriter();
                    await w2.write(pollCmd);
                    w2.releaseLock();
                }
                continue;
            }
            if (res.done) break;
            if (res.value) {
                for (let i = 0; i < res.value.length; i++) collected.push(res.value[i]);
            }

            for (let i = 0; i <= collected.length - 17; i++) {
                if (
                    collected[i] === 0xB5 &&
                    collected[i + 1] === 0x62 &&
                    collected[i + 2] === 0x27 &&
                    collected[i + 3] === 0x03 &&
                    collected[i + 4] === 0x09 &&
                    collected[i + 5] === 0x00
                ) {
                    const idBytes = collected.slice(i + 10, i + 15);
                    return idBytes.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
                }
            }
        }

        showBottomToast("Nepavyko nuskaityti ZED-F9P ID (patikrinkite USB laidą arba ar neužimtas u-center).", "warning");
        return null;
    } catch (err) {
        if (err.name !== 'NotFoundError') {
            showBottomToast("USB klaida: " + err.message, "error");
        }
        return null;
    } finally {
        try { if (writer) writer.releaseLock(); } catch (e) {}
        try { if (reader) { await reader.cancel(); reader.releaseLock(); } } catch (e) {}
        try { if (port) await port.close(); } catch (e) {}
    }
}

export async function initAdminHardwareTab(currentUser, userData) {
    const container = document.getElementById('view-tab-fields');
    if (!container) return;

    const isAdmin = currentUser && (userData?.role === 'admin' || currentUser.email === 'petrasmo@gmail.com');
    if (!isAdmin) {
        container.innerHTML = `
            <div class="bg-tractorSurface border-2 border-red-500/40 rounded-3xl p-8 text-center space-y-3 max-w-xl mx-auto mt-6">
                <span class="text-4xl block">🔒</span>
                <h3 class="font-oswald text-xl font-bold uppercase" style="color: var(--text-main);">Prieiga tik administratoriams</h3>
                <p class="text-xs text-slate-400">Ši valdymo sritis skirta tik JurgisAgro komandai.</p>
            </div>
        `;
        return;
    }

    activeFilter = 'all';
    searchQuery = '';

    container.innerHTML = `
        <div class="space-y-5 w-full">
            <!-- ANTRAŠTĖ -->
            <div class="border-b border-tractorBorder pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="space-y-1">
                    <div class="inline-flex items-center gap-1.5 bg-amber-500/15 border border-amber-500/40 text-amber-500 text-xs px-2.5 py-0.5 rounded-full font-black uppercase tracking-wider">
                        <span>👑</span> Admin • Prekybos ir Licencijų Centras
                    </div>
                    <h2 class="font-oswald text-2xl md:text-3xl font-bold uppercase tracking-wider flex items-center gap-2" style="color: var(--text-main);">
                        <span>📦</span> JurgisAgro Track & RTK Įranga ir Klientai
                    </h2>
                    <p class="text-xs md:text-sm text-slate-400">
                        Priskirkite naujus Track (99,99 €) arba Track RTK (399,99 €) komplektus, sekite išsiuntimus, aktyvavimus ir metinių licencijų galiojimą.
                    </p>
                </div>

                <div class="flex flex-wrap items-center gap-2 shrink-0">
                    <button type="button" id="btn-adm-hw-refresh" class="h-11 px-3.5 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl text-xs font-bold cursor-pointer transition" style="color: var(--text-main);">
                        🔄 Atnaujinti
                    </button>
                    <button type="button" id="btn-adm-hw-open-assign" class="h-11 px-5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow-lg cursor-pointer transition flex items-center gap-2">
                        <span>➕</span> <span>Paruošti ir Priskirti Komplektą</span>
                    </button>
                </div>
            </div>

            <!-- 4 KPI SKAITIKLIAI -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-4 shadow-sm">
                    <span class="text-[10px] font-bold uppercase text-slate-400 block">📦 Viso Išsiųsta</span>
                    <strong id="kpi-adm-total" class="font-oswald text-2xl font-black block mt-0.5" style="color: var(--text-main);">0</strong>
                    <span id="kpi-adm-split" class="text-[11px] text-slate-400 font-mono">0 Track • 0 RTK</span>
                </div>
                <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-4 shadow-sm">
                    <span class="text-[10px] font-bold uppercase text-green-600 dark:text-green-400 block">🟢 Aktyvios Licencijos</span>
                    <strong id="kpi-adm-active" class="font-oswald text-2xl font-black text-green-600 dark:text-green-400 block mt-0.5">0</strong>
                    <span id="kpi-adm-arr" class="text-[11px] text-slate-400 font-mono">Metinė vertė: 0 €</span>
                </div>
                <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-4 shadow-sm">
                    <span class="text-[10px] font-bold uppercase text-amber-500 block">⏳ Laukiama / Baigiasi &lt;30d</span>
                    <strong id="kpi-adm-pending" class="font-oswald text-2xl font-black text-amber-500 block mt-0.5">0</strong>
                    <span id="kpi-adm-pending-sub" class="text-[11px] text-slate-400 font-mono">0 keliauja • 0 baigiasi</span>
                </div>
                <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-4 shadow-sm">
                    <span class="text-[10px] font-bold uppercase text-red-500 block">🔴 Pasibaigę / Sustabdyti</span>
                    <strong id="kpi-adm-expired" class="font-oswald text-2xl font-black text-red-500 block mt-0.5">0</strong>
                    <span class="text-[11px] text-slate-400">Reikia pratęsimo</span>
                </div>
            </div>

            <!-- FILTRAI IR PAIEŠKA -->
            <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-4 shadow-xl space-y-4">
                <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-tractorBorder/70 pb-3">
                    <div class="flex flex-wrap items-center gap-1.5 text-xs">
                        <button type="button" data-hw-filter="all" class="btn-hw-filter px-3 py-1.5 rounded-lg font-bold cursor-pointer bg-tractorPrimary text-white">Visi</button>
                        <button type="button" data-hw-filter="track" class="btn-hw-filter px-3 py-1.5 rounded-lg font-bold cursor-pointer bg-tractorBg border border-tractorBorder text-slate-400">🚜 Track</button>
                        <button type="button" data-hw-filter="track_rtk" class="btn-hw-filter px-3 py-1.5 rounded-lg font-bold cursor-pointer bg-tractorBg border border-tractorBorder text-slate-400">🛰️ Track RTK</button>
                        <button type="button" data-hw-filter="pending" class="btn-hw-filter px-3 py-1.5 rounded-lg font-bold cursor-pointer bg-tractorBg border border-tractorBorder text-slate-400">📦 Laukiama</button>
                        <button type="button" data-hw-filter="expiring" class="btn-hw-filter px-3 py-1.5 rounded-lg font-bold cursor-pointer bg-tractorBg border border-tractorBorder text-slate-400">⚠️ Baigiasi</button>
                        <button type="button" data-hw-filter="expired" class="btn-hw-filter px-3 py-1.5 rounded-lg font-bold cursor-pointer bg-tractorBg border border-tractorBorder text-slate-400">🔴 Pasibaigė</button>
                    </div>

                    <div class="flex items-center gap-2 w-full lg:w-auto">
                        <span id="lbl-adm-hw-found" class="text-[11px] font-mono text-slate-400 whitespace-nowrap shrink-0"></span>
                        <input id="inp-adm-hw-search" type="text" placeholder="🔍 El. paštas, vardas, IMEI, SIM, ZED-F9P..."
                            class="w-full lg:w-80 h-9 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-3 text-xs font-semibold outline-none" style="color: var(--text-main);">
                    </div>
                </div>

                <div id="adm-hw-devices-list" class="space-y-2.5 text-xs">
                    <div class="py-10 text-center text-slate-400">⏳ Kraunamas visų išsiųstų komplektų sąrašas...</div>
                </div>
            </div>
        </div>

        <!-- BOTTOM SHEET #1: ➕ PARUOŠTI IR PRISKIRTI KOMPLEKTĄ -->
        <div id="modal-adm-hw-assign" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm" style="z-index: 10006;">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-amber-500 rounded-t-3xl rounded-b-none max-w-xl w-full shadow-2xl relative text-xs" style="max-height: 92dvh; display: flex; flex-direction: column; overflow: hidden;">
                <div class="shrink-0 flex items-center justify-between border-b border-tractorBorder px-5 sm:px-6 pt-4 pb-3">
                    <div class="flex items-center gap-2">
                        <span class="text-2xl">👑</span>
                        <h3 class="font-oswald text-lg font-bold uppercase text-amber-500">Paruošti & Priskirti Komplektą Ūkininkui</h3>
                    </div>
                    <button type="button" id="btn-close-adm-hw-assign" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none p-1">&times;</button>
                </div>

                <form id="form-adm-hw-assign" style="display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden;">
                    <div class="px-5 sm:px-6 py-4 space-y-3.5" style="flex: 1 1 auto; overflow-y: auto;">

                        <!-- 1. ŪKININKO PAIEŠKA -->
                        <div class="space-y-1.5">
                            <label class="font-bold uppercase text-amber-500 block">1. Ūkininko paieška (įveskite bent 3 raides) *</label>
                            <input id="hw-user-search" type="text" autocomplete="off" placeholder="🔍 Pvz.: jonas arba @gmail..." class="w-full h-10 bg-tractorBg border border-tractorBorder focus:border-amber-500 rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                            <input id="hw-selected-uid" type="hidden" value="">
                            <input id="hw-selected-email" type="hidden" value="">
                            <input id="hw-selected-name" type="hidden" value="">
                            <input id="hw-selected-phone" type="hidden" value="">
                            <div id="hw-selected-badge" class="hidden p-2.5 bg-green-500/15 border border-green-500/40 rounded-xl flex items-center justify-between gap-2 text-xs"></div>
                            <div id="hw-search-results" class="hidden max-h-44 overflow-y-auto bg-tractorBg border border-tractorBorder rounded-xl divide-y divide-tractorBorder/50"></div>
                        </div>

                        <!-- 2. PAKETO PASIRINKIMAS -->
                        <div class="space-y-1.5">
                            <label class="font-bold uppercase text-slate-400 block">2. Pasirinkite siunčiamą paketą *</label>
                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <label class="cursor-pointer">
                                    <input type="radio" name="hw_package" value="track" checked class="peer sr-only">
                                    <div class="p-3 rounded-xl border-2 border-tractorBorder peer-checked:border-green-500 peer-checked:bg-green-500/10 bg-tractorBg transition space-y-0.5">
                                        <div class="font-oswald text-sm font-bold uppercase" style="color: var(--text-main);">🚜 JurgisAgro Track</div>
                                        <div class="text-[11px] text-green-600 dark:text-green-400 font-bold">99,99 € • 1 m. nemok. • 9,99 €/m.</div>
                                        <div class="text-[10px] text-slate-400">Teltonika FMC920 + 1NCE 10 m. SIM</div>
                                    </div>
                                </label>
                                <label class="cursor-pointer">
                                    <input type="radio" name="hw_package" value="track_rtk" class="peer sr-only">
                                    <div class="p-3 rounded-xl border-2 border-tractorBorder peer-checked:border-amber-500 peer-checked:bg-amber-500/10 bg-tractorBg transition space-y-0.5">
                                        <div class="font-oswald text-sm font-bold uppercase" style="color: var(--text-main);">🛰️ JurgisAgro Track RTK</div>
                                        <div class="text-[11px] text-amber-500 font-bold">399,99 € • 1 m. nemok. • 99,99 €/m.</div>
                                        <div class="text-[10px] text-slate-400">Teltonika + ZED-F9P RTK (1–2 cm)</div>
                                    </div>
                                </label>
                            </div>
                        </div>

                        <!-- 2B. ZED-F9P ID (RODOMAS TIK KAI PASIRINKTAS TRACK RTK) -->
                        <div id="box-hw-rtk-chip-id" class="hidden p-3 bg-amber-500/10 border border-amber-500/40 rounded-xl space-y-2">
                            <label class="font-bold uppercase text-amber-500 block">🛰️ u-blox ZED-F9P Unique Chip ID (10 simbolių) *</label>
                            <div class="flex gap-2">
                                <input id="hw-rtk-chip-id" type="text" placeholder="Pvz.: E4A19C082F" class="flex-1 h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold uppercase outline-none" style="color: var(--text-main);">
                                <button type="button" id="btn-read-zed-usb" style="background-color: #2E7D32; color: #FFFFFF;" class="h-10 px-3.5 hover:opacity-90 font-extrabold rounded-xl text-[11px] uppercase cursor-pointer transition shrink-0 flex items-center gap-1.5">
                                    <span>🔌</span> <span>Nuskaityti USB</span>
                                </button>
                            </div>
                            <p class="text-[10px] text-slate-400">Prijunkite ZED-F9P prie kompiuterio per USB ir spauskite „Nuskaityti USB“ (veikia Chrome/Edge) arba įrašykite iš u-center.</p>
                        </div>

                        <!-- 3. TRAKTORIUS -->
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-slate-400 block">3. Traktorius ūkyje *</label>
                                <input id="hw-tractor-name" type="text" required placeholder="Pvz.: Belarus MTZ-82.1" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-slate-400 block">Modelis / Galia</label>
                                <input id="hw-tractor-model" type="text" placeholder="Pvz.: MTZ-82.1 (82 AG)" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 outline-none" style="color: var(--text-main);">
                            </div>
                        </div>

                        <!-- 4. IMEI + SIM + MOTO-VAL -->
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-green-600 dark:text-green-400 block">4. IMEI (15 sk.) *</label>
                                <input id="hw-imei" type="text" required placeholder="86669108..." class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-amber-500 block">5. SIM numeris *</label>
                                <input id="hw-sim-phone" type="tel" required placeholder="+3706..." class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-slate-400 block">Moto-val.</label>
                                <input id="hw-hours" type="number" step="0.1" min="0" value="0.0" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                            </div>
                        </div>

                        <!-- 5. OPERATORIUS + LAIDAI -->
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-slate-400 block">6. SIM kortelė (APN)</label>
                                <select id="hw-operator" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                    <option value="jurgisagro_1nce">🟢 JurgisAgro 1NCE (iot.1nce.net • 10 m.)</option>
                                    <option value="tele2">⚪ Tele2 / Pildyk (internet.tele2.lt)</option>
                                    <option value="telia">⚪ Telia / Ežys (omnitel)</option>
                                    <option value="bite">⚪ Bitė / Labas (banga)</option>
                                </select>
                            </div>
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-slate-400 block">7. Laidų pajungimas</label>
                                <select id="hw-wiring" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                    <option value="2wire">⚡ 2 laidai (12.8 V riba)</option>
                                    <option value="3wire">🔑 3 laidai (geltonas DI1)</option>
                                </select>
                            </div>
                        </div>

                        <!-- 6. PASTABA -->
                        <div class="space-y-1">
                            <label class="font-bold uppercase text-slate-400 block">8. Admino pastaba (siuntos nr., sąskaita ir kt.)</label>
                            <input id="hw-admin-note" type="text" placeholder="Pvz.: DPD siunta #123456 • Apmokėta" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="p-2.5 bg-tractorBg border border-tractorBorder rounded-xl text-[11px] text-slate-400">
                            ℹ️ <strong>1-ieji nemokami metai (365 d.)</strong> pradės skaičiuotis automatiškai tą dieną, kai ūkininkas paspaus <em>„✅ Gavau trekerį ir prijungiau!“</em>.
                        </div>

                        <div id="hw-assign-result-box" class="hidden p-3.5 bg-green-500/10 border border-green-500/40 rounded-2xl space-y-2.5"></div>
                    </div>

                    <div class="shrink-0 px-5 sm:px-6 py-3.5 border-t border-tractorBorder bg-tractorSurface">
                        <button type="submit" id="btn-submit-hw-assign" class="w-full h-11 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider shadow cursor-pointer transition">👑 Priskirti Ūkininkui ir Parodyti SMS Komandas</button>
                    </div>
                </form>
            </div>
        </div>

        <!-- BOTTOM SHEET #2: ✏️ REDAGUOTI LICENCIJĄ / PAKETĄ -->
        <div id="modal-adm-hw-edit" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm" style="z-index: 10007;">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-tractorPrimary rounded-t-3xl rounded-b-none max-w-lg w-full shadow-2xl relative text-xs p-5 sm:p-6 space-y-4 max-h-[92dvh] overflow-y-auto">
                <div class="flex items-center justify-between border-b border-tractorBorder pb-3">
                    <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">✏️ Redaguoti Komplektą ir Licenciją</h3>
                    <button type="button" id="btn-close-adm-hw-edit" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none">&times;</button>
                </div>

                <!-- VARTOTOJO, TRAKTORIAUS IR IMEI SUVESTINĖ -->
                <div class="p-3 bg-tractorBg border border-tractorBorder rounded-xl space-y-1 text-xs">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-slate-400">👤 Vartotojas:</span>
                        <strong id="edit-hw-owner-info" class="text-green-600 dark:text-green-400 font-bold text-right">---</strong>
                    </div>
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-slate-400">🚜 Traktorius:</span>
                        <strong id="edit-hw-tractor-info" class="text-right" style="color: var(--text-main);">---</strong>
                    </div>
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-slate-400">🆔 Trekerio IMEI:</span>
                        <strong id="edit-hw-imei-info" class="font-mono text-amber-500 text-right">---</strong>
                    </div>
                </div>

                <form id="form-adm-hw-edit" class="space-y-3">
                    <input type="hidden" id="edit-hw-doc-id">

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div class="space-y-1">
                            <label class="font-bold uppercase text-amber-500 block">📞 SIM kortelės numeris</label>
                            <input id="edit-hw-sim-phone" type="tel" placeholder="+3706..." class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                        </div>
                        <div class="space-y-1">
                            <label class="font-bold uppercase text-slate-400 block">SIM operatorius (APN)</label>
                            <select id="edit-hw-operator" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none" style="color: var(--text-main);">
                                <option value="jurgisagro_1nce">🟢 JurgisAgro 1NCE (10 m.)</option>
                                <option value="tele2">⚪ Tele2 / Pildyk</option>
                                <option value="telia">⚪ Telia / Ežys</option>
                                <option value="bite">⚪ Bitė / Labas</option>
                            </select>
                        </div>
                    </div>

                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div class="space-y-1">
                            <label class="font-bold uppercase text-slate-400 block">Paketas</label>
                            <select id="edit-hw-package" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-2.5 font-bold outline-none" style="color: var(--text-main);">
                                <option value="track">🚜 JurgisAgro Track (9,99 €/m.)</option>
                                <option value="track_rtk">🛰️ JurgisAgro Track RTK (99,99 €/m.)</option>
                            </select>
                        </div>
                        <div class="space-y-1">
                            <label class="font-bold uppercase text-green-600 dark:text-green-400 block">Galioja iki (YYYY-MM-DD)</label>
                            <input id="edit-hw-valid-until" type="date" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold outline-none" style="color: var(--text-main);">
                        </div>
                    </div>

                    <div class="space-y-1">
                        <label class="font-bold uppercase text-amber-500 block">ZED-F9P Unique Chip ID (jei Track RTK)</label>
                        <div class="flex gap-2">
                            <input id="edit-hw-rtk-id" type="text" placeholder="E4A19C082F" class="flex-1 h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-mono font-bold uppercase outline-none" style="color: var(--text-main);">
                            <button type="button" id="btn-edit-read-zed-usb" style="background-color: #2E7D32; color: #FFFFFF;" class="h-10 px-3 font-bold rounded-xl text-[11px] cursor-pointer shrink-0">🔌 USB</button>
                        </div>
                    </div>

                    <div class="space-y-1">
                        <label class="font-bold uppercase text-slate-400 block">Admino pastaba</label>
                        <input id="edit-hw-note" type="text" class="w-full h-10 bg-tractorBg border border-tractorBorder rounded-xl px-3 outline-none" style="color: var(--text-main);">
                    </div>

                    <div class="flex gap-2 pt-2">
                        <button type="button" id="btn-cancel-adm-hw-edit" class="flex-1 h-11 bg-tractorBg border border-tractorBorder rounded-xl font-bold uppercase cursor-pointer" style="color: var(--text-main);">Atšaukti</button>
                        <button type="submit" style="background-color: #2E7D32; color: #FFFFFF;" class="flex-1 h-11 font-extrabold rounded-xl uppercase tracking-wider shadow cursor-pointer">💾 Išsaugoti</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    bindAdminHardwareEvents(currentUser);
    await loadAdminDevices(currentUser);
}

async function loadAdminDevices(currentUser) {
    const listEl = document.getElementById('adm-hw-devices-list');
    try {
        const res = await fetch(`${API_BASE}/getAdminGpsDevices?userId=${encodeURIComponent(currentUser.uid)}`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error || "Nepavyko užkrauti");
        allDevicesCache = data.devices || [];
        updateKpis();
        renderAdminDevicesList(currentUser);
    } catch (err) {
        if (listEl) {
            listEl.innerHTML = `<div class="py-8 text-center text-red-500 font-bold">❌ Klaida: ${err.message}</div>`;
        }
    }
}

function updateKpis() {
    let trackCnt = 0, rtkCnt = 0, activeCnt = 0, pendingCnt = 0, expiringCnt = 0, expiredCnt = 0, arrEur = 0;

    allDevicesCache.forEach(d => {
        const isRtk = d.packageType === 'track_rtk';
        if (isRtk) rtkCnt++;
        else trackCnt++;

        const meta = getLicenseMeta(d);
        if (meta.key === 'pending') pendingCnt++;
        else if (meta.key === 'expiring') { expiringCnt++; activeCnt++; arrEur += isRtk ? 99.99 : 9.99; }
        else if (meta.key === 'expired') expiredCnt++;
        else { activeCnt++; arrEur += isRtk ? 99.99 : 9.99; }
    });

    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt('kpi-adm-total', allDevicesCache.length);
    setTxt('kpi-adm-split', `${trackCnt} Track • ${rtkCnt} Track RTK`);
    setTxt('kpi-adm-active', activeCnt);
    setTxt('kpi-adm-arr', `Metinė vertė: ~${arrEur.toFixed(0)} €/m.`);
    setTxt('kpi-adm-pending', pendingCnt + expiringCnt);
    setTxt('kpi-adm-pending-sub', `${pendingCnt} keliauja • ${expiringCnt} baigiasi`);
    setTxt('kpi-adm-expired', expiredCnt);
}

function renderAdminDevicesList(currentUser) {
    const listEl = document.getElementById('adm-hw-devices-list');
    if (!listEl) return;

    const q = searchQuery.toLowerCase();
    const filtered = allDevicesCache.filter(d => {
        const meta = getLicenseMeta(d);
        if (activeFilter === 'track' && d.packageType === 'track_rtk') return false;
        if (activeFilter === 'track_rtk' && d.packageType !== 'track_rtk') return false;
        if (activeFilter === 'pending' && meta.key !== 'pending') return false;
        if (activeFilter === 'expiring' && meta.key !== 'expiring') return false;
        if (activeFilter === 'expired' && meta.key !== 'expired') return false;

        if (q) {
            const hay = `${d.ownerEmail || ''} ${d.ownerName || ''} ${d.name || ''} ${d.model || ''} ${d.imei || ''} ${d.simPhoneFormatted || ''} ${d.rtkChipId || ''} ${d.adminNote || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    const foundLbl = document.getElementById('lbl-adm-hw-found');
    if (foundLbl) foundLbl.textContent = `Rasta: ${filtered.length} / ${allDevicesCache.length}`;

    if (filtered.length === 0) {
        listEl.innerHTML = `<div class="py-10 text-center text-slate-400">Pagal pasirinktus filtrus komplektų nerasta.</div>`;
        return;
    }

    listEl.innerHTML = filtered.map(d => {
        const isRtk = d.packageType === 'track_rtk';
        const meta = getLicenseMeta(d);
        const isSuspended = d.licenseStatus === 'suspended';
        const pkgBadge = isRtk
            ? `<span style="background: rgba(245,158,11,0.16); color: #D97706; border: 1px solid rgba(245,158,11,0.45);" class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase">🛰️ Track RTK (99,99 €/m.)</span>`
            : `<span style="background: rgba(34,197,94,0.14); color: #16A34A; border: 1px solid rgba(34,197,94,0.4);" class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase">🚜 Track (9,99 €/m.)</span>`;

        return `
            <div class="bg-tractorBg border border-tractorBorder rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div class="space-y-1.5 min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <strong class="text-sm font-bold" style="color: var(--text-main);">👤 ${d.ownerName || 'Ūkininkas'}</strong>
                        <span class="font-mono text-xs text-green-600 dark:text-green-400">${d.ownerEmail || d.userId}</span>
                        ${pkgBadge}
                        <span style="${meta.style}" class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase">${meta.label}</span>
                    </div>

                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                        <span>🚜 <strong style="color: var(--text-main);">${d.name}</strong> (${d.model || ''})</span>
                        <span>• IMEI: <strong class="font-mono" style="color: var(--text-main);">${d.imei}</strong></span>
                        ${d.simPhoneFormatted ? `<span>• 📞 SIM: <strong class="font-mono text-amber-500">${d.simPhoneFormatted}</strong></span>` : ''}
                        ${d.rtkChipId ? `<span>• ZED-F9P: <strong class="font-mono text-amber-500">${d.rtkChipId}</strong></span>` : ''}
                        <span>• Išsiųsta: <strong class="font-mono">${d.shippedAt || '---'}</strong></span>
                        ${d.activatedAt ? `<span>• Aktyvuota: <strong class="font-mono text-green-600 dark:text-green-400">${d.activatedAt}</strong></span>` : ''}
                    </div>
                    ${d.adminNote ? `<div class="text-[11px] italic text-slate-400">📝 ${d.adminNote}</div>` : ''}
                </div>

                <div class="flex flex-wrap items-center justify-end gap-1.5 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-tractorBorder/60">
                    <button type="button" data-hw-extend="${d.id}" style="background-color: #2E7D32; color: #FFFFFF;" class="btn-hw-extend h-8 px-3 hover:opacity-90 font-extrabold rounded-lg text-[11px] cursor-pointer transition" title="Pratęsti licenciją +1 metams">
                        +1 metai
                    </button>
                    <button type="button" data-hw-sms="${d.id}" class="btn-hw-sms h-8 px-2.5 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-lg text-[11px] font-bold cursor-pointer transition" style="color: var(--text-main);" title="Parodyti Teltonika SMS komandas">
                        📱 SMS
                    </button>
                    <button type="button" data-hw-edit="${d.id}" class="btn-hw-edit h-8 px-2.5 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder text-amber-500 rounded-lg text-[11px] font-bold cursor-pointer transition" title="Redaguoti paketą / datą / SIM / ZED-F9P ID">
                        ✏️
                    </button>
                    <button type="button" data-hw-suspend="${d.id}" class="btn-hw-suspend h-8 px-2.5 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-lg text-[11px] font-bold cursor-pointer transition" style="color: var(--text-main);" title="${isSuspended ? 'Įjungti licenciją' : 'Sustabdyti licenciją'}">
                        ${isSuspended ? '▶️' : '⏸️'}
                    </button>
                    <button type="button" data-hw-del="${d.id}" data-hw-del-name="${d.name}" class="btn-hw-del h-8 px-2.5 bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white border border-red-500/30 rounded-lg text-[11px] font-bold cursor-pointer transition" title="Ištrinti">
                        🗑️
                    </button>
                </div>
            </div>
        `;
    }).join('');

    // +1 metai
    listEl.querySelectorAll('.btn-hw-extend').forEach(btn => {
        btn.onclick = async () => {
            const docId = btn.getAttribute('data-hw-extend');
            btn.disabled = true;
            btn.textContent = "⏳";
            await callAdminLicenseUpdate(currentUser, { docId, action: 'extend_1y' }, "✅ Licencija pratęsta +1 metams!");
        };
    });

    // SMS komandos
    listEl.querySelectorAll('.btn-hw-sms').forEach(btn => {
        btn.onclick = () => {
            const docId = btn.getAttribute('data-hw-sms');
            const d = allDevicesCache.find(x => x.id === docId);
            if (!d) return;
            const phone = d.simPhoneFormatted || '';
            const smsHref = phone ? `sms:${phone}?body=${encodeURIComponent(d.smsCommand || '')}` : '#';
            showDialog(
                `Teltonika SMS • ${d.name}`,
                `
                <div class="text-left space-y-3 text-xs">
                    <div>SIM numeris: <strong class="font-mono">${phone || 'nenurodytas'}</strong> • IMEI: <strong class="font-mono">${d.imei}</strong></div>
                    <div class="space-y-1">
                        <strong class="block">1. Konfigūravimo SMS (2 tarpai pradžioje):</strong>
                        <code style="display:block;white-space:pre-wrap;word-break:break-all;" class="p-2.5 bg-tractorBg border border-tractorBorder rounded-xl font-mono text-[10px] text-amber-400 select-all">${d.smsCommand || ''}</code>
                    </div>
                    <div class="flex gap-2">
                        <button type="button" onclick="navigator.clipboard.writeText('${(d.smsCommand || '').replace(/'/g, "\\'")}'); this.textContent='✅ Nukopijuota!';" class="px-3 py-1.5 bg-tractorBg border border-tractorBorder rounded-lg font-bold cursor-pointer" style="color: var(--text-main);">📋 Kopijuoti SMS</button>
                        ${phone ? `<a href="${smsHref}" class="px-3 py-1.5 bg-green-600 text-white rounded-lg font-bold no-underline">📱 Atidaryti SMS</a>` : ''}
                    </div>
                    <div><strong>2. Perkrovimo SMS:</strong> <code class="px-2 py-0.5 bg-tractorBg rounded font-mono text-amber-400">&nbsp;&nbsp;cpureset</code></div>
                </div>
                `,
                "📱"
            );
        };
    });

    // Redaguoti
    listEl.querySelectorAll('.btn-hw-edit').forEach(btn => {
        btn.onclick = () => {
            const docId = btn.getAttribute('data-hw-edit');
            const d = allDevicesCache.find(x => x.id === docId);
            if (!d) return;
            document.getElementById('edit-hw-doc-id').value = d.id;
            document.getElementById('edit-hw-owner-info').textContent = `${d.ownerName || 'Ūkininkas'} (${d.ownerEmail || d.userId})`;
            document.getElementById('edit-hw-tractor-info').textContent = `${d.name}${d.model ? ` (${d.model})` : ''}`;
            document.getElementById('edit-hw-imei-info').textContent = d.imei || '---';
            document.getElementById('edit-hw-sim-phone').value = d.simPhoneFormatted || '';
            document.getElementById('edit-hw-operator').value = d.simOperator || 'jurgisagro_1nce';
            document.getElementById('edit-hw-package').value = d.packageType === 'track_rtk' ? 'track_rtk' : 'track';
            document.getElementById('edit-hw-valid-until').value = d.licenseValidUntil || '';
            document.getElementById('edit-hw-rtk-id').value = d.rtkChipId || '';
            document.getElementById('edit-hw-note').value = d.adminNote || '';
            document.getElementById('modal-adm-hw-edit')?.classList.remove('hidden');
        };
    });

    // Sustabdyti / Įjungti
    listEl.querySelectorAll('.btn-hw-suspend').forEach(btn => {
        btn.onclick = async () => {
            const docId = btn.getAttribute('data-hw-suspend');
            await callAdminLicenseUpdate(currentUser, { docId, action: 'toggle_suspend' }, "✅ Licencijos būsena pakeista!");
        };
    });

    // Trinti
    listEl.querySelectorAll('.btn-hw-del').forEach(btn => {
        btn.onclick = () => {
            const docId = btn.getAttribute('data-hw-del');
            const name = btn.getAttribute('data-hw-del-name') || 'komplektą';
            showDialog(
                "Pašalinti komplektą?",
                `Ar tikrai norite visam laikui ištrinti <strong>„${name}“</strong>?`,
                "🗑️",
                async () => {
                    await callAdminLicenseUpdate(currentUser, { docId, action: 'delete' }, "🗑️ Komplektas pašalintas.");
                },
                true
            );
        };
    });
}

async function callAdminLicenseUpdate(currentUser, payload, successMsg) {
    try {
        const res = await fetch(`${API_BASE}/updateAdminGpsLicense`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: currentUser.uid, ...payload })
        });
        const data = await res.json();
        if (data.success) {
            showBottomToast(successMsg);
            await loadAdminDevices(currentUser);
        } else {
            showBottomToast("Klaida: " + (data.error || "Nepavyko"), "error");
        }
    } catch (err) {
        showBottomToast("Ryšio klaida: " + err.message, "error");
    }
}

function bindAdminHardwareEvents(currentUser) {
    document.querySelectorAll('.btn-hw-filter').forEach(btn => {
        btn.onclick = () => {
            activeFilter = btn.getAttribute('data-hw-filter');
            document.querySelectorAll('.btn-hw-filter').forEach(b => {
                if (b.getAttribute('data-hw-filter') === activeFilter) {
                    b.className = "btn-hw-filter px-3 py-1.5 rounded-lg font-bold cursor-pointer bg-tractorPrimary text-white";
                } else {
                    b.className = "btn-hw-filter px-3 py-1.5 rounded-lg font-bold cursor-pointer bg-tractorBg border border-tractorBorder text-slate-400";
                }
            });
            renderAdminDevicesList(currentUser);
        };
    });

    document.getElementById('inp-adm-hw-search')?.addEventListener('input', (e) => {
        searchQuery = e.target.value.trim();
        renderAdminDevicesList(currentUser);
    });

    document.getElementById('btn-adm-hw-refresh')?.addEventListener('click', () => loadAdminDevices(currentUser));

    const assignModal = document.getElementById('modal-adm-hw-assign');
    let assignedNeedsRefresh = false;

    const closeAssignModal = () => {
        assignModal?.classList.add('hidden');
        if (assignedNeedsRefresh) {
            assignedNeedsRefresh = false;
            loadAdminDevices(currentUser);
        }
    };

    document.getElementById('btn-adm-hw-open-assign')?.addEventListener('click', () => {
        assignedNeedsRefresh = false;
        assignModal?.classList.remove('hidden');
        document.getElementById('hw-assign-result-box')?.classList.add('hidden');
        document.getElementById('hw-search-results')?.classList.add('hidden');
    });
    document.getElementById('btn-close-adm-hw-assign')?.addEventListener('click', closeAssignModal);
    assignModal?.addEventListener('click', (e) => { if (e.target === assignModal) closeAssignModal(); });

    const rtkBox = document.getElementById('box-hw-rtk-chip-id');
    const rtkInp = document.getElementById('hw-rtk-chip-id');
    document.querySelectorAll('input[name="hw_package"]').forEach(r => {
        r.addEventListener('change', () => {
            const isRtk = document.querySelector('input[name="hw_package"]:checked')?.value === 'track_rtk';
            rtkBox?.classList.toggle('hidden', !isRtk);
            if (rtkInp) rtkInp.required = isRtk;
        });
    });

    document.getElementById('btn-read-zed-usb')?.addEventListener('click', async () => {
        const chipId = await readZedF9pUniqueIdViaUsb();
        if (chipId && rtkInp) {
            rtkInp.value = chipId;
            showBottomToast(`🛰️ Nuskaitytas ZED-F9P Unique ID: ${chipId}!`);
        }
    });

    document.getElementById('btn-edit-read-zed-usb')?.addEventListener('click', async () => {
        const chipId = await readZedF9pUniqueIdViaUsb();
        const editRtkInp = document.getElementById('edit-hw-rtk-id');
        if (chipId && editRtkInp) {
            editRtkInp.value = chipId;
            showBottomToast(`🛰️ Nuskaitytas ZED-F9P Unique ID: ${chipId}!`);
        }
    });

    const searchInp = document.getElementById('hw-user-search');
    const uidInp = document.getElementById('hw-selected-uid');
    const emailInp = document.getElementById('hw-selected-email');
    const nameInp = document.getElementById('hw-selected-name');
    const phoneInp = document.getElementById('hw-selected-phone');
    const badgeEl = document.getElementById('hw-selected-badge');
    const resultsBox = document.getElementById('hw-search-results');
    let searchTimer = null;

    const clearFarmer = () => {
        if (uidInp) uidInp.value = '';
        badgeEl?.classList.add('hidden');
        if (searchInp) { searchInp.classList.remove('hidden'); searchInp.value = ''; searchInp.focus(); }
    };

    searchInp?.addEventListener('input', (e) => {
        const q = e.target.value.trim();
        if (searchTimer) clearTimeout(searchTimer);
        if (q.length < 3) {
            if (resultsBox) {
                if (q.length > 0) {
                    resultsBox.classList.remove('hidden');
                    resultsBox.innerHTML = `<div class="p-2.5 text-[11px] text-slate-400">Įveskite bent 3 simbolius...</div>`;
                } else resultsBox.classList.add('hidden');
            }
            return;
        }
        searchTimer = setTimeout(async () => {
            if (!resultsBox) return;
            resultsBox.classList.remove('hidden');
            resultsBox.innerHTML = `<div class="p-2.5 text-[11px] text-slate-400">⏳ Ieškoma...</div>`;
            try {
                const res = await fetch(`${API_BASE}/getAdminGpsUsers?userId=${encodeURIComponent(currentUser.uid)}&q=${encodeURIComponent(q)}`);
                const data = await res.json();
                const users = data?.users || [];
                if (users.length === 0) {
                    resultsBox.innerHTML = `<div class="p-2.5 text-[11px] text-amber-500">Pagal „${q}“ ūkininkų nerasta.</div>`;
                    return;
                }
                resultsBox.innerHTML = users.map(u => `
                    <button type="button" data-uid="${u.uid}" data-email="${u.email}" data-name="${u.name}" data-phone="${u.phone || ''}" class="btn-pick-hw-farmer w-full text-left p-2.5 hover:bg-tractorSurface transition cursor-pointer flex items-center justify-between gap-2">
                        <div>
                            <strong class="text-green-600 dark:text-green-400 font-mono text-xs block">${u.email}</strong>
                            <span class="text-[11px] text-slate-400">${u.name}${u.region ? ` • ${u.region}` : ''}</span>
                        </div>
                        <span class="text-[10px] font-bold text-amber-500">Pasirinkti ➔</span>
                    </button>
                `).join('');
                resultsBox.querySelectorAll('.btn-pick-hw-farmer').forEach(btn => {
                    btn.onclick = () => {
                        uidInp.value = btn.getAttribute('data-uid');
                        emailInp.value = btn.getAttribute('data-email');
                        nameInp.value = btn.getAttribute('data-name');
                        phoneInp.value = btn.getAttribute('data-phone');
                        resultsBox.classList.add('hidden');
                        searchInp.classList.add('hidden');
                        badgeEl.classList.remove('hidden');
                        badgeEl.innerHTML = `
                            <div>
                                <span class="text-[10px] uppercase font-bold text-green-600 dark:text-green-400 block">✅ Pasirinktas ūkininkas:</span>
                                <strong class="font-mono text-xs" style="color: var(--text-main);">${emailInp.value}</strong> <span class="text-slate-400">(${nameInp.value})</span>
                            </div>
                            <button type="button" id="btn-hw-clear-farmer" class="px-2.5 py-1 bg-tractorBg border border-tractorBorder rounded-lg text-[11px] font-bold cursor-pointer" style="color: var(--text-main);">✕ Pakeisti</button>
                        `;
                        document.getElementById('btn-hw-clear-farmer')?.addEventListener('click', clearFarmer);
                    };
                });
            } catch (err) {
                resultsBox.innerHTML = `<div class="p-2.5 text-[11px] text-red-500">Paieškos klaida</div>`;
            }
        }, 250);
    });

    document.getElementById('form-adm-hw-assign')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const targetUserId = uidInp?.value;
        if (!targetUserId) { showBottomToast("Pirmiausia paieškoje pasirinkite ūkininką!", "warning"); return; }

        const packageType = document.querySelector('input[name="hw_package"]:checked')?.value || 'track';
        const rtkChipId = packageType === 'track_rtk' ? (rtkInp?.value.trim().toUpperCase() || '') : null;
        if (packageType === 'track_rtk' && !rtkChipId) {
            showBottomToast("Įveskite arba nuskaitykite u-blox ZED-F9P Unique Chip ID!", "warning");
            return;
        }

        const submitBtn = document.getElementById('btn-submit-hw-assign');
        if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "⏳ Saugoma..."; }

        try {
            const simPhone = document.getElementById('hw-sim-phone')?.value.trim();
            const res = await fetch(`${API_BASE}/registerJurgisGpsTracker`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    userId: currentUser.uid,
                    targetUserId,
                    assignedByAdmin: true,
                    ownerEmail: emailInp?.value || '',
                    ownerName: nameInp?.value || '',
                    ownerPhone: phoneInp?.value || '',
                    packageType,
                    rtkChipId,
                    name: document.getElementById('hw-tractor-name')?.value.trim(),
                    model: document.getElementById('hw-tractor-model')?.value.trim() || 'Traktorius',
                    engineHours: parseFloat(document.getElementById('hw-hours')?.value || '0') || 0,
                    imei: document.getElementById('hw-imei')?.value.trim(),
                    simPhone,
                    simOperator: document.getElementById('hw-operator')?.value || 'jurgisagro_1nce',
                    wiringMode: document.getElementById('hw-wiring')?.value || '2wire',
                    adminNote: document.getElementById('hw-admin-note')?.value.trim() || ''
                })
            });
            const data = await res.json();
            if (data.success && data.tracker) {
                const tr = data.tracker;
                const phone = tr.simPhoneFormatted || simPhone;
                const smsHref = `sms:${phone}?body=${encodeURIComponent(tr.smsCommand)}`;
                const rstHref = `sms:${phone}?body=${encodeURIComponent(tr.resetCommand)}`;
                const resBox = document.getElementById('hw-assign-result-box');
                if (resBox) {
                    resBox.classList.remove('hidden');
                    resBox.innerHTML = `
                        <strong class="text-green-600 dark:text-green-400 block">✅ Komplektas (${packageType === 'track_rtk' ? 'Track RTK' : 'Track'} • IMEI: ${tr.imei}) priskirtas!</strong>
                        <div class="space-y-1">
                            <span class="font-bold block">1. Nusiųsk SMS į ${phone}:</span>
                            <code id="hw-out-sms" style="display:block;width:100%;box-sizing:border-box;white-space:pre-wrap;word-break:break-all;" class="p-2 bg-tractorBg border border-tractorBorder rounded-lg font-mono text-[10px] text-amber-500 select-all">${tr.smsCommand}</code>
                            <div class="flex gap-2 pt-1">
                                <button type="button" onclick="navigator.clipboard.writeText(document.getElementById('hw-out-sms').textContent); this.textContent='✅ Nukopijuota!';" class="px-3 py-1.5 bg-tractorSurface border border-tractorBorder rounded-lg font-bold text-amber-500 cursor-pointer">📋 Kopijuoti</button>
                                <a href="${smsHref}" class="px-3 py-1.5 bg-green-600 text-white rounded-lg font-bold no-underline">📱 Atidaryti SMS</a>
                            </div>
                        </div>
                        <div class="space-y-1 pt-2 border-t border-green-500/30">
                            <span class="font-bold block">2. Gavus „New value...“, nusiųsk perkrovimą:</span>
                            <div class="flex items-center gap-2 flex-wrap">
                                <code class="px-2 py-1 bg-tractorBg border border-tractorBorder rounded font-mono text-amber-500 select-all">${tr.resetCommand}</code>
                                <button type="button" onclick="navigator.clipboard.writeText('  cpureset'); this.textContent='✅ Nukopijuota!';" class="px-2.5 py-1 bg-tractorSurface border border-tractorBorder rounded-lg font-bold text-amber-500 cursor-pointer">📋 Kopijuoti</button>
                                <a href="${rstHref}" class="px-2.5 py-1 bg-sky-600 text-white rounded-lg font-bold no-underline">📱 Siųsti cpureset</a>
                            </div>
                        </div>
                    `;
                    resBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }
                assignedNeedsRefresh = true;
                showBottomToast("👑 Komplektas priskirtas ūkininkui!");
            } else {
                showBottomToast("Klaida: " + (data.error || "Nepavyko"), "error");
            }
        } finally {
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "👑 Priskirti Ūkininkui ir Parodyti SMS Komandas"; }
        }
    });

    const editModal = document.getElementById('modal-adm-hw-edit');
    const closeEdit = () => editModal?.classList.add('hidden');
    document.getElementById('btn-close-adm-hw-edit')?.addEventListener('click', closeEdit);
    document.getElementById('btn-cancel-adm-hw-edit')?.addEventListener('click', closeEdit);
    editModal?.addEventListener('click', (e) => { if (e.target === editModal) closeEdit(); });

    document.getElementById('form-adm-hw-edit')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const docId = document.getElementById('edit-hw-doc-id')?.value;
        await callAdminLicenseUpdate(currentUser, {
            docId,
            action: 'edit',
            simPhone: document.getElementById('edit-hw-sim-phone')?.value.trim() || '',
            simOperator: document.getElementById('edit-hw-operator')?.value || 'jurgisagro_1nce',
            packageType: document.getElementById('edit-hw-package')?.value,
            licenseValidUntil: document.getElementById('edit-hw-valid-until')?.value || null,
            rtkChipId: document.getElementById('edit-hw-rtk-id')?.value.trim().toUpperCase() || null,
            adminNote: document.getElementById('edit-hw-note')?.value.trim() || ''
        }, "✅ Komplekto duomenys atnaujinti!");
        closeEdit();
    });
}