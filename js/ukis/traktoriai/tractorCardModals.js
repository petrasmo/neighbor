// js/ukis/traktoriai/tractorCardModals.js
import { db } from '../../core/firebase.js';
import { showBottomToast } from '../../core/ui.js';

export function renderTractorCardModalsHtml() {
    return `
        <!-- ✏️ BOTTOM SHEET: REDAGUOTI TRAKTORIAUS DUOMENIS -->
        <div id="sheet-card-edit-jurgis" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm" style="z-index: 99960;">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-tractorPrimary rounded-t-3xl rounded-b-none max-w-xl w-full shadow-2xl relative text-xs" style="max-height: 92dvh; display: flex; flex-direction: column; overflow: hidden;">
                <div class="shrink-0 flex items-center justify-between border-b border-tractorBorder px-5 sm:px-6 pt-4 pb-3">
                    <div class="flex items-center gap-2">
                        <span class="text-2xl">✏️</span>
                        <div>
                            <span class="text-[10px] font-black uppercase tracking-widest text-amber-400 block">JurgisAgro GPS • Technikos Nustatymai</span>
                            <h3 class="font-oswald text-lg font-bold uppercase" style="color: var(--text-main);">Redaguoti Traktoriaus Duomenis</h3>
                        </div>
                    </div>
                    <button type="button" id="btn-close-card-edit-sheet" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none p-1">&times;</button>
                </div>

                <form id="form-card-edit-jurgis" style="display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden;">
                    <input type="hidden" id="card-edit-doc-id">

                    <div class="px-5 sm:px-6 py-4 space-y-3" style="flex: 1 1 auto; overflow-y: auto;">
                        <div class="p-3 bg-tractorBg border border-tractorBorder rounded-xl flex items-center justify-between">
                            <span class="text-slate-400">Trekerio IMEI kodas:</span>
                            <strong id="card-edit-imei-label" class="font-mono text-green-400">---</strong>
                        </div>

                        <div class="space-y-1">
                            <label class="font-bold uppercase text-slate-300 block">1. Traktoriaus pavadinimas ūkyje *</label>
                            <input id="card-edit-name" type="text" required placeholder="Pvz.: Belarus MTZ-82.1 arba Valtra T234" class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="space-y-1">
                            <label class="font-bold uppercase text-slate-300 block">2. Modelis ir Galia (AG)</label>
                            <input id="card-edit-model" type="text" placeholder="Pvz.: MTZ-82.1 (82 AG)" class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-3 font-bold outline-none" style="color: var(--text-main);">
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-slate-300 block">3. Technikos kategorija</label>
                                <select id="card-edit-category" class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                    <option value="Tractor">🚜 Traktorius</option>
                                    <option value="Combine">🌾 Javų kombainas</option>
                                </select>
                            </div>
                            <div class="space-y-1">
                                <label class="font-bold uppercase text-amber-400 block">4. Moto-valandos (h)</label>
                                <input id="card-edit-hours" type="number" step="0.1" min="0" class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-amber-400 rounded-xl px-3 font-mono font-bold text-amber-400 outline-none">
                            </div>
                        </div>

                        <div class="space-y-1">
                            <label class="font-bold uppercase text-green-400 block">5. Laidų pajungimo schema traktoriuje</label>
                            <select id="card-edit-wiring" class="w-full h-11 bg-tractorBg border border-tractorBorder rounded-xl px-3 font-bold outline-none cursor-pointer" style="color: var(--text-main);">
                                <option value="2wire">⚡ 2 laidai (+ ir - prie akumuliatoriaus • Degimas pagal ≥12.8 V)</option>
                                <option value="3wire">🔑 3 laidai (su geltonu DIN1 degimo laidu)</option>
                            </select>
                        </div>
                    </div>

                    <div class="shrink-0 px-5 sm:px-6 py-3.5 border-t border-tractorBorder bg-tractorSurface flex gap-2.5">
                        <button type="button" id="btn-cancel-card-edit-sheet" class="flex-1 h-11 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl font-bold uppercase cursor-pointer" style="color: var(--text-main);">Atšaukti</button>
                        <button type="submit" id="btn-save-card-edit-sheet" style="background-color: #2E7D32; color: #FFFFFF;" class="flex-1 h-11 hover:opacity-90 font-extrabold rounded-xl text-xs uppercase tracking-wider shadow cursor-pointer transition">💾 Išsaugoti</button>
                    </div>
                </form>
            </div>
        </div>

        <!-- 🗑️ BOTTOM SHEET: PAŠALINTI TRAKTORIŲ -->
        <div id="sheet-card-del-jurgis" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm" style="z-index: 99961;">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-red-500 rounded-t-3xl rounded-b-none max-w-xl w-full shadow-2xl relative text-xs p-5 sm:p-6 space-y-4">
                <div class="flex items-center justify-between border-b border-tractorBorder pb-3">
                    <div class="flex items-center gap-2.5">
                        <span class="text-2xl">🗑️</span>
                        <h3 class="font-oswald text-lg font-bold uppercase text-red-400">Pašalinti GPS Traktorių?</h3>
                    </div>
                    <button type="button" id="btn-close-card-del-sheet" class="text-slate-400 hover:text-white text-2xl font-bold cursor-pointer leading-none p-1">&times;</button>
                </div>
                <p class="text-slate-300 leading-relaxed">
                    Ar tikrai norite pašalinti techniką <strong id="card-del-tractor-name" class="text-white">---</strong> iš savo technikos parko ir JurgisAgro GPS sąrašo?
                </p>
                <input type="hidden" id="card-del-doc-id">
                <div class="flex gap-2.5 pt-2">
                    <button type="button" id="btn-cancel-card-del-sheet" class="flex-1 h-11 bg-tractorBg hover:bg-tractorCard border border-tractorBorder rounded-xl font-bold uppercase cursor-pointer" style="color: var(--text-main);">Atšaukti</button>
                    <button type="button" id="btn-confirm-card-del-sheet" class="flex-1 h-11 bg-red-600 hover:bg-red-500 text-white font-extrabold rounded-xl uppercase tracking-wider shadow cursor-pointer transition">🗑️ Taip, pašalinti</button>
                </div>
            </div>
        </div>
    `;
}

export function bindTractorCardModalsEvents(fleet = []) {
    // ✏️ KORTELĖS REDAGAVIMO BOTTOM SHEET
    const editSheet = document.getElementById('sheet-card-edit-jurgis');
    const closeEditSheet = () => editSheet?.classList.add('hidden');
    document.getElementById('btn-close-card-edit-sheet')?.addEventListener('click', closeEditSheet);
    document.getElementById('btn-cancel-card-edit-sheet')?.addEventListener('click', closeEditSheet);
    editSheet?.addEventListener('click', (e) => { if (e.target === editSheet) closeEditSheet(); });

    document.querySelectorAll('.btn-card-edit-jurgis').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.getAttribute('data-card-edit-jurgis');
            const target = fleet.find(u => u.id === docId);
            if (!target || !editSheet) return;

            document.getElementById('card-edit-doc-id').value = target.id;
            document.getElementById('card-edit-imei-label').textContent = target.imei || '---';
            document.getElementById('card-edit-name').value = target.name || '';
            document.getElementById('card-edit-model').value = target.model || '';
            document.getElementById('card-edit-category').value = target.category === 'Combine' || target.icon === '🌾' ? 'Combine' : 'Tractor';
            document.getElementById('card-edit-hours').value = Number(target.engineHours || 0).toFixed(1);
            document.getElementById('card-edit-wiring').value = target.wiringMode === '3wire' ? '3wire' : '2wire';

            editSheet.classList.remove('hidden');
        });
    });

    const editForm = document.getElementById('form-card-edit-jurgis');
    if (editForm) {
        editForm.onsubmit = async (e) => {
            e.preventDefault();
            const docId = document.getElementById('card-edit-doc-id')?.value;
            const newName = document.getElementById('card-edit-name')?.value.trim();
            const newModel = document.getElementById('card-edit-model')?.value.trim() || 'Traktorius';
            const newCat = document.getElementById('card-edit-category')?.value || 'Tractor';
            const newHours = parseFloat(document.getElementById('card-edit-hours')?.value || '0');
            const newWiring = document.getElementById('card-edit-wiring')?.value || '2wire';

            if (!docId || !newName) return;

            const saveBtn = document.getElementById('btn-save-card-edit-sheet');
            if (saveBtn) saveBtn.textContent = "⏳ Saugoma...";

            try {
                const isComb = newCat === 'Combine';
                await db.collection("user_smart_devices").doc(docId).update({
                    name: newName,
                    model: newModel,
                    category: isComb ? 'Combine' : 'Tractor',
                    icon: isComb ? '🌾' : '🚜',
                    wiringMode: newWiring,
                    "telemetry.engineHours": newHours
                });
                closeEditSheet();
                showBottomToast(`✅ Technikos „${newName}“ duomenys atnaujinti!`);
            } catch (err) {
                showBottomToast("Klaida išsaugant: " + err.message, "error");
            } finally {
                if (saveBtn) saveBtn.textContent = "💾 Išsaugoti";
            }
        };
    }

    // 🗑️ KORTELĖS ŠALINIMO BOTTOM SHEET
    const delSheet = document.getElementById('sheet-card-del-jurgis');
    const closeDelSheet = () => delSheet?.classList.add('hidden');
    document.getElementById('btn-close-card-del-sheet')?.addEventListener('click', closeDelSheet);
    document.getElementById('btn-cancel-card-del-sheet')?.addEventListener('click', closeDelSheet);
    delSheet?.addEventListener('click', (e) => { if (e.target === delSheet) closeDelSheet(); });

    document.querySelectorAll('.btn-card-del-jurgis').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.getAttribute('data-card-del-jurgis');
            const tName = btn.getAttribute('data-card-del-name') || 'Traktorius';
            if (!delSheet) return;
            document.getElementById('card-del-doc-id').value = docId;
            document.getElementById('card-del-tractor-name').textContent = `„${tName}“`;
            delSheet.classList.remove('hidden');
        });
    });

    const confirmDelBtn = document.getElementById('btn-confirm-card-del-sheet');
    if (confirmDelBtn) {
        confirmDelBtn.onclick = async () => {
            const docId = document.getElementById('card-del-doc-id')?.value;
            if (!docId) return;
            confirmDelBtn.textContent = "⏳ Šalinama...";
            try {
                await db.collection("user_smart_devices").doc(docId).delete();
                closeDelSheet();
                showBottomToast("🗑️ Traktorius pašalintas iš technikos parko!");
            } catch (err) {
                showBottomToast("Klaida šalinant: " + err.message, "error");
            } finally {
                confirmDelBtn.textContent = "🗑️ Taip, pašalinti";
            }
        };
    }
}