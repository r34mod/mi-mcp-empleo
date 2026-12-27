const STORAGE_PROFILE_KEY = "mi_mcp_empleo_profile_v1";
const STORAGE_HISTORY_KEY = "mi_mcp_empleo_history_v1";

const SECTOR_OPTIONS = [
  { id: "educacion_formacion", label: "🎓 Educación privada/concertada" },
  { id: "sanidad_cuidados", label: "💊 Farmacias y Sanidad" },
  { id: "tecnologia_digital", label: "💻 Tecnología" },
  { id: "administracion_finanzas", label: "📊 ADE / Administración" },
  { id: "juridico_legal", label: "⚖️ Abogados / Legal" },
  { id: "comercio_retail", label: "🛒 Supermercados y Tiendas de ropa" },
  { id: "hosteleria_turismo", label: "🍽️ Hostelería y Turismo" },
  { id: "logistica_transporte", label: "🚚 Logística y Transporte" },
  { id: "industria_mantenimiento", label: "⚙️ Industria y Mantenimiento" },
  { id: "construccion_oficios", label: "🏗️ Construcción y Oficios" },
  { id: "atencion_cliente", label: "🎧 Atención al Cliente" },
  { id: "limpieza_seguridad", label: "🛡️ Limpieza y Seguridad" },
  { id: "comercial_ventas", label: "🤝 Comercial y Ventas" },
  { id: "agroalimentario", label: "🌾 Agroalimentario" }
];

const REQUIREMENT_OPTIONS = [
  { id: "carnet_b", label: "Carnet B" },
  { id: "vehiculo_propio", label: "Vehículo propio" },
  { id: "colegiacion_sanitaria", label: "Colegiado/a Sanidad/Farmacia" },
  { id: "colegiacion_abogacia", label: "Colegiado/a Abogacía" },
  { id: "master_profesorado", label: "Máster Profesorado" },
  { id: "certificado_delitos_sexuales", label: "Cert. Delitos Sexuales" },
  { id: "tpv_caja", label: "TPV / Caja" },
  { id: "manipulador_alimentos", label: "Manipulador Alimentos" },
  { id: "carnet_carretillero", label: "Carretillero" },
  { id: "carnet_c_ce", label: "Carnet C+E" },
  { id: "tpc_construccion", label: "TPC Construcción" },
  { id: "tip_seguridad", label: "TIP Seguridad" },
  { id: "prl_basico", label: "PRL Básico" },
  { id: "disponibilidad_turnos", label: "Turnos rotativos" }
];

const state = {
  health: null,
  profile: null,
  selectedSectors: new Set(),
  selectedReqs: new Set(),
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

function showTab(tabName) {
  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.tab === tabName);
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
  if (tabName === "ia") {
    refreshAiPrompt();
    renderHistory();
  }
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
      maxRadiusKm: Number($("p-radius").value) || 35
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
  $("p-radius").value = String(profile.location?.maxRadiusKm ?? 35);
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
}

function renderCvStatus(errorMsg) {
  const el = $("cv-status");
  if (errorMsg) {
    el.className = "cv-status error";
    el.textContent = `❌ ${errorMsg}`;
    el.classList.remove("hidden");
    return;
  }
  if (!state.cv) {
    el.classList.add("hidden");
    return;
  }
  const kb = Math.max(1, Math.round(state.cv.sizeBytes / 1024));
  el.className = "cv-status ok";
  el.innerHTML = `✅ <strong>CV validado:</strong> ${escapeHtml(state.cv.attachmentName)} (${kb} KB · SHA-256 <code>${escapeHtml(state.cv.sha256.slice(0, 12))}…</code>)`;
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
        renderCvStatus((data.errors ?? [data.error ?? "CV inválido"]).join(" "));
        return;
      }
      state.cv = data.cv;
      renderCvStatus();
    } catch (err) {
      renderCvStatus(err.message);
    }
  };
  reader.readAsDataURL(file);
}

async function runMatch() {
  const listEl = $("offers-list");
  listEl.innerHTML = `<div class="card">Buscando las mejores ofertas para tu perfil…</div>`;

  const hasProfile = $("p-fullname").value.trim().length >= 2 && $("p-email").value.includes("@");
  if (!hasProfile) {
    const res = await fetch("/api/offers?limit=30");
    const data = await res.json();
    $("matches-count").textContent = String(data.results.length);
    $("match-summary").textContent =
      "Mostrando todas las ofertas activas. Completa tu perfil en la pestaña 1 para ver tu puntuación 0-100 y distancia exacta.";
    listEl.innerHTML = data.results
      .map(
        (o) => `
      <article class="offer-card">
        <div class="offer-top">
          <div>
            <h3 class="offer-title">${escapeHtml(o.title)}</h3>
            <div class="offer-company">${escapeHtml(o.company)} · ${escapeHtml(o.location.municipality)} (${escapeHtml(o.location.province)})</div>
          </div>
          <span class="tag">${escapeHtml(o.sector)}</span>
        </div>
        <div class="tags-row">
          <span class="tag tag-salary">${escapeHtml(o.salary.label)}</span>
          <span class="tag ${o.applicationChannel === "email_directo" ? "tag-direct" : ""}">${o.applicationChannel === "email_directo" ? "📧 Email directo" : "🌐 Portal ATS"}</span>
        </div>
        <div class="offer-actions">
          ${o.applyUrl ? `<a class="btn btn-secondary" href="${escapeHtml(o.applyUrl)}" target="_blank" rel="noopener noreferrer">Ver oferta oficial ↗</a>` : ""}
          <button type="button" class="btn btn-primary" onclick="window.__goProfile()">Completar perfil para postular</button>
        </div>
      </article>`
      )
      .join("");
    return;
  }

  const profile = collectProfileFromForm();
  state.profile = profile;

  const res = await fetch("/api/match", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      profile,
      minScore: Number($("filter-min-score").value),
      onlyDirectEmail: $("filter-direct-only").checked,
      includeDiscarded: true,
      limit: 30
    })
  });
  const data = await res.json();
  if (!res.ok) {
    listEl.innerHTML = `<div class="card feedback error">${escapeHtml(data.error)}</div>`;
    return;
  }

  const queryFilter = $("filter-query").value.trim().toLowerCase();
  const filtered = queryFilter
    ? data.matches.filter((m) =>
        `${m.title} ${m.company} ${m.location} ${m.sector}`.toLowerCase().includes(queryFilter)
      )
    : data.matches;

  state.lastMatches = filtered;
  $("matches-count").textContent = String(filtered.length);
  $("match-summary").textContent =
    `${filtered.length} ofertas compatibles para ${profile.fullName} (radio ${profile.location.maxRadiusKm} km desde ${profile.location.municipalityOrPostalCode}).`;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="card">No hay ofertas que encajen con estos filtros. Prueba a ampliar el radio en km o bajar la puntuación mínima.</div>`;
  } else {
    listEl.innerHTML = filtered
      .map(
        (m, idx) => `
      <article class="offer-card">
        <div class="offer-top">
          <div>
            <h3 class="offer-title">${escapeHtml(m.title)}</h3>
            <div class="offer-company">${escapeHtml(m.company)} · ${escapeHtml(m.location)}${m.distanceKm !== null ? ` · a ${m.distanceKm} km` : ""}</div>
          </div>
          <div class="score-badge ${m.score >= 70 ? "high" : ""}">${m.score}/100</div>
        </div>
        <div class="tags-row">
          <span class="tag tag-salary">${escapeHtml(m.salaryContext.summary)}</span>
          <span class="tag ${m.canAutoEmail ? "tag-direct" : ""}">${m.canAutoEmail ? "📧 Email directo" : "🌐 Portal externo"}</span>
          <span class="tag">${escapeHtml(m.workplaceMode)}</span>
        </div>
        <ul class="reasons-list">
          ${m.reasons.slice(0, 4).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}
        </ul>
        ${
          m.missingRequirements.length > 0
            ? `<div class="tags-row"><span class="tag tag-warn">Te falta: ${escapeHtml(m.missingRequirements.join(", "))}</span></div>`
            : ""
        }
        <div class="offer-actions">
          ${
            m.canAutoEmail
              ? `<button type="button" class="btn btn-primary" data-email-idx="${idx}">✉️ Preparar correo con CV</button>`
              : m.applyUrl
                ? `<a class="btn btn-secondary" href="${escapeHtml(m.applyUrl)}" target="_blank" rel="noopener noreferrer">Abrir oferta oficial ↗</a>`
                : ""
          }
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
  $("discarded-list").innerHTML = discarded
    .slice(0, 20)
    .map((d) => `<li><strong>${escapeHtml(d.title)}</strong> (${escapeHtml(d.company)}): ${escapeHtml(d.reason)}</li>`)
    .join("");
}

async function openEmailModal(match) {
  state.currentModalOffer = match;
  $("modal-title").textContent = `Candidatura: ${match.title}`;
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
    alert(data.error ?? "No se pudo preparar el borrador.");
    return;
  }

  $("modal-to").textContent = data.recipientEmail ?? "Sin correo";
  $("modal-attachment").textContent = data.attachmentName
    ? `${data.attachmentName} (verificado)`
    : "⚠️ Aún no has subido tu CV en la pestaña 1";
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
    warnings.push("Se ha respetado literalmente el asunto exigido por la oferta.");
  }
  if (!data.hasValidCv) {
    warnings.push("Recuerda subir tu CV (.pdf o .docx) en 'Mi Perfil y CV' antes de enviarlo.");
  }
  if (warnings.length > 0) {
    $("modal-warnings").textContent = warnings.join(" ");
    $("modal-warnings").classList.remove("hidden");
  }

  $("btn-send-smtp").classList.toggle("hidden", !data.smtpConfigured || state.health?.mode === "cloud");
  $("email-modal").classList.remove("hidden");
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
  resEl.textContent = dryRun ? "Validando pre-envío…" : "Enviando correo con CV adjunto…";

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
  }
}

async function loadConventions() {
  const query = $("boe-query").value.trim();
  const res = await fetch(`/api/conventions${query ? `?query=${encodeURIComponent(query)}` : ""}`);
  const data = await res.json();
  const el = $("conventions-list");
  if (!data.agreements?.length) {
    el.innerHTML = `<div class="card">No se encontraron convenios para esa búsqueda.</div>`;
    return;
  }
  el.innerHTML = data.agreements
    .map(
      (ag) => `
    <article class="card">
      <h3 class="offer-title">${escapeHtml(ag.name)}</h3>
      <div class="tags-row" style="margin: 0.45rem 0;">
        <span class="tag">${escapeHtml(ag.sector)}</span>
        <span class="tag">${escapeHtml(ag.boeReference)}</span>
        <span class="tag">${ag.paymentsPerYear} pagas · ${ag.annualHours ?? "—"} h/año</span>
        ${ag.boeUrl ? `<a class="tag tag-salary" href="${escapeHtml(ag.boeUrl)}" target="_blank" rel="noopener noreferrer">Ver en BOE.es ↗</a>` : ""}
      </div>
      <table class="boe-table">
        <thead><tr><th>Categoría</th><th>Bruto/año</th><th>Bruto/mes</th></tr></thead>
        <tbody>
          ${ag.categories
            .map(
              (c) => `<tr><td>${escapeHtml(c.name)}</td><td><strong>${c.annualGrossMinEur.toLocaleString("es-ES")} €</strong></td><td>${c.monthlyGrossMinEur.toLocaleString("es-ES")} €</td></tr>`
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
  const top = state.lastMatches.slice(0, 5);
  const lines = [
    "Actúa como mi orientador laboral experto en el mercado de empleo de España.",
    ""
  ];
  if (profile) {
    lines.push(
      `MI PERFIL: ${profile.fullName} | Ubicación: ${profile.location.municipalityOrPostalCode} (radio ${profile.location.maxRadiusKm} km)`,
      `Estudios: ${profile.education.join(", ") || "No indicados"}`,
      `Sectores: ${profile.targetSectors.join(", ") || "Abierto a todos"}`,
      `Requisitos/Carnets: ${profile.requirements.join(", ") || "Ninguno indicado"}`,
      `Resumen: ${profile.experienceSummary || "Sin resumen"}`,
      ""
    );
  } else {
    lines.push("Aún no he completado mi perfil. Ayúdame a definirlo primero.", "");
  }
  if (top.length > 0) {
    lines.push("MIS MEJORES OFERTAS DETECTADAS:");
    for (const m of top) {
      lines.push(
        `- [${m.score}/100] ${m.title} en ${m.company} (${m.location}) | ${m.salaryContext.summary} | Canal: ${m.channel}${m.applyEmail ? ` (${m.applyEmail})` : ""}`
      );
    }
    lines.push("");
  }
  lines.push(
    "TAREA: 1) Dime a qué 3 ofertas debería priorizar postular hoy y por qué. 2) Adapta una carta de presentación breve y natural para cada una usando solo mis datos reales. 3) Prepárame 5 preguntas frecuentes de entrevista para estos puestos."
  );
  $("ai-prompt-box").value = lines.join("\n");
}

function renderHistory() {
  const items = JSON.parse(localStorage.getItem(STORAGE_HISTORY_KEY) || "[]");
  if (items.length === 0) {
    $("history-summary").textContent = "Aún no has enviado ni simulado candidaturas desde el navegador.";
    $("history-list").innerHTML = "";
    return;
  }
  $("history-summary").textContent = `${items.length} registros recientes en tu navegador:`;
  $("history-list").innerHTML = items
    .slice(0, 15)
    .map(
      (i) =>
        `<li><strong>[${escapeHtml(i.status)}]</strong> ${escapeHtml(i.offerTitle)} (${escapeHtml(i.company)}) → ${escapeHtml(i.recipientEmail ?? "portal")}</li>`
    )
    .join("");
}

window.__goProfile = () => showTab("perfil");

async function init() {
  renderChips("sectors-chips", SECTOR_OPTIONS, state.selectedSectors);
  renderChips("reqs-chips", REQUIREMENT_OPTIONS, state.selectedReqs);

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => showTab(tab.dataset.tab));
  });

  $("p-radius").addEventListener("input", () => {
    $("radius-label").textContent = `${$("p-radius").value} km`;
  });

  // Dropzone CV
  const dz = $("cv-dropzone");
  const fileInput = $("cv-file-input");
  dz.addEventListener("click", () => fileInput.click());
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
    $("profile-feedback").textContent =
      "✨ Datos detectados automáticamente. Revisa tu nombre y pulsa Guardar.";
  });

  // Ejemplo rápido
  $("btn-demo-profile").addEventListener("click", () => {
    fillFormFromProfile({
      id: "default",
      active: true,
      fullName: "Elena Torres Vega",
      replyToEmail: "elena.torres@ejemplo.es",
      phone: "+34 622 333 444",
      location: { municipalityOrPostalCode: "Córdoba", maxRadiusKm: 40 },
      education: ["FP Grado Medio Instalaciones Eléctricas"],
      experienceSummary: "5 años en instalaciones eléctricas, reformas y climatización.",
      requirements: ["carnet_b", "tpc_construccion", "prl_basico"],
      targetSectors: ["construccion_oficios", "comercio_retail", "sanidad_cuidados"],
      targetRoles: ["Electricista", "Dependiente"],
      minAnnualGrossEur: 18000,
      exclusions: { noOwnVehicle: false }
    });
  });

  // Guardar perfil y buscar ofertas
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
    $("profile-feedback").className = "feedback ok";
    $("profile-feedback").textContent = "✅ Perfil guardado correctamente.";
    showTab("ofertas");
    await runMatch();
  });

  $("btn-run-match").addEventListener("click", () => void runMatch());
  $("filter-min-score").addEventListener("change", () => void runMatch());
  $("filter-direct-only").addEventListener("change", () => void runMatch());
  $("filter-query").addEventListener("input", () => void runMatch());
  $("btn-search-boe").addEventListener("click", () => void loadConventions());

  $("modal-close").addEventListener("click", () => $("email-modal").classList.add("hidden"));
  $("btn-copy-email").addEventListener("click", async () => {
    const text = `Asunto: ${$("modal-subject").value}\n\n${$("modal-body").value}`;
    await navigator.clipboard.writeText(text);
    $("modal-result").className = "feedback ok";
    $("modal-result").textContent = "📋 Asunto y carta copiados al portapapeles.";
  });
  $("btn-send-dry").addEventListener("click", () => void sendModalEmail(true));
  $("btn-send-smtp").addEventListener("click", () => void sendModalEmail(false));

  $("btn-copy-prompt").addEventListener("click", async () => {
    await navigator.clipboard.writeText($("ai-prompt-box").value);
    $("prompt-feedback").className = "feedback ok";
    $("prompt-feedback").textContent = "✅ Prompt copiado. Pégalo ahora en ChatGPT, Gemini o Claude.";
  });
  $("btn-refresh-prompt").addEventListener("click", refreshAiPrompt);

  // Cargar salud del servidor
  const healthRes = await fetch("/api/health");
  state.health = await healthRes.json();
  $("server-status").innerHTML = `
    <span class="pill pill-ok">● ${state.health.totalOffers} ofertas activas</span>
    <span class="pill">📜 ${state.health.totalConventions} Convenios BOE</span>
    <span class="pill">${state.health.mode === "cloud" ? "☁️ Web pública" : "🖥️ Modo local"}</span>
  `;

  // Cargar perfil guardado (local API o localStorage)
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

  await Promise.all([runMatch(), loadConventions()]);
  refreshAiPrompt();
}

void init();
