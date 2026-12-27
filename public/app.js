const STORAGE_PROFILE_KEY = "mi_mcp_empleo_profile_v1";
const STORAGE_CV_TEXT_KEY = "mi_mcp_empleo_cv_text_v1";
const STORAGE_HISTORY_KEY = "mi_mcp_empleo_history_v1";
const STORAGE_TRACKER_KEY = "mi_mcp_empleo_tracker_v1";
const STORAGE_SEARCHES_KEY = "mi_mcp_empleo_searches_v1";

const SECTOR_OPTIONS = [
  { id: "comercio_retail", label: "Supermercados y Moda" },
  { id: "tecnologia_digital", label: "Tecnología" },
  { id: "administracion_finanzas", label: "ADE y Administración" },
  { id: "juridico_legal", label: "Abogados y Legal" },
  { id: "sanidad_cuidados", label: "Farmacias y Sanidad" },
  { id: "educacion_formacion", label: "Educación" },
  { id: "hosteleria_turismo", label: "Hostelería y Turismo" },
  { id: "logistica_transporte", label: "Logística y Transporte" },
  { id: "comercial_ventas", label: "Comercial y Ventas" },
  { id: "industria_mantenimiento", label: "Industria y Mantenimiento" },
  { id: "construccion_oficios", label: "Construcción y Oficios" },
  { id: "atencion_cliente", label: "Atención al Cliente" },
  { id: "limpieza_seguridad", label: "Limpieza y Seguridad" },
  { id: "agroalimentario", label: "Agroalimentario" }
];

const QUICK_SECTORS = [
  { id: "", label: "Todos" },
  { id: "comercio_retail", label: "Supermercados y Moda" },
  { id: "tecnologia_digital", label: "Tecnología" },
  { id: "administracion_finanzas", label: "ADE / Finanzas" },
  { id: "juridico_legal", label: "Abogados" },
  { id: "sanidad_cuidados", label: "Farmacias y Sanidad" },
  { id: "educacion_formacion", label: "Educación" },
  { id: "logistica_transporte", label: "Logística" },
  { id: "hosteleria_turismo", label: "Hostelería" }
];

const TRACKER_STATUSES = [
  { id: "guardada", label: "Guardada" },
  { id: "solicitada", label: "Solicitada" },
  { id: "en_proceso", label: "En proceso" },
  { id: "entrevista", label: "Entrevista" },
  { id: "oferta", label: "Oferta recibida" },
  { id: "descartada", label: "Descartada" }
];

const TRACKER_STATUS_LABEL = Object.fromEntries(TRACKER_STATUSES.map((s) => [s.id, s.label]));
const SECTOR_LABELS = Object.fromEntries(SECTOR_OPTIONS.map((s) => [s.id, s.label]));
SECTOR_LABELS.otros = "Otros sectores";

const REQUIREMENT_OPTIONS = [
  { id: "carnet_b", label: "Carnet B" },
  { id: "vehiculo_propio", label: "Vehículo propio" },
  { id: "colegiacion_sanitaria", label: "Colegiación Sanidad / Farmacia" },
  { id: "colegiacion_abogacia", label: "Colegiación Abogacía" },
  { id: "master_profesorado", label: "Máster Profesorado" },
  { id: "certificado_delitos_sexuales", label: "Cert. Delitos Sexuales" },
  { id: "tpv_caja", label: "TPV y Caja" },
  { id: "manipulador_alimentos", label: "Manipulador Alimentos" },
  { id: "carnet_carretillero", label: "Carretillero" },
  { id: "carnet_c_ce", label: "Carnet C+E" },
  { id: "tpc_construccion", label: "TPC Construcción" },
  { id: "tip_seguridad", label: "TIP Seguridad" },
  { id: "prl_basico", label: "PRL Básico" },
  { id: "disponibilidad_turnos", label: "Turnos rotativos" }
];

const WORKPLACE_LABELS = {
  presencial: "Presencial",
  hibrido: "Híbrido",
  remoto: "Remoto"
};

const state = {
  health: null,
  auth: { dbEnabled: false, authEnabled: false, googleEnabled: false },
  user: null,
  authMode: "signin",
  profile: null,
  cvText: "",
  selectedSectors: new Set(),
  selectedReqs: new Set(),
  quickSector: "",
  cv: null,
  lastMatches: [],
  lastRenderedOffers: [],
  trackedApplications: [],
  trackerFilter: "",
  savedSearches: [],
  lastCoachReport: null,
  currentModalOffer: null
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getInitials(label) {
  const words = String(label ?? "EE")
    .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "EE";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function formatSector(id) {
  return SECTOR_LABELS[id] ?? id ?? "General";
}

function showToast(message) {
  const region = $("toast-region");
  if (!region) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.2s";
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast("No se pudo acceder al portapapeles.");
  }
}

function renderChips(containerId, options, selectedSet) {
  const el = $(containerId);
  el.innerHTML = "";
  for (const opt of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip${selectedSet.has(opt.id) ? " selected" : ""}`;
    btn.textContent = opt.label;
    btn.addEventListener("click", () => {
      if (selectedSet.has(opt.id)) selectedSet.delete(opt.id);
      else selectedSet.add(opt.id);
      btn.classList.toggle("selected");
    });
    el.appendChild(btn);
  }
}

function renderQuickSectors() {
  const rail = $("quick-sectors");
  rail.innerHTML = "";
  for (const sec of QUICK_SECTORS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `rail-pill${state.quickSector === sec.id ? " active" : ""}`;
    btn.textContent = sec.label;
    btn.addEventListener("click", () => {
      state.quickSector = sec.id;
      renderQuickSectors();
      void runMatch();
    });
    rail.appendChild(btn);
  }
}

function hasValidProfile() {
  return (
    Boolean(state.profile?.fullName && state.profile.fullName.trim().length >= 2) &&
    Boolean(state.profile?.replyToEmail && state.profile.replyToEmail.includes("@"))
  );
}

function renderAuthHeader() {
  const slot = $("auth-header-slot");
  if (!slot) return;

  if (state.user) {
    const avatarHtml = state.user.image
      ? `<img src="${escapeHtml(state.user.image)}" alt="" />`
      : escapeHtml(getInitials(state.user.name || state.user.email));
    const firstName = (state.user.name || state.user.email.split("@")[0]).split(" ")[0];
    slot.innerHTML = `
      <div class="user-pill">
        <span class="user-avatar">${avatarHtml}</span>
        <span>${escapeHtml(firstName)}</span>
        <button type="button" class="user-signout" id="btn-signout">Salir</button>
      </div>`;
    $("btn-signout").addEventListener("click", () => void handleSignOut());
  } else {
    slot.innerHTML = `<button type="button" class="btn btn-ink btn-sm" id="btn-open-auth">Entrar</button>`;
    $("btn-open-auth").addEventListener("click", openAuthModal);
  }
}

function updateProfileChrome() {
  const ready = hasValidProfile();
  const loggedIn = Boolean(state.user);

  $("profile-ready-dot")?.classList.toggle("hidden", !ready);
  $("use-profile-toggle-wrap")?.classList.toggle("hidden", !ready);

  const usingProfile = ready && $("filter-use-profile")?.checked;
  $("score-filter-wrap")?.classList.toggle("hidden", !usingProfile);

  // Hero banner
  const statusEl = $("profile-banner-status");
  const textEl = $("profile-banner-text");
  const btnProfile = $("btn-banner-profile");
  const btnAuth = $("btn-banner-auth");

  btnAuth?.classList.toggle("hidden", loggedIn);

  if (loggedIn && ready) {
    statusEl.textContent = "Sincronizado en SQL";
    statusEl.classList.add("ready");
    const loc = state.profile.location?.municipalityOrPostalCode ?? "España";
    const rad = state.profile.location?.maxRadiusKm ?? 40;
    textEl.textContent = `${state.user.name} · ${loc} (radio ${rad} km) · ${state.trackedApplications.length} candidaturas guardadas en tu cuenta.`;
    btnProfile.textContent = "Editar perfil y CV Coach";
  } else if (loggedIn) {
    statusEl.textContent = `Sesión: ${state.user.name.split(" ")[0]}`;
    statusEl.classList.add("ready");
    textEl.textContent = "Tu cuenta está activa. Completa tu perfil profesional para puntuar ofertas 0–100 y activar el CV Coach.";
    btnProfile.textContent = "Completar mi perfil";
  } else if (ready) {
    statusEl.textContent = "Solo navegador";
    statusEl.classList.remove("ready");
    const loc = state.profile.location?.municipalityOrPostalCode ?? "España";
    const rad = state.profile.location?.maxRadiusKm ?? 40;
    textEl.textContent = `${state.profile.fullName} · ${loc} (${rad} km). Entra con Google o correo para guardarlo en SQL y usarlo desde cualquier dispositivo.`;
    btnProfile.textContent = "Editar perfil y CV Coach";
  } else {
    statusEl.textContent = "Modo invitado";
    statusEl.classList.remove("ready");
    textEl.textContent =
      "Inicia sesión con Google o correo para guardar tu perfil, tu progreso de candidaturas y tus alertas en cualquier dispositivo.";
    btnProfile.textContent = "Configurar mi perfil y CV";
  }

  // Sync badge in Profile tab
  const syncBadge = $("profile-sync-badge");
  const syncCta = $("btn-profile-login-cta");
  const trackerSub = $("tracker-sync-subtitle");
  if (loggedIn) {
    syncBadge.textContent = "Cuenta SQL sincronizada";
    syncBadge.classList.add("ready");
    syncCta?.classList.add("hidden");
    if (trackerSub) {
      trackerSub.textContent = `Tus candidaturas, notas y fechas de seguimiento se guardan en PostgreSQL asociadas a ${state.user.email}.`;
    }
  } else {
    syncBadge.textContent = "Solo en este navegador";
    syncBadge.classList.remove("ready");
    syncCta?.classList.remove("hidden");
    if (trackerSub) {
      trackerSub.textContent =
        "Modo invitado (guardado local en navegador). Inicia sesión para sincronizar tus candidaturas en SQL entre móvil y ordenador.";
    }
  }

  renderAuthHeader();
}

function showTab(tabName) {
  document.querySelectorAll(".nav-link").forEach((t) => {
    t.classList.toggle("active", t.dataset.tab === tabName);
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
  if (tabName === "ia") {
    refreshAiPrompt();
    renderHistory();
  }
  if (tabName === "candidaturas") {
    renderTracker();
  }
  if (tabName === "perfil") {
    void runCvCoach();
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// =========================================================================
// AUTENTICACIÓN (BETTER AUTH: GOOGLE OAUTH + EMAIL/CONTRASEÑA)
// =========================================================================
function setAuthMode(mode) {
  state.authMode = mode;
  document.querySelectorAll(".auth-tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.authMode === mode);
  });
  $("auth-name-wrap").classList.toggle("hidden", mode !== "signup");
  $("auth-submit-btn").textContent = mode === "signup" ? "Crear cuenta y sincronizar" : "Iniciar sesión";
  $("auth-feedback").textContent = "";
}

function openAuthModal() {
  $("auth-db-warning").classList.toggle("hidden", state.auth.dbEnabled);
  $("btn-google-signin").classList.toggle("hidden", !state.auth.googleEnabled);
  $("auth-google-pending").classList.toggle("hidden", !state.auth.dbEnabled || state.auth.googleEnabled);
  $("auth-feedback").textContent = "";
  $("auth-modal").classList.remove("hidden");
}

function closeAuthModal() {
  $("auth-modal").classList.add("hidden");
}

async function handleGoogleSignIn() {
  if (!state.auth.googleEnabled) {
    showToast("Configura GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET para activar Google.");
    return;
  }
  try {
    const res = await fetch("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "google",
        callbackURL: window.location.origin
      })
    });
    const data = await res.json();
    if (data?.url) {
      window.location.href = data.url;
      return;
    }
    $("auth-feedback").className = "feedback error";
    $("auth-feedback").textContent = data?.message ?? data?.error ?? "No se pudo iniciar acceso con Google.";
  } catch (err) {
    $("auth-feedback").className = "feedback error";
    $("auth-feedback").textContent = err.message;
  }
}

async function handleEmailAuthSubmit(e) {
  e.preventDefault();
  if (!state.auth.dbEnabled) {
    $("auth-feedback").className = "feedback error";
    $("auth-feedback").textContent = "Conecta Neon Postgres (DATABASE_URL) para habilitar cuentas.";
    return;
  }

  const email = $("auth-email").value.trim();
  const password = $("auth-password").value;
  const name = $("auth-name").value.trim() || email.split("@")[0];
  const isSignup = state.authMode === "signup";
  const endpoint = isSignup ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email";

  $("auth-feedback").className = "feedback";
  $("auth-feedback").textContent = isSignup ? "Creando cuenta en SQL…" : "Iniciando sesión…";

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(isSignup ? { name, email, password } : { email, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      $("auth-feedback").className = "feedback error";
      $("auth-feedback").textContent =
        data?.message ?? data?.error ?? "Revisa tu correo y contraseña (mínimo 8 caracteres).";
      return;
    }

    closeAuthModal();
    await loadAccountState({ migrateLocalData: true });
    showToast(`Sesión iniciada como ${state.user?.name || email}.`);
  } catch (err) {
    $("auth-feedback").className = "feedback error";
    $("auth-feedback").textContent = err.message;
  }
}

async function handleSignOut() {
  try {
    await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({})
    });
  } catch {
    // ignorar
  }
  state.user = null;
  loadGuestDataFromStorage();
  updateProfileChrome();
  renderSavedSearches();
  renderTracker();
  await runMatch();
  showToast("Sesión cerrada.");
}

async function migrateGuestDataToSql(serverHasProfile, serverApps, serverSearches) {
  let migrated = 0;

  // 1. Migrar perfil local si el usuario aún no tiene uno en SQL
  if (!serverHasProfile) {
    const rawProfile = localStorage.getItem(STORAGE_PROFILE_KEY);
    if (rawProfile) {
      try {
        const localProfile = JSON.parse(rawProfile);
        const localCvText = localStorage.getItem(STORAGE_CV_TEXT_KEY) || "";
        const res = await fetch("/api/me/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profile: localProfile, cvText: localCvText })
        });
        if (res.ok) migrated += 1;
      } catch {
        // ignorar
      }
    }
  }

  // 2. Migrar candidaturas locales no existentes en SQL
  const existingFps = new Set((serverApps ?? []).map((a) => a.offerFingerprint));
  const localApps = JSON.parse(localStorage.getItem(STORAGE_TRACKER_KEY) || "[]");
  for (const app of localApps) {
    if (!app?.offerFingerprint || existingFps.has(app.offerFingerprint)) continue;
    try {
      const res = await fetch("/api/me/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          offerId: app.offerId,
          offerFingerprint: app.offerFingerprint,
          offerTitle: app.offerTitle,
          company: app.company,
          location: app.location,
          sector: app.sector,
          applyUrl: app.applyUrl,
          applyEmail: app.applyEmail,
          salarySummary: app.salarySummary,
          status: app.status || "guardada",
          notes: app.notes || "",
          nextActionDate: app.nextActionDate
        })
      });
      if (res.ok) migrated += 1;
    } catch {
      // ignorar
    }
  }

  // 3. Migrar alertas locales si la cuenta SQL aún no tiene
  if ((serverSearches ?? []).length === 0) {
    const localSearches = JSON.parse(localStorage.getItem(STORAGE_SEARCHES_KEY) || "[]");
    for (const s of localSearches.slice(0, 10)) {
      if (!s?.name) continue;
      try {
        await fetch("/api/me/searches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: s.name,
            query: s.query,
            sector: s.sector,
            municipality: s.municipality,
            radiusKm: s.radiusKm ?? 40,
            onlyDirectEmail: Boolean(s.onlyDirectEmail)
          })
        });
        migrated += 1;
      } catch {
        // ignorar
      }
    }
  }

  if (migrated > 0) {
    showToast("Tus datos previos del navegador se han sincronizado con tu cuenta SQL.");
  }
}

function loadGuestDataFromStorage() {
  try {
    const rawP = localStorage.getItem(STORAGE_PROFILE_KEY);
    state.profile = rawP ? JSON.parse(rawP) : null;
  } catch {
    state.profile = null;
  }
  state.cvText = localStorage.getItem(STORAGE_CV_TEXT_KEY) || "";
  $("cv-paste-text").value = state.cvText;
  if (state.profile) fillFormFromProfile(state.profile);

  try {
    state.trackedApplications = JSON.parse(localStorage.getItem(STORAGE_TRACKER_KEY) || "[]");
  } catch {
    state.trackedApplications = [];
  }
  try {
    state.savedSearches = JSON.parse(localStorage.getItem(STORAGE_SEARCHES_KEY) || "[]");
  } catch {
    state.savedSearches = [];
  }
}

async function loadAccountState({ migrateLocalData = false } = {}) {
  const meRes = await fetch("/api/me");
  const me = await meRes.json();
  state.auth = me.auth ?? state.auth;

  if (me.authenticated && me.user) {
    state.user = me.user;

    const [appsRes, searchesRes] = await Promise.all([
      fetch("/api/me/applications"),
      fetch("/api/me/searches")
    ]);
    const appsData = appsRes.ok ? await appsRes.json() : { applications: [] };
    const searchesData = searchesRes.ok ? await searchesRes.json() : { searches: [] };

    if (migrateLocalData) {
      await migrateGuestDataToSql(Boolean(me.profile), appsData.applications, searchesData.searches);
      return loadAccountState({ migrateLocalData: false });
    }

    state.trackedApplications = appsData.applications ?? [];
    state.savedSearches = searchesData.searches ?? [];
    state.cvText = me.cvText ?? "";
    $("cv-paste-text").value = state.cvText;

    if (me.profile) {
      state.profile = me.profile;
      fillFormFromProfile(me.profile);
    } else {
      // Pre-rellena nombre y correo de la cuenta para que sea instantáneo
      if (!$("p-fullname").value) $("p-fullname").value = me.user.name ?? "";
      if (!$("p-email").value) $("p-email").value = me.user.email ?? "";
    }
  } else {
    state.user = null;
    loadGuestDataFromStorage();
    if (!state.profile && state.health?.mode === "local") {
      const pRes = await fetch("/api/profile");
      const pData = await pRes.json();
      if (pData.found && pData.profile) {
        state.profile = pData.profile;
        fillFormFromProfile(pData.profile);
      }
    }
  }

  updateProfileChrome();
  renderSavedSearches();
  renderTracker();
  await Promise.all([runMatch(), runCvCoach()]);
}

// =========================================================================
// PERFIL & CV
// =========================================================================
function collectProfileFromForm() {
  const splitCsv = (val) =>
    val
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);

  const minSalaryVal = Number($("p-salary").value);
  return {
    id: state.user?.id || "default",
    active: $("p-active").checked,
    fullName: $("p-fullname").value.trim(),
    replyToEmail: $("p-email").value.trim(),
    phone: $("p-phone").value.trim() || undefined,
    location: {
      municipalityOrPostalCode: $("p-location").value.trim() || "Madrid",
      maxRadiusKm: Number($("p-radius").value) || 40
    },
    education: splitCsv($("p-education").value),
    experienceSummary: $("p-summary").value.trim(),
    experienceYears: state.profile?.experienceYears ?? 0,
    requirements: [...state.selectedReqs],
    languages: state.profile?.languages ?? [],
    targetSectors: [...state.selectedSectors],
    targetRoles: splitCsv($("p-roles").value),
    workSchedules: [],
    contractTypes: [],
    workplaceModes: [],
    minAnnualGrossEur: Number.isFinite(minSalaryVal) && minSalaryVal > 0 ? minSalaryVal : undefined,
    exclusions: {
      blockedCompanies: [],
      blockedDomains: [],
      noOwnVehicle: $("p-no-car").checked,
      excludedTags: []
    },
    cv: state.cv ?? undefined,
    sendingPolicy: {
      mode: "dry_run",
      paused: !$("p-active").checked,
      maxPerDay: 10,
      maxPerHour: 5,
      cooldownDaysPerRecipient: 30
    },
    updatedAt: new Date().toISOString()
  };
}

function fillFormFromProfile(profile) {
  if (!profile) return;
  $("p-fullname").value = profile.fullName ?? "";
  $("p-email").value = profile.replyToEmail ?? "";
  $("p-phone").value = profile.phone ?? "";
  $("p-location").value = profile.location?.municipalityOrPostalCode ?? "Madrid";
  $("p-radius").value = String(profile.location?.maxRadiusKm ?? 40);
  $("radius-label").textContent = `${$("p-radius").value} km`;
  $("p-salary").value = profile.minAnnualGrossEur ? String(profile.minAnnualGrossEur) : "";
  $("p-roles").value = (profile.targetRoles ?? []).join(", ");
  $("p-education").value = (profile.education ?? []).join(", ");
  $("p-summary").value = profile.experienceSummary ?? "";
  $("p-no-car").checked = Boolean(profile.exclusions?.noOwnVehicle);
  $("p-active").checked = profile.active !== false;

  state.selectedSectors = new Set(profile.targetSectors ?? []);
  state.selectedReqs = new Set(profile.requirements ?? []);
  state.cv = profile.cv ?? null;
  renderChips("sectors-chips", SECTOR_OPTIONS, state.selectedSectors);
  renderChips("reqs-chips", REQUIREMENT_OPTIONS, state.selectedReqs);
  renderCvStatus();
  updateProfileChrome();
}

function renderCvStatus(errorMsg) {
  const el = $("cv-status");
  if (errorMsg) {
    el.className = "cv-status error";
    el.textContent = errorMsg;
    el.classList.remove("hidden");
    return;
  }
  if (!state.cv) {
    el.classList.add("hidden");
    return;
  }
  const kb = Math.max(1, Math.round(state.cv.sizeBytes / 1024));
  el.className = "cv-status ok";
  el.innerHTML = `<strong>CV verificado:</strong> ${escapeHtml(state.cv.attachmentName)} · ${kb} KB · <span class="mono-val">${escapeHtml(state.cv.sha256.slice(0, 12))}</span>`;
  el.classList.remove("hidden");
}

async function handleCvFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    renderCvStatus("El archivo supera el máximo permitido de 5 MB.");
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const res = await fetch("/api/validate-cv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          contentBase64: String(reader.result ?? ""),
          fullName: $("p-fullname").value.trim() || "Candidato"
        })
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        renderCvStatus((data.errors ?? [data.error ?? "Archivo CV inválido"]).join(" "));
        return;
      }
      state.cv = data.cv;
      renderCvStatus();
      showToast(`CV "${data.cv.attachmentName}" validado correctamente.`);
      void runCvCoach();
    } catch (err) {
      renderCvStatus(err.message);
    }
  };
  reader.readAsDataURL(file);
}

// =========================================================================
// CV COACH (MEJORADOR DE CV BASADO EN EL MERCADO REAL ESPAÑOL + BOE)
// =========================================================================
async function runCvCoach() {
  const formProfile = collectProfileFromForm();
  const partialProfile = {
    ...formProfile,
    fullName: formProfile.fullName || undefined,
    replyToEmail: formProfile.replyToEmail.includes("@") ? formProfile.replyToEmail : undefined
  };
  const cvText = $("cv-paste-text").value.trim() || state.cvText;

  try {
    const res = await fetch("/api/cv-coach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: partialProfile, cvText })
    });
    if (!res.ok) return;
    const report = await res.json();
    state.lastCoachReport = report;

    // Completitud arriba
    $("profile-completion-pct").textContent = `${report.profileCompletionPct}%`;
    $("profile-completion-bar").style.width = `${report.profileCompletionPct}%`;
    $("profile-completion-hint").textContent =
      report.profileCompletionPct >= 90
        ? "Tu perfil está prácticamente completo y optimizado para el emparejamiento."
        : `Analizado frente a ${report.analyzedOffersCount} ofertas reales activas en España. Revisa el plan de mejora abajo.`;

    // Score & grade
    $("coach-score").textContent = String(report.overallScore);
    const gradeEl = $("coach-grade");
    gradeEl.textContent = report.grade;
    gradeEl.classList.toggle("ready", report.overallScore >= 65);
    $("coach-subtitle").textContent =
      `Comparado frente a ${report.analyzedOffersCount} ofertas reales activas en tu sector y las tablas oficiales del BOE.`;

    // Pilares
    $("coach-pillars").innerHTML = report.pillars
      .map((p) => {
        const pct = Math.round((p.score / p.maxScore) * 100);
        return `
        <div class="pillar-row">
          <div class="pillar-top">
            <span>${escapeHtml(p.label)}</span>
            <span class="mono-val">${p.score}/${p.maxScore}</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <p class="pillar-summary">${escapeHtml(p.summary)}</p>
        </div>`;
      })
      .join("");

    // Keywords de mercado
    $("coach-keywords").innerHTML = report.topMarketKeywords
      .map(
        (k) =>
          `<span class="pill-tag ${k.presentInCv ? "kw-present" : "kw-missing"}" title="Aparece en ${k.count} ofertas">${escapeHtml(k.keyword)} · ${k.count}</span>`
      )
      .join("");

    // Requisitos de mercado
    $("coach-reqs").innerHTML =
      report.requirementGaps.length > 0
        ? report.requirementGaps
            .map(
              (r) => `
          <div class="coach-req-item">
            <span>${escapeHtml(r.label)}</span>
            <span class="pill-tag ${r.presentInProfile ? "pill-direct" : "pill-warn"}">${r.demandPct}% ofertas · ${r.presentInProfile ? "En tu perfil" : "Falta"}</span>
          </div>`
            )
            .join("")
        : `<p class="hint">Sin requisitos obligatorios dominantes en las ofertas filtradas.</p>`;

    // Acciones
    $("coach-actions").innerHTML =
      report.actions.length > 0
        ? report.actions
            .map(
              (a) => `
          <div class="coach-action-card prio-${escapeHtml(a.priority)}">
            <strong>[${a.priority.toUpperCase()}] ${escapeHtml(a.title)}</strong>
            <p>${escapeHtml(a.detail)}</p>
          </div>`
            )
            .join("")
        : `<div class="coach-action-card prio-baja"><strong>CV muy competitivo</strong><p>Tu perfil cubre los elementos clave de las ofertas actuales.</p></div>`;

    // Referencia salarial BOE
    $("coach-salary").innerHTML =
      report.salaryBenchmarks.length > 0
        ? report.salaryBenchmarks
            .map(
              (b) => `
          <div class="coach-salary-item">
            <strong>${escapeHtml(b.agreementName)} <span class="mono-val">(${escapeHtml(b.boeReference)})</span></strong>
            <span>${escapeHtml(b.assessment)}</span>
          </div>`
            )
            .join("")
        : `<p class="hint">Selecciona un sector para comparar tu salario con el convenio BOE correspondiente.</p>`;
  } catch {
    // degradar limpiamente
  }
}

// =========================================================================
// TABLERO DE CANDIDATURAS (SQL + FALLBACK LOCALSTORAGE)
// =========================================================================
function findTrackedByFingerprint(fp) {
  return state.trackedApplications.find((a) => a.offerFingerprint === fp);
}

function computeLocalTrackerStats(apps) {
  const counts = {
    total: apps.length,
    guardada: 0,
    solicitada: 0,
    en_proceso: 0,
    entrevista: 0,
    oferta: 0,
    descartada: 0
  };
  for (const a of apps) {
    if (counts[a.status] !== undefined) counts[a.status] += 1;
  }
  const submitted =
    counts.solicitada + counts.en_proceso + counts.entrevista + counts.oferta + counts.descartada;
  const progressed = counts.en_proceso + counts.entrevista + counts.oferta;
  return {
    ...counts,
    submitted,
    activeProcess: counts.en_proceso + counts.entrevista + counts.oferta,
    responseRatePct: submitted > 0 ? Math.round((progressed / submitted) * 100) : 0
  };
}

async function trackOffer(offerPayload, status) {
  const body = {
    offerId: offerPayload.offerId,
    offerFingerprint: offerPayload.fingerprint || offerPayload.offerId,
    offerTitle: offerPayload.title,
    company: offerPayload.company,
    location: offerPayload.locationText || "España",
    sector: offerPayload.sector || "otros",
    applyUrl: offerPayload.applyUrl || undefined,
    applyEmail: offerPayload.applyEmail || undefined,
    salarySummary: offerPayload.salarySummary || undefined,
    status
  };

  if (state.user) {
    const res = await fetch("/api/me/applications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (res.ok) {
      const data = await res.json();
      const idx = state.trackedApplications.findIndex(
        (a) => a.offerFingerprint === data.application.offerFingerprint
      );
      if (idx >= 0) state.trackedApplications[idx] = data.application;
      else state.trackedApplications.unshift(data.application);
      showToast(`"${body.offerTitle}" marcada como ${TRACKER_STATUS_LABEL[status]} (guardado en SQL).`);
    }
  } else {
    const nowIso = new Date().toISOString();
    const idx = state.trackedApplications.findIndex(
      (a) => a.offerFingerprint === body.offerFingerprint
    );
    if (idx >= 0) {
      state.trackedApplications[idx] = {
        ...state.trackedApplications[idx],
        ...body,
        appliedAt:
          state.trackedApplications[idx].appliedAt ?? (status === "guardada" ? undefined : nowIso),
        updatedAt: nowIso
      };
    } else {
      state.trackedApplications.unshift({
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        userId: "guest",
        ...body,
        notes: "",
        appliedAt: status === "guardada" ? undefined : nowIso,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }
    localStorage.setItem(STORAGE_TRACKER_KEY, JSON.stringify(state.trackedApplications));
    showToast(`"${body.offerTitle}" marcada como ${TRACKER_STATUS_LABEL[status]}.`);
  }

  renderTracker();
  renderOffersFromCache();
}

async function updateTrackedApp(id, patch) {
  if (state.user) {
    const res = await fetch(`/api/me/applications/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch)
    });
    if (res.ok) {
      const data = await res.json();
      const idx = state.trackedApplications.findIndex((a) => a.id === id);
      if (idx >= 0) state.trackedApplications[idx] = data.application;
    }
  } else {
    const idx = state.trackedApplications.findIndex((a) => a.id === id);
    if (idx >= 0) {
      state.trackedApplications[idx] = {
        ...state.trackedApplications[idx],
        ...patch,
        updatedAt: new Date().toISOString()
      };
      localStorage.setItem(STORAGE_TRACKER_KEY, JSON.stringify(state.trackedApplications));
    }
  }
  renderTracker();
  renderOffersFromCache();
  showToast("Progreso actualizado.");
}

async function removeTrackedApp(id) {
  if (state.user) {
    await fetch(`/api/me/applications/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  state.trackedApplications = state.trackedApplications.filter((a) => a.id !== id);
  if (!state.user) {
    localStorage.setItem(STORAGE_TRACKER_KEY, JSON.stringify(state.trackedApplications));
  }
  renderTracker();
  renderOffersFromCache();
  showToast("Candidatura eliminada del tablero.");
}

function renderTracker() {
  const stats = computeLocalTrackerStats(state.trackedApplications);
  $("tracker-count").textContent = String(stats.total);
  $("kpi-total").textContent = String(stats.total);
  $("kpi-submitted").textContent = String(stats.submitted);
  $("kpi-interviews").textContent = String(stats.activeProcess);
  $("kpi-rate").textContent = `${stats.responseRatePct}%`;

  const filterBar = $("tracker-status-filters");
  filterBar.innerHTML = "";
  const filterOptions = [{ id: "", label: `Todas (${stats.total})` }].concat(
    TRACKER_STATUSES.map((s) => ({ id: s.id, label: `${s.label} (${stats[s.id] ?? 0})` }))
  );
  for (const opt of filterOptions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `rail-pill${state.trackerFilter === opt.id ? " active" : ""}`;
    btn.textContent = opt.label;
    btn.addEventListener("click", () => {
      state.trackerFilter = opt.id;
      renderTracker();
    });
    filterBar.appendChild(btn);
  }

  const listEl = $("tracker-list");
  const visible = state.trackerFilter
    ? state.trackedApplications.filter((a) => a.status === state.trackerFilter)
    : state.trackedApplications;

  if (visible.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>Todavía no hay candidaturas en esta vista</h3>
        <p>Pulsa «Guardar» o «Solicitada» en cualquier oferta de la pestaña Ofertas para llevar el control completo de tu proceso aquí.</p>
      </div>`;
    return;
  }

  listEl.innerHTML = visible
    .map(
      (app) => `
    <article class="tracker-card" data-app-id="${escapeHtml(app.id)}">
      <div class="offer-card-head">
        <div class="company-mono" aria-hidden="true">${escapeHtml(getInitials(app.company))}</div>
        <div class="offer-heading">
          <h3 class="offer-title">${escapeHtml(app.offerTitle)}</h3>
          <div class="offer-meta">
            <strong>${escapeHtml(app.company)}</strong>
            <span>· ${escapeHtml(app.location)}</span>
          </div>
        </div>
        <span class="pill-tag status-badge-${escapeHtml(app.status)}">${escapeHtml(TRACKER_STATUS_LABEL[app.status] ?? app.status)}</span>
      </div>

      ${app.salarySummary ? `<div class="offer-pills"><span class="pill-tag pill-salary">${escapeHtml(app.salarySummary)}</span></div>` : ""}

      <div class="tracker-controls">
        <label>
          Estado actual
          <select class="js-tracker-status">
            ${TRACKER_STATUSES.map(
              (s) => `<option value="${s.id}" ${s.id === app.status ? "selected" : ""}>${s.label}</option>`
            ).join("")}
          </select>
        </label>
        <label>
          Próximo seguimiento
          <input type="date" class="js-tracker-date" value="${escapeHtml(app.nextActionDate ?? "")}" />
        </label>
      </div>

      <textarea class="tracker-notes js-tracker-notes" placeholder="Apunta contacto de RRHH, fecha de entrevista, sensaciones o salario negociado…">${escapeHtml(app.notes ?? "")}</textarea>

      <div class="offer-foot">
        <span class="offer-sector-label">${escapeHtml(formatSector(app.sector))}</span>
        <div class="offer-actions">
          <button type="button" class="btn btn-secondary btn-sm js-tracker-save">Guardar cambios</button>
          ${app.applyUrl ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(app.applyUrl)}" target="_blank" rel="noopener noreferrer">Oferta ↗</a>` : ""}
          <button type="button" class="btn btn-ghost btn-sm js-tracker-del">Quitar</button>
        </div>
      </div>
    </article>`
    )
    .join("");

  listEl.querySelectorAll(".tracker-card").forEach((card) => {
    const id = card.dataset.appId;
    card.querySelector(".js-tracker-status").addEventListener("change", (e) => {
      void updateTrackedApp(id, { status: e.target.value });
    });
    card.querySelector(".js-tracker-save").addEventListener("click", () => {
      void updateTrackedApp(id, {
        status: card.querySelector(".js-tracker-status").value,
        nextActionDate: card.querySelector(".js-tracker-date").value || null,
        notes: card.querySelector(".js-tracker-notes").value
      });
    });
    card.querySelector(".js-tracker-del").addEventListener("click", () => {
      void removeTrackedApp(id);
    });
  });
}

// =========================================================================
// ALERTAS / BÚSQUEDAS GUARDADAS
// =========================================================================
function renderSavedSearches() {
  const bar = $("saved-searches-bar");
  const list = $("saved-searches-list");
  if (!state.savedSearches.length) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  list.innerHTML = state.savedSearches
    .map(
      (s) => `
    <span class="saved-chip">
      <button type="button" class="saved-chip-apply" data-search-id="${escapeHtml(s.id)}">
        <span>${escapeHtml(s.name)}</span>
        ${typeof s.matchingOffersCount === "number" ? `<span class="saved-chip-count">${s.matchingOffersCount}</span>` : ""}
      </button>
      <button type="button" class="saved-chip-del" data-del-search="${escapeHtml(s.id)}" aria-label="Eliminar alerta">×</button>
    </span>`
    )
    .join("");

  list.querySelectorAll("[data-search-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const s = state.savedSearches.find((x) => x.id === btn.dataset.searchId);
      if (!s) return;
      $("filter-query").value = s.query ?? "";
      $("filter-location").value = s.municipality ?? "";
      $("filter-radius").value = String(s.radiusKm ?? 40);
      $("filter-direct-only").checked = Boolean(s.onlyDirectEmail);
      state.quickSector = s.sector ?? "";
      if ($("filter-use-profile")) $("filter-use-profile").checked = false;
      renderQuickSectors();
      void runMatch();
      showToast(`Alerta "${s.name}" aplicada.`);
    });
  });

  list.querySelectorAll("[data-del-search]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.delSearch;
      if (state.user) {
        await fetch(`/api/me/searches/${encodeURIComponent(id)}`, { method: "DELETE" });
      }
      state.savedSearches = state.savedSearches.filter((s) => s.id !== id);
      if (!state.user) {
        localStorage.setItem(STORAGE_SEARCHES_KEY, JSON.stringify(state.savedSearches));
      }
      renderSavedSearches();
      showToast("Alerta eliminada.");
    });
  });
}

async function handleSaveCurrentSearch() {
  const query = $("filter-query").value.trim() || undefined;
  const municipality = $("filter-location").value.trim() || undefined;
  const radiusKm = Number($("filter-radius").value) || 40;
  const sector = state.quickSector || undefined;
  const onlyDirectEmail = $("filter-direct-only").checked;

  const nameParts = [
    query,
    sector ? formatSector(sector) : null,
    municipality ? `${municipality} (${radiusKm} km)` : null,
    onlyDirectEmail ? "Email directo" : null
  ].filter(Boolean);
  const name = nameParts.length > 0 ? nameParts.join(" · ").slice(0, 90) : "Todas las ofertas en España";

  if (state.user) {
    const res = await fetch("/api/me/searches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, query, sector, municipality, radiusKm, onlyDirectEmail })
    });
    if (res.ok) {
      const listRes = await fetch("/api/me/searches");
      if (listRes.ok) {
        const listData = await listRes.json();
        state.savedSearches = listData.searches ?? [];
      }
      renderSavedSearches();
      showToast(`Alerta "${name}" guardada en tu cuenta SQL.`);
    }
  } else {
    const created = {
      id: `local-s-${Date.now()}`,
      name,
      query,
      sector,
      municipality,
      radiusKm,
      onlyDirectEmail,
      createdAt: new Date().toISOString()
    };
    state.savedSearches.unshift(created);
    localStorage.setItem(STORAGE_SEARCHES_KEY, JSON.stringify(state.savedSearches.slice(0, 15)));
    renderSavedSearches();
    showToast(`Alerta "${name}" guardada en este navegador.`);
  }
}

// =========================================================================
// EXPLORADOR DE OFERTAS Y MATCHING 0-100
// =========================================================================
function renderOffersFromCache() {
  if (!state.lastRenderedOffers.length) return;
  const listEl = $("offers-list");

  listEl.innerHTML = state.lastRenderedOffers
    .map((item, idx) => {
      const tracked = findTrackedByFingerprint(item.fingerprint || item.offerId);
      const isDirect = item.canAutoEmail;
      return `
      <article class="offer-card">
        <div class="offer-card-head">
          <div class="company-mono" aria-hidden="true">${escapeHtml(getInitials(item.company))}</div>
          <div class="offer-heading">
            <h3 class="offer-title">${escapeHtml(item.title)}</h3>
            <div class="offer-meta">
              <strong>${escapeHtml(item.company)}</strong>
              <span>· ${escapeHtml(item.locationText)}</span>
            </div>
          </div>
          ${
            typeof item.score === "number"
              ? `<div class="score-ring ${item.score >= 70 ? "high" : ""}" title="Compatibilidad con tu perfil">
                  <strong>${item.score}</strong>
                  <span>encaje</span>
                </div>`
              : ""
          }
        </div>

        <div class="offer-pills">
          <span class="pill-tag pill-salary">${escapeHtml(item.salarySummary)}</span>
          <span class="pill-tag ${isDirect ? "pill-direct" : ""}">${isDirect ? "Email directo" : "Portal oficial"}</span>
          ${item.workplaceMode ? `<span class="pill-tag">${escapeHtml(WORKPLACE_LABELS[item.workplaceMode] ?? item.workplaceMode)}</span>` : ""}
          ${tracked ? `<span class="pill-tag status-badge-${escapeHtml(tracked.status)}">${escapeHtml(TRACKER_STATUS_LABEL[tracked.status] ?? tracked.status)}</span>` : ""}
        </div>

        ${
          item.reasons?.length
            ? `<ul class="reasons-list">${item.reasons.slice(0, 3).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>`
            : item.snippet
              ? `<p class="offer-snippet">${escapeHtml(item.snippet)}</p>`
              : ""
        }

        ${
          item.missingRequirements?.length
            ? `<div class="offer-pills"><span class="pill-tag pill-warn">Pendiente: ${escapeHtml(item.missingRequirements.join(", "))}</span></div>`
            : ""
        }

        <div class="offer-foot">
          <span class="offer-sector-label">${escapeHtml(formatSector(item.sector))}</span>
          <div class="offer-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-track-save="${idx}">
              ${tracked ? "En tablero" : "Guardar"}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-track-applied="${idx}">
              Solicitada
            </button>
            ${
              isDirect
                ? `<button type="button" class="btn btn-primary btn-sm" data-email-idx="${idx}">Correo con CV</button>`
                : item.applyUrl
                  ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(item.applyUrl)}" target="_blank" rel="noopener noreferrer">Ver oferta ↗</a>`
                  : ""
            }
          </div>
        </div>
      </article>`;
    })
    .join("");

  listEl.querySelectorAll("[data-track-save]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.lastRenderedOffers[Number(btn.dataset.trackSave)];
      if (item) void trackOffer(item, "guardada");
    });
  });

  listEl.querySelectorAll("[data-track-applied]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.lastRenderedOffers[Number(btn.dataset.trackApplied)];
      if (item) void trackOffer(item, "solicitada");
    });
  });

  listEl.querySelectorAll("[data-email-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.lastRenderedOffers[Number(btn.dataset.emailIdx)];
      if (!item) return;
      if (!hasValidProfile()) {
        showTab("perfil");
        showToast("Completa tu nombre y correo en Mi Perfil para generar tu carta con CV.");
        return;
      }
      void openEmailModal(item);
    });
  });
}

async function runMatch() {
  const listEl = $("offers-list");
  listEl.innerHTML = `<div class="empty-state"><h3>Buscando ofertas…</h3><p>Consultando el índice laboral actualizado de España.</p></div>`;

  const useProfile = hasValidProfile() && $("filter-use-profile").checked;
  updateProfileChrome();

  const query = $("filter-query").value.trim();
  const locationQuery = $("filter-location").value.trim();
  const radiusKm = Number($("filter-radius").value) || 40;
  const directOnly = $("filter-direct-only").checked;

  if (!useProfile) {
    const params = new URLSearchParams({ limit: "48" });
    if (query) params.set("query", query);
    if (state.quickSector) params.set("sector", state.quickSector);
    if (locationQuery) {
      params.set("municipality", locationQuery);
      params.set("radiusKm", String(radiusKm));
    }
    if (directOnly) params.set("channel", "email_directo");

    const res = await fetch(`/api/offers?${params.toString()}`);
    const data = await res.json();
    const results = data.results ?? [];

    $("matches-count").textContent = String(data.totalMatches ?? results.length);
    $("discarded-box").classList.add("hidden");

    const totalAll = data.totalIndexedOffers ?? state.health?.totalOffers ?? results.length;
    const locNote = locationQuery ? ` en radio de ${radiusKm} km desde ${locationQuery}` : " en toda España";
    const secNote = state.quickSector ? ` · ${formatSector(state.quickSector)}` : "";
    $("match-summary").textContent =
      `Mostrando ${results.length} de ${data.totalMatches ?? results.length} ofertas encontradas${locNote}${secNote} (${totalAll} indexadas).`;

    if (results.length === 0) {
      state.lastRenderedOffers = [];
      listEl.innerHTML = `
        <div class="empty-state">
          <h3>Sin resultados con estos filtros</h3>
          <p>Prueba a ampliar el radio en kilómetros, cambiar el sector o limpiar la búsqueda.</p>
        </div>`;
      return;
    }

    state.lastRenderedOffers = results.map((o) => {
      const distLabel = typeof o.location?.distanceKm === "number" ? ` · a ${o.location.distanceKm} km` : "";
      return {
        offerId: o.id,
        fingerprint: o.fingerprint || o.id,
        title: o.title,
        company: o.company,
        sector: o.sector,
        locationText: `${o.location?.municipality ?? ""}${o.location?.province ? `, ${o.location.province}` : ""}${distLabel}`,
        salarySummary: o.salary?.label ?? "Según convenio",
        canAutoEmail: o.applicationChannel === "email_directo",
        applyEmail: o.applyEmail ?? null,
        applyUrl: o.applyUrl ?? null,
        workplaceMode: o.workplaceMode ?? null,
        snippet: o.descriptionSnippet ?? null
      };
    });
    renderOffersFromCache();
    return;
  }

  const effectiveProfile = {
    ...state.profile,
    location: {
      municipalityOrPostalCode: locationQuery || state.profile.location.municipalityOrPostalCode,
      maxRadiusKm: locationQuery ? radiusKm : state.profile.location.maxRadiusKm
    }
  };

  const res = await fetch("/api/match", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      profile: effectiveProfile,
      minScore: Number($("filter-min-score").value),
      onlyDirectEmail: directOnly,
      includeDiscarded: true,
      limit: 50
    })
  });
  const data = await res.json();
  if (!res.ok) {
    listEl.innerHTML = `<div class="empty-state"><h3>Error al evaluar tu perfil</h3><p>${escapeHtml(data.error)}</p></div>`;
    return;
  }

  const queryLower = query.toLowerCase();
  const filtered = (data.matches ?? []).filter((m) => {
    if (state.quickSector && m.sector !== state.quickSector) return false;
    if (queryLower && !`${m.title} ${m.company} ${m.location} ${m.sector}`.toLowerCase().includes(queryLower)) {
      return false;
    }
    return true;
  });

  state.lastMatches = filtered;
  $("matches-count").textContent = String(filtered.length);
  $("match-summary").textContent =
    `${filtered.length} ofertas compatibles para ${effectiveProfile.fullName} (radio ${effectiveProfile.location.maxRadiusKm} km desde ${effectiveProfile.location.municipalityOrPostalCode}).`;

  if (filtered.length === 0) {
    state.lastRenderedOffers = [];
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>Sin ofertas compatibles con este filtro</h3>
        <p>Prueba a ampliar el radio en kilómetros, bajar el encaje mínimo o desactivar «Ordenar por mi perfil» para explorar las ${state.health?.totalOffers ?? ""} vacantes.</p>
      </div>`;
  } else {
    state.lastRenderedOffers = filtered.map((m) => ({
      offerId: m.offerId,
      fingerprint: m.fingerprint || m.offerId,
      title: m.title,
      company: m.company,
      sector: m.sector,
      score: m.score,
      locationText: `${m.location}${m.distanceKm !== null ? ` · a ${m.distanceKm} km` : ""}`,
      salarySummary: m.salaryContext.summary,
      canAutoEmail: m.canAutoEmail,
      applyEmail: m.applyEmail ?? null,
      applyUrl: m.applyUrl ?? null,
      workplaceMode: m.workplaceMode ?? null,
      reasons: m.reasons ?? [],
      missingRequirements: m.missingRequirements ?? []
    }));
    renderOffersFromCache();
  }

  const discarded = data.discarded ?? [];
  $("discarded-count").textContent = String(discarded.length);
  $("discarded-box").classList.toggle("hidden", discarded.length === 0);
  $("discarded-list").innerHTML = discarded
    .slice(0, 25)
    .map((d) => `<li><strong>${escapeHtml(d.title)}</strong> (${escapeHtml(d.company)}) — ${escapeHtml(d.reason)}</li>`)
    .join("");
}

// =========================================================================
// MODAL DE CORREO, CONVENIOS BOE E IA
// =========================================================================
async function openEmailModal(offer) {
  state.currentModalOffer = offer;
  $("modal-title").textContent = offer.title;
  $("modal-subtitle").textContent = `${offer.company} · ${offer.locationText}`;
  $("modal-result").textContent = "";
  $("modal-warnings").classList.add("hidden");

  const res = await fetch("/api/draft-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile: state.profile, offerId: offer.offerId })
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error ?? "No se pudo preparar el borrador.");
    return;
  }

  $("modal-to").textContent = data.recipientEmail ?? "Sin correo";
  $("modal-attachment").textContent = data.attachmentName
    ? `${data.attachmentName} (verificado)`
    : "Sin CV cargado — súbelo en Mi Perfil";
  $("modal-subject").value = data.drafted.subject;
  $("modal-body").value = data.drafted.bodyText;

  const updateComposeLinks = () => {
    const to = encodeURIComponent(data.recipientEmail ?? "");
    const su = encodeURIComponent($("modal-subject").value);
    const body = encodeURIComponent($("modal-body").value);
    $("btn-open-gmail").href = `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${su}&body=${body}`;
    $("btn-open-mailto").href = `mailto:${to}?subject=${su}&body=${body}`;
  };
  updateComposeLinks();
  $("modal-subject").oninput = updateComposeLinks;
  $("modal-body").oninput = updateComposeLinks;

  const warnings = [];
  if (data.drafted.usedOfferSubjectInstruction) {
    warnings.push("Se ha respetado literalmente el asunto exigido por la empresa en la oferta.");
  }
  if (!data.hasValidCv) {
    warnings.push("Recuerda subir tu archivo PDF/DOCX en Mi Perfil y CV para adjuntarlo al enviar.");
  }
  if (warnings.length > 0) {
    $("modal-warnings").textContent = warnings.join(" ");
    $("modal-warnings").classList.remove("hidden");
  }

  $("btn-send-smtp").classList.toggle("hidden", !data.smtpConfigured || state.health?.mode === "cloud");
  $("email-modal").classList.remove("hidden");
}

function closeEmailModal() {
  $("email-modal").classList.add("hidden");
}

function recordLocalHistory(entry) {
  const prev = JSON.parse(localStorage.getItem(STORAGE_HISTORY_KEY) || "[]");
  prev.unshift({ ...entry, timestamp: new Date().toISOString() });
  localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(prev.slice(0, 40)));
}

async function sendModalEmail(dryRun) {
  if (!state.currentModalOffer) return;
  const resEl = $("modal-result");
  resEl.className = "feedback";
  resEl.textContent = dryRun ? "Validando reglas pre-envío…" : "Enviando candidatura con CV…";

  const res = await fetch("/api/send-application", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      profile: state.profile,
      offerId: state.currentModalOffer.offerId,
      dryRun,
      confirmed: !dryRun,
      subjectOverride: $("modal-subject").value,
      bodyOverride: $("modal-body").value
    })
  });
  const data = await res.json();
  const isOk = data.sent || data.status === "dry_run_ok" || data.status === "queued";
  resEl.className = `feedback ${isOk ? "ok" : "error"}`;
  resEl.textContent = data.message ?? data.error ?? "Operación completada.";

  if (isOk) {
    recordLocalHistory({
      offerTitle: state.currentModalOffer.title,
      company: state.currentModalOffer.company,
      recipientEmail: state.currentModalOffer.applyEmail,
      status: data.status
    });
    await trackOffer(state.currentModalOffer, data.sent ? "solicitada" : "guardada");
  }
}

async function loadConventions() {
  const query = $("boe-query").value.trim();
  const res = await fetch(`/api/conventions${query ? `?query=${encodeURIComponent(query)}` : ""}`);
  const data = await res.json();
  const el = $("conventions-list");
  if (!data.agreements?.length) {
    el.innerHTML = `<div class="empty-state"><h3>Sin convenios coincidentes</h3><p>Prueba con otra profesión (p. ej. enfermero, electricista, cajero, programador).</p></div>`;
    return;
  }

  el.innerHTML = data.agreements
    .map(
      (ag) => `
    <article class="boe-card">
      <div class="boe-head">
        <div>
          <h3 class="offer-title">${escapeHtml(ag.name)}</h3>
          <div class="offer-meta">
            <span>${escapeHtml(formatSector(ag.sector))}</span>
            <span>· ${ag.paymentsPerYear} pagas · ${ag.annualHours ?? "—"} h/año</span>
          </div>
        </div>
        ${
          ag.boeUrl
            ? `<a class="boe-ref" href="${escapeHtml(ag.boeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ag.boeReference)} ↗</a>`
            : `<span class="boe-ref">${escapeHtml(ag.boeReference)}</span>`
        }
      </div>
      <table class="boe-table">
        <thead>
          <tr>
            <th>Categoría profesional</th>
            <th class="num">Bruto / año</th>
            <th class="num">Bruto / mes</th>
          </tr>
        </thead>
        <tbody>
          ${ag.categories
            .map(
              (c) => `
            <tr>
              <td>${escapeHtml(c.name)}</td>
              <td class="num"><strong>${c.annualGrossMinEur.toLocaleString("es-ES")} €</strong></td>
              <td class="num">${c.monthlyGrossMinEur.toLocaleString("es-ES")} €</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </article>`
    )
    .join("");
}

function refreshAiPrompt() {
  const origin = window.location.origin;
  $("mcp-http-url").textContent = `${origin}/api/mcp`;
  $("mcp-stdio-config").textContent = JSON.stringify(
    {
      mcpServers: {
        "empleo-espana": {
          command: "node",
          args: ["dist/mcp/transports/stdio.js"],
          cwd: "/ruta/a/mi-mcp-empleo"
        }
      }
    },
    null,
    2
  );

  const profile = state.profile;
  const top = state.lastMatches.slice(0, 6);
  const lines = [
    "Actúa como mi orientador laboral experto en el mercado de empleo de España.",
    ""
  ];
  if (profile) {
    lines.push(
      `MI PERFIL: ${profile.fullName} | Ubicación: ${profile.location.municipalityOrPostalCode} (radio ${profile.location.maxRadiusKm} km)`,
      `Estudios: ${profile.education.join(", ") || "No indicados"}`,
      `Sectores: ${profile.targetSectors.map(formatSector).join(", ") || "Abierto a todos"}`,
      `Requisitos / Carnets: ${profile.requirements.join(", ") || "Ninguno indicado"}`,
      `Resumen: ${profile.experienceSummary || "Sin resumen"}`,
      ""
    );
  }
  if (top.length > 0) {
    lines.push("MIS MEJORES OFERTAS DETECTADAS HOY:");
    for (const m of top) {
      lines.push(
        `- [${m.score}/100] ${m.title} en ${m.company} (${m.location}) | ${m.salaryContext.summary} | Canal: ${m.channel}${m.applyEmail ? ` (${m.applyEmail})` : ""}`
      );
    }
    lines.push("");
  }
  lines.push(
    "TAREA: 1) Prioriza las 3 mejores ofertas para postular hoy explicando por qué. 2) Redacta una carta breve y natural para cada una usando solo mis datos reales. 3) Prepárame 5 preguntas frecuentes de entrevista."
  );
  $("ai-prompt-box").value = lines.join("\n");
}

function renderHistory() {
  const items = JSON.parse(localStorage.getItem(STORAGE_HISTORY_KEY) || "[]");
  if (items.length === 0) {
    $("history-summary").textContent = "Aún no has preparado ni simulado correos en este navegador.";
    $("history-list").innerHTML = "";
    return;
  }
  $("history-summary").textContent = `${items.length} registros recientes:`;
  $("history-list").innerHTML = items
    .slice(0, 15)
    .map(
      (i) =>
        `<li><strong class="mono-val">[${escapeHtml(i.status)}]</strong> ${escapeHtml(i.offerTitle)} (${escapeHtml(i.company)}) → ${escapeHtml(i.recipientEmail ?? "portal")}</li>`
    )
    .join("");
}

function loadDemoProfile() {
  const demo = {
    id: state.user?.id || "default",
    active: true,
    fullName: "Laura Sánchez Gómez",
    replyToEmail: "laura.sanchez@ejemplo.es",
    phone: "+34 622 333 444",
    location: { municipalityOrPostalCode: "Madrid", maxRadiusKm: 40 },
    education: ["Grado en ADE", "Máster en Dirección Comercial"],
    experienceSummary:
      "Gestioné durante 4 años equipos de 8 personas en retail y control administrativo, aumentando las ventas un 18% en Madrid.",
    experienceYears: 4,
    requirements: ["carnet_b", "tpv_caja"],
    languages: [{ language: "inglés", level: "B2" }],
    targetSectors: ["comercio_retail", "administracion_finanzas", "juridico_legal"],
    targetRoles: ["Dependiente", "Controller", "Store Manager"],
    workSchedules: [],
    contractTypes: [],
    workplaceModes: [],
    minAnnualGrossEur: 21000,
    exclusions: { blockedCompanies: [], blockedDomains: [], noOwnVehicle: false, excludedTags: [] },
    sendingPolicy: { mode: "dry_run", paused: false, maxPerDay: 10, maxPerHour: 5, cooldownDaysPerRecipient: 30 },
    updatedAt: new Date().toISOString()
  };
  state.profile = demo;
  localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(demo));
  fillFormFromProfile(demo);
  $("filter-use-profile").checked = true;
  showToast("Perfil de ejemplo cargado. Calculando encaje y CV Coach…");
  void Promise.all([runMatch(), runCvCoach()]);
}

let searchTimer = null;
function scheduleSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void runMatch(), 240);
}

async function init() {
  renderChips("sectors-chips", SECTOR_OPTIONS, state.selectedSectors);
  renderChips("reqs-chips", REQUIREMENT_OPTIONS, state.selectedReqs);
  renderQuickSectors();

  document.querySelectorAll(".nav-link").forEach((tab) => {
    tab.addEventListener("click", () => showTab(tab.dataset.tab));
  });

  $("brand-home").addEventListener("click", (e) => {
    e.preventDefault();
    showTab("ofertas");
  });

  $("btn-banner-profile").addEventListener("click", () => showTab("perfil"));
  $("btn-banner-auth").addEventListener("click", openAuthModal);
  $("btn-profile-login-cta").addEventListener("click", openAuthModal);
  $("btn-banner-demo").addEventListener("click", loadDemoProfile);
  $("btn-demo-profile").addEventListener("click", loadDemoProfile);
  $("btn-tracker-explore").addEventListener("click", () => showTab("ofertas"));

  $("btn-clear-profile").addEventListener("click", async () => {
    if (state.user) {
      await fetch("/api/me/profile", { method: "DELETE" });
    }
    state.profile = null;
    state.cv = null;
    state.cvText = "";
    state.selectedSectors.clear();
    state.selectedReqs.clear();
    localStorage.removeItem(STORAGE_PROFILE_KEY);
    localStorage.removeItem(STORAGE_CV_TEXT_KEY);
    $("profile-form").reset();
    $("cv-paste-text").value = "";
    $("radius-label").textContent = "40 km";
    renderChips("sectors-chips", SECTOR_OPTIONS, state.selectedSectors);
    renderChips("reqs-chips", REQUIREMENT_OPTIONS, state.selectedReqs);
    renderCvStatus();
    updateProfileChrome();
    showToast("Perfil limpiado.");
    await Promise.all([runMatch(), runCvCoach()]);
  });

  // Auth modal events
  $("auth-modal-close").addEventListener("click", closeAuthModal);
  $("auth-modal").addEventListener("click", (e) => {
    if (e.target === $("auth-modal")) closeAuthModal();
  });
  document.querySelectorAll(".auth-tab").forEach((btn) => {
    btn.addEventListener("click", () => setAuthMode(btn.dataset.authMode));
  });
  $("btn-google-signin").addEventListener("click", () => void handleGoogleSignIn());
  $("auth-email-form").addEventListener("submit", (e) => void handleEmailAuthSubmit(e));

  $("p-radius").addEventListener("input", () => {
    $("radius-label").textContent = `${$("p-radius").value} km`;
  });

  // Dropzone CV
  const dz = $("cv-dropzone");
  const fileInput = $("cv-file-input");
  dz.addEventListener("click", () => fileInput.click());
  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    void handleCvFile(e.dataTransfer?.files?.[0]);
  });
  fileInput.addEventListener("change", () => void handleCvFile(fileInput.files?.[0]));

  // Auto-rellenar desde texto del CV
  $("btn-parse-cv").addEventListener("click", async () => {
    const text = $("cv-paste-text").value.trim();
    if (text.length < 10) {
      $("profile-feedback").className = "feedback error";
      $("profile-feedback").textContent = "Pega al menos un párrafo de tu CV para analizarlo.";
      return;
    }
    state.cvText = text;
    localStorage.setItem(STORAGE_CV_TEXT_KEY, text);
    const res = await fetch("/api/parse-cv-text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text })
    });
    const data = await res.json();
    if (!res.ok) return;
    const s = data.suggestions;
    if (s.replyToEmail && !$("p-email").value) $("p-email").value = s.replyToEmail;
    if (s.phone && !$("p-phone").value) $("p-phone").value = s.phone;
    if (s.municipalityOrPostalCode) $("p-location").value = s.municipalityOrPostalCode;
    if (s.education.length) $("p-education").value = s.education.join(", ");
    if (s.experienceSummary) $("p-summary").value = s.experienceSummary;
    for (const sec of s.targetSectors) state.selectedSectors.add(sec);
    for (const req of s.requirements) state.selectedReqs.add(req);
    renderChips("sectors-chips", SECTOR_OPTIONS, state.selectedSectors);
    renderChips("reqs-chips", REQUIREMENT_OPTIONS, state.selectedReqs);
    $("profile-feedback").className = "feedback ok";
    $("profile-feedback").textContent = "Datos detectados. Revisa tu nombre y pulsa Guardar perfil.";
    showToast("Datos extraídos y CV Coach actualizado.");
    void runCvCoach();
  });

  // Guardar perfil (SQL si autenticado, localStorage/local file si invitado)
  $("profile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const profile = collectProfileFromForm();
    const cvText = $("cv-paste-text").value.trim();
    state.cvText = cvText;
    localStorage.setItem(STORAGE_CV_TEXT_KEY, cvText);

    const endpoint = state.user ? "/api/me/profile" : "/api/profile";
    const method = state.user ? "PUT" : "POST";
    const payload = state.user ? { profile, cvText } : profile;

    const res = await fetch(endpoint, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      $("profile-feedback").className = "feedback error";
      $("profile-feedback").textContent = data.error ?? "Revisa los campos obligatorios.";
      return;
    }
    state.profile = data.profile;
    localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(data.profile));
    $("filter-use-profile").checked = true;
    updateProfileChrome();
    $("profile-feedback").className = "feedback ok";
    $("profile-feedback").textContent = state.user
      ? "Perfil guardado en PostgreSQL (tu cuenta)."
      : "Perfil guardado en este navegador.";
    showToast(
      state.user
        ? "Perfil sincronizado en tu cuenta SQL."
        : "Perfil guardado. Inicia sesión cuando quieras sincronizarlo en la nube."
    );
    await runCvCoach();
    showTab("ofertas");
    await runMatch();
  });

  // CV Coach buttons
  $("btn-run-coach").addEventListener("click", async () => {
    await runCvCoach();
    $("cv-coach-section").scrollIntoView({ behavior: "smooth" });
    showToast("Diagnóstico de CV actualizado frente a las ofertas de hoy.");
  });
  $("btn-refresh-coach").addEventListener("click", () => void runCvCoach());
  $("btn-copy-coach-prompt").addEventListener("click", () => {
    if (!state.lastCoachReport?.aiRewritePrompt) {
      showToast("Analiza primero tu CV para generar el diagnóstico.");
      return;
    }
    void copyText(
      state.lastCoachReport.aiRewritePrompt,
      "Diagnóstico de CV copiado. Pégalo en ChatGPT, Claude o Gemini."
    );
  });

  // Filtros de ofertas y alertas
  $("btn-run-match").addEventListener("click", () => void runMatch());
  $("btn-save-search").addEventListener("click", () => void handleSaveCurrentSearch());
  $("filter-min-score").addEventListener("change", () => void runMatch());
  $("filter-direct-only").addEventListener("change", () => void runMatch());
  $("filter-use-profile").addEventListener("change", () => void runMatch());
  $("filter-radius").addEventListener("change", () => void runMatch());
  $("filter-query").addEventListener("input", scheduleSearch);
  $("filter-location").addEventListener("input", scheduleSearch);

  // Convenios BOE
  $("btn-search-boe").addEventListener("click", () => void loadConventions());
  $("boe-query").addEventListener("keydown", (e) => {
    if (e.key === "Enter") void loadConventions();
  });

  // Modal de correo
  $("modal-close").addEventListener("click", closeEmailModal);
  $("email-modal").addEventListener("click", (e) => {
    if (e.target === $("email-modal")) closeEmailModal();
  });
  $("btn-copy-email").addEventListener("click", () => {
    const text = `Asunto: ${$("modal-subject").value}\n\n${$("modal-body").value}`;
    void copyText(text, "Asunto y carta copiados al portapapeles.");
  });
  $("btn-send-dry").addEventListener("click", () => void sendModalEmail(true));
  $("btn-send-smtp").addEventListener("click", () => void sendModalEmail(false));
  $("btn-open-gmail").addEventListener("click", () => {
    if (state.currentModalOffer) void trackOffer(state.currentModalOffer, "solicitada");
  });

  // IA / MCP copy buttons
  $("btn-copy-prompt").addEventListener("click", () => {
    void copyText($("ai-prompt-box").value, "Prompt copiado. Pégalo en ChatGPT, Claude o Gemini.");
  });
  $("btn-refresh-prompt").addEventListener("click", () => {
    refreshAiPrompt();
    showToast("Contexto actualizado con tus ofertas actuales.");
  });
  $("btn-copy-mcp-url").addEventListener("click", () => {
    void copyText($("mcp-http-url").textContent, "URL del servidor MCP copiada.");
  });
  $("btn-copy-mcp-json").addEventListener("click", () => {
    void copyText($("mcp-stdio-config").textContent, "Configuración MCP copiada.");
  });

  // Atajos de teclado
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeEmailModal();
      closeAuthModal();
    }
    if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName ?? "")) {
      e.preventDefault();
      showTab("ofertas");
      $("filter-query").focus();
    }
  });

  // Cargar salud del servidor y estado de cuenta
  const healthRes = await fetch("/api/health");
  state.health = await healthRes.json();
  state.auth = {
    dbEnabled: Boolean(state.health.dbEnabled),
    authEnabled: Boolean(state.health.authEnabled),
    googleEnabled: Boolean(state.health.googleEnabled)
  };
  const modeLabel = state.health.dbEnabled
    ? "SQL activo"
    : state.health.mode === "cloud"
      ? "Web pública"
      : "Modo local";
  $("server-status").innerHTML = `
    <span class="live-chip">
      <span class="pulse-dot" aria-hidden="true"></span>
      ${state.health.totalOffers.toLocaleString("es-ES")} ofertas · ${state.health.totalConventions} BOE · ${modeLabel}
    </span>
  `;

  await Promise.all([loadAccountState(), loadConventions()]);
  refreshAiPrompt();
}

void init();
