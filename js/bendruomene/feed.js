// js/bendruomene/feed.js
import { db } from '../core/firebase.js';
import { showDialog, showBottomToast } from '../core/ui.js';
import { loginWithGoogle } from '../core/auth.js';
import { calculateDist } from '../skaiciuokles/grainCalculator.js';

let unsubscribePosts = null;
let selectedCategory = { id: 'tech', label: '🚜 Reikia technikos' };
let cachedNearbyUsers = [];
let currentSourceCoords = { lat: null, lon: null };

const SOS_CATEGORIES = [
    { id: 'tech',      label: '🚜 Reikia technikos',        placeholder: 'Pvz.: Reikia traktoriaus su priekaba / kombaino 10 ha...' },
    { id: 'service',   label: '🛠️ Reikia paslaugos',        placeholder: 'Pvz.: Reikia purškimo, sėjos, transportavimo ar remonto...' },
    { id: 'emergency', label: '🚨 Skubi pagalba (nelaimė)', placeholder: 'Pvz.: Užklimpo traktorius, trūko šlanga, reikia ištraukti...' },
    { id: 'invite',    label: '🤝 Noriu pakviesti',         placeholder: 'Pvz.: Kviečiu kaimynus į talką, lauko dieną ar susitikimą...' }
];

export function initFeedTab(currentUser, userData, classifierMap) {
    const container = document.getElementById('view-tab-feed');
    if (!container) return;

    const categoryButtonsHtml = SOS_CATEGORIES.map((cat, idx) => `
        <button type="button" data-sos-cat="${cat.id}" class="btn-sos-cat-pill px-3 py-2.5 rounded-xl border text-xs font-bold transition cursor-pointer text-left flex items-center gap-1.5 ${idx === 0 ? 'bg-tractorPrimary text-white border-tractorPrimary shadow' : 'bg-tractorBg text-slate-300 border-tractorBorder hover:border-tractorPrimary'}">
            <span>${cat.label}</span>
        </button>
    `).join('');

    container.innerHTML = `
        <div class="space-y-5 w-full">
            
            <!-- 1. ANTRAŠTĖ PER VISĄ PLOTĮ SU MYGTUKU DEŠINĖJE -->
            <div class="border-b border-tractorBorder pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="space-y-1">
                    <div class="inline-flex items-center gap-1.5 bg-green-500/15 border border-green-500/30 text-green-600 dark:text-green-400 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                        <span>🤝</span> Bendruomenė ir pagalba
                    </div>
                    <h2 class="font-oswald text-2xl md:text-3xl font-bold uppercase tracking-wider flex items-center gap-2" style="color: var(--text-main);">
                        <span>📢</span> Pagalba Laukuose ir Kvietimai Kaimynams
                    </h2>
                    <p class="text-xs md:text-sm text-slate-400">
                        Reikia technikos, paslaugos, skubios pagalbos ar norite pakviesti kaimynus? Išsiųskite žinutę pasirinktu spinduliu.
                    </p>
                </div>

                <button type="button" id="btn-open-sos-modal" class="h-11 px-5 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs md:text-sm uppercase tracking-wider shadow-lg flex items-center justify-center gap-2 cursor-pointer transition shrink-0 self-start sm:self-auto whitespace-nowrap">
                    <span>➕</span> <span>Skelbti pranešimą</span>
                </button>
            </div>

            <!-- 2. AKTYVIŲ SKELBIMŲ SĄRAŠAS PER VISĄ PLOTĮ -->
            <div class="bg-tractorSurface border border-tractorBorder rounded-2xl p-4 sm:p-6 shadow-xl space-y-4 w-full">
                <div class="flex items-center justify-between border-b border-tractorBorder/70 pb-3">
                    <h3 class="font-oswald text-lg md:text-xl font-bold uppercase tracking-wider flex items-center gap-2" style="color: var(--text-main);">
                        <span>📣</span> Aktyvūs kaimynų skelbimai
                    </h3>
                    <span class="text-xs font-medium text-slate-400">Atnaujinama gyvai</span>
                </div>
                
                <div id="posts-list-container" class="space-y-3.5 w-full">
                    <div class="text-center py-8 text-slate-500 text-xs">Kraunami skelbimai...</div>
                </div>
            </div>

        </div>

        <!-- BOTTOM SHEET: NAUJAS PRANEŠIMAS KAIMYNAMS (SU × DEŠINĖJE VIRŠUJE) -->
        <div id="sos-create-modal" class="fixed inset-0 bg-black/80 hidden flex flex-col justify-end items-center p-0 backdrop-blur-sm transition-all duration-300" style="z-index: 10005;">
            <div class="bg-tractorSurface border-t-2 border-x-2 border-b-0 border-tractorBorder rounded-t-3xl rounded-b-none max-w-2xl w-full shadow-2xl relative text-xs" style="max-height: 92dvh; display: flex; flex-direction: column; overflow: hidden;">
                
                <div class="shrink-0 flex items-center justify-between border-b border-tractorBorder px-5 sm:px-6 pt-4 pb-3">
                    <div class="flex items-center gap-2">
                        <span class="text-xl">📢</span>
                        <h3 class="font-oswald text-lg sm:text-xl font-bold uppercase tracking-wider" style="color: var(--text-main);">
                            Naujas pranešimas kaimynams
                        </h3>
                    </div>
                    <button type="button" id="btn-close-sos-modal" class="w-9 h-9 rounded-xl bg-tractorBg hover:bg-tractorCard border border-tractorBorder text-slate-400 hover:text-white text-xl font-bold cursor-pointer flex items-center justify-center leading-none">&times;</button>
                </div>

                <form id="create-post-form" style="display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden;">
                    <div class="px-5 sm:px-6 py-4 space-y-4" style="flex: 1 1 auto; overflow-y: auto;">
                        
                        <!-- 4 KATEGORIJOS -->
                        <div class="space-y-1.5">
                            <label class="text-xs font-bold text-tractorPrimaryLight uppercase tracking-wider block">
                                1. Pasirinkite temą *
                            </label>
                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                ${categoryButtonsHtml}
                            </div>
                        </div>

                        <!-- ANTRAŠTĖ IR VIETA -->
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div class="space-y-1.5">
                                <label class="text-xs font-bold text-tractorPrimaryLight uppercase tracking-wider block">
                                    2. Trumpa antraštė *
                                </label>
                                <input id="sos-title-input" type="text" required placeholder="${SOS_CATEGORIES[0].placeholder}"
                                    class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-3.5 text-xs sm:text-sm placeholder-slate-500 font-semibold outline-none" style="color: var(--text-main);">
                            </div>

                            <div class="space-y-1.5">
                                <label class="text-xs font-bold text-slate-400 uppercase tracking-wider block">Kur reikia pagalbos / vieta?</label>
                                <select id="sos-location-source" class="w-full h-11 bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl px-3.5 text-xs sm:text-sm font-semibold outline-none cursor-pointer" style="color: var(--text-main);">
                                    <option value="garage">Mano Garažo / Ūkio vieta (iš nustatymų)</option>
                                    <option value="current">Dabartinė kompiuterio / telefono vieta (GPS)</option>
                                </select>
                            </div>
                        </div>

                        <div class="space-y-2 bg-tractorBg p-4 rounded-xl border border-tractorBorder">
                            <div class="flex justify-between items-center text-xs">
                                <span class="font-bold uppercase tracking-wider" style="color: var(--text-main);">Pranešimo sklaidos spindulys</span>
                                <span id="sos-radius-label" class="font-bold text-tractorPrimaryLight bg-tractorPrimary/20 px-3 py-1 rounded-lg border border-tractorPrimary/40 font-mono">20 km</span>
                            </div>
                            <input id="sos-radius-input" type="range" min="5" max="100" value="20" class="w-full accent-tractorPrimary cursor-pointer">
                            <div id="sos-potential-recipients" class="text-xs pt-2 border-t border-tractorBorder/60 flex items-center gap-2 font-medium text-slate-300">
                                <span>⏳</span> <span>Skaičiuojami aplinkiniai ūkininkai...</span>
                            </div>
                        </div>

                        <div class="space-y-1.5">
                            <label class="text-xs font-bold text-slate-400 uppercase tracking-wider block">Detalesnis aprašymas *</label>
                            <textarea id="sos-message-input" rows="3" required placeholder="Aprašykite situaciją, laiką ar tikslesnę vietą..." 
                                class="w-full bg-tractorBg border border-tractorBorder focus:border-tractorPrimary rounded-xl p-3.5 text-xs sm:text-sm placeholder-slate-500 outline-none" style="color: var(--text-main);"></textarea>
                        </div>

                    </div>

                    <div class="shrink-0 px-5 sm:px-6 py-3.5 border-t border-tractorBorder bg-tractorSurface flex items-center gap-3">
                        <button type="button" id="btn-cancel-sos" class="px-5 h-11 bg-tractorBg hover:bg-tractorCard border border-tractorBorder font-bold rounded-xl text-xs uppercase tracking-wider transition cursor-pointer" style="color: var(--text-main);">
                            Atšaukti
                        </button>
                        <button type="submit" id="btn-submit-sos" class="flex-1 h-11 bg-tractorPrimary hover:bg-tractorPrimaryHover text-white font-extrabold rounded-xl text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-2 cursor-pointer transition">
                            <span>📢</span> <span>Siųsti pranešimą kaimynams</span>
                        </button>
                    </div>
                </form>
            </div>
        </div>
    `;

    // 4 temų mygtukų perjungimas
    document.querySelectorAll('.btn-sos-cat-pill').forEach(btn => {
        btn.onclick = () => {
            const catId = btn.getAttribute('data-sos-cat');
            const found = SOS_CATEGORIES.find(c => c.id === catId) || SOS_CATEGORIES[0];
            selectedCategory = { id: found.id, label: found.label };

            document.querySelectorAll('.btn-sos-cat-pill').forEach(b => {
                if (b === btn) {
                    b.className = 'btn-sos-cat-pill px-3 py-2.5 rounded-xl border text-xs font-bold transition cursor-pointer text-left flex items-center gap-1.5 bg-tractorPrimary text-white border-tractorPrimary shadow';
                } else {
                    b.className = 'btn-sos-cat-pill px-3 py-2.5 rounded-xl border text-xs font-bold transition cursor-pointer text-left flex items-center gap-1.5 bg-tractorBg text-slate-300 border-tractorBorder hover:border-tractorPrimary';
                }
            });

            const titleInp = document.getElementById('sos-title-input');
            if (titleInp) {
                titleInp.placeholder = found.placeholder;
                titleInp.focus();
            }
        };
    });

    const resolveSourceCoordinates = async () => {
        const locSource = document.getElementById('sos-location-source')?.value || 'garage';
        let lat = parseFloat(userData?.garageLat) || 54.8985;
        let lon = parseFloat(userData?.garageLon) || 23.9036;

        if (locSource === 'current' && navigator.geolocation) {
            try {
                const pos = await new Promise((resolve, reject) => {
                    navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 });
                });
                lat = pos.coords.latitude;
                lon = pos.coords.longitude;
            } catch (geoErr) {
                console.warn("GPS klaida:", geoErr);
            }
        }
        currentSourceCoords = { lat, lon };
        return currentSourceCoords;
    };

    const updateRecipientsCountUI = () => {
        const infoEl = document.getElementById('sos-potential-recipients');
        const radiusInput = document.getElementById('sos-radius-input');
        if (!infoEl || !radiusInput) return;

        const selectedRadius = parseFloat(radiusInput.value) || 20;
        const { lat, lon } = currentSourceCoords;
        if (!lat || !lon) return;

        let count = 0;
        cachedNearbyUsers.forEach(u => {
            if (currentUser && u.userId === currentUser.uid) return;
            const prefs = u.notificationPreferences || {};
            if (prefs.enabled !== true || prefs.sosAlerts !== true) return;

            const uLat = parseFloat(u.garageLat);
            const uLon = parseFloat(u.garageLon);
            if (!uLat || !uLon) return;

            const distKm = calculateDist(lat, lon, uLat, uLon);
            const neighborMaxDist = parseFloat(u.notificationDistance) || 50;

            if (distKm <= selectedRadius && distKm <= neighborMaxDist) {
                count++;
            }
        });

        if (count > 0) {
            infoEl.innerHTML = `<span>📡</span> <span class="text-green-500 font-bold text-xs sm:text-sm">Šį pranešimą gaus kaimynai (${selectedRadius} km spinduliu): ${count}</span>`;
        } else {
            infoEl.innerHTML = `<span>⚠️</span> <span class="text-amber-500 font-semibold">Šiuo spinduliu (${selectedRadius} km) ūkininkų su įjungtais SOS pranešimais nerasta. Pabandykite padidinti spindulį.</span>`;
        }
    };

    const fetchPotentialSosRecipients = async () => {
        const infoEl = document.getElementById('sos-potential-recipients');
        if (!currentUser) return;

        if (infoEl) {
            infoEl.innerHTML = `<span>⏳</span> <span class="text-slate-400">Skaičiuojami aplinkiniai ūkininkai...</span>`;
        }

        try {
            const { lat } = await resolveSourceCoordinates();
            const minLat = lat - 0.9;
            const maxLat = lat + 0.9;

            const snap = await db.collection("users")
                .where("garageLat", ">=", minLat)
                .where("garageLat", "<=", maxLat)
                .get();

            cachedNearbyUsers = [];
            snap.forEach(doc => {
                const d = doc.data();
                d.userId = d.userId || doc.id;
                cachedNearbyUsers.push(d);
            });

            updateRecipientsCountUI();
        } catch (err) {
            console.error("Klaida tikrinant potencialius gavėjus:", err);
            if (infoEl) {
                infoEl.innerHTML = `<span>⚠️</span> <span class="text-red-500">Nepavyko patikrinti gavėjų skaičiaus.</span>`;
            }
        }
    };

    const sosModal = document.getElementById('sos-create-modal');
    const openBtn = document.getElementById('btn-open-sos-modal');
    const closeBtn = document.getElementById('btn-close-sos-modal');
    const cancelBtn = document.getElementById('btn-cancel-sos');

    const closeSosModal = () => sosModal?.classList.add('hidden');

    if (openBtn) {
        openBtn.onclick = () => {
            if (!currentUser) {
                showDialog(
                    "Reikalingas prisijungimas",
                    "Norėdami paskelbti pranešimą kaimynams, prisijunkite su savo „Google“ paskyra.",
                    "🔒",
                    loginWithGoogle,
                    true
                );
                return;
            }
            const cleanPhone = (userData?.phone || "").trim();
            if (cleanPhone.length < 9) {
                showDialog(
                    "Trūksta telefono numerio",
                    "Norėdami skelbti pranešimą kaimynams, pirmiausia nurodykite savo tikslų telefono numerį (bent 9 simboliai) skiltyje „Nustatymai“.",
                    "📞"
                );
                return;
            }
            sosModal?.classList.remove('hidden');
            fetchPotentialSosRecipients();
        };
    }

    if (closeBtn) closeBtn.onclick = closeSosModal;
    if (cancelBtn) cancelBtn.onclick = closeSosModal;
    sosModal?.addEventListener('click', (e) => {
        if (e.target === sosModal) closeSosModal();
    });

    const radiusInput = document.getElementById('sos-radius-input');
    const radiusLabel = document.getElementById('sos-radius-label');
    if (radiusInput && radiusLabel) {
        radiusInput.oninput = (e) => {
            radiusLabel.textContent = `${e.target.value} km`;
            updateRecipientsCountUI();
        };
    }

    const locSelect = document.getElementById('sos-location-source');
    if (locSelect) {
        locSelect.onchange = () => {
            fetchPotentialSosRecipients();
        };
    }

    const form = document.getElementById('create-post-form');
    if (form) {
        form.onsubmit = async (e) => {
            e.preventDefault();

            if (!currentUser) {
                showDialog("Reikalingas prisijungimas", "Prisijunkite su Google paskyra.", "🔒", loginWithGoogle, true);
                return;
            }

            const cleanPhone = (userData?.phone || "").trim();
            if (cleanPhone.length < 9) {
                showBottomToast("Nurodykite savo telefono numerį nustatymuose (bent 9 simboliai)!", "warning");
                return;
            }

            const titleText = document.getElementById('sos-title-input')?.value.trim();
            if (!titleText) {
                showBottomToast("Įrašykite trumpą skelbimo antraštę!", "warning");
                return;
            }

            const submitBtn = document.getElementById('btn-submit-sos');
            submitBtn.disabled = true;
            submitBtn.innerHTML = `<span>⏳</span> <span>Siunčiama...</span>`;

            try {
                const msg = document.getElementById('sos-message-input').value.trim();
                const radius = parseFloat(document.getElementById('sos-radius-input').value);
                const locSource = document.getElementById('sos-location-source').value;

                let postLat = userData?.garageLat || 54.8985;
                let postLon = userData?.garageLon || 23.9036;

                if (locSource === 'current' && navigator.geolocation) {
                    try {
                        const pos = await new Promise((resolve, reject) => {
                            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 });
                        });
                        postLat = pos.coords.latitude;
                        postLon = pos.coords.longitude;
                    } catch (geoErr) {
                        console.warn("GPS klaida:", geoErr);
                    }
                }

                const fullTitle = `${selectedCategory.label}: ${titleText}`;

                const postRef = db.collection("posts").doc();
                await postRef.set({
                    id: postRef.id,
                    userId: currentUser.uid,
                    userName: userData?.name || "Ūkininkas",
                    phone: cleanPhone,
                    email: userData?.email || currentUser.email || "",
                    sosCategoryId: selectedCategory.id,
                    sosCategoryLabel: selectedCategory.label,
                    requiredMachineId: selectedCategory.id,
                    requiredMachineName: fullTitle,
                    message: msg,
                    fulfilled: false,
                    location: new firebase.firestore.GeoPoint(postLat, postLon),
                    timestamp: firebase.firestore.FieldValue.serverTimestamp(),
                    radius: radius
                });

                form.reset();
                closeSosModal();
                showBottomToast("Pranešimas sėkmingai išsiųstas kaimynams! 📢");

            } catch (err) {
                console.error("Klaida siunčiant pranešimą:", err);
                showBottomToast("Nepavyko išsiųsti pranešimo: " + err.message, "error");
            } finally {
                submitBtn.disabled = false;
                submitBtn.innerHTML = `<span>📢</span> <span>Siųsti pranešimą kaimynams</span>`;
            }
        };
    }

    listenToFeedPosts(currentUser, userData, classifierMap);
}

function listenToFeedPosts(currentUser, userData, classifierMap) {
    if (unsubscribePosts) unsubscribePosts();

    unsubscribePosts = db.collection("posts")
        .orderBy("timestamp", "desc")
        .onSnapshot((snapshot) => {
            const listEl = document.getElementById('posts-list-container');
            if (!listEl) return;
            listEl.innerHTML = '';

            const garageLat = userData?.garageLat || 0;
            const garageLon = userData?.garageLon || 0;
            const notifDist = userData?.notificationDistance || 50;
            const currentUserId = currentUser ? currentUser.uid : null;
            const isAdmin = userData?.role === 'admin' || currentUser?.email === 'petrasmo@gmail.com';

            let renderedCount = 0;

            snapshot.forEach((doc) => {
                const post = doc.data();
                const isMyPost = currentUserId && post.userId === currentUserId;

                let distKm = null;
                let isWithinDist = false;

                if (post.location && garageLat && garageLon) {
                    distKm = Math.round(calculateDist(garageLat, garageLon, post.location.latitude, post.location.longitude));
                    const postRadius = parseFloat(post.radius) || 100;
                    isWithinDist = (distKm <= notifDist) && (distKm <= postRadius);
                }

                const shouldShow = isAdmin || !currentUser || isMyPost || isWithinDist || (!garageLat);

                if (shouldShow) {
                    renderedCount++;
                    const postTitle = post.requiredMachineName
                        || (classifierMap && classifierMap[post.requiredMachineId])
                        || "Pagalba laukuose";
                    const cleanMessage = (post.message || '').replace("(lokacija garaze)", "").trim();
                    const dateStr = post.timestamp ? new Date(post.timestamp.toDate()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';

                    const canDelete = isMyPost || isAdmin;

                    const card = document.createElement('div');
                    card.className = `p-5 md:p-6 rounded-2xl border transition w-full ${
                        isMyPost
                            ? 'bg-myPostBg border-tractorPrimary shadow-lg ring-1 ring-tractorPrimary'
                            : 'bg-tractorBg border-tractorBorder shadow-sm hover:border-tractorPrimary/60'
                    }`;

                    card.innerHTML = `
                        <div class="space-y-3.5">
                            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-tractorBorder/70 pb-3.5">
                                <div>
                                    ${isMyPost ? `<span class="text-xs font-black uppercase text-tractorPrimaryLight tracking-widest block mb-1">Mano skelbimas</span>` : ''}
                                    ${isAdmin && !isMyPost ? `<span class="text-xs font-black uppercase text-amber-500 tracking-widest block mb-1">🛡️ Admin peržiūra</span>` : ''}
                                    <h3 class="text-lg md:text-xl font-bold tracking-wide" style="color: var(--text-main);">${postTitle}</h3>
                                    ${distKm !== null ? `<p class="text-xs font-bold text-green-500 mt-0.5">📍 ~${distKm} km nuo jūsų garažo</p>` : ''}
                                </div>
                                <div class="flex flex-wrap items-center gap-2">
                                    ${!isMyPost && post.phone ? `
                                        <a href="tel:${post.phone}" class="h-10 px-4 bg-tractorPrimary hover:bg-tractorPrimaryHover rounded-xl flex items-center gap-2 text-white text-xs font-bold shadow transition">
                                            <span>📞</span> Skambinti ūkininkui
                                        </a>
                                    ` : ''}
                                    ${!isMyPost && post.email ? `
                                        <a href="mailto:${post.email}" class="h-10 px-4 bg-tractorSurface hover:bg-tractorCard border border-tractorBorder rounded-xl flex items-center gap-2 text-xs font-bold transition" style="color: var(--text-main);">
                                            <span>✉️</span> El. paštas
                                        </a>
                                    ` : ''}
                                    ${canDelete ? `
                                    <button data-delete-id="${post.id}" class="btn-delete-post h-10 px-4 bg-red-500/15 hover:bg-red-600 border border-red-500/30 text-red-500 hover:text-white rounded-xl flex items-center gap-1.5 text-xs font-bold transition cursor-pointer">
                                        <span>🗑️</span> <span>Ištrinti</span>
                                    </button>
                                    ` : ''}
                                </div>
                            </div>

                            <div class="bg-tractorSurface p-4 rounded-xl border border-tractorBorder/60">
                                <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Situacija / Aprašymas:</p>
                                <p class="text-xs md:text-sm leading-relaxed" style="color: var(--text-main);">${cleanMessage}</p>
                            </div>

                            <div class="flex flex-wrap justify-between items-center gap-2 text-xs text-slate-400 pt-0.5">
                                <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span>Ūkininkas: <strong class="font-semibold" style="color: var(--text-main);">${post.userName || 'Ūkininkas'}</strong></span>
                                    ${post.phone ? `<span>📞 ${post.phone}</span>` : ''}
                                    ${post.email ? `<span>✉️ ${post.email}</span>` : ''}
                                </div>
                                <span class="bg-tractorSurface px-3 py-1 rounded-lg border border-tractorBorder font-medium">🕒 ${dateStr}</span>
                            </div>
                        </div>
                    `;
                    listEl.appendChild(card);
                }
            });

            document.querySelectorAll('.btn-delete-post').forEach(btn => {
                btn.onclick = () => {
                    const id = btn.getAttribute('data-delete-id');
                    showDialog("Šalinimas", "Ar tikrai norite pašalinti šį skelbimą?", "🗑️", async () => {
                        try {
                            await db.collection("posts").doc(id).delete();
                            showBottomToast("Skelbimas sėkmingai pašalintas.", "info");
                        } catch (err) {
                            console.error("Klaida trinant skelbimą:", err);
                            showBottomToast("Nepavyko pašalinti skelbimo.", "error");
                        }
                    }, true);
                };
            });

            if (renderedCount === 0) {
                listEl.innerHTML = `
                    <div class="bg-tractorBg border border-tractorBorder p-10 rounded-2xl text-center space-y-2 w-full">
                        <span class="text-4xl block">🌾</span>
                        <h4 class="font-bold text-base" style="color: var(--text-main);">Šiuo metu pranešimų nėra</h4>
                        <p class="text-xs text-slate-400 max-w-md mx-auto">Kai aplinkiniams ūkininkams prireiks pagalbos ar norės pakviesti jūsų nurodytu spinduliu, skelbimai atsiras čia.</p>
                    </div>
                `;
            }
        });
}