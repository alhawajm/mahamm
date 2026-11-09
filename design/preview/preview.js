/* Design-review fixture only: no accounts, network mutations, or persistence. */
const COPY = {
  en: {
    review: "Design review",
    reviewScope: "My Day + Capture · 28 Oct 2026 fixture",
    language: "Language",
    theme: "Theme",
    viewport: "Preview size",
    light: "Light",
    dark: "Dark",
    system: "System",
    desktop: "Desktop",
    phone: "Phone",
    myDay: "My Day",
    inbox: "Inbox",
    team: "Team",
    projects: "Projects",
    weeklyReview: "Weekly review",
    settings: "Settings",
    more: "More",
    add: "Add",
    addTask: "Add a task",
    capturePlaceholder: "Add a task… try: Prepare report @Ali Thursday",
    captureExample: "Try: Prepare report @Ali Thursday",
    search: "Search",
    notifications: "Notifications",
    profile: "Sara",
    job: "Graphic designer",
    greeting: "Good morning, Sara",
    date: "Wednesday 28 October",
    planTitle: "Plan your day",
    planDuration: "1 minute",
    plan: "Plan",
    reviewWaiting: "Waiting for your review",
    overdue: "Overdue",
    today: "Today",
    thisWeek: "This week",
    waiting: "Waiting on others",
    doneToday: "Done today",
    working: "Working on",
    inReview: "In review",
    start: "Start",
    markDone: "Mark done",
    reviewTask: "Review task",
    openTask: "Open task",
    newDate: "New date",
    actions: "More actions",
    weekGlance: "This week at a glance",
    newRequest: "New request",
    weekdays: ["Sun", "Mon", "Tue", "Wed", "Thu"],
    lateOne: "1 day late",
    lateTwo: "2 days late",
    allDone: "All done for today. Nice work.",
    nothing: "Nothing on your plate.",
    nothingHelp: "Add a task or check the Inbox.",
    task: "Task",
    captureLabel: "What needs doing?",
    moreDetails: "More details",
    requestedBy: "Requested by",
    description: "Description",
    checklist: "Checklist",
    private: "Private",
    privateHelp: "Only you can see this task.",
    close: "Close",
    cancel: "Cancel",
    remove: "Remove",
    you: "You",
    ali: "Ali",
    gala: "Gala 2026",
    thursday: "Thu 29 Oct",
    high: "High",
    urgent: "Urgent",
    titleError: "Add a task title.",
    added: "Task added",
    sent: "Added · Sent to Ali’s inbox",
    undo: "Undo",
    restored: "Change undone",
    saved: "Date updated",
    planFirst: "1 of 2 · Overdue first",
    planSecond: "2 of 2 · Pick today’s tasks",
    overdueHelp: "A small decision now makes the day clearer.",
    pickHelp: "Choose what you want to work on today.",
    continue: "Continue",
    startDay: "Start my day",
    planned: "Your day is planned",
    due: "Due",
    owner: "Owner",
    project: "Project",
    requested: "Requested by",
    done: "Done",
    approve: "Approve",
    offline: "You’re offline. Changes will sync.",
    offlinePreview: "Offline preview",
    skip: "Skip to today’s tasks",
    forthcoming: "Included in a later screen review",
    blocked: "Blocked",
    retry: "Try again",
    error: "Couldn’t add the task. Your text is still here.",
    selectDue: "Choose a new date",
    update: "Update",
    privateTask: "Private task",
    reviewApproved: "Review approved",
    statusUpdated: "Task updated",
    taskDetails: "Task details",
    checkItems: [
      "Prepare first design",
      "Check Arabic and English",
      "Export print files",
    ],
    sentTasks: ["Fix registration form", "Update event page"],
    doneTasks: [
      "Export sponsor logo pack",
      "Send social artwork",
      "Update event cover",
      "Share invitation draft",
    ],
    inboxItems: ["Sponsor list", "Event social artwork", "Brand asset update"],
  },
  ar: {
    review: "مراجعة التصميم",
    reviewScope: "يومي + إضافة مهمة · مثال 28 أكتوبر 2026",
    language: "اللغة",
    theme: "المظهر",
    viewport: "حجم المعاينة",
    light: "فاتح",
    dark: "داكن",
    system: "النظام",
    desktop: "كمبيوتر",
    phone: "هاتف",
    myDay: "يومي",
    inbox: "الوارد",
    team: "الفريق",
    projects: "المشاريع",
    weeklyReview: "مراجعة الأسبوع",
    settings: "الإعدادات",
    more: "المزيد",
    add: "إضافة",
    addTask: "إضافة مهمة",
    capturePlaceholder: "أضف مهمة… جرّب: تجهيز التقرير @علي الخميس",
    captureExample: "جرّب: تجهيز التقرير @علي الخميس",
    search: "بحث",
    notifications: "الإشعارات",
    profile: "سارة",
    job: "مصممة جرافيك",
    greeting: "صباح الخير، سارة",
    date: "الأربعاء 28 أكتوبر",
    planTitle: "خطط ليومك",
    planDuration: "دقيقة واحدة",
    plan: "تخطيط",
    reviewWaiting: "بانتظار مراجعتك",
    overdue: "متأخرة",
    today: "اليوم",
    thisWeek: "هذا الأسبوع",
    waiting: "بانتظار الآخرين",
    doneToday: "أُنجزت اليوم",
    working: "أعمل عليها",
    inReview: "قيد المراجعة",
    start: "بدء المهمة",
    markDone: "إنجاز المهمة",
    reviewTask: "مراجعة المهمة",
    openTask: "فتح المهمة",
    newDate: "تغيير الموعد",
    actions: "إجراءات أخرى",
    weekGlance: "هذا الأسبوع باختصار",
    newRequest: "طلب جديد",
    weekdays: ["أحد", "اثن", "ثلا", "أرب", "خمي"],
    lateOne: "متأخرة يومًا",
    lateTwo: "متأخرة يومين",
    allDone: "أنجزت كل مهام اليوم. عمل رائع.",
    nothing: "لا مهام لديك الآن.",
    nothingHelp: "أضف مهمة أو تفقّد الوارد.",
    task: "المهمة",
    captureLabel: "ما الذي تريد إنجازه؟",
    moreDetails: "تفاصيل إضافية",
    requestedBy: "بناءً على طلب",
    description: "الوصف",
    checklist: "قائمة تحقق",
    private: "خاصة",
    privateHelp: "هذه المهمة ظاهرة لك فقط.",
    close: "إغلاق",
    cancel: "إلغاء",
    remove: "إزالة",
    you: "أنت",
    ali: "علي",
    gala: "حفل 2026",
    thursday: "الخميس 29 أكتوبر",
    high: "عالية",
    urgent: "عاجلة",
    titleError: "أضف عنوانًا للمهمة.",
    added: "أُضيفت المهمة",
    sent: "أُضيفت المهمة إلى وارد علي",
    undo: "تراجع",
    restored: "تم التراجع",
    saved: "حُدّث الموعد",
    planFirst: "1 من 2 · المهام المتأخرة أولًا",
    planSecond: "2 من 2 · اختر مهام اليوم",
    overdueHelp: "قرار بسيط الآن يجعل يومك أوضح.",
    pickHelp: "اختر ما تريد العمل عليه اليوم.",
    continue: "متابعة",
    startDay: "ابدأ يومي",
    planned: "خُطّط ليومك",
    due: "الموعد",
    owner: "المسؤول",
    project: "المشروع",
    requested: "بناءً على طلب",
    done: "تم الإنجاز",
    approve: "اعتماد",
    offline: "لا يوجد اتصال. ستتم مزامنة التغييرات عند عودته.",
    offlinePreview: "معاينة دون اتصال",
    skip: "انتقل إلى مهام اليوم",
    forthcoming: "ضمن مراجعة الشاشات القادمة",
    blocked: "متوقفة",
    retry: "حاول مجددًا",
    error: "تعذّرت إضافة المهمة. نصّك محفوظ هنا.",
    selectDue: "اختر موعدًا جديدًا",
    update: "تحديث",
    privateTask: "مهمة خاصة",
    reviewApproved: "اعتُمدت المراجعة",
    statusUpdated: "حُدّثت المهمة",
    taskDetails: "تفاصيل المهمة",
    checkItems: [
      "تجهيز التصميم الأول",
      "مراجعة العربية والإنجليزية",
      "تصدير ملفات الطباعة",
    ],
    sentTasks: ["إصلاح نموذج التسجيل", "تحديث صفحة الحفل"],
    doneTasks: [
      "تصدير شعارات الرعاة",
      "إرسال تصاميم التواصل",
      "تحديث غلاف الحفل",
      "مشاركة مسودة الدعوة",
    ],
    inboxItems: ["قائمة الرعاة", "تصميم منشور الحفل", "تحديث الهوية البصرية"],
  },
};
const TITLES = {
  review: ["Review gala invitation", "مراجعة دعوة الحفل"],
  logos: ["Update sponsor logos", "تحديث شعارات الرعاة"],
  wording: ["Confirm invitation wording", "اعتماد نص الدعوة"],
  invitation: ["Design gala invitation", "تصميم دعوة الحفل"],
  social: ["Prepare social post", "تجهيز منشور التواصل"],
  banner: ["Resize event banner", "تعديل مقاس لافتة الحفل"],
  print: ["Send print files", "إرسال ملفات الطباعة"],
  signage: ["Design venue signage", "تصميم لوحات الموقع"],
  rsvp: ["Prepare RSVP reminder", "تجهيز تذكير بتأكيد الحضور"],
  campaign: ["Update campaign visuals", "تحديث تصاميم الحملة"],
};
const params = new URLSearchParams(location.search);
const state = {
  locale: params.get("lang") === "ar" ? "ar" : "en",
  theme: ["light", "dark", "system"].includes(params.get("theme"))
    ? params.get("theme")
    : "light",
  viewport: params.get("view") === "phone" ? "phone" : "desktop",
  planned: false,
  offline: false,
  expanded: new Set(),
  done: [],
  tasks: [
    { id: "review", group: "review", status: "review", date: "2026-10-28" },
    { id: "logos", group: "overdue", status: "todo", date: "2026-10-26" },
    { id: "wording", group: "overdue", status: "todo", date: "2026-10-27" },
    {
      id: "invitation",
      group: "today",
      status: "progress",
      date: "2026-10-28",
    },
    { id: "social", group: "today", status: "todo", date: "2026-10-28" },
    { id: "banner", group: "today", status: "todo", date: "2026-10-28" },
    { id: "print", group: "today", status: "todo", date: "2026-10-28" },
    { id: "signage", group: "week", status: "todo", date: "2026-10-29" },
    { id: "rsvp", group: "week", status: "todo", date: "2026-10-29" },
    { id: "campaign", group: "week", status: "todo", date: "2026-10-29" },
  ],
};
const t = (key) => COPY[state.locale][key];
const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const title = (task) =>
  task.title || TITLES[task.id]?.[state.locale === "ar" ? 1 : 0] || "";
function icon(name, small = false) {
  return `<span class="icon${small ? " small" : ""}" aria-hidden="true">${window.MAHAMM_ICONS?.[name] || ""}</span>`;
}
const btn = (label, action, style = "", attrs = "") =>
  `<button type="button" class="btn ${style}" data-action="${action}" ${attrs}>${escapeHtml(label)}</button>`;
const iconButton = (glyph, label, action, attrs = "") =>
  `<button type="button" class="icon-btn" aria-label="${escapeHtml(label)}" data-action="${action}" ${attrs}>${icon(glyph)}</button>`;
function applyPreferences() {
  document.documentElement.lang = state.locale;
  document.documentElement.dir = state.locale === "ar" ? "rtl" : "ltr";
  if (state.theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = state.theme;
  document
    .getElementById("app-frame")
    .classList.toggle("is-phone", state.viewport === "phone");
}
function controls() {
  document.getElementById("preview-controls").innerHTML =
    `<header class="preview-controls"><div class="review-title"><img src="../brand/raedat-app-icon.svg" alt=""><span>${t("review")}<small>${t("reviewScope")}</small></span></div><div class="review-options"><select id="locale-control" aria-label="${t("language")}"><option value="en" ${state.locale === "en" ? "selected" : ""}>English</option><option value="ar" ${state.locale === "ar" ? "selected" : ""}>العربية</option></select><select id="theme-control" aria-label="${t("theme")}">${["light", "dark", "system"].map((x) => `<option value="${x}" ${state.theme === x ? "selected" : ""}>${t(x)}</option>`).join("")}</select><select id="viewport-control" class="viewport-select" aria-label="${t("viewport")}">${["desktop", "phone"].map((x) => `<option value="${x}" ${state.viewport === x ? "selected" : ""}>${t(x)}</option>`).join("")}</select></div></header>`;
  for (const [id, key] of [
    ["locale-control", "locale"],
    ["theme-control", "theme"],
    ["viewport-control", "viewport"],
  ])
    document.getElementById(id).onchange = (e) => {
      state[key] = e.target.value;
      render();
      document.getElementById(id)?.focus();
    };
}
function navItem(key, glyph, count = 0) {
  return `<button class="nav-link ${key === "myDay" ? "active" : ""}" type="button" ${key === "myDay" ? 'aria-current="page"' : "disabled"} ${key !== "myDay" ? `title="${t("forthcoming")}"` : ""}>${icon(glyph)}<span class="nav-label">${t(key)}</span>${count ? `<span class="count">${count}</span>` : ""}</button>`;
}
function taskRow(task) {
  const name = escapeHtml(title(task)),
    progress = task.status === "progress",
    review = task.status === "review";
  const statusAction = review ? "task-detail" : progress ? "complete" : "start";
  const statusLabel = review
    ? t("reviewTask")
    : progress
      ? t("markDone")
      : t("start");
  const glyph = review ? "eye" : progress ? "circle-dot" : "circle";
  const due =
    task.group === "overdue"
      ? `<span class="signal late">${icon("clock-alert", true)}${task.id === "logos" ? t("lateTwo") : t("lateOne")}</span>`
      : `<span>${task.date === "2026-10-28" ? t("today") : t("thursday")}</span>`;
  return `<div class="task-wrap"><div class="task-row ${progress ? "in-progress" : ""}" data-task="${task.id}"><button class="task-status ${task.status}" type="button" aria-label="${escapeHtml(statusLabel + " · " + title(task))}" data-action="${statusAction}" data-id="${task.id}">${icon(glyph)}</button><button class="task-text" type="button" data-action="task-detail" data-id="${task.id}"><span class="task-title" dir="auto">${name}</span><span class="task-meta"><span>${t("gala")}</span><span aria-hidden="true">·</span>${due}${progress ? `<span class="signal working">${t("working")}</span>` : review ? `<span class="signal review">${t("inReview")}</span>` : ""}${task.id === "invitation" ? "<span>3/7</span>" : ""}</span></button><span class="task-more">${iconButton("ellipsis", t("actions") + " · " + title(task), "task-detail", `data-id="${task.id}"`)}</span></div>${task.group === "overdue" ? `<div class="quick-decisions">${btn(t("today"), "due-today", "", `data-id="${task.id}"`)}${btn(t("newDate"), "date", "", `data-id="${task.id}"`)}</div>` : ""}</div>`;
}
function section(group, label) {
  const tasks = state.tasks.filter((x) => x.group === group);
  if (!tasks.length) return "";
  return `<section class="task-section" aria-labelledby="heading-${group}"><div class="section-heading ${group === "overdue" ? "danger" : ""}"><h2 id="heading-${group}">${t(label)}</h2><span class="count">${tasks.length}</span></div><div class="task-list">${tasks.map(taskRow).join("")}</div></section>`;
}
function collapsed(key, count, items) {
  const open = state.expanded.has(key);
  return `<section><button type="button" class="collapsed-section" data-action="expand" data-key="${key}" aria-expanded="${open}" aria-controls="collapse-${key}">${icon(state.locale === "ar" ? "chevron-left" : "chevron-right", true)}<span>${t(key)}</span><span class="count">${count}</span></button><div id="collapse-${key}" class="collapse-content" ${open ? "" : "hidden"}>${items.map((s) => `<div class="inbox-item" dir="auto">${escapeHtml(s)}</div>`).join("")}</div></section>`;
}
function weekCard() {
  return `<aside class="week-card" aria-label="${t("weekGlance")}"><h2>${t("weekGlance")}</h2><div class="week-strip">${t(
    "weekdays",
  )
    .map(
      (day, i) =>
        `<div class="day-cell ${i === 3 ? "current" : ""}"><span>${day}</span><strong>${25 + i}</strong></div>`,
    )
    .join(
      "",
    )}</div><div class="inbox-preview"><h2>${t("inbox")} <span class="count">3</span></h2>${t(
    "inboxItems",
  )
    .map(
      (s) =>
        `<div class="inbox-item">${s}<small>${t("newRequest")}</small></div>`,
    )
    .join("")}</div></aside>`;
}
function bottomNav() {
  return `<nav class="bottom-nav" aria-label="${t("myDay")}">${[
    ["myDay", "sun"],
    ["inbox", "inbox"],
    ["add", "plus"],
    ["team", "users"],
    ["more", "ellipsis"],
  ]
    .map(
      ([key, glyph]) =>
        `<button type="button" class="bottom-item ${key === "myDay" ? "active" : ""} ${key === "add" ? "capture" : ""}" ${key === "add" ? 'data-action="capture"' : key === "myDay" ? 'aria-current="page"' : `disabled title="${t("forthcoming")}"`} aria-label="${key === "add" ? t("addTask") : t(key)}">${key === "add" ? `<span class="capture-circle">${icon(glyph)}</span>` : icon(glyph)}<span>${t(key)}</span></button>`,
    )
    .join("")}</nav>`;
}
function render() {
  applyPreferences();
  controls();
  document.getElementById("app").innerHTML =
    `<a class="skip-link" href="#daily-tasks">${t("skip")}</a><div class="app-layout"><aside class="sidebar"><div class="identity"><img class="wordmark" src="../brand/${state.theme === "dark" || (state.theme === "system" && matchMedia("(prefers-color-scheme:dark)").matches) ? "raedat-wordmark-white.svg" : "raedat-wordmark.svg"}" alt="Raedat · رائدات"><strong>${state.locale === "ar" ? "مهام" : "Mahamm"}</strong></div><nav class="navigation" aria-label="${t("myDay")}">${navItem("myDay", "sun")}${navItem("inbox", "inbox", 3)}${navItem("team", "users")}${navItem("projects", "folder")}${navItem("weeklyReview", "calendar-days")}</nav><div class="spacer"></div>${navItem("settings", "ellipsis")}<div class="profile"><span class="avatar" aria-hidden="true">${state.locale === "ar" ? "س" : "S"}</span><span>${t("profile")}<small>${t("job")}</small></span></div></aside><div class="app-main"><div class="topbar"><button type="button" class="capture-bar" data-action="capture">${icon("plus")}<span>${t("capturePlaceholder")}</span><span class="hint" aria-hidden="true">N</span></button>${iconButton("search", t("search"), "search", "disabled")}${iconButton("bell", t("notifications"), "notifications")}</div>${state.offline ? `<div class="offline-banner">${icon("clock-alert", true)}${t("offline")}</div>` : ""}<div class="workspace"><main class="daily-scroll" id="daily-tasks" tabindex="-1"><div class="daily-content"><div class="greeting"><div><h1>${t("greeting")}</h1><time datetime="2026-10-28">${t("date")}</time></div><span class="phone-bell">${iconButton("bell", t("notifications"), "notifications")}</span></div>${!state.planned ? `<section class="plan-card" aria-label="${t("planTitle")}"><div><strong>${t("planTitle")}</strong><p>${t("planDuration")}</p></div>${btn(t("plan"), "plan", "primary")}</section>` : ""}${section("review", "reviewWaiting")}${section("overdue", "overdue")}${section("today", "today")}${section("week", "thisWeek")}${!state.tasks.length ? `<section class="all-done">${icon("circle-check")}<h2>${t("allDone")}</h2><p>${t("nothingHelp")}</p></section>` : ""}${collapsed("waiting", 2, t("sentTasks"))}${collapsed("doneToday", 4 + state.done.length, [...state.done.map(title), ...t("doneTasks")])}</div></main>${weekCard()}</div>${bottomNav()}</div></div>`;
}
let restoreFocus = null,
  toastTimer = null,
  undoAction = null,
  activeDialog = null;
function closeDialog() {
  if (activeDialog) {
    activeDialog.close();
    activeDialog.remove();
    activeDialog = null;
  }
  const focus = restoreFocus;
  if (focus?.isConnected) focus.focus();
  else
    [...document.querySelectorAll('[data-action="capture"]')]
      .find(
        (element) => element.getClientRects().length > 0 && !element.disabled,
      )
      ?.focus();
}
function dialog(label, body, focusId) {
  if (activeDialog) closeDialog();
  restoreFocus = document.activeElement;
  const node = document.createElement("dialog");
  node.id = "active-dialog";
  node.setAttribute("aria-labelledby", "dialog-title");
  node.innerHTML = `<div class="dialog-content"><div class="dialog-header"><h2 id="dialog-title">${escapeHtml(label)}</h2>${iconButton("x", t("close"), "close-dialog")}</div>${body}</div>`;
  document.getElementById("dialog-root").append(node);
  activeDialog = node;
  node.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeDialog();
  });
  node.showModal();
  queueMicrotask(() => {
    if (focusId) node.querySelector("#" + focusId)?.focus();
  });
  return node;
}
function clearToast() {
  document.getElementById("toast-root").innerHTML = "";
  document.getElementById("dialog-toast")?.remove();
}
function toast(message, undo = null) {
  clearTimeout(toastTimer);
  clearToast();
  undoAction = undo;
  let host = document.getElementById("toast-root");
  if (activeDialog) {
    host = document.createElement("div");
    host.id = "dialog-toast";
    host.setAttribute("role", "status");
    host.setAttribute("aria-live", "polite");
    host.setAttribute("aria-atomic", "true");
    activeDialog.append(host);
  }
  host.innerHTML = `<div class="toast">${icon("circle-check")}<span>${escapeHtml(message)}</span>${undo ? btn(t("undo"), "undo") : ""}${iconButton("x", t("close"), "close-toast")}</div>`;
  toastTimer = setTimeout(() => {
    clearToast();
    undoAction = null;
  }, 5000);
}
let captureChips = [];
function parsedCapture(value) {
  const tokens = [];
  if (/@(?:Ali|علي)/i.test(value))
    tokens.push({
      type: "person",
      label: t("ali"),
      glyph: "users",
      pattern: "@(?:Ali|علي)",
    });
  if (/#(?:gala|الحفل)/i.test(value))
    tokens.push({
      type: "project",
      label: t("gala"),
      glyph: "folder",
      pattern: "#(?:gala|الحفل)",
    });
  if (/\b(?:tomorrow|thursday)\b|بكرة|بكره|الخميس/i.test(value))
    tokens.push({
      type: "date",
      label: t("thursday"),
      glyph: "calendar-days",
      pattern: "(?:tomorrow|thursday|بكرة|بكره|الخميس)",
    });
  if (/(?:^|\s)!!?(?:\s|$)/.test(value))
    tokens.push({
      type: "priority",
      label: value.includes("!!") ? t("urgent") : t("high"),
      glyph: "flag",
      pattern: "(?:^|\\s)!!?(?=\\s|$)",
    });
  return tokens;
}
function updateChips() {
  const input = document.getElementById("capture-input");
  if (!input) return;
  captureChips = parsedCapture(input.value);
  document.getElementById("capture-chips").innerHTML = captureChips
    .map(
      (c, i) =>
        `<span class="chip">${icon(c.glyph, true)}<bdi>${escapeHtml(c.label)}</bdi><button type="button" data-action="remove-chip" data-index="${i}" aria-label="${escapeHtml(t("remove") + " " + c.label)}">${icon("x", true)}</button></span>`,
    )
    .join("");
  document.getElementById("capture-submit").disabled = !input.value.trim();
}
function openCapture() {
  dialog(
    t("addTask"),
    `<form id="capture-form"><label class="field-label" for="capture-input">${t("captureLabel")}</label><textarea id="capture-input" class="capture-input" dir="auto" placeholder="${t("captureExample")}" autocomplete="off"></textarea><div id="capture-chips" class="chips"></div><button type="button" class="details-toggle" data-action="capture-details" aria-expanded="false" aria-controls="capture-details">${icon(state.locale === "ar" ? "chevron-left" : "chevron-right", true)}${t("moreDetails")}</button><div id="capture-details" class="capture-details" hidden><label><span class="field-label">${t("requestedBy")}</span><input type="text" dir="auto" value="${t("you")}"></label><label><span class="field-label">${t("description")}</span><textarea rows="2" dir="auto"></textarea></label><label><span class="field-label">${t("checklist")}</span><input type="text" dir="auto"></label><label class="check-label"><input type="checkbox" id="private-task"><span>${t("private")}<small class="muted"> · ${t("privateHelp")}</small></span></label></div><p id="capture-error" class="field-error" role="alert" hidden></p><div class="capture-footer"><button class="btn primary" type="submit" id="capture-submit" disabled>${t("add")}</button></div></form>`,
    "capture-input",
  );
  document.getElementById("capture-input").oninput = updateChips;
  document.getElementById("capture-input").onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (e.currentTarget.value.trim()) saveCapture();
    }
  };
  document.getElementById("capture-form").onsubmit = (e) => {
    e.preventDefault();
    saveCapture();
  };
}
function saveCapture() {
  const input = document.getElementById("capture-input");
  if (!input?.value.trim()) return;
  const raw = input.value.trim();
  let name = raw;
  for (const c of captureChips)
    name = name.replace(new RegExp(c.pattern, "gi"), " ");
  name = name.replace(/\s+/g, " ").trim() || raw;
  const assigned = captureChips.some((x) => x.type === "person");
  const old = [...state.tasks];
  if (!assigned)
    state.tasks.push({
      id: "local-" + Date.now(),
      title: name,
      group: "week",
      status: "todo",
      date: "2026-10-29",
    });
  input.value = "";
  updateChips();
  render();
  toast(assigned ? t("sent") : t("added"), () => {
    state.tasks = old;
    render();
  });
  input.focus();
}
function complete(id) {
  const task = state.tasks.find((x) => x.id === id);
  if (!task) return;
  const oldTasks = [...state.tasks],
    oldDone = [...state.done];
  state.tasks = state.tasks.filter((x) => x.id !== id);
  state.done.push(task);
  render();
  toast(task.status === "review" ? t("reviewApproved") : t("done"), () => {
    state.tasks = oldTasks;
    state.done = oldDone;
    render();
  });
}
function detail(id) {
  const task = state.tasks.find((x) => x.id === id);
  if (!task) return;
  dialog(
    t("taskDetails"),
    `<h3 class="task-title" dir="auto">${escapeHtml(title(task))}</h3><dl class="property-list"><dt>${t("owner")}</dt><dd>${t("profile")}</dd><dt>${t("project")}</dt><dd>${t("gala")}</dd><dt>${t("due")}</dt><dd><bdi>${task.date}</bdi></dd></dl><div class="task-checklist">${t(
      "checkItems",
    )
      .map(
        (x, i) =>
          `<label class="check-label"><input type="checkbox" ${i === 0 ? "checked" : ""}><span>${x}</span></label>`,
      )
      .join(
        "",
      )}</div><div class="capture-footer">${btn(task.status === "review" ? t("approve") : task.status === "progress" ? t("done") : t("start"), "detail-next", "primary", `data-id="${id}"`)}</div>`,
  );
}
function newDate(id) {
  const task = state.tasks.find((x) => x.id === id);
  if (!task) return;
  dialog(
    t("selectDue"),
    `<form id="date-form"><label class="field-label" for="new-date">${t("due")}</label><input class="date-input" type="date" id="new-date" value="2026-10-29" required><div class="capture-footer"><button type="submit" class="btn primary">${t("update")}</button>${btn(t("cancel"), "close-dialog")}</div></form>`,
    "new-date",
  );
  document.getElementById("date-form").onsubmit = (e) => {
    e.preventDefault();
    const value = document.getElementById("new-date").value;
    task.date = value;
    task.group = value === "2026-10-28" ? "today" : "week";
    closeDialog();
    render();
    toast(t("saved"));
  };
}
function plan(step = 1) {
  const overdue = state.tasks.filter((x) => x.group === "overdue");
  const body =
    step === 1 && overdue.length
      ? `<p class="plan-step">${t("planFirst")}</p><p class="dialog-copy">${t("overdueHelp")}</p><div class="plan-list">${overdue.map((task) => `<div class="plan-task"><span dir="auto">${escapeHtml(title(task))}</span><div>${btn(t("today"), "plan-today", "", `data-id="${task.id}"`)}${btn(t("newDate"), "date", "", `data-id="${task.id}"`)}</div></div>`).join("")}</div><div class="capture-footer">${btn(t("continue"), "plan-next", "primary")}</div>`
      : `<p class="plan-step">${t("planSecond")}</p><p class="dialog-copy">${t("pickHelp")}</p><div class="plan-list">${state.tasks
          .filter((x) => x.group !== "review")
          .map(
            (task) =>
              `<label class="check-label"><input type="checkbox" name="plan-task" value="${task.id}" ${task.group === "today" ? "checked" : ""}><span dir="auto">${escapeHtml(title(task))}</span></label>`,
          )
          .join(
            "",
          )}</div><div class="capture-footer">${btn(t("startDay"), "plan-save", "primary")}</div>`;
  dialog(t("planTitle"), body);
}
document.addEventListener("click", (e) => {
  const control = e.target.closest("[data-action]");
  if (!control) return;
  const action = control.dataset.action,
    id = control.dataset.id;
  if (action === "capture") openCapture();
  else if (action === "close-dialog") closeDialog();
  else if (action === "task-detail") detail(id);
  else if (action === "complete") complete(id);
  else if (action === "start") {
    const task = state.tasks.find((x) => x.id === id);
    if (task) {
      task.status = "progress";
      render();
      toast(t("statusUpdated"));
    }
  } else if (action === "due-today") {
    const task = state.tasks.find((x) => x.id === id);
    if (task) {
      task.date = "2026-10-28";
      task.group = "today";
      render();
      toast(t("saved"));
    }
  } else if (action === "date") newDate(id);
  else if (action === "expand") {
    const key = control.dataset.key;
    if (state.expanded.has(key)) state.expanded.delete(key);
    else state.expanded.add(key);
    render();
    document.querySelector(`[data-key="${key}"]`)?.focus();
  } else if (action === "capture-details") {
    const panel = document.getElementById("capture-details");
    panel.hidden = !panel.hidden;
    control.setAttribute("aria-expanded", String(!panel.hidden));
  } else if (action === "remove-chip") {
    const chip = captureChips[Number(control.dataset.index)],
      field = document.getElementById("capture-input");
    field.value = field.value
      .replace(new RegExp(chip.pattern, "gi"), " ")
      .replace(/\s+/g, " ")
      .trim();
    updateChips();
    field.focus();
  } else if (action === "undo") {
    const undo = undoAction;
    undoAction = null;
    undo?.();
    toast(t("restored"));
  } else if (action === "close-toast") {
    clearTimeout(toastTimer);
    clearToast();
  } else if (action === "plan") plan();
  else if (action === "plan-next") plan(2);
  else if (action === "plan-today") {
    const task = state.tasks.find((x) => x.id === id);
    if (task) {
      task.date = "2026-10-28";
      task.group = "today";
    }
    plan();
    render();
  } else if (action === "plan-save") {
    const selected = [
      ...document.querySelectorAll('[name="plan-task"]:checked'),
    ].map((x) => x.value);
    for (const task of state.tasks)
      if (selected.includes(task.id)) task.group = "today";
    state.planned = true;
    closeDialog();
    render();
    toast(t("planned"));
  } else if (action === "detail-next") {
    const task = state.tasks.find((x) => x.id === id);
    closeDialog();
    if (task?.status === "todo") {
      task.status = "progress";
      render();
      toast(t("statusUpdated"));
    } else complete(id);
  } else if (action === "notifications")
    dialog(
      t("notifications"),
      `<div class="plan-list">${t("inboxItems")
        .map(
          (x) =>
            `<div class="plan-task">${escapeHtml(x)}<p class="muted">${t("newRequest")}</p></div>`,
        )
        .join("")}</div>`,
    );
});
document.addEventListener("keydown", (e) => {
  if (
    activeDialog ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.target.closest("input,textarea,select,[contenteditable]")
  )
    return;
  if (["n", "N", "/"].includes(e.key)) {
    e.preventDefault();
    openCapture();
  }
});
window.addEventListener("offline", () => {
  state.offline = true;
  render();
});
window.addEventListener("online", () => {
  state.offline = false;
  render();
});
render();
