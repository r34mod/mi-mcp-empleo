const STORAGE_PROFILE_KEY = "mi_mcp_empleo_profile_v1";
const STORAGE_HISTORY_KEY = "mi_mcp_empleo_history_v1";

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
  profile: null,
  selectedSectors: new Set(),
  selectedReqs: new Set(),
  quickSector: "",
  cv: null,
  lastMatches: [],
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

function getInitials(company) {
  const words = String(company ?? "EM")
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
  }, 3000);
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

function updateProfileChrome() {
  const ready = hasValidProfile();
  $("profile-ready-dot")?.classList.toggle("hidden", !ready);
  $("use-profile-toggle-wrap")?.classList.toggle("hidden", !ready);

  const usingProfile = ready && $("filter-use-profile")?.checked;
  $("score-filter-wrap")?.classList.toggle("hidden", !usingProfile);

  const statusEl = $("profile-banner-status");
  const textEl = $("profile-banner-text");
  const btnEl = $("btn-banner-profile");

  if (ready) {
    statusEl.textContent = "Perfil activo";
    statusEl.classList.add("ready");
    const loc = state.profile.location?.municipalityOrPostalCode ?? "España";
    const rad = state.profile.location?.maxRadiusKm ?? 40;
    const cvPart = state.profile.cv ? ` · CV ${state.profile.cv.attachmentName} validado` : " · Sin archivo CV aún";
    textEl.textContent = `${state.profile.fullName} · ${loc} (radio ${rad} km)${cvPart}.`;
    btnEl.textContent = "Editar mi perfil y CV";
  } else {
    statusEl.textContent = "Sin perfil";
    statusEl.classList.remove("ready");
    textEl.textContent =
      "Sube tu CV o indica tu ciudad y sector para calcular tu encaje 0–100, distancia exacta y redactar correos listos para enviar.";
    btnEl.textContent = "Configurar mi perfil y CV";
  }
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
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function collectProfileFromForm() {
  const splitCsv = (val) =>
    val
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);

  const minSalaryVal = Number($("p-salary").value);
  return {
    id: "default",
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
    } catch (err) {
      renderCvStatus(err.message);
    }
  };
  reader.readAsDataURL(file);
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
      listEl.innerHTML = `
        <div class="empty-state">
          <h3>Sin resultados con estos filtros</h3>
          <p>Prueba a ampliar el radio en kilómetros, cambiar el sector o limpiar la búsqueda.</p>
        </div>`;
      return;
    }

    listEl.innerHTML = results
      .map((o) => {
        const isDirect = o.applicationChannel === "email_directo";
        const distLabel = typeof o.location?.distanceKm === "number" ? ` · a ${o.location.distanceKm} km` : "";
        return `
      <article class="offer-card">
        <div class="offer-card-head">
          <div class="company-mono" aria-hidden="true">${escapeHtml(getInitials(o.company))}</div>
          <div class="offer-heading">
            <h3 class="offer-title">${escapeHtml(o.title)}</h3>
            <div class="offer-meta">
              <strong>${escapeHtml(o.company)}</strong>
              <span>· ${escapeHtml(o.location?.municipality ?? "")}${o.location?.province ? `, ${escapeHtml(o.location.province)}` : ""}${distLabel}</span>
            </div>
          </div>
        </div>

        <div class="offer-pills">
          <span class="pill-tag pill-salary">${escapeHtml(o.salary?.label ?? "Según convenio")}</span>
          <span class="pill-tag ${isDirect ? "pill-direct" : ""}">${isDirect ? "Email directo" : "Portal oficial"}</span>
          ${o.workplaceMode ? `<span class="pill-tag">${escapeHtml(WORKPLACE_LABELS[o.workplaceMode] ?? o.workplaceMode)}</span>` : ""}
        </div>

        ${o.descriptionSnippet ? `<p class="offer-snippet">${escapeHtml(o.descriptionSnippet)}</p>` : ""}

        <div class="offer-foot">
          <span class="offer-sector-label">${escapeHtml(formatSector(o.sector))}</span>
          <div class="offer-actions">
            ${
              o.applyUrl
                ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(o.applyUrl)}" target="_blank" rel="noopener noreferrer">Ver oferta ↗</a>`
                : ""
            }
            ${
              isDirect
                ? `<button type="button" class="btn btn-primary btn-sm" data-need-profile="1">Preparar correo</button>`
                : ""
            }
          </div>
        </div>
      </article>`;
      })
      .join("");

    listEl.querySelectorAll("[data-need-profile]").forEach((btn) => {
      btn.addEventListener("click", () => {
        showTab("perfil");
        showToast("Completa tu nombre y correo en el perfil para generar tu carta y adjuntar CV.");
      });
    });
    return;
  }

  // Modo personalizado con scoring 0–100 del perfil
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
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>Sin ofertas compatibles con este filtro</h3>
        <p>Prueba a ampliar el radio en kilómetros, bajar el encaje mínimo o desactivar «Ordenar por mi perfil» para explorar las ${state.health?.totalOffers ?? ""} vacantes.</p>
      </div>`;
  } else {
    listEl.innerHTML = filtered
      .map(
        (m, idx) => `
      <article class="offer-card">
        <div class="offer-card-head">
          <div class="company-mono" aria-hidden="true">${escapeHtml(getInitials(m.company))}</div>
          <div class="offer-heading">
            <h3 class="offer-title">${escapeHtml(m.title)}</h3>
            <div class="offer-meta">
              <strong>${escapeHtml(m.company)}</strong>
              <span>· ${escapeHtml(m.location)}${m.distanceKm !== null ? ` · a ${m.distanceKm} km` : ""}</span>
            </div>
          </div>
          <div class="score-ring ${m.score >= 70 ? "high" : ""}" title="Compatibilidad con tu perfil">
            <strong>${m.score}</strong>
            <span>encaje</span>
          </div>
        </div>

        <div class="offer-pills">
          <span class="pill-tag pill-salary">${escapeHtml(m.salaryContext.summary)}</span>
          <span class="pill-tag ${m.canAutoEmail ? "pill-direct" : ""}">${m.canAutoEmail ? "Email directo" : "Portal oficial"}</span>
          <span class="pill-tag">${escapeHtml(WORKPLACE_LABELS[m.workplaceMode] ?? m.workplaceMode)}</span>
        </div>

        <ul class="reasons-list">
          ${m.reasons.slice(0, 3).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}
        </ul>

        ${
          m.missingRequirements.length > 0
            ? `<div class="offer-pills"><span class="pill-tag pill-warn">Pendiente: ${escapeHtml(m.missingRequirements.join(", "))}</span></div>`
            : ""
        }

        <div class="offer-foot">
          <span class="offer-sector-label">${escapeHtml(formatSector(m.sector))}</span>
          <div class="offer-actions">
            ${
              m.canAutoEmail
                ? `<button type="button" class="btn btn-primary btn-sm" data-email-idx="${idx}">Preparar correo con CV</button>`
                : m.applyUrl
                  ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(m.applyUrl)}" target="_blank" rel="noopener noreferrer">Inscribirme en portal ↗</a>`
                  : ""
            }
          </div>
        </div>
      </article>`
      )
      .join("");

    listEl.querySelectorAll("[data-email-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const match = state.lastMatches[Number(btn.dataset.emailIdx)];
        if (match) void openEmailModal(match);
      });
    });
  }

  const discarded = data.discarded ?? [];
  $("discarded-count").textContent = String(discarded.length);
  $("discarded-box").classList.toggle("hidden", discarded.length === 0);
  $("discarded-list").innerHTML = discarded
    .slice(0, 25)
    .map((d) => `<li><strong>${escapeHtml(d.title)}</strong> (${escapeHtml(d.company)}) — ${escapeHtml(d.reason)}</li>`)
    .join("");
}

async function openEmailModal(match) {
  state.currentModalOffer = match;
  $("modal-title").textContent = match.title;
  $("modal-subtitle").textContent = `${match.company} · ${match.location}`;
  $("modal-result").textContent = "";
  $("modal-warnings").classList.add("hidden");

  const res = await fetch("/api/draft-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile: state.profile, offerId: match.offerId })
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
    showToast("Candidatura validada y registrada en tu historial.");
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
  } else {
    lines.push("Todavía no he rellenado mi perfil. Ayúdame a definirlo primero.", "");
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
    $("history-summary").textContent = "Aún no has preparado ni simulado candidaturas en este navegador.";
    $("history-list").innerHTML = "";
    return;
  }
  $("history-summary").textContent = `${items.length} registros recientes guardados en este navegador:`;
  $("history-list").innerHTML = items
    .slice(0, 15)
    .map(
      (i) =>
        `<li><strong class="mono-val">[${escapeHtml(i.status)}]</strong> ${escapeHtml(i.offerTitle)} (${escapeHtml(i.company)}) → ${escapeHtml(i.recipientEmail ?? "portal")}</li>`
    )
    .join("");
}

function loadDemoProfile(switchToOffers = false) {
  const demo = {
    id: "default",
    active: true,
    fullName: "Laura Sánchez Gómez",
    replyToEmail: "laura.sanchez@ejemplo.es",
    phone: "+34 622 333 444",
    location: { municipalityOrPostalCode: "Madrid", maxRadiusKm: 40 },
    education: ["Grado en ADE", "Máster en Dirección Comercial"],
    experienceSummary: "4 años en retail, coordinación de tienda y análisis administrativo en Madrid.",
    experienceYears: 4,
    requirements: ["carnet_b", "tpv_caja"],
    languages: [{ language: "inglés", level: "B2" }],
    targetSectors: ["comercio_retail", "administracion_finanzas", "juridico_legal"],
    targetRoles: ["Dependiente", "Controller", "Store Manager"],
    workSchedules: [],
    contractTypes: [],
    workplaceModes: [],
    minAnnualGrossEur: 20000,
    exclusions: { blockedCompanies: [], blockedDomains: [], noOwnVehicle: false, excludedTags: [] },
    sendingPolicy: { mode: "dry_run", paused: false, maxPerDay: 10, maxPerHour: 5, cooldownDaysPerRecipient: 30 },
    updatedAt: new Date().toISOString()
  };
  state.profile = demo;
  localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(demo));
  fillFormFromProfile(demo);
  $("filter-use-profile").checked = true;
  showToast("Perfil de ejemplo cargado. Calculando encaje sobre las ofertas…");
  if (switchToOffers) showTab("ofertas");
  void runMatch();
}

let searchTimer = null;
function scheduleSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void runMatch(), 240);
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast("No se pudo acceder al portapapeles.");
  }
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
  $("btn-banner-demo").addEventListener("click", () => loadDemoProfile(false));
  $("btn-demo-profile").addEventListener("click", () => loadDemoProfile(false));
  $("btn-clear-profile").addEventListener("click", () => {
    state.profile = null;
    state.cv = null;
    state.selectedSectors.clear();
    state.selectedReqs.clear();
    localStorage.removeItem(STORAGE_PROFILE_KEY);
    $("profile-form").reset();
    $("radius-label").textContent = "40 km";
    renderChips("sectors-chips", SECTOR_OPTIONS, state.selectedSectors);
    renderChips("reqs-chips", REQUIREMENT_OPTIONS, state.selectedReqs);
    renderCvStatus();
    updateProfileChrome();
    showToast("Perfil eliminado del navegador.");
    void runMatch();
  });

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
    showToast("Datos extraídos automáticamente de tu CV.");
  });

  // Guardar perfil
  $("profile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const profile = collectProfileFromForm();
    const res = await fetch("/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile)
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
    $("profile-feedback").textContent = "Perfil guardado correctamente.";
    showToast("Perfil guardado. Calculando tus mejores ofertas…");
    showTab("ofertas");
    await runMatch();
  });

  // Filtros de ofertas
  $("btn-run-match").addEventListener("click", () => void runMatch());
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
    if (e.key === "Escape") closeEmailModal();
    if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName ?? "")) {
      e.preventDefault();
      showTab("ofertas");
      $("filter-query").focus();
    }
  });

  // Cargar salud del servidor
  const healthRes = await fetch("/api/health");
  state.health = await healthRes.json();
  const modeLabel = state.health.mode === "cloud" ? "Web pública" : "Modo local";
  $("server-status").innerHTML = `
    <span class="live-chip">
      <span class="pulse-dot" aria-hidden="true"></span>
      ${state.health.totalOffers.toLocaleString("es-ES")} ofertas · ${state.health.totalConventions} BOE · ${modeLabel}
    </span>
  `;

  // Cargar perfil guardado
  const localStored = localStorage.getItem(STORAGE_PROFILE_KEY);
  if (localStored) {
    try {
      state.profile = JSON.parse(localStored);
      fillFormFromProfile(state.profile);
    } catch {
      // ignorar JSON corrupto
    }
  } else if (state.health.mode === "local") {
    const pRes = await fetch("/api/profile");
    const pData = await pRes.json();
    if (pData.found && pData.profile) {
      state.profile = pData.profile;
      fillFormFromProfile(pData.profile);
    }
  }

  updateProfileChrome();
  await Promise.all([runMatch(), loadConventions()]);
  refreshAiPrompt();
}

void init();
