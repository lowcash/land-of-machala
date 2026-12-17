/** Push worldDemo + sceneDemo into SceneView (parallax always on while composing). */
/** Bake key of the prolog scene the composed layers last showed (see syncSceneCompose). */
let sceneSceneKey = "";
/** Pinned plate for the current prolog scene+time+cast: camera shot changes must not reload it. */
let scenePlatePin = null;
/** Last plateSrc applied; used to wait for decode before swapping a cast-matched bake. */
let scenePlateSrcApplied = null;
/** Whether scenePlateSrcApplied was a cast-matched bake (people in the paint). */
let scenePlateHasCastApplied = false;
/** In-flight bake decode for a pending plate swap (no empty frame). */
let scenePlateDecodeGen = 0;
/** Cast-free plate failed to load once this scene+time: fall back to cast-matched bake (no retry loop). */
let sceneCastFreeFailed = false;

/** Hi-res cast-free plate candidates: 3840 then 1920, AVIF only. */
function castFreePlateUrls(shot, phase) {
  const PS = typeof LOM !== "undefined" ? LOM.PrologScene : null;
  if (PS && typeof PS.castFreePlateUrls === "function") return PS.castFreePlateUrls(shot, phase);
  if (!shot || !phase) return [];
  const base = `../assets/runtime/locations/tavern/clean-${shot}-${phase}-16x9`;
  return [3840, 1920].map((w) => `${base}-${w}.avif`);
}

/**
 * Displayed CSS width × dpr for picking 3840 vs 1920.
 * Must include camera zoom and parallax overscan (bare stage box under-picks the soft 1920 tier on HiDPI).
 */
function sceneDisplayHint() {
  const stage = document.querySelector(".scene-compose-stage");
  const boxW =
    (stage && stage.classList.contains("is-sized") && stage.clientWidth) ||
    window.visualViewport?.width ||
    window.innerWidth ||
    0;
  const SD = typeof LOM !== "undefined" ? LOM.SceneDisplay : null;
  const cap = SD && SD.DPR_CAP ? SD.DPR_CAP : 3;
  const dpr =
    SD && typeof SD.pickDevicePixelRatio === "function"
      ? SD.pickDevicePixelRatio(window.devicePixelRatio || 1, cap)
      : Math.min(window.devicePixelRatio || 1, cap);
  const zoom = (typeof peekPan !== "undefined" && Number(peekPan?.scale)) || 1;
  const overscan = Number(LOM.SceneView?.getPlan?.()?.overscan) || 1;
  const cssW =
    SD && typeof SD.displayedStageWidth === "function"
      ? SD.displayedStageWidth(boxW, zoom, overscan)
      : boxW * Math.max(1, zoom) * Math.max(1, overscan);
  return { cssW, dpr };
}

/** Rewrite a prolog bake key's s1|s2 so the cast-matched painting is fetched, not only the camera shot. */
function bakeKeyForPlate(plateShot) {
  const cur = typeof prologBgKey === "function" ? prologBgKey() : null;
  if (!cur || (plateShot !== "s1" && plateShot !== "s2")) return cur;
  return String(cur).replace(/-s[12]-/, `-${plateShot}-`);
}

function syncSceneCompose(opts) {
  /* Boot hold: the stored state is not applied yet, so composing now would show the defaults first (releaseBootCompose composes). */
  if (bootHold.held()) return;
  /* Eye mode owns the bake alone; remounting compose here would stack a second, non-draggable plate.
   * underPeek: exit path restores the scene under the still-visible peek frame (no empty paint). */
  /* Exception: the eye was restored at boot before the compositor ever mounted (Cmd+R in eye mode): mount it now and let the eye adopt it. */
  const peekingNow = !(opts && opts.underPeek) && typeof isOriginsPeeking === "function" && isOriginsPeeking();
  if (peekingNow && (peekKeptCompose || LOM.SceneView?.getPlan?.())) return;
  if (!LOM.SceneCompose || !LOM.SceneView?.enabled || !sceneDemo?.on) {
    if (LOM.SceneView && sceneDemo && !sceneDemo.on) LOM.SceneView.unmount();
    return;
  }
  if (!worldDemo || !LOM.Instances) return;
  const I = LOM.Instances;
  const candle = worldDemoInst("candle1") || worldDemo.candle;
  const mug = worldDemoInst("mug") || worldDemo.mug;
  const firewood = worldDemoInst("firewood") || worldDemo.firewood;
  if (!candle || !mug || !firewood) return;
  /* Prolog / Postava: the visible bake phase (state.clock) is the truth. The dev world clock starts at real
   * Prague time and may disagree (night at 23:00 vs evening scenario) – taking it here blanked the scene on
   * the first slider move. */
  const onPrologScreen = state.screen === "origins";
  /* Prolog: the composed scene follows the beat (plate = the baked S1/S2, Svatava removed once she leaves). */
  const beat = onPrologScreen ? LOM.SceneCompose.prologBeat((ORIGIN_STEPS[state.originStep] || {}).pick) : null;
  const show = beat ? LOM.SceneCompose.applyBeatShow(sceneDemo.show, beat) : sceneDemo.show;
  /*
   * Sharp + smooth prolog plates:
   *  1) Hi-res cast-free plate (if a web clean exists) + cutouts that fade by opacity.
   *  2) Else cast-matched high-res bake (same URLs as eye/peek): S1 paint = both people, S2 = sit only.
   *     Camera shot can differ (race keeps Svatava on an S1 bake while the camera is on s2).
   *     Cast change crossfades two bakes; decode before swap (old plate held until the new texture is ready).
   *  3) Else layer clean + cutouts (authoring size).
   */
  let plateSrc = null;
  let plateHasCast = false;
  let plateKey = onPrologScreen && typeof prologShotId === "function" ? prologShotId() : null;
  let castOverride = false;
  let wantStand = true;
  let wantSit = true;
  let castPlate = null;
  let sig = "00";
  if (onPrologScreen) {
    castOverride = !!(sceneDemo.cast && Object.keys(sceneDemo.cast).length);
    wantStand = show && show["stand-table"] !== false;
    wantSit = show && show["sit-right"] !== false;
    const PS = LOM.PrologScene || {};
    castPlate =
      typeof PS.castBakePlate === "function"
        ? PS.castBakePlate(wantStand, wantSit, castOverride)
        : !castOverride && wantSit && wantStand
          ? "s1"
          : !castOverride && wantSit && !wantStand
            ? "s2"
            : null;
    sig =
      typeof PS.castSig === "function"
        ? PS.castSig(wantStand, wantSit, castOverride)
        : castOverride
          ? "override"
          : `${wantStand ? 1 : 0}${wantSit ? 1 : 0}`;
    const phase = typeof prologBakePhase === "function" ? prologBakePhase() : null;
    const freeUrls = castFreePlateUrls(castPlate || plateKey, phase);
    const hint = sceneDisplayHint();
    const castFreeUrl =
      !sceneCastFreeFailed && freeUrls.length
        ? typeof PS.pickCastFreePlateUrl === "function"
          ? PS.pickCastFreePlateUrl(freeUrls, hint.cssW, hint.dpr)
          : freeUrls[0]
        : null;
    let bakeUrl = null;
    if (castPlate && typeof bakeCandidateUrls === "function") {
      const urls = bakeCandidateUrls(bakeKeyForPlate(castPlate));
      if (urls && urls[0]) bakeUrl = urls[0];
    }
    /* Hi-res cleans are on disk for all 8 shots; prefer cast-free + cutouts, bake only on load failure. */
    const knownCastFree = true;
    const picked =
      typeof PS.pickPlateSource === "function"
        ? PS.pickPlateSource({
            castFreeUrl: knownCastFree ? castFreeUrl : null,
            castPlate,
            bakeUrl,
            shot: plateKey,
            plate: castPlate || plateKey,
          })
        : bakeUrl && castPlate
          ? { mode: "bake", plateSrc: bakeUrl, plateHasCast: true, plate: castPlate }
          : { mode: "clean", plateSrc: null, plateHasCast: false, plate: plateKey };
    plateSrc = picked.plateSrc;
    plateHasCast = !!picked.plateHasCast;
    plateKey = picked.plate || plateKey;
  }
  /* Prolog: reload the background only when scene or time of day changes; shot change = camera (+ cast fade). */
  let instant = false;
  if (onPrologScreen) {
    const key = typeof prologBgKey === "function" ? prologBgKey() : null;
    const decide =
      LOM.PrologScene && typeof LOM.PrologScene.shouldReloadBackground === "function"
        ? LOM.PrologScene.shouldReloadBackground
        : LOM.PrologCamera?.prologNeedsSceneFade;
    const reloadBg = !key || !decide || decide(sceneSceneKey, key);
    if (reloadBg) sceneCastFreeFailed = false;
    /* First composition is a cut: nothing was shown before it. */
    instant = !sceneSceneKey || !reloadBg;
    /* Cast-free: pin with a fixed sig so beat cast changes only fade cutouts (no plate reload). */
    const pinSig = plateHasCast ? sig : "cast-free";
    const pin =
      LOM.PrologScene && typeof LOM.PrologScene.nextPlatePin === "function"
        ? LOM.PrologScene.nextPlatePin(scenePlatePin, plateKey, pinSig, reloadBg)
        : !reloadBg && scenePlatePin && scenePlatePin.castSig === pinSig
          ? { plate: scenePlatePin.plate, castSig: pinSig, changed: false }
          : { plate: plateKey, castSig: pinSig, changed: true };
    scenePlatePin = { plate: pin.plate, castSig: pin.castSig };
    plateKey = pin.plate || plateKey;
    /* Re-resolve URL for the pinned plate (camera shot may differ). */
    if (plateHasCast && plateKey && typeof bakeCandidateUrls === "function") {
      const urls = bakeCandidateUrls(bakeKeyForPlate(plateKey));
      if (urls && urls[0]) plateSrc = urls[0];
    } else if (!plateHasCast && plateKey && !sceneCastFreeFailed) {
      const phase = typeof prologBakePhase === "function" ? prologBakePhase() : null;
      const freeUrls = castFreePlateUrls(plateKey, phase);
      const hint = sceneDisplayHint();
      const PS = LOM.PrologScene || {};
      plateSrc =
        typeof PS.pickCastFreePlateUrl === "function"
          ? PS.pickCastFreePlateUrl(freeUrls, hint.cssW, hint.dpr)
          : freeUrls[0] || plateSrc;
      plateHasCast = false;
    }
    /* Decode the new plate before swapping plateSrc; keep the previous one on screen meanwhile. */
    if (plateSrc && plateSrc !== scenePlateSrcApplied && typeof decodeBakeUrl === "function") {
      const prevSrc = scenePlateSrcApplied;
      const prevHasCast = scenePlateHasCastApplied;
      const gen = ++scenePlateDecodeGen;
      const target = plateSrc;
      const targetHasCast = plateHasCast;
      decodeBakeUrl(target).then(
        () => {
          if (gen !== scenePlateDecodeGen) return;
          scenePlateSrcApplied = target;
          scenePlateHasCastApplied = targetHasCast;
          syncSceneCompose();
        },
        () => {
          if (gen !== scenePlateDecodeGen) return;
          if (!targetHasCast && !sceneCastFreeFailed) {
            /* Once: drop cast-free and recompose onto the cast-matched bake. */
            sceneCastFreeFailed = true;
            scenePlateSrcApplied = prevSrc;
            scenePlateHasCastApplied = prevHasCast;
            syncSceneCompose();
            return;
          }
          scenePlateSrcApplied = target;
          scenePlateHasCastApplied = targetHasCast;
          syncSceneCompose();
        }
      );
      if (prevSrc) {
        /* Keep the last decoded plate this frame; the callback re-enters compose with the new src. */
        plateSrc = prevSrc;
        plateHasCast = prevHasCast;
      } else {
        /* First plate: assign now; SceneView holds draw until the texture uploads. */
        scenePlateSrcApplied = target;
        scenePlateHasCastApplied = targetHasCast;
      }
    } else if (plateSrc) {
      scenePlateSrcApplied = plateSrc;
      scenePlateHasCastApplied = plateHasCast;
    } else {
      scenePlateSrcApplied = null;
      scenePlateHasCastApplied = false;
    }
    sceneSceneKey = key;
  } else {
    sceneSceneKey = "";
    scenePlatePin = null;
    scenePlateSrcApplied = null;
    scenePlateHasCastApplied = false;
    sceneCastFreeFailed = false;
  }
  const desc = {
    ...(onPrologScreen
      ? { phase: prologBakePhase(), plate: (scenePlatePin && scenePlatePin.plate) || plateKey || prologShotId() }
      : { time: worldDemo.hour }),
    shot: sceneDemo.shot || "celek",
    show,
    ...(plateSrc ? { plateSrc, plateHasCast } : {}),
    parallax: true,
    parallaxTune: sceneDemo.tune,
    instances: {
      candle: I.variantFor(candle),
      mug: I.variantFor(mug),
      firewood: { state: firewood.state, variant: I.variantFor(firewood).variant },
    },
    /* Every place object by its key (data/scene-objects.js `instance`): state + variant flags. */
    objects: Object.fromEntries(
      WORLD_OBJ_DEFS.map((def) => [def.key, worldDemoInst(def.key)])
        .filter(([, inst]) => inst)
        .map(([key, inst]) => [key, { ...I.variantFor(inst), state: inst.state }])
    ),
    cast: sceneDemo.cast || {},
    weather: sceneDemo.weather || "clear",
    placements: sceneDemo.placements || {},
  };
  LOM.SceneView.setFromDesc(desc, { instant });
  /* The plan can recreate the stage (.scene-compose-stage): the hotspot outlines are rebuilt on it, not only on toggle. */
  renderSceneHotspots();
  const plan = LOM.SceneView.getPlan?.();
  syncParticles(plan?.particles);
  updateSceneComposeReadout(plan);
  syncSceneSlotsIfStale();
  LOM.SceneView.setCamera?.(peekSceneCamera(), { snap: bootPoseSnap });
  if (peekingNow && typeof peekAdoptSceneCompose === "function") peekAdoptSceneCompose();
}

function updateSceneComposeReadout(plan) {
  const readout = $("dev-scene-readout");
  if (!readout) return;
  const m = LOM.SceneView?.getMetrics?.() || {};
  const p = plan || LOM.SceneView?.getPlan?.();
  if (!p) {
    readout.textContent = "";
    return;
  }
  const kb = ((m.bytes || p.bytes || 0) / 1024).toFixed(0);
  const bits = [
    `${p.layers.length} vrstev`,
    `${kb} KiB`,
    m.fps ? `~${m.fps} fps` : null,
    p.readout.length ? p.readout.join(" · ") : null,
  ].filter(Boolean);
  readout.textContent = bits.join(" · ");
  renderSceneObjectList(p);
}

const SCENE_OBJ_SOURCE = {
  plate: "v malbě",
  cutout: "výřez",
  legacy: "starý překryv",
  missing: "chybí obraz",
  hidden: "skryto",
  baked: "v malbě, nejde skrýt",
};

/** Dev: the painted-only positions (no instance, one state) with their object and picture source (plan.objects). */
function renderSceneObjectList(p) {
  const box = $("dev-scene-objects");
  const list = box?.querySelector('[role="list"]');
  if (!list || !p?.objects) return;
  const labels = (kind) => WORLD_STATE_LABELS[kind === "firewood" ? "firewood" : kind] || {};
  const withCard = new Set(WORLD_OBJ_DEFS.map((d) => sceneObjectOfWorldKey(d.key)?.id).filter(Boolean));
  const rest = p.objects.filter((o) => !withCard.has(o.id));
  const sum = box.querySelector("summary");
  if (sum) sum.textContent = `Další pozice (${rest.length}, jen malba)`;
  list.innerHTML = rest
    .map((o) => {
      const st = labels(o.kind)[o.state] || o.state;
      return `<div role="listitem" data-source="${o.source}" title="${o.file || ""}">${escapeHtml(o.label)}: ${escapeHtml(st)} · ${SCENE_OBJ_SOURCE[o.source] || o.source}</div>`;
    })
    .join("");
}

/**
 * Pan that puts the preset's focus in the middle, clamped to the cover range at its zoom: the picture never leaves
 * an edge of the box uncovered (a focus near the right edge used to pan past it and show a black panel).
 */
function sceneShotPan(shot) {
  const bg = originsPeekBg();
  const scale = shot.zoom || 1;
  if (!bg) return { x: 0, y: 0, scale };
  const W = bg.offsetWidth; /* layout size, untransformed */
  const H = bg.offsetHeight;
  if (!(W > 0 && H > 0)) return { x: 0, y: 0, scale };
  const pan = LOM.PrologCamera.framePan({
    W,
    H,
    s: scale,
    focus: shot.focus,
    bgPos: { x: 0.5, y: 0.5 },
    targetX: W / 2,
    targetY: H / 2,
    cover: true,
  });
  return { x: pan.x, y: pan.y, scale };
}

/**
 * Move the camera to a shot preset (id) or a saved view ({ focus, zoom }). `sel` = the dropdown row to show
 * (the camera id); a manual pan later switches it to "---".
 */
function applySceneShot(shotOrId, { animate = true, sel } = {}) {
  if (!LOM.SceneCompose || !sceneDemo) return;
  const isObj = shotOrId && typeof shotOrId === "object";
  const shot = isObj ? { id: "custom", ease: 0.6, ...shotOrId } : LOM.SceneCompose.shotOf(shotOrId);
  sceneDemo.shot = shot.id;
  sceneDemo.shotSel = sel || (isObj ? LOM.SceneControls?.NONE || "---" : shot.id);
  peekFocus = { x: shot.focus.x, y: shot.focus.y };
  const to = sceneShotPan(shot);
  const bg = originsPeekBg();
  if (!bg) return;
  peekPan = { ...to };
  if (animate && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    bg.style.transition = `transform ${Math.round((shot.ease || 0.75) * 1000)}ms ${SCENE_FADE_EASE}`;
  } else {
    bg.style.transition = "none";
  }
  applyPeekTransform();
  syncSceneCompose();
  renderSceneComposeControls();
}

/** Value the camera dropdown shows: the camera id, or "---" after a manual pan. */
function sceneShotSelValue() {
  const CTL = LOM.SceneControls;
  if (!sceneDemo) return "celek";
  if (sceneDemo.shot === "custom") return CTL.NONE;
  return sceneDemo.shot || "celek";
}

/** Cameras of the dev place: only the real ones (the tavern has the shot presets; a place without a composed scene has none). */
function sceneShotHtml() {
  const CTL = LOM.SceneControls;
  const SC = LOM.SceneCompose;
  const head = sceneSectionHeadHtml(CTL.LABELS.camera, "camera", DEV_RESET_TITLE);
  if (!devPlaceAnchors().length) return `${head}<div class="dev-scene-note">Toto místo zatím nemá kamery.</div>`;
  const anchors = LOM.SceneObjects?.ANCHORS || [];
  const cameras = Object.values(SC.SHOTS).map((s) => ({ id: s.id, label: CTL.shotTitle(s, SC.SLOTS, anchors) }));
  const selected = sceneShotSelValue();
  const items = CTL.cameraItems({ cameras, selected });
  return `${head}
    <div class="dev-scene-row">
      <span class="dev-cas-lbl" id="dev-scene-shot-lbl">Obraz</span>
      <div class="dev-field-ctl">
        <select id="dev-scene-shot" aria-label="Kamera místnosti: pozice a objekty" aria-labelledby="dev-scene-shot-lbl">${CTL.presetSelectHtml(items, selected)}</select>
      </div>
    </div>
    <div class="dev-scene-readout" id="dev-scene-readout"></div>`;
}

/** Plate the dev bar describes: shot key + phase of the current plan (cast and placement choices depend on both). */
function devPlateKey() {
  const SC = LOM.SceneCompose;
  const p = LOM.SceneView?.getPlan?.();
  const onProlog = state.screen === "origins";
  const phase = p?.phase || (onProlog ? prologBakePhase() : SC.phaseOfHour(worldDemo?.hour ?? 18));
  return { shot: SC.shotKeyOf(sceneDemo?.shot), phase };
}

/** Positions (slots) of the place with the actor on each; only actors with a cutout for this plate can be picked. */
function sceneSlotsHtml() {
  const SC = LOM.SceneCompose;
  const CTL = LOM.SceneControls;
  if (!devPlaceAnchors().length) {
    return `<div class="dev-scene-label">Pozice (postavy)</div><div class="dev-scene-note">Toto místo zatím nemá skládanou scénu.</div>`;
  }
  const { shot, phase } = devPlateKey();
  const rows = (SC.SLOTS || [])
    .map((sl) => {
      const who = sceneDemo.cast?.[sl.id] || sl.char;
      const opts = SC.castOptions(sl, shot, phase);
      const missing = opts.some((o) => o.char === who && !o.ok);
      const optHtml = opts
        .map((o) => `<option value="${o.char}" ${o.char === who ? "selected" : ""} ${o.ok ? "" : "disabled"}>${escapeHtml(o.label)}${o.ok ? "" : " (chybí výřez)"}</option>`)
        .join("");
      const shown = !!sceneDemo.show[sl.showKey];
      return `<div class="dev-scene-slot">
        <label class="dev-scene-slot-show"><input type="checkbox" data-scene-show="${sl.showKey}" ${shown ? "checked" : ""}/> ${escapeHtml(CTL.slotTitle(sl))}</label>
        <span class="dev-scene-slot-ctl">
          <select data-scene-cast="${sl.id}" aria-label="Kdo stojí na pozici ${sl.n}">${optHtml}</select>
          ${missing ? `<span class="dev-scene-warn">chybí výřez</span>` : ""}
        </span>
      </div>`;
    })
    .join("");
  sceneDemo.slotsKey = `${shot}|${phase}|${devPlaceId()}`;
  return `${sceneSectionHeadHtml("Pozice (postavy)", "slots", DEV_RESET_TITLE)}<div class="dev-scene-slots">${rows}</div>`;
}

/**
 * One flat "Čas a počasí" section: unwrap nested Čas / Počasí details so the only header is the section title.
 * Rows are Čas (phase select) and Počasí (weather select); no duplicate subsection labels.
 */
function flattenCasPocasiSection() {
  const sec = document.querySelector('details.dev-sec[data-sec="cas"]');
  if (!sec || sec.dataset.flatCas === "1") return;
  const casSub = sec.querySelector(':scope > details.dev-sub[data-sub="cas"]');
  const wxSub = sec.querySelector(':scope > details.dev-sub[data-sub="pocasi"]');
  if (!casSub || !wxSub) return;
  const wrap = document.createElement("div");
  wrap.className = "dev-cas-pocasi";
  const takeBody = (details) => {
    [...details.childNodes].forEach((n) => {
      if (n.nodeType === 1 && String(n.tagName).toLowerCase() === "summary") return;
      wrap.appendChild(n);
    });
  };
  takeBody(casSub);
  takeBody(wxSub);
  casSub.remove();
  wxSub.remove();
  sec.appendChild(wrap);
  sec.dataset.flatCas = "1";
}

/** Místnost / Záběr: same left row class as Čas / Počasí (not centred column knobs). */
function styleWorldKnobs() {
  document.querySelectorAll('.dev-knobs[data-knob-sec="world"] > .dev-knob').forEach((lbl) => {
    lbl.classList.add("dev-cas-row");
  });
}

/** Slider-only Čas: drop the phase select if app.js still injected it; style Scéna knobs. */
function revealCasPhaseKnob() {
  if (typeof hidePhaseKnob === "function") hidePhaseKnob();
  styleWorldKnobs();
}

/** Čas a počasí → Počasí row: always-selectable weather kinds (missing sky → clear fallback in plan). */
function sceneWeatherHtml() {
  const SC = LOM.SceneCompose;
  if (!devPlaceAnchors().length) return "";
  const { phase } = devPlateKey();
  const wxOpts = SC.weatherOptions(phase);
  const wx = wxOpts.find((o) => o.id === (sceneDemo.weather || "clear")) || wxOpts[0];
  const kit = typeof UiKit !== "undefined" ? UiKit : null;
  if (kit?.select) {
    return `<div class="dev-cas-row"><span class="dev-cas-lbl" id="dev-weather-lbl">Počasí</span>${kit.select(
      wxOpts.map((o) => ({ value: o.id, label: o.label, selected: o.id === wx.id })),
      { attrs: { id: "dev-scene-weather", "aria-label": "Počasí", "aria-labelledby": "dev-weather-lbl" } }
    )}</div>`;
  }
  return `<div class="dev-cas-row"><span class="dev-cas-lbl" id="dev-weather-lbl">Počasí</span>
    <select id="dev-scene-weather" class="sel" aria-label="Počasí" aria-labelledby="dev-weather-lbl">${wxOpts
      .map((o) => `<option value="${o.id}" ${o.id === wx.id ? "selected" : ""}>${escapeHtml(o.label)}</option>`)
      .join("")}</select></div>`;
}

/* [key, label, step, format] – labels only; no inline title hints. */
const SCENE_TUNE_KNOBS = [
  ["maxShiftPx", "Síla", 1, (v) => `${v} px`],
  ["fullPanFrac", "Dosah panu", 0.01, (v) => `${Math.round(v * 100)} %`],
  ["yScale", "Svislý posun", 0.05, (v) => `×${v.toFixed(2)}`],
  ["charScale", "Hloubka postav", 0.1, (v) => `×${v.toFixed(1)}`],
];

function sceneTuneDefaults() {
  const P = LOM.SceneCompose.PARALLAX;
  return { maxShiftPx: P.maxShiftPx, fullPanFrac: P.fullPanFrac, yScale: P.yScale, charScale: 1 };
}

/** Factory values of the Efekty section (initSceneComposeDemo and the section ↺ share them). */
function sceneFxFactory() {
  return {
    fx: { parallax: true },
    tune: sceneTuneDefaults(),
    depthOp: 0.55,
    dbg: { depth: false, fixed: false, split: false, sweep: false, hold: 0 },
  };
}

/** Section heading with its ↺ (data-scene-reset = section key, handled in onSceneComposeClick). */
function sceneSectionHeadHtml(label, sec, title) {
  return `<div class="dev-scene-head"><div class="dev-scene-label">${label}</div>${LOM.SceneControls.resetButtonHtml(`data-scene-reset="${sec}"`, title)}</div>`;
}

/** Dev section ↺: the section's values back to the scene preset (same defaults as resetDevWorldSceneFromPreset). */
function resetSceneSection(sec) {
  if (!sceneDemo || !LOM.SceneCompose) return;
  if (sec === "camera") {
    applySceneShot("celek");
  } else if (sec === "slots") {
    sceneDemo.cast = {};
    sceneDemo.placements = {};
  } else if (sec === "fx") {
    Object.assign(sceneDemo, sceneFxFactory());
  } else return;
  renderSceneComposeControls();
  if (worldDemo) renderWorldDemo({ rebuildClock: false });
  syncSceneCompose();
  writeStorybookSession();
}

function sceneTuneRowHtml([k, label, step, fmt]) {
  const [lo, hi] = LOM.SceneCompose.PARALLAX_LIMITS[k];
  const v = sceneDemo.tune[k];
  return `<label class="dev-knob dev-range">${label}
        <input type="range" data-scene-tune="${k}" min="${lo}" max="${hi}" step="${step}" value="${v}" />
        <output>${fmt(v)}</output></label>`;
}

/**
 * Efekty: one block per effect. The header holds open/close, the on switch and the reset to defaults; the details
 * (left aligned) open below it. Parallax: the px strength first, then the rest. Room for more effects later.
 */
function sceneEffectsHtml() {
  const fx = sceneDemo.fx || { parallax: true };
  const open = !!sceneDemo.tuneOpen;
  const rows = SCENE_TUNE_KNOBS.map(sceneTuneRowHtml).join("");
  return `<div class="dev-scene-row">${LOM.SceneControls.resetButtonHtml('data-scene-reset="fx"', DEV_RESET_TITLE)}</div>
  <div class="dev-fx" data-fx="parallax">
    <div class="dev-fx-head">
      <button type="button" class="dev-fx-toggle" data-scene-fx-open aria-expanded="${open}" aria-controls="dev-fx-parallax">Parallax</button>
      <label class="dev-fx-on"><input type="checkbox" data-scene-fx="parallax" ${fx.parallax !== false ? "checked" : ""}/> zapnuto</label>
    </div>
    <div class="dev-fx-body" id="dev-fx-parallax" ${open ? "" : "hidden"}>
      ${rows}
      <label class="dev-knob dev-range">Průhl. hloubky
        <input type="range" id="dev-scene-depth-op" min="0.1" max="1" step="0.05" value="${sceneDemo.depthOp}" aria-label="Průhlednost hloubkové mapy" />
        <output>${Math.round(sceneDemo.depthOp * 100)} %</output></label>
      <div class="dev-scene-row">
        <button type="button" class="dev-btn" data-scene-dbg="depth">Hloubka</button>
        <button type="button" class="dev-btn" data-scene-dbg="split">Půlit A | B</button>
        <button type="button" class="dev-btn" data-scene-dbg="sweep">Kývat</button>
        <button type="button" class="dev-btn" data-scene-hold="-1">Držet vlevo</button>
        <button type="button" class="dev-btn" data-scene-hold="1">Držet vpravo</button>
      </div>
      <div class="dev-scene-readout" id="dev-scene-probes"></div>
    </div>
  </div>`;
}

/** Hosts of the compose controls: camera (Obraz), positions (Místo), effects (Efekty). */
function sceneHosts() {
  return ["dev-weather", "dev-scene-camera", "dev-scene-compose", "dev-scene-effects"].map((id) => $(id)).filter(Boolean);
}

function renderSceneComposeControls() {
  if (!sceneDemo || !LOM.SceneCompose || !LOM.SceneControls) return;
  const shotHost = $("dev-scene-camera");
  const slotsHost = $("dev-scene-compose");
  const fxHost = $("dev-scene-effects");
  if (shotHost) shotHost.innerHTML = sceneShotHtml();
  if (slotsHost) slotsHost.innerHTML = sceneSlotsHtml();
  if (fxHost) fxHost.innerHTML = sceneEffectsHtml();
  renderSceneWeather();
  syncSceneDebugUi();
}

/** Positions depend on the plate (shot × phase) and the place: re-render them only when that changed (keeps an open select). */
function syncSceneSlotsIfStale() {
  const host = $("dev-scene-compose");
  if (!host || !sceneDemo || !LOM.SceneCompose) return;
  const { shot, phase } = devPlateKey();
  if (sceneDemo.slotsKey === `${shot}|${phase}|${devPlaceId()}`) return;
  host.innerHTML = sceneSlotsHtml();
  renderSceneWeather();
}

function renderSceneWeather() {
  const host = $("dev-weather");
  if (host && sceneDemo && LOM.SceneCompose) host.innerHTML = sceneWeatherHtml();
}

/** Chip states from sceneDemo.dbg (also pushes them to the view). Parallax off = the still picture (debug `fixed`). */
function syncSceneDebugUi() {
  if (!sceneDemo) return;
  const d = sceneDemo.dbg;
  const off = sceneDemo.fx?.parallax === false;
  LOM.SceneView?.setDebug?.({ depth: d.depth ? sceneDemo.depthOp : 0, split: d.split, fixed: off, sweep: d.sweep, hold: d.hold });
  for (const host of sceneHosts()) {
    for (const b of host.querySelectorAll("[data-scene-dbg]")) {
      const on = !!d[b.dataset.sceneDbg];
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    }
    for (const b of host.querySelectorAll("[data-scene-hold]")) {
      const on = d.hold === Number(b.dataset.sceneHold);
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }
}

function updateSceneProbes() {
  const el = $("dev-scene-probes");
  const info = LOM.SceneView?.getDebugInfo?.();
  if (!el || !info) return;
  if (info.mode !== "gl") {
    el.textContent = "pevný obraz (bez WebGL / ?parallax=0)";
    return;
  }
  const px = info.probes.map((p) => `${p.label} ${p.x.toFixed(1)}`).join(" · ");
  el.textContent = `posun px: ${px} · scale ×${info.overscan.toFixed(3)} (max ${info.maxShiftPx} px)`;
}

function onSceneComposeChange(e) {
  const t = e.target;
  if (!t || !sceneDemo) return;
  e.stopPropagation(); /* do not trip storybook knobs / applyScenario */
  const CTL = LOM.SceneControls;
  if (t.id === "dev-scene-shot") {
    const v = CTL.parsePresetValue(t.value);
    if (v.kind === "preset") applySceneShot(v.id);
    writeStorybookSession();
    return;
  }
  if (t.id === "dev-scene-weather") {
    sceneDemo.weather = t.value;
    renderSceneWeather();
    syncSceneCompose();
    writeStorybookSession();
    return;
  }
  if (t.dataset.sceneShow) {
    sceneDemo.show[t.dataset.sceneShow] = t.checked;
    syncSceneCompose();
    writeStorybookSession();
    return;
  }
  if (t.dataset.sceneFx) {
    if (!sceneDemo.fx) sceneDemo.fx = { parallax: true };
    sceneDemo.fx[t.dataset.sceneFx] = t.checked;
    syncSceneDebugUi();
    updateSceneProbes();
    writeStorybookSession();
    return;
  }
  if (t.dataset.sceneCast) {
    const slot = (LOM.SceneCompose.SLOTS || []).find((sl) => sl.id === t.dataset.sceneCast);
    if (!sceneDemo.cast) sceneDemo.cast = {};
    if (!slot || t.value === slot.char) delete sceneDemo.cast[t.dataset.sceneCast];
    else sceneDemo.cast[t.dataset.sceneCast] = t.value;
    $("dev-scene-compose").innerHTML = sceneSlotsHtml();
    syncSceneCompose();
    writeStorybookSession();
  }
}

/* Parallax tuning + debug chips (dev only). Nothing here reaches applyScenario / the storybook knobs. */
function onSceneComposeInput(e) {
  const t = e.target;
  if (!t || !sceneDemo) return;
  if (t.dataset?.sceneTune) {
    e.stopPropagation();
    const k = t.dataset.sceneTune;
    sceneDemo.tune[k] = Number(t.value);
    const fmt = SCENE_TUNE_KNOBS.find((x) => x[0] === k)?.[3];
    if (fmt && t.nextElementSibling) t.nextElementSibling.textContent = fmt(sceneDemo.tune[k]);
    syncSceneCompose();
    updateSceneProbes();
    writeStorybookSession();
  } else if (t.id === "dev-scene-depth-op") {
    e.stopPropagation();
    sceneDemo.depthOp = Number(t.value);
    if (t.nextElementSibling) t.nextElementSibling.textContent = `${Math.round(sceneDemo.depthOp * 100)} %`;
    syncSceneDebugUi();
    writeStorybookSession();
  }
}

function onSceneComposeClick(e) {
  const b = e.target?.closest?.("button");
  if (!b || !sceneDemo) return;
  const d = sceneDemo.dbg;
  const CTL = LOM.SceneControls;
  if (b.dataset.sceneDbg) {
    d[b.dataset.sceneDbg] = !d[b.dataset.sceneDbg];
    if (b.dataset.sceneDbg === "sweep" && d.sweep) d.hold = 0;
  } else if (b.dataset.sceneHold) {
    const h = Number(b.dataset.sceneHold);
    d.hold = d.hold === h ? 0 : h;
    if (d.hold) d.sweep = false;
  } else if (b.dataset.sceneReset) {
    resetSceneSection(b.dataset.sceneReset);
  } else if (b.hasAttribute("data-scene-fx-open")) {
    sceneDemo.tuneOpen = !sceneDemo.tuneOpen;
    b.setAttribute("aria-expanded", String(sceneDemo.tuneOpen));
    const body = $(b.getAttribute("aria-controls"));
    if (body) body.hidden = !sceneDemo.tuneOpen;
  } else return;
  e.stopPropagation();
  syncSceneDebugUi();
  updateSceneProbes();
  writeStorybookSession();
}

function initSceneComposeDemo() {
  if (!LOM.SceneCompose || !LOM.SceneControls || !$("dev-scene-compose")) return;
  flattenCasPocasiSection();
  revealCasPhaseKnob();
  styleWorldKnobs();
  /* Always on in Scéna (disable only with ?compose=0). Parallax comes with it. */
  sceneDemo = {
    on: true,
    shot: "celek",
    shotSel: "celek",
    show: { ...LOM.SceneCompose.DEFAULT_SHOW },
    cast: {},
    weather: "clear",
    placements: {},
    ...sceneFxFactory(),
    tuneOpen: false,
  };
  renderSceneComposeControls();
  for (const host of sceneHosts()) {
    if (host.dataset.sceneBound) continue;
    host.dataset.sceneBound = "1";
    host.addEventListener("change", onSceneComposeChange);
    host.addEventListener("input", onSceneComposeInput);
    host.addEventListener("click", onSceneComposeClick);
  }
  document.addEventListener("lom:scene-metrics", () => {
    updateSceneComposeReadout();
    updateSceneProbes();
    renderSceneHotspots();
  });
  /* Cast-free plate 404 / decode miss in the view: fall back to bake once (no retry loop). */
  document.addEventListener("lom:scene-tex-error", (e) => {
    const src = e?.detail?.src || "";
    if (!src || sceneCastFreeFailed) return;
    if (!/\/clean-s[12]-.*-(1920|3840)\.avif(?:$|\?)/.test(src)) return;
    sceneCastFreeFailed = true;
    syncSceneCompose();
  });
  const box = $("origins-box");
  if (box && !box.dataset.sceneBreathBound) {
    box.dataset.sceneBreathBound = "1";
    let breathResume = 0;
    box.addEventListener(
      "scroll",
      () => {
        LOM.SceneView?.pauseBreathForUi?.();
        clearTimeout(breathResume);
        breathResume = setTimeout(() => LOM.SceneView?.resumeBreathForUi?.(), 600);
      },
      true
    );
  }
  LOM.SceneView?.mount?.();
  syncSceneCompose();
}
