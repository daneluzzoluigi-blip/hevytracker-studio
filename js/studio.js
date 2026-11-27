/**
 * HEVYTRACKER STUDIO — Gestionale Multi-Atleta Coach in Tempo Reale
 * - Livello 1: Dashboard "I Miei Atleti" (scegli chi analizzare + aggiungi nuovi atleti)
 * - Livello 2: Area Tecnica Atleta (Panoramica, Sessioni Live, Progressioni & Big 3, Schede & Note Coach, Report PDF)
 */

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyDbTimyH0p74tGwi-MWmA2RQPeOMOj-Zq8",
  authDomain: "hevy-tracker-luigi.firebaseapp.com",
  projectId: "hevy-tracker-luigi",
  storageBucket: "hevy-tracker-luigi.firebasestorage.app",
  messagingSenderId: "306085115402",
  appId: "1:306085115402:web:bba3f4c570dcd28c0991f3"
};

const CORE_LUIGI_ATHLETE = {
  id: "luigi",
  name: "Luigi Daneluzzo",
  goal: "Powerbuilding & Ipertrofia",
  daysPerWeek: 4,
  notes: "Atleta connesso live all'app mobile HevyTrack (Blocco 1–2)",
  historyDoc: "luigi_history",
  routinesDoc: "luigi_routines",
  isCore: true,
  createdAt: "2026-01-01T00:00:00.000Z"
};

const StudioApp = {
  db: null,
  unsubRoster: null,
  athleteListeners: {}, // athleteId -> { unsubHistory, unsubRoutines }

  athletes: [CORE_LUIGI_ATHLETE],
  athleteData: {
    luigi: { history: [], routines: [], deletedRoutineIds: [] }
  },
  lastSyncAt: null,

  // Navigation state: "dashboard" | "athlete"
  mode: "dashboard",
  selectedAthleteId: null,
  currentTab: "overview",

  // Filters
  dashboardFilter: "all",
  overviewBlockFilter: "all",
  sessionFlagFilter: "all",
  programBlockFilter: 2,
  programWeekFilter: 8,
  editingNoteContext: null,

  exerciseChart: null,
  volumeChart: null,

  COLLECTION: "hevy_sync",
  DOC_ROSTER: "studio_athletes",

  init() {
    this.loadLocalRosterCache();
    this.renderSidebarRoster();
    this.renderDashboard();
    this.initFirebase();

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.querySelectorAll(".studio-modal.open").forEach(m => m.classList.remove("open"));
      }
    });
  },

  loadLocalRosterCache() {
    try {
      const raw = localStorage.getItem("hevy_studio_roster_v2");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.mergeRosterList(parsed);
        }
      }
    } catch (_) {}
  },

  saveLocalRosterCache() {
    try {
      const custom = this.athletes.filter(a => !a.isCore);
      localStorage.setItem("hevy_studio_roster_v2", JSON.stringify(custom));
    } catch (_) {}
  },

  mergeRosterList(customList) {
    const cleanCustom = (Array.isArray(customList) ? customList : [])
      .filter(a => a && a.id && a.id !== "luigi" && a.name);
    this.athletes = [CORE_LUIGI_ATHLETE, ...cleanCustom];
    this.athletes.forEach(a => {
      if (!this.athleteData[a.id]) {
        this.athleteData[a.id] = { history: [], routines: [], deletedRoutineIds: [] };
      }
    });
  },

  initFirebase() {
    this.setSyncStatus("connecting", "Connessione...");
    if (typeof firebase === "undefined" || !firebase.firestore) {
      this.setSyncStatus("error", "SDK offline");
      return;
    }
    try {
      if (!firebase.apps || firebase.apps.length === 0) {
        firebase.initializeApp(FIREBASE_CONFIG);
      }
      this.db = firebase.firestore();
      this.startRosterListener();
      this.syncAthleteListeners();
    } catch (err) {
      console.error("Firebase init error:", err);
      this.setSyncStatus("error", "Errore Cloud");
    }
  },

  startRosterListener() {
    if (!this.db) return;
    if (this.unsubRoster) this.unsubRoster();

    this.unsubRoster = this.db.collection(this.COLLECTION).doc(this.DOC_ROSTER).onSnapshot(
      (doc) => {
        if (doc.exists) {
          const data = doc.data() || {};
          this.mergeRosterList(data.athletes || []);
          this.saveLocalRosterCache();
        } else {
          this.mergeRosterList([]);
        }
        this.syncAthleteListeners();
        this.lastSyncAt = new Date();
        this.setSyncStatus("synced", "Live Sync");
        this.renderCurrentView();
      },
      (err) => {
        console.error("Roster listener error:", err);
        this.setSyncStatus("error", "Errore Sync");
      }
    );
  },

  syncAthleteListeners() {
    if (!this.db) return;
    const activeIds = new Set(this.athletes.map(a => a.id));

    // Unsubscribe removed athletes
    Object.keys(this.athleteListeners).forEach(id => {
      if (!activeIds.has(id)) {
        const l = this.athleteListeners[id];
        if (l.unsubHistory) l.unsubHistory();
        if (l.unsubRoutines) l.unsubRoutines();
        delete this.athleteListeners[id];
        delete this.athleteData[id];
      }
    });

    // Subscribe new athletes
    this.athletes.forEach(athlete => {
      if (this.athleteListeners[athlete.id]) return;
      if (!this.athleteData[athlete.id]) {
        this.athleteData[athlete.id] = { history: [], routines: [], deletedRoutineIds: [] };
      }

      const histDoc = athlete.historyDoc || `athlete_${athlete.id}_history`;
      const routDoc = athlete.routinesDoc || `athlete_${athlete.id}_routines`;

      const unsubHistory = this.db.collection(this.COLLECTION).doc(histDoc).onSnapshot(
        (doc) => {
          const data = doc.exists ? (doc.data() || {}) : {};
          const deletedSet = new Set(Array.isArray(data.deletedIds) ? data.deletedIds : []);
          const raw = Array.isArray(data.history) ? data.history : [];
          if (!this.athleteData[athlete.id]) this.athleteData[athlete.id] = { history: [], routines: [], deletedRoutineIds: [] };
          this.athleteData[athlete.id].history = raw.filter(s => s && s.id && !deletedSet.has(s.id));
          this.lastSyncAt = new Date();
          this.setSyncStatus("synced", "Live Sync");
          this.renderCurrentView();
        },
        (err) => console.error(`History listener error (${athlete.id}):`, err)
      );

      const unsubRoutines = this.db.collection(this.COLLECTION).doc(routDoc).onSnapshot(
        (doc) => {
          const data = doc.exists ? (doc.data() || {}) : {};
          const delIds = Array.isArray(data.deletedIds) ? data.deletedIds : [];
          const deletedSet = new Set(delIds);
          const raw = Array.isArray(data.routines) ? data.routines : [];
          if (!this.athleteData[athlete.id]) this.athleteData[athlete.id] = { history: [], routines: [], deletedRoutineIds: [] };
          this.athleteData[athlete.id].deletedRoutineIds = delIds;
          this.athleteData[athlete.id].routines = raw.filter(r => r && r.id && !deletedSet.has(r.id));
          this.lastSyncAt = new Date();
          this.setSyncStatus("synced", "Live Sync");
          this.renderCurrentView();
        },
        (err) => console.error(`Routines listener error (${athlete.id}):`, err)
      );

      this.athleteListeners[athlete.id] = { unsubHistory, unsubRoutines };
    });
  },

  forceRefresh() {
    this.setSyncStatus("connecting", "Aggiorno...");
    Object.values(this.athleteListeners).forEach(l => {
      if (l.unsubHistory) l.unsubHistory();
      if (l.unsubRoutines) l.unsubRoutines();
    });
    this.athleteListeners = {};
    this.startRosterListener();
    this.syncAthleteListeners();
    this.showToast("Sincronizzazione cloud aggiornata!");
  },

  setSyncStatus(state, label) {
    const pill = document.getElementById("studio-sync-pill");
    const txt = document.getElementById("studio-sync-text");
    if (pill) pill.className = `sync-pill ${state}`;
    if (txt) {
      if (state === "synced" && this.lastSyncAt) {
        const hh = String(this.lastSyncAt.getHours()).padStart(2, "0");
        const mm = String(this.lastSyncAt.getMinutes()).padStart(2, "0");
        txt.textContent = `${label} · ${hh}:${mm}`;
      } else {
        txt.textContent = label;
      }
    }
  },

  // ================= SELECTED ATHLETE ACCESSORS =================
  getSelectedAthlete() {
    return this.athletes.find(a => a.id === this.selectedAthleteId) || this.athletes[0];
  },

  getAthleteData(athleteId) {
    return this.athleteData[athleteId] || { history: [], routines: [], deletedRoutineIds: [] };
  },

  getCurrentHistory() {
    if (!this.selectedAthleteId) return [];
    return this.getAthleteData(this.selectedAthleteId).history || [];
  },

  getCurrentRoutines() {
    if (!this.selectedAthleteId) return [];
    return this.getAthleteData(this.selectedAthleteId).routines || [];
  },

  // ================= TWO-LEVEL NAVIGATION =================
  openDashboard() {
    this.mode = "dashboard";
    this.selectedAthleteId = null;

    document.getElementById("view-dashboard").classList.add("active");
    document.getElementById("athlete-workspace").style.display = "none";

    // Topbar state
    document.getElementById("topbar-back-btn").style.display = "none";
    document.getElementById("topbar-dashboard-title").style.display = "block";
    document.getElementById("topbar-athlete-crumb").style.display = "none";
    const mBrand = document.getElementById("topbar-mobile-brand");
    if (mBrand) mBrand.style.display = "";

    // Sidebar state
    document.getElementById("side-nav-dashboard")?.classList.add("active");
    const sideAthleteSec = document.getElementById("sidebar-athlete-nav-section");
    if (sideAthleteSec) sideAthleteSec.style.display = "none";

    // Mobile bottom nav state
    document.querySelectorAll(".mnav-item").forEach(btn => {
      const isDash = btn.getAttribute("data-mnav") === "dashboard";
      btn.classList.toggle("active", isDash);
      if (btn.classList.contains("athlete-only-nav")) {
        btn.classList.add("disabled-nav");
      }
    });

    this.scrollTopNow();
    this.renderSidebarRoster();
    this.renderDashboard();
  },

  openAthlete(athleteId, initialTab = "overview") {
    const exists = this.athletes.find(a => a.id === athleteId);
    if (!exists) return;

    this.mode = "athlete";
    this.selectedAthleteId = athleteId;
    this.overviewBlockFilter = "all";
    this.sessionFlagFilter = "all";

    // Pick best default block/week for this athlete
    const blocks = this.getAvailableBlocks(this.getCurrentHistory(), this.getCurrentRoutines());
    this.programBlockFilter = blocks[blocks.length - 1] || 1;
    this.programWeekFilter = (this.programBlockFilter - 1) * 4 + 1;

    document.getElementById("view-dashboard").classList.remove("active");
    document.getElementById("athlete-workspace").style.display = "block";

    // Topbar state
    document.getElementById("topbar-back-btn").style.display = "inline-flex";
    document.getElementById("topbar-dashboard-title").style.display = "none";
    document.getElementById("topbar-athlete-crumb").style.display = "flex";
    const mBrand = document.getElementById("topbar-mobile-brand");
    if (mBrand) mBrand.style.display = "none";

    // Sidebar state
    document.getElementById("side-nav-dashboard")?.classList.remove("active");
    const sideAthleteSec = document.getElementById("sidebar-athlete-nav-section");
    if (sideAthleteSec) sideAthleteSec.style.display = "block";

    document.querySelectorAll(".mnav-item.athlete-only-nav").forEach(btn => {
      btn.classList.remove("disabled-nav");
    });

    this.populateAthleteSwitcher();
    this.renderSidebarRoster();
    this.switchTab(initialTab);
  },

  switchTab(tabId) {
    if (this.mode !== "athlete" || !this.selectedAthleteId) {
      if (this.athletes.length > 0) {
        this.openAthlete(this.athletes[0].id, tabId);
      }
      return;
    }

    this.currentTab = tabId;

    document.querySelectorAll("#sidebar-athlete-nav-section .nav-link").forEach(el => {
      el.classList.toggle("active", el.getAttribute("data-tab") === tabId);
    });
    document.querySelectorAll(".subtab-btn").forEach(el => {
      el.classList.toggle("active", el.getAttribute("data-tab") === tabId);
    });
    document.querySelectorAll(".mnav-item").forEach(el => {
      el.classList.toggle("active", el.getAttribute("data-tab") === tabId);
    });
    document.querySelectorAll("#athlete-workspace .studio-view").forEach(v => {
      v.classList.toggle("active", v.id === `tab-${tabId}`);
    });

    this.scrollTopNow();
    this.renderSelectedAthleteHeader();

    if (tabId === "overview") {
      this.renderOverview();
    } else if (tabId === "sessions") {
      this.renderSessionsView();
    } else if (tabId === "analytics") {
      this.populateAnalyticsSelectors();
      this.renderAnalyticsCharts();
    } else if (tabId === "programs") {
      this.renderProgramsView();
    } else if (tabId === "reports") {
      this.renderReportsView();
    }
  },

  scrollTopNow() {
    const fn = () => {
      if (document.body) document.body.scrollTop = 0;
      if (document.documentElement) document.documentElement.scrollTop = 0;
      window.scrollTo(0, 0);
    };
    fn();
    requestAnimationFrame(fn);
  },

  renderCurrentView() {
    this.renderSidebarRoster();
    this.populateAthleteSwitcher();
    if (this.mode === "dashboard") {
      this.renderDashboard();
    } else if (this.mode === "athlete" && this.selectedAthleteId) {
      this.renderSelectedAthleteHeader();
      if (this.currentTab === "overview") this.renderOverview();
      else if (this.currentTab === "sessions") this.renderSessionsView();
      else if (this.currentTab === "analytics") {
        this.populateAnalyticsSelectors();
        this.renderAnalyticsCharts();
      } else if (this.currentTab === "programs") this.renderProgramsView();
      else if (this.currentTab === "reports") this.renderReportsView();
    }
  },

  // ================= HELPERS & DOMAIN LOGIC =================
  escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  getInitials(name) {
    const parts = String(name || "A").trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  },

  extractSlot(session) {
    let week = Number(session.week) || 0;
    let day = Number(session.dayNumber) || 0;
    const name = session.routineName || "";
    if (!week) {
      const mW = name.match(/sett(?:imana)?\.?\s*(\d+)/i);
      if (mW) week = parseInt(mW[1], 10);
    }
    if (!day) {
      const mD = name.match(/giorno\s*(\d+)/i);
      if (mD) day = parseInt(mD[1], 10);
    }
    return { week, day };
  },

  getBlockNumber(week) {
    if (!week || week <= 0) return 0;
    return Math.ceil(week / 4);
  },

  getAvailableBlocks(history = [], routines = []) {
    const blocks = new Set();
    routines.forEach(r => { if (r.week) blocks.add(this.getBlockNumber(Number(r.week))); });
    history.forEach(s => { const sl = this.extractSlot(s); if (sl.week > 0) blocks.add(this.getBlockNumber(sl.week)); });
    if (blocks.size === 0) blocks.add(1);
    return Array.from(blocks).sort((a, b) => a - b);
  },

  sortSessionsCalendar(list, descending = false) {
    return [...list].sort((a, b) => {
      const sa = this.extractSlot(a);
      const sb = this.extractSlot(b);
      const hasA = sa.week > 0;
      const hasB = sb.week > 0;
      if (hasA && !hasB) return descending ? 1 : -1;
      if (!hasA && hasB) return descending ? -1 : 1;
      if (sa.week !== sb.week) return descending ? (sb.week - sa.week) : (sa.week - sb.week);
      if (sa.day !== sb.day) return descending ? (sb.day - sa.day) : (sa.day - sb.day);
      return descending
        ? (new Date(b.date || 0) - new Date(a.date || 0))
        : (new Date(a.date || 0) - new Date(b.date || 0));
    });
  },

  normalizeName(name) {
    return String(name || "").toLowerCase().trim().replace(/[–—-]/g, " ").replace(/\s+/g, " ");
  },

  isExerciseMatch(a, b) {
    const na = this.normalizeName(a);
    const nb = this.normalizeName(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const baseA = na.split("(")[0].trim();
    const baseB = nb.split("(")[0].trim();
    if (baseA === baseB) return true;
    return baseA.length >= 6 && baseB.length >= 6 && (baseA.includes(baseB) || baseB.includes(baseA));
  },

  calculate1RM(weight, reps) {
    const w = Number(weight) || 0;
    const r = Number(reps) || 0;
    if (w <= 0 || r <= 0) return 0;
    if (r === 1) return Math.round(w * 10) / 10;
    return Math.round(w * (1 + r / 30) * 10) / 10;
  },

  isFundamentalLift(name = "") {
    const n = String(name).toLowerCase().trim();
    if (!n) return false;
    if (/panca\s*piana|barbell\s*bench/i.test(n)) return true;
    if (/stacco\s*(sumo|da\s*terra)|barbell\s*deadlift|sumo\s*deadlift/i.test(n)) return true;
    if (/squat/i.test(n) && !/hack|bulgar|goblet|split|front/i.test(n)) return true;
    return false;
  },

  getTargetExercise(routines, week, day, exName, routineId) {
    let r = routineId ? routines.find(x => x.id === routineId) : null;
    if (!r && week > 0 && day > 0) {
      r = routines.find(x => Number(x.week) === week && Number(x.dayNumber) === day);
    }
    if (!r || !Array.isArray(r.exercises)) return null;
    return r.exercises.find(e => this.isExerciseMatch(e.name, exName)) || null;
  },

  isOffProgramFundamental(routines, session, ex, isDuplicateSlot = false) {
    if (!ex || !this.isFundamentalLift(ex.name)) return false;
    const slot = this.extractSlot(session);
    const tags = Array.isArray(ex.quickTags) ? ex.quickTags : [];
    const notes = (ex.notes || "").toLowerCase();

    if (tags.some(t => /fuori programma/i.test(t)) || /fuori programma/i.test(notes)) return true;
    if (slot.week === 0 || isDuplicateSlot) return true;

    const target = this.getTargetExercise(routines, slot.week, slot.day, ex.name, session.routineId);
    if (!target || !target.sets || target.sets.length === 0) return true;

    const maxTargetW = Math.max(...target.sets.map(s => Number(s.weight) || 0));
    const validSets = (ex.sets || []).filter(s => s.completed && Number(s.weight) > 0);
    if (maxTargetW > 0 && validSets.length > 0) {
      const maxActualW = Math.max(...validSets.map(s => Number(s.weight)));
      if (maxActualW >= maxTargetW * 1.2) return true;
    }
    return false;
  },

  classifyExerciseFlags(routines, session, ex) {
    const tags = Array.isArray(ex.quickTags) ? ex.quickTags : [];
    const note = (ex.notes || "").trim();
    const text = `${tags.join(" ")} ${note}`.toLowerCase();

    const hasPain = tags.some(t => /dolore|gomit|schien|spall|bracci|ginocchi/i.test(t))
      || /dolor|fastidi|male ai|male al|male alla|infiamm|gomit|tendin/i.test(text);
    const hasFatigue = tags.some(t => /stanchezza/i.test(t))
      || /stanch|stanco|cotto|fatica|distrutto|senza energie/i.test(text);
    const hasOffProgram = tags.some(t => /fuori programma/i.test(t))
      || /fuori programma|extra/i.test(text)
      || this.isOffProgramFundamental(routines, session, ex, false);

    const totalSets = (ex.sets || []).length;
    const doneSets = (ex.sets || []).filter(s => s.completed).length;
    const isIncomplete = totalSets > 0 && doneSets < totalSets;

    return { hasPain, hasFatigue, hasOffProgram, isIncomplete, tags, note };
  },

  extractClinicalAlerts(sessions, routines = []) {
    const alerts = [];
    const ordered = this.sortSessionsCalendar(sessions, true);

    ordered.forEach(session => {
      const slot = this.extractSlot(session);
      const slotLabel = slot.week > 0 ? `Sett ${slot.week}${slot.day ? ` • G${slot.day}` : ""}` : "Libera";

      (session.exercises || []).forEach(ex => {
        const flags = this.classifyExerciseFlags(routines, session, ex);
        if (flags.hasPain || flags.hasFatigue || flags.hasOffProgram || flags.isIncomplete) {
          const primaryType = flags.hasPain
            ? "pain"
            : (flags.hasFatigue ? "fatigue" : (flags.hasOffProgram ? "offprogram" : "fatigue"));
          alerts.push({
            sessionId: session.id,
            slotLabel,
            week: slot.week,
            day: slot.day,
            exerciseName: ex.name,
            primaryType,
            ...flags
          });
        }
      });
    });

    return alerts;
  },

  getSessionVolume(session) {
    if (Number(session.totalVolumeKg) > 0) return Math.round(Number(session.totalVolumeKg));
    let vol = 0;
    (session.exercises || []).forEach(ex => {
      (ex.sets || []).forEach(s => {
        if (s.completed) vol += (Number(s.weight) || 0) * (Number(s.reps) || 0);
      });
    });
    return Math.round(vol);
  },

  computeAthleteSummary(athlete) {
    const d = this.getAthleteData(athlete.id);
    const history = d.history || [];
    const routines = d.routines || [];
    const totalVolume = history.reduce((acc, s) => acc + this.getSessionVolume(s), 0);
    const alerts = this.extractClinicalAlerts(history, routines);
    const plannedCount = routines.filter(r => r.week).length || ((athlete.daysPerWeek || 4) * 4);
    const uniqueSlots = new Set(
      history.map(s => this.extractSlot(s)).filter(sl => sl.week > 0 && sl.day > 0).map(sl => `S${sl.week}_G${sl.day}`)
    );
    const adherence = plannedCount > 0 ? Math.min(100, Math.round((uniqueSlots.size / plannedCount) * 100)) : 0;
    const maxWeek = history.reduce((mx, s) => Math.max(mx, this.extractSlot(s).week), 0);
    return {
      sessionsCount: history.length,
      routinesCount: routines.length,
      totalVolume,
      alertsCount: alerts.length,
      painCount: alerts.filter(a => a.hasPain).length,
      fatigueCount: alerts.filter(a => a.hasFatigue).length,
      adherence,
      maxWeek
    };
  },

  // ================= SIDEBAR & TOPBAR =================
  renderSidebarRoster() {
    const countBadge = document.getElementById("sidebar-athletes-count");
    if (countBadge) countBadge.textContent = this.athletes.length;

    const list = document.getElementById("sidebar-roster-list");
    if (!list) return;

    list.innerHTML = this.athletes.map(a => {
      const sum = this.computeAthleteSummary(a);
      const isSelected = this.mode === "athlete" && this.selectedAthleteId === a.id;
      return `
        <button class="roster-card ${isSelected ? "active" : ""}" type="button" onclick="StudioApp.openAthlete('${a.id}')">
          <div class="roster-avatar">${this.getInitials(a.name)}</div>
          <div class="roster-info">
            <div class="roster-name">${this.escapeHtml(a.name)}</div>
            <div class="roster-meta">${sum.sessionsCount} sess. · ${sum.adherence}%${sum.alertsCount > 0 ? ` · ⚠ ${sum.alertsCount}` : ""}</div>
          </div>
          <span class="live-dot" title="Profilo cloud attivo"></span>
        </button>
      `;
    }).join("");
  },

  populateAthleteSwitcher() {
    const sel = document.getElementById("topbar-athlete-switcher");
    if (!sel) return;
    sel.innerHTML = this.athletes.map(a =>
      `<option value="${a.id}" ${a.id === this.selectedAthleteId ? "selected" : ""}>${this.escapeHtml(a.name)}</option>`
    ).join("");
  },

  renderSelectedAthleteHeader() {
    const athlete = this.getSelectedAthlete();
    if (!athlete) return;
    const sum = this.computeAthleteSummary(athlete);

    const av = document.getElementById("topbar-athlete-avatar");
    if (av) av.textContent = this.getInitials(athlete.name);

    const status = document.getElementById("topbar-athlete-status");
    if (status) {
      status.textContent = `${athlete.goal || "Coaching"} · ${sum.sessionsCount} sessioni · ${sum.alertsCount} alert`;
    }

    const sideLbl = document.getElementById("sidebar-selected-label");
    if (sideLbl) sideLbl.textContent = athlete.name.toUpperCase();

    const navAlert = document.getElementById("nav-alert-count");
    if (navAlert) {
      navAlert.textContent = sum.alertsCount;
      navAlert.classList.toggle("zero", sum.alertsCount === 0);
    }

    const navSess = document.getElementById("nav-sessions-count");
    if (navSess) navSess.textContent = sum.sessionsCount;
  },

  // ================= LEVEL 1: MULTI-ATHLETE DASHBOARD =================
  setDashboardFilter(val) {
    this.dashboardFilter = val;
    document.querySelectorAll("#dashboard-roster-filters .filter-chip").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-filter") === val);
    });
    this.renderDashboard();
  },

  renderDashboard() {
    const summaries = this.athletes.map(a => ({ athlete: a, sum: this.computeAthleteSummary(a) }));

    const totalAthletes = summaries.length;
    const totalSessions = summaries.reduce((acc, x) => acc + x.sum.sessionsCount, 0);
    const totalVol = summaries.reduce((acc, x) => acc + x.sum.totalVolume, 0);
    const totalAlerts = summaries.reduce((acc, x) => acc + x.sum.alertsCount, 0);
    const totalPain = summaries.reduce((acc, x) => acc + x.sum.painCount, 0);

    const teamSub = document.getElementById("topbar-team-sub");
    if (teamSub) {
      teamSub.textContent = `${totalAthletes} ${totalAthletes === 1 ? "atleta seguito" : "atleti seguiti"} · ${totalSessions} sessioni sincronizzate`;
    }

    const kpiGrid = document.getElementById("team-kpi-grid");
    if (kpiGrid) {
      kpiGrid.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Atleti Attivi</div>
          <div class="kpi-value indigo">${totalAthletes}</div>
          <div class="kpi-foot">Sincronizzati su Firestore</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Sessioni Team</div>
          <div class="kpi-value emerald">${totalSessions}</div>
          <div class="kpi-foot">Allenamenti registrati live</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Volume Globale</div>
          <div class="kpi-value">${(totalVol / 1000).toFixed(1)}t</div>
          <div class="kpi-foot">${totalVol.toLocaleString("it-IT")} kg movimentati</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Alert Dolore / Fatica</div>
          <div class="kpi-value ${totalPain > 0 ? "red" : (totalAlerts > 0 ? "amber" : "emerald")}">${totalAlerts}</div>
          <div class="kpi-foot">${totalPain} dolori segnalati dal team</div>
        </div>
      `;
    }

    const q = (document.getElementById("dashboard-athlete-search")?.value || "").toLowerCase().trim();
    const filtered = summaries.filter(({ athlete, sum }) => {
      if (q && !athlete.name.toLowerCase().includes(q) && !(athlete.goal || "").toLowerCase().includes(q)) {
        return false;
      }
      if (this.dashboardFilter === "alerts") return sum.alertsCount > 0;
      if (this.dashboardFilter === "active") return sum.sessionsCount > 0;
      return true;
    });

    const grid = document.getElementById("dashboard-athletes-grid");
    if (!grid) return;

    const cardsHtml = filtered.map(({ athlete, sum }) => {
      const hasSessions = sum.sessionsCount > 0;
      const statusPill = hasSessions
        ? `<span class="acard-status-pill"><span class="live-dot" style="width:6px;height:6px;box-shadow:none;"></span>Live Cloud</span>`
        : `<span class="acard-status-pill new">● Nuovo Atleta</span>`;

      const deleteBtn = athlete.isCore
        ? ""
        : `<button class="btn-studio-danger-ghost" type="button" onclick="StudioApp.deleteAthlete('${athlete.id}')" title="Elimina atleta">🗑</button>`;

      return `
        <div class="athlete-roster-card" data-athlete-id="${athlete.id}">
          <div class="acard-top">
            <div class="acard-identity">
              <div class="acard-avatar">${this.getInitials(athlete.name)}</div>
              <div style="min-width:0;">
                <div class="acard-name">${this.escapeHtml(athlete.name)}</div>
                <div class="acard-goal">${this.escapeHtml(athlete.goal || "Coaching")} · ${athlete.daysPerWeek || 4} gg/sett</div>
              </div>
            </div>
            ${statusPill}
          </div>

          <div class="acard-stats-grid">
            <div class="acard-stat">
              <div class="acard-stat-lbl">Sessioni</div>
              <div class="acard-stat-val" style="color:#818cf8;">${sum.sessionsCount}</div>
            </div>
            <div class="acard-stat">
              <div class="acard-stat-lbl">Aderenza</div>
              <div class="acard-stat-val" style="color:#34d399;">${sum.adherence}%</div>
            </div>
            <div class="acard-stat">
              <div class="acard-stat-lbl">Alert</div>
              <div class="acard-stat-val" style="color:${sum.painCount > 0 ? "#f87171" : (sum.alertsCount > 0 ? "#fbbf24" : "#34d399")};">${sum.alertsCount}</div>
            </div>
          </div>

          ${athlete.notes ? `<div class="acard-note">${this.escapeHtml(athlete.notes)}</div>` : ""}

          <div class="acard-actions">
            <button class="btn-studio-primary" type="button" onclick="StudioApp.openAthlete('${athlete.id}')">
              <span>Apri Profilo Atleta</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
            ${deleteBtn}
          </div>
        </div>
      `;
    }).join("");

    const addPlaceholderCard = `
      <div class="add-athlete-placeholder-card" onclick="StudioApp.openAddAthleteModal()">
        <div class="add-circle-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </div>
        <div style="font-size:0.96rem; font-weight:800; color:var(--text-primary);">+ Aggiungi Nuovo Atleta</div>
        <div style="font-size:0.8rem; max-width:260px;">Crea un nuovo profilo cliente con schede dedicate e monitoraggio live in tempo reale.</div>
      </div>
    `;

    grid.innerHTML = cardsHtml + addPlaceholderCard;
  },

  // ================= ADD / DELETE ATHLETE =================
  openAddAthleteModal() {
    document.getElementById("new-athlete-name").value = "";
    document.getElementById("new-athlete-notes").value = "";
    document.getElementById("modal-add-athlete").classList.add("open");
    setTimeout(() => document.getElementById("new-athlete-name")?.focus(), 80);
  },

  buildStarterRoutines(athleteId, daysPerWeek = 4) {
    const templates = [
      { day: 1, name: "Giorno 1 – Pull / Stacco", exs: ["Stacco da Terra", "Trazioni", "Rematore Manubrio", "Curl Bilanciere"] },
      { day: 2, name: "Giorno 2 – Push / Panca", exs: ["Panca Piana", "Military Press", "Croci Manubri", "Pushdown Cavi"] },
      { day: 3, name: "Giorno 3 – Lower / Squat", exs: ["Squat Bilanciere", "Leg Press", "Leg Curl", "Calf Raise"] },
      { day: 4, name: "Giorno 4 – Upper Richiami", exs: ["Panca Inclinata Manubri", "Lat Machine", "Alzate Laterali", "Curl Manubri"] },
      { day: 5, name: "Giorno 5 – Lower / Accessori", exs: ["Stacco Rumeno", "Affondi Bulgari", "Leg Extension", "Addome"] },
      { day: 6, name: "Giorno 6 – Braccia & Deltoidi", exs: ["French Press", "Curl Panca Scott", "Alzate Posteriori", "Face Pull"] }
    ];
    const routines = [];
    for (let w = 1; w <= 4; w++) {
      for (let d = 1; d <= Math.min(daysPerWeek, templates.length); d++) {
        const tpl = templates[d - 1];
        routines.push({
          id: `${athleteId}_w${w}_d${d}`,
          week: w,
          dayNumber: d,
          name: tpl.name,
          updatedAt: new Date().toISOString(),
          exercises: tpl.exs.map((exName, i) => ({
            name: exName,
            restSeconds: i === 0 ? 180 : 90,
            notes: `Settimana ${w}: progressione tecnica controllata.`,
            sets: [
              { weight: 0, reps: i === 0 ? 5 : 10 },
              { weight: 0, reps: i === 0 ? 5 : 10 },
              { weight: 0, reps: i === 0 ? 5 : 10 }
            ]
          }))
        });
      }
    }
    return routines;
  },

  async createAthlete() {
    const nameInput = document.getElementById("new-athlete-name");
    const name = (nameInput?.value || "").trim();
    if (!name) {
      this.showToast("Inserisci Nome e Cognome dell'atleta.");
      nameInput?.focus();
      return;
    }

    const goal = document.getElementById("new-athlete-goal")?.value || "Powerbuilding & Ipertrofia";
    const daysPerWeek = parseInt(document.getElementById("new-athlete-days")?.value || "4", 10);
    const template = document.getElementById("new-athlete-template")?.value || "starter4w";
    const notes = (document.getElementById("new-athlete-notes")?.value || "").trim();

    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 18) || "atleta";
    const id = `${slug}_${Date.now().toString(36).slice(-4)}`;

    const newAthlete = {
      id,
      name,
      goal,
      daysPerWeek,
      notes,
      historyDoc: `athlete_${id}_history`,
      routinesDoc: `athlete_${id}_routines`,
      isCore: false,
      createdAt: new Date().toISOString()
    };

    const btn = document.getElementById("btn-confirm-add-athlete");
    if (btn) { btn.disabled = true; btn.textContent = "Creazione..."; }

    try {
      const nextCustom = [...this.athletes.filter(a => !a.isCore), newAthlete];
      const starterRoutines = template === "starter4w" ? this.buildStarterRoutines(id, daysPerWeek) : [];

      if (this.db) {
        await Promise.all([
          this.db.collection(this.COLLECTION).doc(this.DOC_ROSTER).set({
            athletes: nextCustom,
            updatedAt: new Date().toISOString()
          }, { merge: true }),
          this.db.collection(this.COLLECTION).doc(newAthlete.historyDoc).set({
            history: [],
            deletedIds: [],
            updatedAt: new Date().toISOString()
          }),
          this.db.collection(this.COLLECTION).doc(newAthlete.routinesDoc).set({
            routines: starterRoutines,
            deletedIds: [],
            updatedAt: new Date().toISOString()
          })
        ]);
      }

      this.mergeRosterList(nextCustom);
      this.athleteData[id] = { history: [], routines: starterRoutines, deletedRoutineIds: [] };
      this.saveLocalRosterCache();
      this.syncAthleteListeners();
      this.closeModal("modal-add-athlete");
      this.renderCurrentView();
      this.showToast(`✓ Atleta "${name}" aggiunto al gestionale!`);
    } catch (err) {
      console.error("Errore creazione atleta:", err);
      this.showToast("Errore durante la creazione su Firestore.");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Crea Atleta"; }
    }
  },

  async deleteAthlete(athleteId) {
    const athlete = this.athletes.find(a => a.id === athleteId);
    if (!athlete || athlete.isCore) return;

    if (!confirm(`Eliminare "${athlete.name}" dal gestionale?`)) return;

    const nextCustom = this.athletes.filter(a => !a.isCore && a.id !== athleteId);
    try {
      if (this.db) {
        await this.db.collection(this.COLLECTION).doc(this.DOC_ROSTER).set({
          athletes: nextCustom,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
      this.mergeRosterList(nextCustom);
      this.saveLocalRosterCache();
      this.syncAthleteListeners();
      if (this.selectedAthleteId === athleteId) {
        this.openDashboard();
      } else {
        this.renderCurrentView();
      }
      this.showToast(`Atleta "${athlete.name}" rimosso.`);
    } catch (err) {
      console.error("Errore rimozione atleta:", err);
      this.showToast("Errore durante l'eliminazione.");
    }
  },

  // ================= LEVEL 2 — TAB 1: OVERVIEW =================
  setOverviewBlock(val) {
    this.overviewBlockFilter = val;
    this.renderOverview();
  },

  renderOverview() {
    const athlete = this.getSelectedAthlete();
    if (!athlete) return;
    const history = this.getCurrentHistory();
    const routines = this.getCurrentRoutines();
    const blocks = this.getAvailableBlocks(history, routines);

    const h1 = document.getElementById("overview-athlete-heading");
    if (h1) h1.textContent = `Panoramica — ${athlete.name}`;
    const sub = document.getElementById("overview-athlete-sub");
    if (sub) sub.textContent = `${athlete.goal || "Coaching"} · ${athlete.notes || "Monitoraggio in tempo reale."}`;

    const filterWrap = document.getElementById("overview-block-filter");
    if (filterWrap) {
      filterWrap.innerHTML = [
        `<button class="filter-chip ${this.overviewBlockFilter === "all" ? "active" : ""}" onclick="StudioApp.setOverviewBlock('all')">Tutti i Blocchi</button>`,
        ...blocks.map(b => {
          const s = (b - 1) * 4 + 1;
          const e = b * 4;
          return `<button class="filter-chip ${String(this.overviewBlockFilter) === String(b) ? "active" : ""}" onclick="StudioApp.setOverviewBlock('${b}')">Blocco ${b} (S${s}–S${e})</button>`;
        })
      ].join("");
    }

    const filteredSessions = history.filter(s => {
      if (this.overviewBlockFilter === "all") return true;
      return this.getBlockNumber(this.extractSlot(s).week) === Number(this.overviewBlockFilter);
    });

    const filteredRoutines = routines.filter(r => {
      if (!r.week) return false;
      if (this.overviewBlockFilter === "all") return true;
      return this.getBlockNumber(Number(r.week)) === Number(this.overviewBlockFilter);
    });

    const totalSessions = filteredSessions.length;
    const totalVolume = filteredSessions.reduce((acc, s) => acc + this.getSessionVolume(s), 0);
    const totalPlanned = filteredRoutines.length || (this.overviewBlockFilter === "all" ? blocks.length * 16 : 16);
    const uniqueSlots = new Set(
      filteredSessions.map(s => this.extractSlot(s)).filter(sl => sl.week > 0 && sl.day > 0).map(sl => `S${sl.week}_G${sl.day}`)
    );
    const adherencePct = totalPlanned > 0 ? Math.min(100, Math.round((uniqueSlots.size / totalPlanned) * 100)) : 0;

    const alerts = this.extractClinicalAlerts(filteredSessions, routines);
    const painCount = alerts.filter(a => a.hasPain).length;
    const fatigueCount = alerts.filter(a => a.hasFatigue).length;

    const kpiGrid = document.getElementById("overview-kpi-grid");
    if (kpiGrid) {
      kpiGrid.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Sessioni Registrate</div>
          <div class="kpi-value indigo">${totalSessions}</div>
          <div class="kpi-foot">${uniqueSlots.size} / ${totalPlanned} giornate di scheda</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Aderenza Programma</div>
          <div class="kpi-value emerald">${adherencePct}%</div>
          <div class="kpi-foot">${this.overviewBlockFilter === "all" ? "Su tutto lo storico" : `Blocco ${this.overviewBlockFilter}`}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Volume Totale</div>
          <div class="kpi-value">${(totalVolume / 1000).toFixed(1)}t</div>
          <div class="kpi-foot">${totalVolume.toLocaleString("it-IT")} kg movimentati</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Alert Dolore / Fatica</div>
          <div class="kpi-value ${painCount > 0 ? "red" : (fatigueCount > 0 ? "amber" : "emerald")}">${alerts.length}</div>
          <div class="kpi-foot">${painCount} dolori · ${fatigueCount} stanchezza</div>
        </div>
      `;
    }

    // Adherence Matrix
    const matrixWrap = document.getElementById("adherence-matrix-container");
    if (matrixWrap) {
      const slotMap = new Map();
      history.forEach(s => {
        const sl = this.extractSlot(s);
        if (sl.week > 0 && sl.day > 0) slotMap.set(`S${sl.week}_G${sl.day}`, s);
      });

      const blocksToShow = this.overviewBlockFilter === "all" ? blocks : [Number(this.overviewBlockFilter)];

      matrixWrap.innerHTML = blocksToShow.map(b => {
        const wStart = (b - 1) * 4 + 1;
        const wEnd = b * 4;
        let doneInBlock = 0;
        let rowsHtml = `
          <div class="matrix-grid">
            <div class="matrix-head"></div>
            <div class="matrix-head">Giorno 1</div>
            <div class="matrix-head">Giorno 2</div>
            <div class="matrix-head">Giorno 3</div>
            <div class="matrix-head">Giorno 4</div>
        `;
        for (let w = wStart; w <= wEnd; w++) {
          rowsHtml += `<div class="matrix-week-lbl">Sett ${w}</div>`;
          for (let d = 1; d <= 4; d++) {
            const sess = slotMap.get(`S${w}_G${d}`);
            if (sess) {
              doneInBlock++;
              const sAlerts = this.extractClinicalAlerts([sess], routines);
              const hasAlert = sAlerts.length > 0;
              const vol = this.getSessionVolume(sess);
              const volTxt = vol > 0 ? `${Math.round(vol / 100) / 10}t` : `${(sess.exercises || []).length} es.`;
              rowsHtml += `
                <button type="button" class="matrix-cell done ${hasAlert ? "has-alert" : ""}"
                  onclick="StudioApp.openSessionModal('${sess.id}')"
                  title="${this.escapeHtml(sess.routineName || "")}">
                  ${hasAlert ? "⚠ " : "✓ "}Fatto
                  <span class="matrix-cell-sub">${volTxt}</span>
                </button>
              `;
            } else {
              rowsHtml += `<div class="matrix-cell">—<span class="matrix-cell-sub">Da fare</span></div>`;
            }
          }
        }
        rowsHtml += `</div>`;
        return `
          <div class="adherence-block-title">
            <span>Blocco ${b} (Sett ${wStart}–${wEnd})</span>
            <span>${doneInBlock}/16 completati</span>
          </div>
          ${rowsHtml}
        `;
      }).join("");
    }

    // Clinical Alerts Feed
    const alertsBadge = document.getElementById("alerts-badge-count");
    if (alertsBadge) {
      alertsBadge.textContent = alerts.length === 1 ? "1 segnalazione" : `${alerts.length} segnalazioni`;
      alertsBadge.classList.toggle("clean", alerts.length === 0);
    }

    const alertsFeed = document.getElementById("clinical-alerts-feed");
    if (alertsFeed) {
      if (alerts.length === 0) {
        alertsFeed.innerHTML = `<div class="empty-state">Nessun dolore, stanchezza o serie saltata segnalata.</div>`;
      } else {
        alertsFeed.innerHTML = alerts.slice(0, 18).map(a => {
          const badges = [];
          if (a.hasPain) badges.push(`<span class="mini-badge pain">🤕 Dolore</span>`);
          if (a.hasFatigue) badges.push(`<span class="mini-badge fatigue">😴 Stanchezza</span>`);
          if (a.hasOffProgram) badges.push(`<span class="mini-badge offprogram">⚡ Fuori prog.</span>`);
          if (a.isIncomplete) badges.push(`<span class="mini-badge info">Parziale</span>`);
          a.tags.forEach(t => {
            if (!/stanchezza|fuori programma/i.test(t)) {
              badges.push(`<span class="mini-badge pain">${this.escapeHtml(t)}</span>`);
            }
          });
          return `
            <div class="alert-item type-${a.primaryType}" onclick="StudioApp.openSessionModal('${a.sessionId}')">
              <div class="alert-top">
                <span class="alert-ex">${this.escapeHtml(a.exerciseName)}</span>
                <span class="alert-slot">${this.escapeHtml(a.slotLabel)}</span>
              </div>
              <div class="alert-badges">${badges.join("")}</div>
              ${a.note ? `<div class="alert-note">"${this.escapeHtml(a.note)}"</div>` : ""}
            </div>
          `;
        }).join("");
      }
    }

    // Recent Sessions
    const recentWrap = document.getElementById("recent-sessions-list");
    if (recentWrap) {
      const recent = this.sortSessionsCalendar(filteredSessions, true).slice(0, 6);
      if (recent.length === 0) {
        recentWrap.innerHTML = `<div class="empty-state">Nessuna sessione sincronizzata ancora per ${this.escapeHtml(athlete.name)}.</div>`;
      } else {
        recentWrap.innerHTML = recent.map(s => {
          const sl = this.extractSlot(s);
          const vol = this.getSessionVolume(s);
          const exCount = (s.exercises || []).length;
          const sAlerts = this.extractClinicalAlerts([s], routines);
          return `
            <div class="recent-row" onclick="StudioApp.openSessionModal('${s.id}')">
              <div>
                <div class="recent-title">${this.escapeHtml(s.routineName || "Sessione")}</div>
                <div class="recent-meta">
                  ${sl.week > 0 ? `Settimana ${sl.week}${sl.day ? ` • Giorno ${sl.day}` : ""}` : "Sessione Libera"}
                  · ${exCount} esercizi
                  ${sAlerts.length > 0 ? `· <span style="color:#fbbf24;">⚠ ${sAlerts.length} segnalaz.</span>` : ""}
                </div>
              </div>
              <div class="recent-right">
                <div class="recent-vol">${vol.toLocaleString("it-IT")} kg</div>
                <div class="recent-meta">${s.durationMinutes ? `${s.durationMinutes} min` : "—"}</div>
              </div>
            </div>
          `;
        }).join("");
      }
    }
  },

  // ================= LEVEL 2 — TAB 2: SESSIONS LIVE =================
  setSessionFilter(flag) {
    this.sessionFlagFilter = flag;
    document.querySelectorAll("#sessions-flag-filters .filter-chip").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-flag") === flag);
    });
    this.renderSessionsView();
  },

  renderSessionsView() {
    const history = this.getCurrentHistory();
    const routines = this.getCurrentRoutines();
    const sel = document.getElementById("sessions-block-select");
    const blocks = this.getAvailableBlocks(history, routines);
    if (sel) {
      const prev = sel.value || "all";
      sel.innerHTML = `<option value="all">Tutti i Blocchi (${history.length} sessioni)</option>` +
        blocks.map(b => `<option value="${b}">Blocco ${b} (Sett ${(b - 1) * 4 + 1}–${b * 4})</option>`).join("");
      sel.value = Array.from(sel.options).some(o => o.value === prev) ? prev : "all";
    }

    const blockVal = sel ? sel.value : "all";
    let list = this.sortSessionsCalendar(history, true);

    if (blockVal !== "all") {
      list = list.filter(s => this.getBlockNumber(this.extractSlot(s).week) === Number(blockVal));
    }
    if (this.sessionFlagFilter !== "all") {
      list = list.filter(s => (s.exercises || []).some(ex => {
        const f = this.classifyExerciseFlags(routines, s, ex);
        if (this.sessionFlagFilter === "pain") return f.hasPain;
        if (this.sessionFlagFilter === "fatigue") return f.hasFatigue;
        if (this.sessionFlagFilter === "offprogram") return f.hasOffProgram;
        if (this.sessionFlagFilter === "notes") return Boolean(f.note);
        return true;
      }));
    }

    const container = document.getElementById("sessions-full-list");
    if (!container) return;

    if (list.length === 0) {
      container.innerHTML = `<div class="studio-card empty-state">Nessuna sessione registrata con i filtri selezionati.</div>`;
      return;
    }

    container.innerHTML = list.map((s, idx) => {
      const sl = this.extractSlot(s);
      const vol = this.getSessionVolume(s);
      const alerts = this.extractClinicalAlerts([s], routines);
      const badges = [];
      if (alerts.some(a => a.hasPain)) badges.push(`<span class="mini-badge pain">🤕 Dolore</span>`);
      if (alerts.some(a => a.hasFatigue)) badges.push(`<span class="mini-badge fatigue">😴 Stanchezza</span>`);
      if (alerts.some(a => a.hasOffProgram)) badges.push(`<span class="mini-badge offprogram">⚡ Fuori prog.</span>`);

      return `
        <div class="session-card ${idx === 0 ? "open" : ""}" id="scard-${s.id}">
          <div class="session-card-head" onclick="document.getElementById('scard-${s.id}').classList.toggle('open')">
            <div style="min-width:0;">
              <div class="recent-title">${this.escapeHtml(s.routineName || "Sessione")}</div>
              <div class="recent-meta">
                ${sl.week > 0 ? `Settimana ${sl.week}${sl.day ? ` • Giorno ${sl.day}` : ""}` : "Sessione Libera"}
                · ${(s.exercises || []).length} esercizi · ${s.durationMinutes || "—"} min
              </div>
              ${badges.length ? `<div class="alert-badges" style="margin-top:6px; margin-bottom:0;">${badges.join("")}</div>` : ""}
            </div>
            <div class="recent-right">
              <div class="recent-vol">${vol.toLocaleString("it-IT")} kg</div>
              <div class="recent-meta">Tocca per dettagli</div>
            </div>
          </div>
          <div class="session-card-body">
            ${this.buildSessionExercisesHtml(s, routines)}
          </div>
        </div>
      `;
    }).join("");
  },

  buildSessionExercisesHtml(session, routines) {
    const exs = session.exercises || [];
    if (exs.length === 0) return `<div class="empty-state">Nessun esercizio registrato.</div>`;

    return exs.map(ex => {
      const f = this.classifyExerciseFlags(routines, session, ex);
      const tagBadges = f.tags.map(t => {
        const cls = /fuori/i.test(t) ? "offprogram" : (/stanch/i.test(t) ? "fatigue" : "pain");
        return `<span class="mini-badge ${cls}">${this.escapeHtml(t)}</span>`;
      }).join("");
      const setsHtml = (ex.sets || []).map((st, i) => `
        <span class="set-pill ${st.completed ? "" : "incomplete"}">
          S${i + 1}: ${Number(st.weight) || 0} kg × ${Number(st.reps) || 0}${st.tag ? ` (${this.escapeHtml(st.tag)})` : ""}
        </span>
      `).join("");

      return `
        <div class="ex-detail-block">
          <div class="ex-detail-head">
            <span class="ex-detail-name">${this.escapeHtml(ex.name)}</span>
            <div class="alert-badges" style="margin:0;">${tagBadges}</div>
          </div>
          <div class="ex-sets-line">${setsHtml || '<span class="recent-meta">Nessuna serie</span>'}</div>
          ${f.note ? `<div class="ex-note-box">📝 ${this.escapeHtml(f.note)}</div>` : ""}
        </div>
      `;
    }).join("");
  },

  openSessionModal(sessionId) {
    const history = this.getCurrentHistory();
    const routines = this.getCurrentRoutines();
    const s = history.find(x => x.id === sessionId);
    if (!s) return;
    const sl = this.extractSlot(s);
    const vol = this.getSessionVolume(s);

    document.getElementById("modal-session-title").textContent = s.routineName || "Sessione";
    document.getElementById("modal-session-sub").textContent =
      `${sl.week > 0 ? `Settimana ${sl.week}${sl.day ? ` • Giorno ${sl.day}` : ""}` : "Sessione Libera"} · Volume ${vol.toLocaleString("it-IT")} kg · ${s.durationMinutes || "—"} min`;
    document.getElementById("modal-session-body").innerHTML = this.buildSessionExercisesHtml(s, routines);
    document.getElementById("modal-session-detail").classList.add("open");
  },

  // ================= LEVEL 2 — TAB 3: ANALYTICS & BIG 3 =================
  getCleanExerciseSeries(exerciseName) {
    const history = this.getCurrentHistory();
    const routines = this.getCurrentRoutines();
    const ordered = this.sortSessionsCalendar(history, false);
    const points = [];
    const seenSlots = new Set();
    let excluded = 0;

    ordered.forEach(s => {
      const ex = (s.exercises || []).find(e => this.isExerciseMatch(e.name, exerciseName));
      if (!ex || !ex.sets) return;

      const sl = this.extractSlot(s);
      const key = sl.week > 0 ? `S${sl.week}_G${sl.day}` : null;
      const isDup = key ? seenSlots.has(key) : false;

      if (this.isOffProgramFundamental(routines, s, ex, isDup)) {
        excluded++;
        return;
      }

      const valid = ex.sets.filter(st => st.completed && Number(st.weight) > 0);
      if (valid.length === 0) return;

      if (key) seenSlots.add(key);
      const maxW = Math.max(...valid.map(st => Number(st.weight)));
      let max1RM = 0;
      valid.forEach(st => {
        const rm = this.calculate1RM(st.weight, st.reps);
        if (rm > max1RM) max1RM = rm;
      });

      points.push({
        label: sl.week > 0 ? `S${sl.week}·G${sl.day || 1}` : "Libera",
        fullLabel: sl.week > 0 ? `Settimana ${sl.week} • Giorno ${sl.day || 1}` : (s.routineName || "Libera"),
        maxWeight: maxW,
        oneRM: max1RM,
        summary: valid.map(st => `${st.weight}×${st.reps}`).join(", ")
      });
    });

    return { points, excluded };
  },

  populateAnalyticsSelectors() {
    const history = this.getCurrentHistory();
    const sel = document.getElementById("studio-chart-exercise");
    if (!sel) return;

    const names = new Set();
    history.forEach(s => {
      (s.exercises || []).forEach(ex => {
        if (ex.name && (ex.sets || []).some(st => st.completed && Number(st.weight) > 0)) {
          names.add(ex.name);
        }
      });
    });

    const sorted = Array.from(names).sort();
    const prev = sel.value;
    sel.innerHTML = sorted.length > 0
      ? sorted.map(n => `<option value="${this.escapeHtml(n)}">${this.escapeHtml(n)}</option>`).join("")
      : `<option value="">Nessun dato registrato</option>`;

    if (prev && sorted.includes(prev)) {
      sel.value = prev;
    } else if (sorted.length > 0) {
      sel.value = sorted.find(n => /panca\s*piana/i.test(n))
        || sorted.find(n => /stacco/i.test(n))
        || sorted.find(n => /squat/i.test(n))
        || sorted[0];
    }

    const big3Wrap = document.getElementById("big3-summary-grid");
    if (big3Wrap) {
      const lifts = [
        { label: "Panca Piana", match: sorted.find(n => /panca\s*piana/i.test(n)) || "Panca Piana" },
        { label: "Squat Low Bar", match: sorted.find(n => /squat/i.test(n) && !/hack/i.test(n)) || "Squat Low Bar" },
        { label: "Stacco Sumo", match: sorted.find(n => /stacco/i.test(n)) || "Stacco Sumo" }
      ];

      big3Wrap.innerHTML = lifts.map(l => {
        const { points, excluded } = this.getCleanExerciseSeries(l.match);
        const latest = points[points.length - 1];
        const first = points[0];
        const best1RM = points.reduce((m, p) => Math.max(m, p.oneRM), 0);
        const delta = latest && first ? Math.round((latest.maxWeight - first.maxWeight) * 10) / 10 : 0;
        const deltaTxt = delta > 0 ? `+${delta} kg` : (delta < 0 ? `${delta} kg` : "Stabile");

        return `
          <div class="big3-card" onclick="StudioApp.selectAnalyticsExercise('${this.escapeHtml(l.match)}')">
            <div class="big3-title">${l.label}</div>
            <div class="big3-main">
              <span class="big3-weight">${latest ? `${latest.maxWeight} kg` : "—"}</span>
              <span class="big3-delta">${points.length >= 2 ? deltaTxt : `${points.length} log`}</span>
            </div>
            <div class="big3-sub">
              1RM stimato max: <strong>${best1RM ? `${best1RM} kg` : "—"}</strong>
              ${excluded > 0 ? ` · <span style="color:#d8b4fe;">${excluded} fuori prog. escl.</span>` : ""}
            </div>
          </div>
        `;
      }).join("");
    }
  },

  selectAnalyticsExercise(exName) {
    const sel = document.getElementById("studio-chart-exercise");
    if (sel) {
      sel.value = exName;
      this.renderAnalyticsCharts();
    }
  },

  renderAnalyticsCharts() {
    if (typeof Chart === "undefined") return;
    const history = this.getCurrentHistory();

    const exName = document.getElementById("studio-chart-exercise")?.value || "";
    const metric = document.getElementById("studio-chart-metric")?.value || "both";
    const sub = document.getElementById("chart-ex-subtitle");
    const { points, excluded } = exName ? this.getCleanExerciseSeries(exName) : { points: [], excluded: 0 };

    if (sub) {
      sub.textContent = points.length > 0
        ? `${points.length} sessioni in programma${excluded > 0 ? ` (${excluded} fuori programma esclusi)` : ""} · Ultimo: ${points[points.length - 1].maxWeight} kg`
        : "Nessun dato registrato per questo esercizio.";
    }

    const ctx1 = document.getElementById("studio-exercise-chart");
    if (ctx1) {
      if (this.exerciseChart) this.exerciseChart.destroy();
      const datasets = [];
      if (metric === "both" || metric === "weight") {
        datasets.push({
          label: "Carico Max (kg)",
          data: points.map(p => p.maxWeight),
          borderColor: "#6366f1",
          backgroundColor: "rgba(99, 102, 241, 0.16)",
          borderWidth: 2.5,
          tension: 0.25,
          fill: metric === "weight",
          pointRadius: 4.5,
          pointBackgroundColor: "#818cf8"
        });
      }
      if (metric === "both" || metric === "1rm") {
        datasets.push({
          label: "1RM Stimato Epley (kg)",
          data: points.map(p => p.oneRM),
          borderColor: "#10b981",
          backgroundColor: "rgba(16, 185, 129, 0.14)",
          borderWidth: 2,
          borderDash: metric === "both" ? [5, 4] : [],
          tension: 0.25,
          fill: metric === "1rm",
          pointRadius: 4,
          pointBackgroundColor: "#34d399"
        });
      }

      this.exerciseChart = new Chart(ctx1, {
        type: "line",
        data: { labels: points.map(p => p.label), datasets },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: { labels: { color: "#a1a1aa", font: { size: 12, weight: "600" } } },
            tooltip: {
              backgroundColor: "#18181f",
              borderColor: "#343444",
              borderWidth: 1,
              callbacks: {
                title: (items) => points[items[0].dataIndex]?.fullLabel || "",
                afterBody: (items) => {
                  const pt = points[items[0].dataIndex];
                  return pt ? `Serie: ${pt.summary}` : "";
                }
              }
            }
          },
          scales: {
            x: { ticks: { color: "#a1a1aa" }, grid: { color: "rgba(255,255,255,0.05)" } },
            y: { ticks: { color: "#a1a1aa", callback: v => `${v} kg` }, grid: { color: "rgba(255,255,255,0.06)" } }
          }
        }
      });
    }

    const dayFilter = document.getElementById("studio-chart-day")?.value || "all";
    let volSessions = this.sortSessionsCalendar(history, false).filter(s => this.getSessionVolume(s) > 0);
    if (dayFilter !== "all") {
      volSessions = volSessions.filter(s => this.extractSlot(s).day === Number(dayFilter));
    }

    const ctx2 = document.getElementById("studio-volume-chart");
    if (ctx2) {
      if (this.volumeChart) this.volumeChart.destroy();
      this.volumeChart = new Chart(ctx2, {
        type: "bar",
        data: {
          labels: volSessions.map(s => {
            const sl = this.extractSlot(s);
            return sl.week > 0 ? `S${sl.week}·G${sl.day || 1}` : "Libera";
          }),
          datasets: [{
            label: "Volume Totale (kg)",
            data: volSessions.map(s => this.getSessionVolume(s)),
            backgroundColor: "rgba(59, 130, 246, 0.55)",
            borderColor: "#60a5fa",
            borderWidth: 1,
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { labels: { color: "#a1a1aa" } } },
          scales: {
            x: { ticks: { color: "#a1a1aa" }, grid: { display: false } },
            y: { ticks: { color: "#a1a1aa", callback: v => `${v} kg` }, grid: { color: "rgba(255,255,255,0.06)" } }
          }
        }
      });
    }
  },

  // ================= LEVEL 2 — TAB 4: SCHEDE & NOTE COACH =================
  setProgramBlock(blockNum) {
    this.programBlockFilter = blockNum;
    this.programWeekFilter = (blockNum - 1) * 4 + 1;
    this.renderProgramsView();
  },

  setProgramWeek(weekNum) {
    this.programWeekFilter = weekNum;
    this.renderProgramsView();
  },

  renderProgramsView() {
    const history = this.getCurrentHistory();
    const routines = this.getCurrentRoutines();
    const blocks = this.getAvailableBlocks(history, routines);
    if (!blocks.includes(this.programBlockFilter)) {
      this.programBlockFilter = blocks[blocks.length - 1] || 1;
    }

    const wStart = (this.programBlockFilter - 1) * 4 + 1;
    const wEnd = this.programBlockFilter * 4;
    if (this.programWeekFilter < wStart || this.programWeekFilter > wEnd) {
      this.programWeekFilter = wStart;
    }

    const blockPills = document.getElementById("program-block-pills");
    if (blockPills) {
      blockPills.innerHTML = blocks.map(b =>
        `<button class="filter-chip ${this.programBlockFilter === b ? "active" : ""}" onclick="StudioApp.setProgramBlock(${b})">Blocco ${b} (Sett ${(b - 1) * 4 + 1}–${b * 4})</button>`
      ).join("");
    }

    const weekPills = document.getElementById("program-week-pills");
    if (weekPills) {
      let html = "";
      for (let w = wStart; w <= wEnd; w++) {
        html += `<button class="filter-chip ${this.programWeekFilter === w ? "active" : ""}" onclick="StudioApp.setProgramWeek(${w})">Sett ${w}</button>`;
      }
      weekPills.innerHTML = html;
    }

    const dayRoutines = routines
      .filter(r => Number(r.week) === this.programWeekFilter)
      .sort((a, b) => (Number(a.dayNumber) || 0) - (Number(b.dayNumber) || 0));

    const completedSlots = new Set(
      history.map(s => this.extractSlot(s)).filter(sl => sl.week > 0).map(sl => `S${sl.week}_G${sl.day}`)
    );

    const grid = document.getElementById("studio-programs-grid");
    if (!grid) return;

    if (dayRoutines.length === 0) {
      grid.innerHTML = `<div class="studio-card empty-state">Nessuna scheda assegnata per la Settimana ${this.programWeekFilter}.</div>`;
      return;
    }

    grid.innerHTML = dayRoutines.map(r => {
      const isDone = completedSlots.has(`S${r.week}_G${r.dayNumber}`);
      const exHtml = (r.exercises || []).map((ex, idx) => {
        const setsSummary = (ex.sets || []).map(st => `${st.weight ? `${st.weight}kg` : "BW"}×${st.reps}`).join(" · ");
        return `
          <div class="program-ex-row">
            <div class="program-ex-top">
              <span class="program-ex-name">${this.escapeHtml(ex.name)}</span>
              <button class="btn-coach-note" type="button" onclick="StudioApp.openCoachNoteModal('${r.id}', ${idx})">✏️ Nota Coach</button>
            </div>
            <div class="program-ex-target">${this.escapeHtml(setsSummary || "—")} · Rec ${ex.restSeconds || 90}"</div>
            ${ex.notes ? `<div class="program-ex-note">${this.escapeHtml(ex.notes)}</div>` : ""}
          </div>
        `;
      }).join("");

      return `
        <div class="program-card ${isDone ? "completed" : ""}">
          <div class="program-head">
            <div>
              <div class="program-title">Sett ${r.week} • ${this.escapeHtml(r.name)}</div>
              <div class="card-sub">${(r.exercises || []).length} esercizi programmati</div>
            </div>
            <span class="mini-badge ${isDone ? "info" : "fatigue"}">${isDone ? "✓ Completato" : "In programma"}</span>
          </div>
          <div class="program-ex-list">${exHtml}</div>
        </div>
      `;
    }).join("");
  },

  openCoachNoteModal(routineId, exIdx) {
    const athlete = this.getSelectedAthlete();
    const routines = this.getCurrentRoutines();
    const routine = routines.find(r => r.id === routineId);
    if (!routine || !routine.exercises || !routine.exercises[exIdx]) return;
    const ex = routine.exercises[exIdx];
    this.editingNoteContext = { athleteId: athlete.id, routineId, exIdx };

    document.getElementById("modal-note-title").textContent = ex.name;
    document.getElementById("modal-note-sub").textContent = `${athlete.name} · Sett ${routine.week || ""} • ${routine.name}`;
    document.getElementById("coach-note-input").value = ex.notes || "";
    const hint = document.getElementById("modal-note-hint");
    if (hint) hint.textContent = `⚡ Salvando, questa nota viene sincronizzata in tempo reale su Firestore sull'app di ${athlete.name}.`;
    document.getElementById("modal-coach-note").classList.add("open");
  },

  async saveCoachNote() {
    if (!this.editingNoteContext || !this.db) return;
    const { athleteId, routineId, exIdx } = this.editingNoteContext;
    const athlete = this.athletes.find(a => a.id === athleteId);
    if (!athlete) return;

    const data = this.getAthleteData(athleteId);
    const newNote = document.getElementById("coach-note-input").value.trim();

    const updatedRoutines = JSON.parse(JSON.stringify(data.routines || []));
    const target = updatedRoutines.find(r => r.id === routineId);
    if (!target || !target.exercises || !target.exercises[exIdx]) return;

    target.exercises[exIdx].notes = newNote;
    target.updatedAt = new Date().toISOString();

    const btn = document.getElementById("btn-save-coach-note");
    if (btn) { btn.disabled = true; btn.textContent = "Invio live..."; }

    try {
      const routDoc = athlete.routinesDoc || `athlete_${athlete.id}_routines`;
      await this.db.collection(this.COLLECTION).doc(routDoc).set({
        routines: updatedRoutines,
        deletedIds: data.deletedRoutineIds || [],
        updatedAt: new Date().toISOString(),
        updatedBy: "hevytracker_studio_coach"
      }, { merge: true });

      this.closeModal("modal-coach-note");
      this.showToast(`✓ Nota Coach salvata e inviata live a ${athlete.name}!`);
    } catch (err) {
      console.error("Errore salvataggio nota coach:", err);
      this.showToast("Errore durante il salvataggio su Firestore.");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Salva e Invia Live"; }
    }
  },

  // ================= LEVEL 2 — TAB 5: REPORT PDF COACH =================
  renderReportsView() {
    const athlete = this.getSelectedAthlete();
    const history = this.getCurrentHistory();
    const routines = this.getCurrentRoutines();
    const blocks = this.getAvailableBlocks(history, routines);
    const grid = document.getElementById("studio-reports-grid");
    if (!grid || !athlete) return;

    grid.innerHTML = blocks.map(b => {
      const wStart = (b - 1) * 4 + 1;
      const wEnd = b * 4;
      const blockSessions = history.filter(s => {
        const sl = this.extractSlot(s);
        return sl.week >= wStart && sl.week <= wEnd;
      });
      const vol = blockSessions.reduce((acc, s) => acc + this.getSessionVolume(s), 0);
      const alerts = this.extractClinicalAlerts(blockSessions, routines);

      return `
        <div class="report-block-card">
          <div>
            <h2>Blocco ${b} — Settimane ${wStart}–${wEnd}</h2>
            <p class="card-sub">Dossier tecnico A4 per il check-in con ${this.escapeHtml(athlete.name)}</p>
          </div>
          <div class="report-stats-row">
            <span class="mini-badge info">${blockSessions.length} sessioni</span>
            <span class="mini-badge info">${vol.toLocaleString("it-IT")} kg totali</span>
            <span class="mini-badge ${alerts.length > 0 ? "pain" : "info"}">${alerts.length} punti di attenzione</span>
          </div>
          <button class="btn-studio-primary" type="button" onclick="StudioApp.generateBlockPdf(${b})" ${blockSessions.length === 0 ? "disabled" : ""}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Scarica Report PDF Blocco ${b}</span>
          </button>
        </div>
      `;
    }).join("");
  },

  generateBlockPdf(blockNum) {
    if (!window.jspdf || !window.jspdf.jsPDF) {
      this.showToast("Libreria PDF non pronta, riprova tra un attimo.");
      return;
    }
    const athlete = this.getSelectedAthlete();
    const history = this.getCurrentHistory();
    const routines = this.getCurrentRoutines();
    const wStart = (blockNum - 1) * 4 + 1;
    const wEnd = blockNum * 4;
    const sessions = this.sortSessionsCalendar(
      history.filter(s => {
        const sl = this.extractSlot(s);
        return sl.week >= wStart && sl.week <= wEnd;
      }),
      false
    );

    if (sessions.length === 0) {
      this.showToast("Nessuna sessione in questo blocco.");
      return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const alerts = this.extractClinicalAlerts(sessions, routines);
    const totalVol = sessions.reduce((acc, s) => acc + this.getSessionVolume(s), 0);

    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 32, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("HEVYTRACKER STUDIO — REPORT COACH", 14, 14);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(199, 210, 254);
    doc.text(`Atleta: ${athlete.name}  |  Blocco ${blockNum} (Settimane ${wStart}-${wEnd})  |  ${sessions.length} Sessioni  |  Volume: ${totalVol.toLocaleString("it-IT")} kg`, 14, 23);

    let y = 40;
    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text(`1. Punti di Attenzione & Alert Clinici (${alerts.length})`, 14, y);
    y += 4;

    if (alerts.length > 0) {
      doc.autoTable({
        startY: y,
        head: [["Slot", "Esercizio", "Segnalazione", "Note Atleta"]],
        body: alerts.map(a => [
          a.slotLabel,
          a.exerciseName,
          [a.hasPain ? "Dolore" : "", a.hasFatigue ? "Stanchezza" : "", a.hasOffProgram ? "Fuori prog." : "", a.isIncomplete ? "Parziale" : ""].filter(Boolean).join(", "),
          a.note || "-"
        ]),
        styles: { fontSize: 8.5, cellPadding: 2.5 },
        headStyles: { fillColor: [220, 38, 38] },
        margin: { left: 14, right: 14 }
      });
      y = doc.lastAutoTable.finalY + 10;
    } else {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(100, 116, 139);
      doc.text("Nessuna criticità segnalata in questo blocco.", 14, y + 5);
      y += 12;
    }

    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text("2. Dettaglio Completo Sessioni", 14, y);
    y += 4;

    const rows = [];
    sessions.forEach(s => {
      const sl = this.extractSlot(s);
      const slotTxt = sl.week > 0 ? `S${sl.week} G${sl.day || 1}` : "Libera";
      (s.exercises || []).forEach(ex => {
        const setsStr = (ex.sets || []).filter(st => st.completed).map(st => `${st.weight}x${st.reps}`).join(", ") || "-";
        rows.push([slotTxt, ex.name, setsStr, ex.notes || "-"]);
      });
    });

    doc.autoTable({
      startY: y,
      head: [["Slot", "Esercizio", "Serie Completate (kg x rep)", "Note"]],
      body: rows,
      styles: { fontSize: 8, cellPadding: 2.2 },
      headStyles: { fillColor: [79, 70, 229] },
      margin: { left: 14, right: 14 }
    });

    const safeName = athlete.name.replace(/[^a-z0-9]+/gi, "_");
    doc.save(`HevyTracker_Studio_${safeName}_Blocco${blockNum}_S${wStart}-S${wEnd}.pdf`);
    this.showToast(`✓ Report PDF Blocco ${blockNum} scaricato!`);
  },

  // ================= MODALS & TOAST =================
  closeModal(id) {
    document.getElementById(id)?.classList.remove("open");
  },

  showToast(msg) {
    const t = document.getElementById("studio-toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
  }
};

document.addEventListener("DOMContentLoaded", () => StudioApp.init());
