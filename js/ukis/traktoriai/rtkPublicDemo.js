// js/ukis/traktoriai/rtkPublicDemo.js
import { showBottomToast } from '../../core/ui.js';
import { openTractorCabinNavigator } from './tractorCabinNavigator.js';

function createShowcaseDemoField() {
    const baseLat = 55.3850;
    const baseLng = 23.9100;
    const cosLat = Math.cos((baseLat * Math.PI) / 180);
    const toLL = (x, y) => [
        +(baseLat + y / 111320).toFixed(6),
        +(baseLng + x / (111320 * cosLat)).toFixed(6)
    ];

    return {
        id: 'jurgis_public_rtk_demo_field',
        name: 'Demo laukas (13.9 ha)',
        areaHa: 13.86,
        crop: 'Žieminiai kviečiai',
        polygonCoordinates: [
            toLL(-210, -160),
            toLL(210, -160),
            toLL(210, 280),
            toLL(-210, 60)
        ]
    };
}

export const DEMO_IMPLEMENT_PRESETS = [
    {
        id: 'sprayer24',
        label: '💦 24m (7 sek.)',
        category: 'Purškimas',
        widthM: 24.0,
        sectionCount: 7,
        costPerHaEur: 120,
        tramlineEveryN: 0
    },
    {
        id: 'spreader18',
        label: '🧪 18m (5 sek.)',
        category: 'Tręšimas',
        widthM: 18.0,
        sectionCount: 5,
        costPerHaEur: 160,
        tramlineEveryN: 0
    },
    {
        id: 'seeder6',
        label: '🌱 6m (4 sek.)',
        category: 'Sėja',
        widthM: 6.0,
        sectionCount: 4,
        costPerHaEur: 140,
        tramlineEveryN: 4
    }
];

let lastDemoOptions = {};

export function openPublicRtkDemo(options = {}) {
    lastDemoOptions = { ...lastDemoOptions, ...options };
    const presetId = options.presetId || 'sprayer24';
    const preset = DEMO_IMPLEMENT_PRESETS.find(p => p.id === presetId) || DEMO_IMPLEMENT_PRESETS[0];

    const useUserField = options.useOwnField && options.userField && Array.isArray(options.userField.polygonCoordinates) && options.userField.polygonCoordinates.length >= 3;
    const field = useUserField ? options.userField : createShowcaseDemoField();

    openTractorCabinNavigator({
        field,
        widthM: preset.widthM,
        sectionCount: preset.sectionCount,
        angleDeg: useUserField ? (options.angleDeg ?? 90) : 0,
        headlandRings: 1,
        shiftM: 0,
        tramlineEveryN: preset.tramlineEveryN,
        category: preset.category,
        title: `${preset.category} • ${field.name}`,
        costPerHaEur: preset.costPerHaEur,
        isPublicDemo: true,
        activePresetId: preset.id,
        demoPresets: DEMO_IMPLEMENT_PRESETS,
        prepaintHeadland: !useUserField,
        demoStartBeforeEndM: useUserField ? 0 : 62,
        onSelectDemoPreset: (nextPresetId) => {
            openPublicRtkDemo({ ...lastDemoOptions, presetId: nextPresetId });
        },
        onOpenHardwareCta: () => {
            openRtkHardwareInterestModal({
                isLoggedIn: !!lastDemoOptions.isLoggedIn,
                onLoginRequest: lastDemoOptions.onLoginRequest
            });
        }
    });
}

export function openRtkHardwareInterestModal(options = {}) {
    let modal = document.getElementById('jurgis-rtk-cta-modal');
    if (modal) modal.remove();

    const isLoggedIn = !!options.isLoggedIn;

    const html = `
        <div id="jurgis-rtk-cta-modal" style="position:fixed;inset:0;z-index:100020;background:rgba(6,10,7,0.82);backdrop-filter:blur(6px);display:flex;align-items:flex-end;justify-content:center;padding:0;">
            <div style="width:100%;max-width:580px;max-height:90dvh;overflow-y:auto;background:linear-gradient(180deg,#131D15 0%,#0E1410 100%);border-top:2px solid #F59E0B;border-left:1px solid #263A2B;border-right:1px solid #263A2B;border-radius:24px 24px 0 0;padding:12px 18px 24px 18px;color:#F8FAFC;box-shadow:0 -18px 50px rgba(0,0,0,0.8);font-family:system-ui,-apple-system,sans-serif;position:relative;">
                
                <!-- Bottom Sheet rankenėlė -->
                <div style="width:44px;height:4px;border-radius:99px;background:#3B5241;margin:0 auto 12px auto;"></div>

                <button type="button" id="btn-close-rtk-cta" style="position:absolute;top:14px;right:14px;width:32px;height:32px;border-radius:50%;border:1px solid #334237;background:#1C261F;color:#CBD5E1;font-size:18px;cursor:pointer;display:flex;align-items:center;justify-content:center;">&times;</button>

                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
                    <span style="display:inline-flex;align-items:center;gap:5px;background:rgba(245,158,11,0.18);border:1px solid #FBBF24;color:#FDE68A;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:0.06em;padding:3px 10px;border-radius:999px;">
                        ✨ JurgisAgro RTK – jau greitai
                    </span>
                    <span style="display:inline-flex;align-items:center;gap:5px;background:rgba(34,197,94,0.14);border:1px solid rgba(74,222,128,0.4);color:#4ADE80;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;padding:3px 10px;border-radius:999px;">
                        🛰️ 3D RTK kabina
                    </span>
                </div>

                <h3 style="margin:0 0 6px 0;font-size:20px;font-weight:900;color:#FFFFFF;line-height:1.2;">
                    Nori tokio terminalo savo traktoriuje?
                </h3>
                <p style="margin:0 0 12px 0;font-size:13px;color:#CBD5E1;line-height:1.45;">
                    Veikia bet kuriame traktoriuje (MTZ, Zetor, John Deere, Claas, Valtra...) – <strong style="color:#FFFFFF;">užtenka jūsų telefono, lauko ir traktoriaus.</strong>
                </p>

                <div style="display:grid;gap:8px;margin-bottom:14px;">
                    <div style="background:#18231B;border:1px solid #2B3D30;border-radius:12px;padding:10px 12px;">
                        <strong style="color:#4ADE80;font-size:13px;display:block;margin-bottom:4px;">1. 📱 Nemokamai (0 € – dabar pat ant jūsų lauko)</strong>
                        <div style="font-size:12px;color:#CBD5E1;line-height:1.55;">
                            <div><strong>1)</strong> Prisijunkite ir eikite į <strong>🌾 Ūkis ir Laukai → 🗺️ Mano Laukai</strong> – 1 paspaudimu ant žemėlapio įsikelkite savo NMA lauką (arba apibrėžkite ranka) ir išsaugokite.</div>
                            <div><strong>2)</strong> Atsidarykite <strong>🚜 Mano Technika ir Įranga → 🦌 Savaeigė technika</strong> ir viršuje pasirinkite <strong>📋 2. Darbo užduotys (Dispečerinė)</strong>.</div>
                            <div><strong>3)</strong> Pasirinkite savo lauką, padargo plotį ir spauskite žalią mygtuką <strong>„Atidaryti kabinos GPS navigatorių“</strong>.</div>
                            <div><strong>4)</strong> Kabinoje apačioje spauskite <strong>📡 Tikras GPS</strong> – ir važiuokite su 3D navigacija bei virtualiomis sekcijomis per telefoną (apie ±1–2 m tikslumu)!</div>
                        </div>
                    </div>
                    <div style="background:#18231B;border:1px solid rgba(251,191,36,0.45);border-radius:12px;padding:10px 12px;">
                        <strong style="color:#FCD34D;font-size:13px;display:block;margin-bottom:2px;">2. 🛰️ JurgisAgro RTK dėžutė (±2 cm LitPOS)</strong>
                        <span style="font-size:12px;color:#CBD5E1;line-height:1.45;display:block;">Bluetooth / USB-C centimetrinis tikslumas + telefono giroskopas šlaitams. <strong style="color:#FDE68A;">Šveicariška kokybė – lietuviška kaina.</strong> Teirautis galima jau dabar!</span>
                    </div>
                    <div style="background:#18231B;border:1px solid #2B3D30;border-radius:12px;padding:10px 12px;">
                        <strong style="color:#38BDF8;font-size:13px;display:block;margin-bottom:2px;">3. ⚡ + Automatinė sekcijų dėžutė (12V relės)</strong>
                        <span style="font-size:12px;color:#CBD5E1;line-height:1.45;display:block;">Automatiškai junginėja net senesnių purkštuvų ir sėjamųjų elektrines sekcijas – taupo 5–12 % chemijos ir trąšų.</span>
                    </div>
                </div>

                <!-- 👩‍🌾 DEIMANTĖS KONTAKTAI -->
                <div style="background:#101712;border:1.5px solid #2E7D32;border-radius:14px;padding:14px;">
                    <div style="font-size:13px;font-weight:800;color:#FFFFFF;margin-bottom:10px;">
                        📩 Susisiekite arba teiraukitės jau dabar:
                    </div>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                        <div style="display:flex;align-items:center;gap:10px;">
                            <div style="width:42px;height:42px;border-radius:12px;background:rgba(46,125,50,0.22);border:1px solid rgba(74,222,128,0.4);display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;">
                                👩‍🌾
                            </div>
                            <div>
                                <span style="font-size:10px;text-transform:uppercase;letter-spacing:0.06em;color:#94A3B8;font-weight:700;display:block;">Kontaktinis asmuo</span>
                                <strong style="font-size:14px;color:#FFFFFF;display:block;line-height:1.2;">Deimantė Misiūnienė</strong>
                                <a href="mailto:info@jurgisagro.com?subject=Teiraujuosi%20d%C4%97l%20JurgisAgro%20RTK" style="font-size:13px;font-weight:700;color:#4ADE80;text-decoration:none;">info@jurgisagro.com</a>
                            </div>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;">
                            <a href="mailto:info@jurgisagro.com?subject=Teiraujuosi%20d%C4%97l%20JurgisAgro%20RTK" style="height:38px;padding:0 14px;border-radius:10px;background:#2E7D32;color:#FFFFFF;font-size:12px;font-weight:800;text-decoration:none;display:inline-flex;align-items:center;gap:5px;">
                                ✉️ Parašyti
                            </a>
                            <button type="button" id="btn-rtk-copy-email" style="height:38px;padding:0 12px;border-radius:10px;border:1px solid #334237;background:#1C241E;color:#E2E8F0;font-size:12px;font-weight:800;cursor:pointer;">
                                📋 Kopijuoti
                            </button>
                        </div>
                    </div>
                </div>

                ${!isLoggedIn ? `
                    <button type="button" id="btn-rtk-cta-login"
                        style="width:100%;height:42px;margin-top:10px;border-radius:11px;border:1px solid #334237;background:#1C241E;color:#86EFAC;font-size:12px;font-weight:800;cursor:pointer;">
                        🔑 Prisijungti ir išbandyti ant savo NMA laukų nemokamai
                    </button>
                ` : ''}
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', html);
    modal = document.getElementById('jurgis-rtk-cta-modal');

    document.getElementById('btn-close-rtk-cta')?.addEventListener('click', () => modal?.remove());
    modal?.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });

    document.getElementById('btn-rtk-copy-email')?.addEventListener('click', () => {
        if (typeof window.copyJurgisEmail === 'function') {
            window.copyJurgisEmail();
        } else {
            navigator.clipboard?.writeText('info@jurgisagro.com').catch(() => {});
            showBottomToast('El. paštas info@jurgisagro.com nukopijuotas! 📋');
        }
    });

    document.getElementById('btn-rtk-cta-login')?.addEventListener('click', () => {
        modal?.remove();
        if (typeof options.onLoginRequest === 'function') options.onLoginRequest();
    });
}