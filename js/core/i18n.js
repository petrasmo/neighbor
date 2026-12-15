// js/core/i18n.js

const STORAGE_KEY = 'jurgis_lang';
const CACHE_KEY_PREFIX = 'jurgis_i18n_cache_v2_';
const SUPPORTED_LANGS = ['lt', 'en', 'lv', 'et', 'fi', 'fr'];

// Išvalome seną v1 kešą, kuriame galėjo likti išsikraipę emoji
try {
    ['en', 'lv', 'et', 'fi', 'fr'].forEach(l => localStorage.removeItem('jurgis_i18n_cache_v1_' + l));
} catch (e) {}

function detectInitialLanguage() {
    const urlParams = new URLSearchParams(window.location.search);
    const paramLang = urlParams.get('lang');
    if (paramLang && SUPPORTED_LANGS.includes(paramLang)) {
        localStorage.setItem(STORAGE_KEY, paramLang);
        return paramLang;
    }
    if (window.location.pathname === '/en' || window.location.pathname.startsWith('/en/')) {
        localStorage.setItem(STORAGE_KEY, 'en');
        return 'en';
    }
    if (window.location.pathname === '/fi' || window.location.pathname.startsWith('/fi/')) {
        localStorage.setItem(STORAGE_KEY, 'fi');
        return 'fi';
    }
    if (window.location.pathname === '/fr' || window.location.pathname.startsWith('/fr/')) {
        localStorage.setItem(STORAGE_KEY, 'fr');
        return 'fr';
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && SUPPORTED_LANGS.includes(saved)) return saved;
    return 'lt';
}

let currentLang = detectInitialLanguage();

let observer = null;
let pendingNodes = new Map();
let batchTimer = null;

// Saugo originalų lietuvišką tekstą kiekvienam DOM elementui, kad grįžimas į LT būtų 100% akimirksninis
const originalTextMap = new WeakMap();
const originalPlaceholderMap = new WeakMap();
const originalTitleMap = new WeakMap();

// 🎯 TIKSLUSIS AGRO-ŽODYNAS (Svarbiausi terminai, kad niekada nebūtų išversti pažodžiui)
const EXACT_DICTIONARY = {
    "Ūkininkų portalas": { en: "Farmers Portal", lv: "Lauksaimnieku portāls", et: "Põllumeeste portaal", fi: "Viljelijäportaali", fr: "Portail Agricole" },
    "Visos skaičiuoklės (Centras)": { en: "All Calculators (Hub)", lv: "Visi kalkulatori (Centrs)", et: "Kõik kalkulaatorid (Keskus)", fi: "Kaikki laskurit (Keskus)", fr: "Tous les calculateurs (Centre)" },
    "Skaičiuoklės": { en: "Calculators", lv: "Kalkulatori", et: "Kalkulaatorid", fi: "Laskurit", fr: "Calculateurs" },
    "Agro-Orai ir Įšalas": { en: "Agro-Weather & Frost", lv: "Agro-laikapstākļi un sals", et: "Agro-ilm ja külmumine", fi: "Agro-sää ja routa", fr: "Agro-Météo et Gel" },
    "Orai": { en: "Weather", lv: "Laikapstākļi", et: "Ilm", fi: "Sää", fr: "Météo" },
    "Ūkis ir Laukai": { en: "Farm & Fields", lv: "Saimniecība un lauki", et: "Talu ja põllud", fi: "Tila ja pellot", fr: "Ferme et Parcelles" },
    "🌾 Ūkis ir Laukai": { en: "🌾 Farm & Fields", lv: "🌾 Saimniecība un lauki", et: "🌾 Talu ja põllud", fi: "🌾 Tila ja pellot", fr: "🌾 Ferme et Parcelles" },
    "🚜 Ūkis ir Laukai": { en: "🚜 Farm & Fields", lv: "🚜 Saimniecība un lauki", et: "🚜 Talu ja põllud", fi: "🚜 Tila ja pellot", fr: "🚜 Ferme et Parcelles" },
    "Mano Technika ir Įranga": { en: "My Machinery & Equipment", lv: "Mana tehnika un aprīkojums", et: "Minu tehnika ja seadmed", fi: "Omat koneet ja laitteet", fr: "Mon Matériel et Équipement" },
    "Laukai / Ūkis": { en: "Fields / Farm", lv: "Lauki / Saimniecība", et: "Põllud / Talu", fi: "Pellot / Tila", fr: "Parcelles / Ferme" },
    "Laukai": { en: "Fields", lv: "Lauki", et: "Põllud", fi: "Pellot", fr: "Parcelles" },
    "Technika": { en: "Machinery", lv: "Tehnika", et: "Tehnika", fi: "Koneet", fr: "Matériel" },
    "Išmanieji Įrenginiai": { en: "Smart IoT Devices", lv: "Viedās ierīces", et: "Nutiseadmed", fi: "Älylaitteet (IoT)", fr: "Appareils Connectés (IoT)" },
    "Savaeigė technika": { en: "Self-propelled Machinery", lv: "Pašgājēja tehnika", et: "Iseliikuv tehnika", fi: "Itseliikkuvat koneet", fr: "Engins Automoteurs" },
    "Mano Laukai (Žemėlapis)": { en: "My Fields (GIS Map)", lv: "Mani lauki (Karte)", et: "Minu põllud (Kaart)", fi: "Omat pellot (Kartta)", fr: "Mes Parcelles (Carte)" },
    "Sėjomainos Planavimas (GAAB 7)": { en: "Crop Rotation (GAEC 7)", lv: "Augu maiņa (LLV 7)", et: "Viljavaheldus (HPK 7)", fi: "Viljelykierto (GAEC 7)", fr: "Rotation des cultures (BCAE 7)" },
    "Tręšimas (VRA Traktoriui)": { en: "VRA Fertilization (Shapefile)", lv: "VRA mēslošana (Traktoram)", et: "VRA väetamine (Traktorile)", fi: "VRA-lannoitus (Traktoriin)", fr: "Fertilisation VRA (Tracteur)" },
    "Kalkinimas (VRA traktoriui)": { en: "VRA Liming & Soil pH", lv: "VRA kaļķošana un pH", et: "VRA lupjamine ja pH", fi: "VRA-kalkitus ja pH", fr: "Chaulage VRA et pH" },
    "Kitos operacijos ir Žurnalas": { en: "Operations & Field Log", lv: "Lauka darbu žurnāls", et: "Põllutööde päevik", fi: "Peltotyöt ja lohkokirjanpito", fr: "Travaux et Cahier de plaine" },
    "NMA Žurnalai ir Ataskaitos": { en: "Official Logs & Reports", lv: "Oficiālie žurnāli un atskaites", et: "Ametlikud aruanded", fi: "Viralliset raportit ja kirjanpito", fr: "Registres officiels et Rapports" },
    "Bendruomenė ir Parkas": { en: "Community & Fleet", lv: "Kopiena un tehnika", et: "Kogukond ja tehnika", fi: "Yhteisö ja konekanta", fr: "Communauté et Parc" },
    "🤝 Bendruomenė ir Parkas": { en: "🤝 Community & Fleet", lv: "🤝 Kopiena un tehnika", et: "🤝 Kogukond ja tehnika", fi: "🤝 Yhteisö ja konekanta", fr: "🤝 Communauté et Parc" },
    "Bendruomenė": { en: "Community", lv: "Kopiena", et: "Kogukond", fi: "Yhteisö", fr: "Communauté" },
    "Pasėlių Lyga (TOP 10)": { en: "Crop League (TOP 10)", lv: "Sējumu līga (TOP 10)", et: "Põllukultuuride liiga (TOP 10)", fi: "Kasvustoliiga (TOP 10)", fr: "Ligue des Cultures (TOP 10)" },
    "Agro-Renginiai ir Šventės": { en: "Agro-Events & Fairs", lv: "Agro-pasākumi un svētki", et: "Agro-üritused ja laadad", fi: "Maataloustapahtumat ja messut", fr: "Événements et Salons Agricoles" },
    "SOS Pagalba kaimynams": { en: "SOS Field Assistance", lv: "SOS palīdzība uz lauka", et: "SOS põlluabi", fi: "SOS-apu pelloilla", fr: "Entraide SOS aux champs" },
    "Turima technika (Garažas)": { en: "My Machinery (Garage)", lv: "Mana tehnika (Garāža)", et: "Minu tehnika (Garaaž)", fi: "Omat koneet (Konehalli)", fr: "Mon Matériel (Hangar)" },
    "Nustatymai": { en: "Settings", lv: "Iestatījumi", et: "Seaded", fi: "Asetukset", fr: "Paramètres" },
    "Esate neprisijungęs": { en: "Not logged in", lv: "Neesat pieslēdzies", et: "Pole sisse logitud", fi: "Et ole kirjautunut", fr: "Non connecté" },
    "Prisijungta kaip:": { en: "Logged in as:", lv: "Pieslēdzies kā:", et: "Sisse logitud:", fi: "Kirjautunut:", fr: "Connecté en tant que :" },
    "Prisijungti prie ūkio": { en: "Log in to Farm", lv: "Pieslēgties saimniecībai", et: "Logi tallu sisse", fi: "Kirjaudu tilalle", fr: "Connexion à la ferme" },
    "Prisijungti su Google": { en: "Sign in with Google", lv: "Pieslēgties ar Google", et: "Logi sisse Google'iga", fi: "Kirjaudu Googlella", fr: "Se connecter avec Google" },
    "Prisijungti": { en: "Log in", lv: "Pieslēgties", et: "Logi sisse", fi: "Kirjaudu", fr: "Connexion" },
    "Atsijungti": { en: "Log out", lv: "Iziet", et: "Logi välja", fi: "Kirjaudu ulos", fr: "Déconnexion" },
    "Atidaryti biržą": { en: "Open Exchange", lv: "Atvērt biržu", et: "Ava börs", fi: "Avaa pörssi", fr: "Ouvrir la bourse" },
    "Atidaryti": { en: "Open Tool", lv: "Atvērt", et: "Ava", fi: "Avaa", fr: "Ouvrir" },
    "Skaičiuoti kurą": { en: "Calculate Fuel", lv: "Aprēķināt degvielu", et: "Arvuta kütust", fi: "Laske polttoaine", fr: "Calculer le carburant" },
    "Atidaryti sandėlį": { en: "Open Granary", lv: "Atvērt noliktavu", et: "Ava hoidla", fi: "Avaa viljavarasto", fr: "Ouvrir le silo" },
    "Tikrinti terminus": { en: "Check Deadlines", lv: "Pārbaudīt termiņus", et: "Kontrolli tähtaegu", fi: "Tarkista määräajat", fr: "Vérifier les dates" },
    "Atidaryti radarą": { en: "Open Radar", lv: "Atvērt radaru", et: "Ava radar", fi: "Avaa tutka", fr: "Ouvrir le radar" },
    "Be PVM": { en: "Excl. VAT", lv: "Bez PVN", et: "Ilma KM-ta", fi: "Alv 0%", fr: "HT" },
    "Su PVM": { en: "Incl. VAT", lv: "Ar PVN", et: "Koos KM-ga", fi: "Sis. alv", fr: "TTC" },
    "Žieminiai kviečiai": { en: "Winter Wheat", lv: "Ziemas kvieši", et: "Taliküps / Talinisu", fi: "Syysvehnä", fr: "Blé tendre d'hiver" },
    "Žieminiai rapsai": { en: "Winter Rapeseed", lv: "Ziemas rapsis", et: "Taliraps", fi: "Syysrapsi", fr: "Colza d'hiver" },
    "Vasariniai miežiai": { en: "Spring Barley", lv: "Vasaras mieži", et: "Suvioder", fi: "Kevätohra", fr: "Orge de printemps" },
    "Vasariniai kviečiai": { en: "Spring Wheat", lv: "Vasaras kvieši", et: "Suvinisu", fi: "Kevätvehnä", fr: "Blé de printemps" },
    "Žirniai / Pupos": { en: "Peas / Beans", lv: "Zirņi / Pupas", et: "Herned / Oad", fi: "Herne / Härkäpapu", fr: "Pois / Féveroles" },
    "Kukurūzai": { en: "Corn (Maize)", lv: "Kukurūza", et: "Mais", fi: "Maissi", fr: "Maïs" },
    "Rapsai": { en: "Rapeseed", lv: "Rapsis", et: "Raps", fi: "Rapsi", fr: "Colza" },
    "Kviečiai": { en: "Wheat", lv: "Kvieši", et: "Nisu", fi: "Vehnä", fr: "Blé" },
    "Miežiai": { en: "Barley", lv: "Mieži", et: "Oder", fi: "Ohra", fr: "Orge" },
    "Pigu (Palanki)": { en: "Cheap (Favorable)", lv: "Lēti (Izdevīgi)", et: "Odav (Soodne)", fi: "Halpa (Edullinen)", fr: "Bon marché (Favorable)" },
    "Vidutinė": { en: "Medium", lv: "Vidēja", et: "Keskmine", fi: "Keskitaso", fr: "Moyen" },
    "Brangu": { en: "Expensive", lv: "Dārgi", et: "Kallis", fi: "Kallis", fr: "Cher" }
};

function loadLangCache(lang) {
    try {
        const raw = localStorage.getItem(CACHE_KEY_PREFIX + lang);
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
}

function saveLangCache(lang, cacheObj) {
    try {
        localStorage.setItem(CACHE_KEY_PREFIX + lang, JSON.stringify(cacheObj));
    } catch (e) {}
}

const memoryCache = {
    en: loadLangCache('en'),
    lv: loadLangCache('lv'),
    et: loadLangCache('et'),
    fi: loadLangCache('fi'),
    fr: loadLangCache('fr')
};

function shouldSkipText(str) {
    if (!str) return true;
    const clean = str.trim();
    if (clean.length < 2) return true;
    // Praleidžiame VISUS tekstus be nė vienos raidės (emoji, skaičiai, datos, kainos, simboliai)
    if (!/\p{L}/u.test(clean)) return true;
    // Praleidžiame grynus matavimo vienetus su skaičiais
    if (/^[0-9.,:+\-–—€$%/\s()°CchaktlMWhkW#•]+$/i.test(clean)) return true;
    if (clean === 'JURGISAGRO' || clean === 'JurgisAgro') return true;
    return false;
}

function isIgnoredElement(parent) {
    if (!parent) return true;
    const tag = parent.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'CODE') {
        return true;
    }
    if (parent.closest?.('.lang-switcher-select, .notranslate, [translate="no"]')) {
        return true;
    }
    return false;
}

export function getCurrentLang() {
    return currentLang;
}

export function initLanguageEngine() {
    document.documentElement.lang = currentLang;
    updateLangSelectUI(currentLang);

    document.querySelectorAll('.lang-switcher-select').forEach(sel => {
        sel.value = currentLang;
        sel.onchange = (e) => {
            setLanguage(e.target.value);
        };
    });

    // ⚡ Jei kalba yra numatytoji lietuvių ('lt') – NEapkrauname naršyklės jokiu MutationObserver!
    if (currentLang !== 'lt') {
        ensureDomObserverStarted();
        translateEntirePage(currentLang);
    }
}

function ensureDomObserverStarted() {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
        if (currentLang === 'lt') return;
        for (const m of mutations) {
            if (m.type === 'childList') {
                m.addedNodes.forEach(node => {
                    if (node.nodeType === 1) {
                        scanAndQueueElement(node, currentLang);
                    } else if (node.nodeType === 3) {
                        queueTextNode(node, currentLang);
                    }
                });
            }
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true
    });
}

export function setLanguage(lang) {
    if (!SUPPORTED_LANGS.includes(lang)) lang = 'lt';
    currentLang = lang;
    document.documentElement.lang = lang;
    localStorage.setItem(STORAGE_KEY, lang);
    updateLangSelectUI(lang);

    pendingNodes.clear();
    if (batchTimer) {
        clearTimeout(batchTimer);
        batchTimer = null;
    }

    if (lang === 'lt') {
        if (observer) {
            observer.disconnect();
            observer = null;
        }
        restoreOriginalLithuanian(document.body);
    } else {
        ensureDomObserverStarted();
        translateEntirePage(lang);
    }
}

function updateLangSelectUI(lang) {
    document.querySelectorAll('.lang-switcher-select').forEach(sel => {
        if (sel.value !== lang) sel.value = lang;
    });
}

function restoreOriginalLithuanian(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    let node;
    while ((node = walker.nextNode())) {
        if (originalTextMap.has(node)) {
            node.nodeValue = originalTextMap.get(node);
        }
    }

    root.querySelectorAll?.('[placeholder], [title]').forEach(el => {
        if (originalPlaceholderMap.has(el)) {
            el.setAttribute('placeholder', originalPlaceholderMap.get(el));
        }
        if (originalTitleMap.has(el)) {
            el.setAttribute('title', originalTitleMap.get(el));
        }
    });
}

function translateEntirePage(lang) {
    scanAndQueueElement(document.body, lang);
}

function scanAndQueueElement(rootEl, lang) {
    if (!rootEl || isIgnoredElement(rootEl)) return;

    // 1. Tekstiniai mazgai
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
            if (isIgnoredElement(node.parentElement)) {
                return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_ACCEPT;
        }
    }, false);

    let textNode;
    while ((textNode = walker.nextNode())) {
        queueTextNode(textNode, lang);
    }

    // 2. Placeholderiai
    if (rootEl.querySelectorAll) {
        rootEl.querySelectorAll('[placeholder]').forEach(el => {
            if (isIgnoredElement(el)) return;
            if (!originalPlaceholderMap.has(el)) {
                originalPlaceholderMap.set(el, el.getAttribute('placeholder'));
            }
            const orig = originalPlaceholderMap.get(el);
            if (!shouldSkipText(orig)) {
                applyOrQueueTranslation(orig, lang, (translated) => {
                    if (currentLang === lang) el.setAttribute('placeholder', translated);
                });
            }
        });
    }
}

function queueTextNode(node, lang) {
    if (isIgnoredElement(node.parentElement)) return;

    if (!originalTextMap.has(node)) {
        const currentVal = node.nodeValue;
        if (shouldSkipText(currentVal)) return;
        originalTextMap.set(node, currentVal);
    }

    const origFull = originalTextMap.get(node);
    const trimmed = origFull.trim();
    if (shouldSkipText(trimmed)) return;

    const leadingSpace = origFull.match(/^\s*/)?.[0] || '';
    const trailingSpace = origFull.match(/\s*$/)?.[0] || '';

    // 1. Tikriname tikslųjį agro-žodyną
    if (EXACT_DICTIONARY[trimmed] && EXACT_DICTIONARY[trimmed][lang]) {
        const targetVal = leadingSpace + EXACT_DICTIONARY[trimmed][lang] + trailingSpace;
        if (node.nodeValue !== targetVal) node.nodeValue = targetVal;
        return;
    }

    // 2. Tikriname atminties talpyklą (cache)
    if (memoryCache[lang] && memoryCache[lang][trimmed]) {
        const targetVal = leadingSpace + memoryCache[lang][trimmed] + trailingSpace;
        if (node.nodeValue !== targetVal) node.nodeValue = targetVal;
        return;
    }

    // 3. Dedame į greitą grupinę (batch) užklausą
    applyOrQueueTranslation(trimmed, lang, (translated) => {
        if (currentLang !== lang) return;
        const targetVal = leadingSpace + translated + trailingSpace;
        if (node.nodeValue !== targetVal) {
            node.nodeValue = targetVal;
        }
    });
}

function applyOrQueueTranslation(text, lang, callback) {
    if (EXACT_DICTIONARY[text]?.[lang]) {
        callback(EXACT_DICTIONARY[text][lang]);
        return;
    }
    if (memoryCache[lang]?.[text]) {
        callback(memoryCache[lang][text]);
        return;
    }

    if (!pendingNodes.has(text)) {
        pendingNodes.set(text, []);
    }
    pendingNodes.get(text).push(callback);

    if (batchTimer) clearTimeout(batchTimer);
    batchTimer = setTimeout(() => {
        flushTranslationQueue(lang);
    }, 45);
}

async function translateSingleText(origText, lang) {
    const cleanForApi = origText.replace(/\r?\n+/g, ' ');
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=lt&tl=${lang}&dt=t&q=${encodeURIComponent(cleanForApi)}`;
    const res = await fetch(url);
    const data = await res.json();
    if (data && Array.isArray(data[0])) {
        return data[0].map(part => part[0]).join('').trim();
    }
    return origText;
}

async function flushTranslationQueue(lang) {
    if (pendingNodes.size === 0 || currentLang !== lang) return;

    const entries = Array.from(pendingNodes.entries());
    pendingNodes.clear();

    const CHUNK_SIZE = 25;
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
        if (currentLang !== lang) return;

        const chunk = entries.slice(i, i + CHUNK_SIZE);
        const textsToTranslate = chunk.map(item => item[0].replace(/\r?\n+/g, ' '));
        const joinedText = textsToTranslate.join('\n');

        try {
            const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=lt&tl=${lang}&dt=t&q=${encodeURIComponent(joinedText)}`;
            const res = await fetch(url);
            const data = await res.json();

            if (currentLang !== lang) return;

            if (data && Array.isArray(data[0])) {
                const fullTranslated = data[0].map(part => part[0]).join('');
                const splitLines = fullTranslated.split('\n');

                if (splitLines.length === chunk.length) {
                    chunk.forEach(([origText, callbacks], idx) => {
                        const transLine = (splitLines[idx] || origText).trim();
                        if (!memoryCache[lang]) memoryCache[lang] = {};
                        memoryCache[lang][origText] = transLine;
                        callbacks.forEach(cb => cb(transLine));
                    });
                    saveLangCache(lang, memoryCache[lang]);
                } else {
                    await Promise.all(chunk.map(async ([origText, callbacks]) => {
                        try {
                            const transLine = await translateSingleText(origText, lang);
                            if (currentLang !== lang) return;
                            if (!memoryCache[lang]) memoryCache[lang] = {};
                            memoryCache[lang][origText] = transLine;
                            callbacks.forEach(cb => cb(transLine));
                        } catch (e) {}
                    }));
                    saveLangCache(lang, memoryCache[lang]);
                }
            }
        } catch (err) {
            console.warn("Vertimo klaida:", err);
        }
    }
}