const STORAGE_USERS = "smartStudyUsers";
const STORAGE_CURRENT_USER = "smartStudyCurrentUser";

let tasks = [];
let generatedSchedule = [];

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const AIEngine = {
  difficultyWeight: { Mudah: 1, Sedang: 2, Sulit: 3 },
  slotByPreference: {
    Pagi: ["05.30", "07.00", "16.00", "19.30"],
    Sore: ["16.00", "17.30", "19.30", "21.00"],
    Malam: ["19.30", "21.00", "16.00", "17.30"],
    Fleksibel: ["16.00", "17.30", "19.30", "21.00"],
  },

  deadlineInfo(deadline) {
    const today = startOfDay(new Date());
    const due = parseDate(deadline);
    const diffDays = Math.ceil((due - today) / 86400000);

    if (diffDays < 0)
      return {
        diffDays,
        label: `Terlambat ${Math.abs(diffDays)} hari`,
        status: "danger",
      };
    if (diffDays === 0)
      return { diffDays, label: "Deadline hari ini", status: "danger" };
    if (diffDays === 1)
      return { diffDays, label: "Deadline besok", status: "danger" };
    if (diffDays <= 3)
      return { diffDays, label: `${diffDays} hari lagi`, status: "warning" };
    return { diffDays, label: `${diffDays} hari lagi`, status: "safe" };
  },

  priorityScore(task) {
    const info = this.deadlineInfo(task.deadline);
    const difficulty = this.difficultyWeight[task.difficulty] || 1;
    const duration = Number(
      task.durationMinutes || getDurationByDifficulty(task.difficulty),
    );

    let urgencyScore;
    if (info.diffDays < 0) urgencyScore = 100;
    else if (info.diffDays === 0) urgencyScore = 96;
    else urgencyScore = Math.max(8, 92 - info.diffDays * 10);

    const difficultyScore = difficulty * 28;
    const durationScore = Math.min(35, Math.round(duration / 6));
    const score = Math.min(
      100,
      Math.round(
        urgencyScore * 0.58 + difficultyScore * 0.28 + durationScore * 0.14,
      ),
    );

    return score;
  },

  priorityLabel(score) {
    if (score >= 85) return "Prioritas sangat tinggi";
    if (score >= 70) return "Prioritas tinggi";
    if (score >= 50) return "Prioritas sedang";
    return "Prioritas normal";
  },

  reason(task) {
    const score = this.priorityScore(task);
    const info = this.deadlineInfo(task.deadline);
    const reasons = [
      info.label,
      `kesulitan ${task.difficulty.toLowerCase()}`,
      `${getDurationText(task.durationMinutes)} estimasi belajar`,
    ];
    return `${this.priorityLabel(score)} karena ${reasons.join(", ")}.`;
  },

  analyzeTasks(taskList) {
    const active = taskList.filter((task) => !task.done);
    const done = taskList.filter((task) => task.done).length;
    const total = taskList.length;
    const percent = total ? Math.round((done / total) * 100) : 0;
    const urgent = active.filter(
      (task) => this.priorityScore(task) >= 70,
    ).length;
    const overdue = active.filter(
      (task) => this.deadlineInfo(task.deadline).diffDays < 0,
    ).length;
    const avgPriority = active.length
      ? Math.round(
          active.reduce((sum, task) => sum + this.priorityScore(task), 0) /
            active.length,
        )
      : 0;

    return {
      total,
      done,
      activeCount: active.length,
      percent,
      urgent,
      overdue,
      avgPriority,
    };
  },

  getFocusTask(taskList) {
    return taskList
      .filter((task) => !task.done)
      .map((task) => ({ ...task, aiScore: this.priorityScore(task) }))
      .sort(
        (a, b) =>
          b.aiScore - a.aiScore ||
          parseDate(a.deadline) - parseDate(b.deadline),
      )[0];
  },

  generateSchedule(taskList) {
    const days = nextSevenDays();
    const baseSlots = ["05.30", "16.00", "17.30", "19.30", "21.00"];
    const occupied = new Set();
    const sessions = [];

    const activeTasks = taskList
      .filter((task) => !task.done)
      .map((task) => ({
        ...task,
        aiScore: this.priorityScore(task),
        sessionsNeeded: getSessionCount(task),
        deadlineInfo: this.deadlineInfo(task.deadline),
      }))
      .sort(
        (a, b) =>
          b.aiScore - a.aiScore ||
          parseDate(a.deadline) - parseDate(b.deadline),
      );

    activeTasks.forEach((task) => {
      const preferredSlots =
        this.slotByPreference[task.preferredTime] ||
        this.slotByPreference.Fleksibel;
      const slots = unique([...preferredSlots, ...baseSlots]);
      let allocated = 0;

      for (const day of days) {
        const dayLimit = Math.max(
          0,
          Math.ceil((parseDate(task.deadline) - day.date) / 86400000),
        );
        if (dayLimit < 0) continue;

        for (const time of slots) {
          if (allocated >= task.sessionsNeeded) break;
          const key = `${dateKey(day.date)}-${time}`;
          if (occupied.has(key)) continue;

          occupied.add(key);
          allocated += 1;
          sessions.push({
            taskId: task.id,
            taskName: task.name,
            subject: task.subject,
            date: dateKey(day.date),
            dayName: day.short,
            time,
            sessionNumber: allocated,
            totalSessions: task.sessionsNeeded,
            priority: task.aiScore,
            reason:
              allocated === 1
                ? this.reason(task)
                : "Sesi lanjutan agar tugas selesai bertahap.",
            status: task.deadlineInfo.status,
            difficulty: task.difficulty,
          });
        }

        if (allocated >= task.sessionsNeeded) break;
      }
    });

    return sessions.sort(
      (a, b) =>
        parseDate(a.date) - parseDate(b.date) ||
        timeToNumber(a.time) - timeToNumber(b.time),
    );
  },
};

// ================= UTIL =================
function escapeHTML(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showToast(message, type = "info") {
  const container = $("#toastContainer");
  if (!container) return;

  const palette = {
    info: "bg-white text-[#393747]",
    success: "bg-emerald-500 text-white",
    warning: "bg-amber-500 text-white",
    danger: "bg-rose-500 text-white",
  };

  const toast = document.createElement("div");
  toast.className = `toast max-w-[340px] rounded-2xl px-5 py-4 font-bold shadow-xl ${palette[type] || palette.info}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => toast.remove(), 3300);
}

function parseDate(value) {
  if (!value) return startOfDay(new Date());
  return startOfDay(new Date(`${value}T00:00:00`));
}

function startOfDay(date) {
  const output = new Date(date);
  output.setHours(0, 0, 0, 0);
  return output;
}

function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDeadline(dateValue) {
  return parseDate(dateValue).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function formatShortDate(dateValue) {
  return parseDate(dateValue).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
  });
}

function formatDayDate(date) {
  return date.toLocaleDateString("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function timeToNumber(time) {
  return Number(String(time).replace(".", ""));
}

function unique(items) {
  return [...new Set(items)];
}

function nextSevenDays() {
  const today = startOfDay(new Date());
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() + index);
    return {
      date,
      key: dateKey(date),
      short: date.toLocaleDateString("id-ID", { weekday: "short" }),
      label: formatDayDate(date),
    };
  });
}

function getDurationByDifficulty(difficulty) {
  if (difficulty === "Sulit") return 180;
  if (difficulty === "Sedang") return 120;
  return 60;
}

function getDurationText(minutes) {
  const value = Number(minutes || 60);
  if (value >= 180) return "3 jam";
  if (value >= 120) return "2 jam";
  if (value >= 90) return "1,5 jam";
  return "1 jam";
}

function getSessionCount(task) {
  const base = Math.ceil(Number(task.durationMinutes || 60) / 50);
  const score = AIEngine.priorityScore(task);
  return Math.min(5, Math.max(1, base + (score >= 85 ? 1 : 0)));
}

function statusClass(status) {
  if (status === "danger") return "border-rose-400 bg-rose-100";
  if (status === "warning") return "border-amber-400 bg-amber-100";
  return "border-[#7774d6] bg-white/70";
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// ================= USER STORAGE =================
function getUsers() {
  return JSON.parse(localStorage.getItem(STORAGE_USERS) || "[]");
}

function saveUsers(users) {
  localStorage.setItem(STORAGE_USERS, JSON.stringify(users));
}

function getCurrentUser() {
  return JSON.parse(localStorage.getItem(STORAGE_CURRENT_USER) || "null");
}

function setCurrentUser(user) {
  localStorage.setItem(STORAGE_CURRENT_USER, JSON.stringify(user));
}

function getTaskKey() {
  const user = getCurrentUser();
  return user ? `smartStudyTasks_${user.email}` : null;
}

// ================= TASK STORAGE =================
function getStoredDurationMinutes(task) {
  if (Number(task.durationMinutes) > 0) return Number(task.durationMinutes);
  return getDurationByDifficulty(task.difficulty || "Mudah");
}

function normalizeTask(task) {
  return {
    id: task.id || Date.now() + Math.random().toString(16).slice(2),
    name: task.name || "Tugas tanpa nama",
    subject: task.subject || "Umum",
    deadline: task.deadline || dateKey(new Date()),
    difficulty: task.difficulty || "Mudah",
    preferredTime: task.preferredTime || "Fleksibel",
    notes: task.notes || "",
    durationMinutes: getStoredDurationMinutes(task),
    done: Boolean(task.done),
    createdAt: task.createdAt || new Date().toISOString(),
  };
}

function loadTasks() {
  const key = getTaskKey();
  tasks = key
    ? JSON.parse(localStorage.getItem(key) || "[]").map(normalizeTask)
    : [];
  saveTasks();
}

function saveTasks() {
  const key = getTaskKey();
  if (!key) return;
  localStorage.setItem(key, JSON.stringify(tasks));
}

function sortTasks() {
  tasks.sort((a, b) => {
    const scoreDiff = AIEngine.priorityScore(b) - AIEngine.priorityScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    return parseDate(a.deadline) - parseDate(b.deadline);
  });
}

// ================= UI PAGE =================
function showAuth(pageId) {
  document.body.classList.remove("app-mode");
  $$(".auth-page").forEach((page) => page.classList.remove("show"));
  $(`#${pageId}`)?.classList.add("show");
  $("#app")?.classList.add("hidden");
}

function openApp() {
  document.body.classList.add("app-mode");
  $$(".auth-page").forEach((page) => page.classList.remove("show"));
  $("#app")?.classList.remove("hidden");
  syncSidebarState();
  openPage("dashboard");
}

function updateProfile(user) {
  const username = user?.username || "User";
  const email = user?.email || "-";

  $$(".profileName").forEach((element) => (element.textContent = username));
  $$(".profileEmail").forEach((element) => (element.textContent = email));
}

function setActiveNav(pageId) {
  $$(".nav").forEach((nav) => nav.classList.remove("active"));
  document
    .querySelector(`.nav[data-page="${pageId}"]`)
    ?.classList.add("active");
}

function openPage(pageId) {
  $$(".page").forEach((page) => page.classList.remove("show"));
  $(`#${pageId}`)?.classList.add("show");
  setActiveNav(pageId);

  if (pageId === "schedule") buildSchedule();
  if (pageId === "evaluation") renderEvaluation();
  if (pageId === "notification") renderNotifications();
}

function openSidebar() {
  const app = $("#app");
  const sidebar = $("#sidebar");
  const overlay = $("#sidebarOverlay");
  const menuBtn = $("#menuBtn");

  if (window.innerWidth >= 1024) {
    app?.classList.remove("sidebar-collapsed");
    overlay?.classList.add("hidden");
  } else {
    sidebar?.classList.remove("-translate-x-full");
    overlay?.classList.remove("hidden");
  }

  menuBtn?.setAttribute("aria-expanded", "true");
  menuBtn?.classList.add("hidden");
}

function closeSidebar() {
  const app = $("#app");
  const sidebar = $("#sidebar");
  const overlay = $("#sidebarOverlay");
  const menuBtn = $("#menuBtn");

  menuBtn?.setAttribute("aria-expanded", "false");

  if (window.innerWidth >= 1024) {
    app?.classList.add("sidebar-collapsed");
    overlay?.classList.add("hidden");
    menuBtn?.classList.remove("hidden");
    return;
  }

  sidebar?.classList.add("-translate-x-full");
  overlay?.classList.add("hidden");
  setTimeout(() => menuBtn?.classList.remove("hidden"), 180);
}

function syncSidebarState() {
  const app = $("#app");
  const sidebar = $("#sidebar");
  const overlay = $("#sidebarOverlay");
  const menuBtn = $("#menuBtn");

  if (window.innerWidth >= 1024) {
    sidebar?.classList.remove("-translate-x-full");
    overlay?.classList.add("hidden");

    if (app?.classList.contains("sidebar-collapsed")) {
      menuBtn?.setAttribute("aria-expanded", "false");
      menuBtn?.classList.remove("hidden");
    } else {
      menuBtn?.setAttribute("aria-expanded", "true");
      menuBtn?.classList.add("hidden");
    }
    return;
  }

  app?.classList.remove("sidebar-collapsed");
  sidebar?.classList.add("-translate-x-full");
  overlay?.classList.add("hidden");
  menuBtn?.setAttribute("aria-expanded", "false");
  menuBtn?.classList.remove("hidden");
}

// ================= AUTH =================
function handleRegister(event) {
  event.preventDefault();

  const username = $("#regUsername").value.trim();
  const email = normalizeEmail($("#regEmail").value);
  const password = $("#regPassword").value.trim();

  if (!username || !email || !password) {
    showToast("Username, email, dan password wajib diisi.", "warning");
    return;
  }

  if (!isValidEmail(email)) {
    showToast("Format email belum benar.", "warning");
    return;
  }

  if (password.length < 6) {
    showToast("Password minimal 6 karakter.", "warning");
    return;
  }

  const users = getUsers();
  if (users.some((user) => normalizeEmail(user.email) === email)) {
    showToast("Email ini sudah terdaftar. Silakan login.", "warning");
    showAuth("loginPage");
    return;
  }

  const newUser = { username, email, password };
  users.push(newUser);
  saveUsers(users);
  localStorage.setItem(`smartStudyTasks_${email}`, JSON.stringify([]));

  $("#loginEmail").value = email;
  $("#loginPassword").value = password;
  $("#registerForm").reset();

  showToast("Akun berhasil dibuat. Silakan masuk.", "success");
  showAuth("loginPage");
}

function handleLogin(event) {
  event.preventDefault();

  const email = normalizeEmail($("#loginEmail").value);
  const password = $("#loginPassword").value.trim();

  if (!email || !password) {
    showToast("Email dan password harus diisi dulu.", "warning");
    return;
  }

  const user = getUsers().find(
    (item) =>
      normalizeEmail(item.email) === email && item.password === password,
  );
  if (!user) {
    showToast(
      "Email atau password salah, atau akun belum terdaftar.",
      "danger",
    );
    return;
  }

  setCurrentUser({ ...user, email: normalizeEmail(user.email) });
  updateProfile(user);
  loadTasks();
  renderAll();
  openApp();
  showToast("Login berhasil. AI siap membantu jadwalmu.", "success");
}

function handleLogout() {
  localStorage.removeItem(STORAGE_CURRENT_USER);
  tasks = [];
  generatedSchedule = [];
  $("#loginForm")?.reset();
  showAuth("loginPage");
  showToast("Kamu berhasil logout.", "info");
}

// ================= TASK ACTIONS =================
function handleAddTask(event) {
  event.preventDefault();

  const name = $("#taskName").value.trim();
  const subject = $("#taskSubject").value.trim() || "Umum";
  const deadline = $("#deadline").value;
  const difficulty = $("#difficulty").value;
  const preferredTime = $("#preferredTime").value || "Fleksibel";
  const notes = $("#taskNotes").value.trim();

  if (!name || !deadline || !difficulty) {
    showToast(
      "Nama tugas, deadline, dan tingkat kesulitan harus diisi.",
      "warning",
    );
    return;
  }

  const newTask = normalizeTask({
    id: globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : Date.now() + Math.random().toString(16).slice(2),
    name,
    subject,
    deadline,
    difficulty,
    preferredTime,
    notes,
    durationMinutes: getDurationByDifficulty(difficulty),
    done: false,
    createdAt: new Date().toISOString(),
  });

  tasks.push(newTask);
  saveTasks();
  renderAll();
  event.target.reset();

  const score = AIEngine.priorityScore(newTask);
  showToast(
    `Tugas disimpan. Skor prioritas AI: ${score}/100.`,
    score >= 70 ? "warning" : "success",
  );
  openPage("dashboard");
}

function toggleTask(id) {
  const task = tasks.find((item) => item.id === id);
  if (!task) return;
  task.done = !task.done;
  saveTasks();
  renderAll();
  showToast(
    task.done
      ? "Mantap! Tugas ditandai selesai."
      : "Tugas dikembalikan ke belum selesai.",
    "success",
  );
}

function removeTask(id) {
  const task = tasks.find((item) => item.id === id);
  if (!task) return;
  if (!confirm(`Hapus tugas "${task.name}"?`)) return;
  tasks = tasks.filter((item) => item.id !== id);
  saveTasks();
  renderAll();
  showToast("Tugas berhasil dihapus.", "info");
}

// ================= RENDER DASHBOARD =================
function renderDashboard() {
  const analysis = AIEngine.analyzeTasks(tasks);
  const focus = AIEngine.getFocusTask(tasks);

  $("#statTotal").textContent = analysis.total;
  $("#statDone").textContent = analysis.done;
  $("#statPending").textContent = analysis.activeCount;
  $("#statUrgent").textContent = analysis.urgent;

  $("#progressBar").style.width = `${analysis.percent}%`;
  $("#progressText").textContent =
    `Progress ${analysis.percent}% • ${analysis.done} dari ${analysis.total} tugas selesai`;

  if (!focus) {
    $("#focusTaskName").textContent = "Belum ada tugas aktif.";
    $("#focusTaskReason").textContent =
      "Tambahkan tugas agar AI bisa membuat prioritas belajar.";
    $("#focusTaskScore").textContent = "Skor 0";
  } else {
    $("#focusTaskName").textContent = focus.name;
    $("#focusTaskReason").textContent = AIEngine.reason(focus);
    $("#focusTaskScore").textContent = `Skor ${focus.aiScore}`;
  }

  renderUpcomingTasks();
  renderDashboardSchedulePreview();
  renderDailyInsight(analysis, focus);
}

function renderUpcomingTasks() {
  const container = $("#upcomingTasks");
  const active = tasks
    .filter((task) => !task.done)
    .map((task) => ({
      ...task,
      score: AIEngine.priorityScore(task),
      info: AIEngine.deadlineInfo(task.deadline),
    }))
    .sort(
      (a, b) =>
        b.score - a.score || parseDate(a.deadline) - parseDate(b.deadline),
    )
    .slice(0, 5);

  if (!active.length) {
    container.innerHTML = `<div class="rounded-3xl bg-white/62 p-5">Belum ada tugas aktif.</div>`;
    return;
  }

  container.innerHTML = active
    .map(
      (task) => `
      <div class="rounded-3xl border-l-4 ${statusClass(task.info.status)} p-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <b class="block text-lg">${escapeHTML(task.name)}</b>
            <span class="text-sm text-[var(--muted)]">${escapeHTML(task.subject)} • ${formatDeadline(task.deadline)}</span>
          </div>
          <span class="badge">${task.score}</span>
        </div>
        <p class="mt-2 text-sm">${escapeHTML(task.info.label)} • ${escapeHTML(task.difficulty)}</p>
      </div>
    `,
    )
    .join("");
}

function renderDashboardSchedulePreview() {
  const container = $("#dashboardSchedulePreview");
  const preview = generatedSchedule.slice(0, 4);

  if (!preview.length) {
    container.innerHTML = `<div class="rounded-3xl bg-white/62 p-5">Belum ada jadwal. Tambahkan tugas terlebih dahulu.</div>`;
    return;
  }

  container.innerHTML = preview
    .map(
      (session) => `
      <div class="rounded-3xl bg-white/62 p-4">
        <div class="flex items-center justify-between gap-3">
          <b>${escapeHTML(session.taskName)}</b>
          <span class="badge">${session.time}</span>
        </div>
        <p class="mt-1 text-sm text-[var(--muted)]">${formatShortDate(session.date)} • Sesi ${session.sessionNumber}/${session.totalSessions}</p>
      </div>
    `,
    )
    .join("");
}

function renderDailyInsight(analysis, focus) {
  const insight = $("#aiDailyInsight");

  if (analysis.total === 0) {
    insight.textContent =
      "Tambahkan minimal satu tugas agar AI dapat menganalisis prioritas, jadwal, dan risiko deadline.";
    return;
  }

  if (analysis.overdue > 0) {
    insight.textContent = `Ada ${analysis.overdue} tugas yang sudah melewati deadline. AI menyarankan kamu menyelesaikan tugas terlambat terlebih dahulu sebelum menambah tugas baru.`;
    return;
  }

  if (analysis.urgent > 0) {
    insight.textContent = `Ada ${analysis.urgent} tugas prioritas tinggi. Fokus utama hari ini: ${focus?.name || "tugas terdekat"}.`;
    return;
  }

  if (analysis.percent >= 75) {
    insight.textContent =
      "Progress kamu sudah bagus. Pertahankan ritme belajar dan gunakan sesi pendek untuk review materi.";
    return;
  }

  insight.textContent =
    "Belajar 50 menit per sesi dengan istirahat 10 menit akan membantu tugas terasa lebih ringan dan konsisten.";
}

// ================= RENDER PROGRESS =================
function renderProgress() {
  const analysis = AIEngine.analyzeTasks(tasks);
  $("#overallPercent").textContent = `${analysis.percent}%`;
  $("#circleProgress").style.background =
    `conic-gradient(var(--accent) ${analysis.percent}%, rgba(255,255,255,.65) ${analysis.percent}%)`;
  $("#overallText").innerHTML = analysis.total
    ? `Kamu menyelesaikan <b>${analysis.done}</b> dari <b>${analysis.total}</b> tugas.`
    : "Belum ada tugas yang ditambahkan.";

  renderTaskList();
}

function renderTaskList() {
  const container = $("#progressList");
  if (!container) return;

  const keyword = ($("#searchTask")?.value || "").trim().toLowerCase();
  const filter = $("#filterStatus")?.value || "all";

  let list = [...tasks];
  if (keyword) {
    list = list.filter((task) =>
      `${task.name} ${task.subject} ${task.notes}`
        .toLowerCase()
        .includes(keyword),
    );
  }

  if (filter === "active") list = list.filter((task) => !task.done);
  if (filter === "done") list = list.filter((task) => task.done);
  if (filter === "urgent")
    list = list.filter(
      (task) => !task.done && AIEngine.priorityScore(task) >= 70,
    );

  if (!list.length) {
    container.innerHTML = `<div class="rounded-3xl bg-white/62 p-5">Tidak ada tugas yang sesuai filter.</div>`;
    return;
  }

  container.innerHTML = list
    .map((task) => {
      const score = AIEngine.priorityScore(task);
      const info = AIEngine.deadlineInfo(task.deadline);
      return `
        <div class="rounded-3xl bg-white/62 p-4 ${task.done ? "opacity-70" : ""}">
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label class="flex flex-1 cursor-pointer items-start gap-3">
              <input type="checkbox" class="taskCheck mt-1 h-5 w-5" data-id="${task.id}" ${task.done ? "checked" : ""} />
              <span>
                <b class="block text-lg ${task.done ? "line-through" : ""}">${escapeHTML(task.name)}</b>
                <span class="text-sm text-[var(--muted)]">${escapeHTML(task.subject)} • ${formatDeadline(task.deadline)} • ${escapeHTML(task.difficulty)}</span>
                <span class="mt-2 block text-sm">${escapeHTML(AIEngine.reason(task))}</span>
              </span>
            </label>
            <div class="flex items-center gap-2 sm:flex-col sm:items-end">
              <span class="badge">Skor ${score}</span>
              <span class="badge">${escapeHTML(info.label)}</span>
              <button type="button" class="removeBtn rounded-xl bg-rose-500 px-4 py-2 text-sm font-bold text-white" data-id="${task.id}">Hapus</button>
            </div>
          </div>
        </div>
      `;
    })
    .join("");
}

// ================= SCHEDULE =================
function buildSchedule() {
  generatedSchedule = AIEngine.generateSchedule(tasks);
  renderScheduleSummary();
  renderScheduleGrid();
  renderAIExplanation();
  renderDashboardSchedulePreview();
}

function renderScheduleSummary() {
  const container = $("#scheduleSummary");
  const weekLabel = $("#weekLabel");
  const days = nextSevenDays();
  const active = tasks.filter((task) => !task.done).length;
  const highPriority = tasks.filter(
    (task) => !task.done && AIEngine.priorityScore(task) >= 70,
  ).length;

  if (weekLabel)
    weekLabel.textContent = `${formatDayDate(days[0].date)} - ${formatDayDate(days[6].date)}`;

  container.innerHTML = `
    <div class="glass rounded-3xl p-5"><p class="text-sm font-bold text-[var(--muted)]">Sesi Belajar</p><p class="text-4xl font-bold">${generatedSchedule.length}</p></div>
    <div class="glass rounded-3xl p-5"><p class="text-sm font-bold text-[var(--muted)]">Tugas Aktif</p><p class="text-4xl font-bold">${active}</p></div>
    <div class="glass rounded-3xl p-5"><p class="text-sm font-bold text-[var(--muted)]">Prioritas Tinggi</p><p class="text-4xl font-bold">${highPriority}</p></div>
  `;
}

function renderScheduleGrid() {
  const grid = $("#scheduleGrid");
  if (!grid) return;

  const days = nextSevenDays();
  const times = ["05.30", "16.00", "17.30", "19.30", "21.00"];

  grid.innerHTML = `<div class="schedule-head grid place-items-center p-3 text-center text-sm font-bold">Waktu</div>`;

  days.forEach((day) => {
    grid.innerHTML += `<div class="schedule-head grid place-items-center p-3 text-center text-sm font-bold">${escapeHTML(day.label)}</div>`;
  });

  times.forEach((time) => {
    grid.innerHTML += `<div class="schedule-time grid place-items-center p-3 text-center text-sm font-bold">${time}</div>`;

    days.forEach((day) => {
      const sessions = generatedSchedule.filter(
        (session) => session.date === day.key && session.time === time,
      );
      grid.innerHTML += `
        <div class="schedule-cell bg-white/36 p-2" data-date="${day.key}" data-time="${time}">
          ${sessions.length ? sessions.map(renderSessionCard).join("") : `<span class="text-xs text-[var(--muted)]">Kosong</span>`}
        </div>
      `;
    });
  });
}

function renderSessionCard(session) {
  const border =
    session.status === "danger"
      ? "border-rose-500"
      : session.status === "warning"
        ? "border-amber-500"
        : "border-[#7774d6]";
  return `
    <div class="schedule-card mb-2 rounded-2xl ${border} p-3 text-xs shadow-sm">
      <b class="block truncate text-sm">${escapeHTML(session.taskName)}</b>
      <span class="block text-[var(--muted)]">${escapeHTML(session.subject)} • ${escapeHTML(session.difficulty)}</span>
      <span class="mt-1 block font-bold">Sesi ${session.sessionNumber}/${session.totalSessions}</span>
      <span class="mt-1 inline-flex rounded-full bg-white/70 px-2 py-1 font-bold">AI ${session.priority}</span>
    </div>
  `;
}

function renderAIExplanation() {
  const container = $("#aiExplainList");
  if (!container) return;

  const active = tasks.filter((task) => !task.done);
  if (!active.length) {
    container.innerHTML = `<div class="rounded-3xl bg-white/62 p-5 lg:col-span-3">Belum ada tugas aktif untuk dianalisis.</div>`;
    return;
  }

  const explanations = active
    .map((task) => ({
      ...task,
      score: AIEngine.priorityScore(task),
      reason: AIEngine.reason(task),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  container.innerHTML = explanations
    .map(
      (task) => `
      <div class="rounded-3xl bg-white/62 p-5">
        <div class="mb-3 flex items-center justify-between gap-3">
          <b>${escapeHTML(task.name)}</b>
          <span class="badge">${task.score}</span>
        </div>
        <p class="text-sm text-[var(--muted)]">${escapeHTML(task.reason)}</p>
      </div>
    `,
    )
    .join("");
}

// ================= EVALUATION =================
function renderEvaluation() {
  const analysis = AIEngine.analyzeTasks(tasks);
  const aiScore = calculateStudyScore(analysis);
  const focus = AIEngine.getFocusTask(tasks);

  $("#aiScoreBadge").textContent = `Skor AI ${aiScore}/100`;

  const evaluationText = $("#evaluationText");
  if (analysis.total === 0) {
    evaluationText.textContent =
      "Belum ada data. Tambahkan tugas supaya sistem bisa mengevaluasi prioritas dan progres belajar.";
  } else if (analysis.percent === 100) {
    evaluationText.textContent =
      "Sangat baik! Semua tugas selesai. Sistem menyarankan kamu melakukan review ringan agar materi tetap diingat.";
  } else if (analysis.overdue > 0) {
    evaluationText.textContent = `Ada ${analysis.overdue} tugas terlambat. Fokuskan waktu belajar untuk mengejar tugas tersebut sebelum mengerjakan tugas baru.`;
  } else if (analysis.urgent > 0) {
    evaluationText.textContent = `Ada ${analysis.urgent} tugas prioritas tinggi. Tugas paling penting saat ini adalah ${focus?.name || "tugas terdekat"}.`;
  } else if (analysis.percent >= 50) {
    evaluationText.textContent =
      "Progress kamu cukup baik. Tetap lanjutkan sesi belajar singkat agar tugas tidak menumpuk mendekati deadline.";
  } else {
    evaluationText.textContent =
      "Progress masih perlu ditingkatkan. Mulai dari tugas dengan skor AI tertinggi agar hasil belajar lebih efektif.";
  }

  renderRecommendations(analysis, focus);
  renderRiskAnalysis();
  renderCategoryChart();
}

function calculateStudyScore(analysis) {
  if (analysis.total === 0) return 0;
  const progressScore = analysis.percent * 0.52;
  const urgencyPenalty = Math.min(
    28,
    analysis.urgent * 7 + analysis.overdue * 14,
  );
  const workloadScore = Math.max(0, 48 - urgencyPenalty);
  return Math.max(0, Math.min(100, Math.round(progressScore + workloadScore)));
}

function renderRecommendations(analysis, focus) {
  const container = $("#recommendationCards");
  const cards = [];

  if (analysis.total === 0) {
    cards.push([
      "Tambahkan tugas pertama",
      "Isi deadline dan kesulitan agar AI bisa membuat jadwal otomatis.",
    ]);
  } else {
    if (focus)
      cards.push([
        "Fokus utama",
        `Kerjakan “${focus.name}” terlebih dahulu karena ${AIEngine.reason(focus).toLowerCase()}`,
      ]);
    if (analysis.urgent > 0)
      cards.push([
        "Gunakan sesi prioritas",
        "Selesaikan tugas mendesak dalam sesi 50 menit dan beri jeda 10 menit.",
      ]);
    if (analysis.percent < 50)
      cards.push([
        "Mulai dari langkah kecil",
        "Tandai satu tugas kecil selesai hari ini untuk menaikkan progres dan motivasi.",
      ]);
    if (analysis.percent >= 75)
      cards.push([
        "Pertahankan konsistensi",
        "Progress sudah tinggi, gunakan jadwal AI untuk review dan finalisasi.",
      ]);
  }

  container.innerHTML = cards
    .map(
      ([title, desc]) => `
      <div class="rounded-3xl bg-white/62 p-5">
        <b class="block text-lg">${escapeHTML(title)}</b>
        <p class="mt-1 text-[var(--muted)]">${escapeHTML(desc)}</p>
      </div>
    `,
    )
    .join("");
}

function renderRiskAnalysis() {
  const container = $("#riskAnalysis");
  const active = tasks.filter((task) => !task.done);
  const overdue = active.filter(
    (task) => AIEngine.deadlineInfo(task.deadline).diffDays < 0,
  ).length;
  const today = active.filter(
    (task) => AIEngine.deadlineInfo(task.deadline).diffDays === 0,
  ).length;
  const soon = active.filter((task) => {
    const days = AIEngine.deadlineInfo(task.deadline).diffDays;
    return days > 0 && days <= 3;
  }).length;
  const safe = active.length - overdue - today - soon;

  const rows = [
    ["Terlambat", overdue, "bg-rose-500"],
    ["Hari ini", today, "bg-orange-500"],
    ["≤ 3 hari", soon, "bg-amber-500"],
    ["Aman", safe, "bg-emerald-500"],
  ];

  container.innerHTML = rows
    .map(
      ([label, value, color]) => `
      <div>
        <div class="mb-1 flex justify-between text-sm font-bold"><span>${label}</span><span>${value}</span></div>
        <div class="h-3 overflow-hidden rounded-full bg-white/70"><div class="h-full ${color}" style="width:${active.length ? Math.round((value / active.length) * 100) : 0}%"></div></div>
      </div>
    `,
    )
    .join("");
}

function renderCategoryChart() {
  const container = $("#categoryChart");
  const groups = tasks.reduce((acc, task) => {
    acc[task.subject] = (acc[task.subject] || 0) + 1;
    return acc;
  }, {});
  const entries = Object.entries(groups).sort((a, b) => b[1] - a[1]);
  const total = Math.max(1, tasks.length);

  if (!entries.length) {
    container.innerHTML = `<div class="rounded-3xl bg-white/62 p-5">Belum ada kategori tugas.</div>`;
    return;
  }

  container.innerHTML = entries
    .map(
      ([subject, count]) => `
      <div>
        <div class="mb-1 flex justify-between text-sm font-bold"><span>${escapeHTML(subject)}</span><span>${count}</span></div>
        <div class="h-3 overflow-hidden rounded-full bg-white/70"><div class="h-full bg-[var(--accent)]" style="width:${Math.round((count / total) * 100)}%"></div></div>
      </div>
    `,
    )
    .join("");
}

// ================= NOTIFICATIONS =================
function renderNotifications() {
  const container = $("#notificationBox");
  const active = tasks
    .filter((task) => !task.done)
    .map((task) => ({
      ...task,
      score: AIEngine.priorityScore(task),
      info: AIEngine.deadlineInfo(task.deadline),
    }))
    .filter((task) => task.info.diffDays <= 3 || task.score >= 70)
    .sort((a, b) => b.score - a.score);

  if (!active.length) {
    container.innerHTML = `
      <div class="rounded-3xl bg-white/62 p-5">
        <b class="text-lg">Tidak ada pengingat penting 🎉</b>
        <p class="mt-1 text-[var(--muted)]">Semua tugas masih aman atau sudah selesai.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = active
    .map(
      (task) => `
      <div class="rounded-3xl border-l-4 ${statusClass(task.info.status)} p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <b class="text-lg">${task.info.status === "danger" ? "🚨" : "⚠️"} ${escapeHTML(task.name)}</b>
          <span class="badge">Skor AI ${task.score}</span>
        </div>
        <p class="mt-2 text-[var(--muted)]">${escapeHTML(task.info.label)} • Deadline ${formatDeadline(task.deadline)}</p>
        <p class="mt-1">${escapeHTML(AIEngine.reason(task))}</p>
      </div>
    `,
    )
    .join("");
}

// ================= RENDER ALL =================
function renderAll() {
  sortTasks();
  saveTasks();
  generatedSchedule = AIEngine.generateSchedule(tasks);
  renderDashboard();
  renderProgress();
  renderEvaluation();
  renderNotifications();
}

// ================= EVENTS =================
function setupEvents() {
  $("#loginForm")?.addEventListener("submit", handleLogin);
  $("#registerForm")?.addEventListener("submit", handleRegister);
  $("#toRegister")?.addEventListener("click", () => showAuth("registerPage"));
  $("#toLogin")?.addEventListener("click", () => showAuth("loginPage"));
  $("#logoutBtn")?.addEventListener("click", handleLogout);
  $("#taskForm")?.addEventListener("submit", handleAddTask);

  $("#generateBtn")?.addEventListener("click", () => {
    buildSchedule();
    showToast("Jadwal AI berhasil digenerate ulang.", "success");
  });

  $("#searchTask")?.addEventListener("input", renderTaskList);
  $("#filterStatus")?.addEventListener("change", renderTaskList);

  $("#menuBtn")?.addEventListener("click", openSidebar);
  $("#closeSidebarBtn")?.addEventListener("click", closeSidebar);
  $("#sidebarOverlay")?.addEventListener("click", closeSidebar);
  window.addEventListener("resize", syncSidebarState);

  $$(".nav").forEach((item) => {
    item.addEventListener("click", () => {
      openPage(item.dataset.page);
      if (window.innerWidth < 1024) closeSidebar();
    });
  });

  document.addEventListener("click", (event) => {
    const jump = event.target.closest("[data-jump]");
    if (jump) openPage(jump.dataset.jump);

    const checkbox = event.target.closest(".taskCheck");
    if (checkbox) toggleTask(checkbox.dataset.id);

    const removeButton = event.target.closest(".removeBtn");
    if (removeButton) removeTask(removeButton.dataset.id);
  });
}

// ================= INIT =================
document.addEventListener("DOMContentLoaded", () => {
  setupEvents();

  const currentUser = getCurrentUser();
  if (currentUser) {
    updateProfile(currentUser);
    loadTasks();
    renderAll();
    openApp();
  } else {
    tasks = [];
    generatedSchedule = [];
    renderAll();
    showAuth("loginPage");
  }
});
