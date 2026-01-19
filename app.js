/* 日程管家 - 单文件无依赖实现
 * - 日程：一次/重复（每天/工作日/每周），可完成/编辑/删除
 * - 提醒：到点语音播报（speechSynthesis），弹窗 toast，可选系统通知
 * - 存储：localStorage
 */

const STORAGE_KEY = "schedule-butler:v1";
const SETTINGS_KEY = "schedule-butler:settings:v1";
const THEME_KEY = "schedule-butler:theme:v1";

/** @typedef {{id:string,title:string,notes:string,date:string,time:string,repeat:"none"|"daily"|"weekdays"|"weekly",repeatEnd?:string,doneAt?:string|null,createdAt:number,updatedAt:number}} Schedule */
/** @typedef {{voiceURI:string|null,rate:number,pitch:number,leadSeconds:number,repeatTimes:number,enableNotifications:boolean,testText:string}} Settings */

const $ = (sel) => /** @type {HTMLElement} */ (document.querySelector(sel));
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const el = {
  nowTime: $("#nowTime"),
  nowDate: $("#nowDate"),
  todaySummary: $("#todaySummary"),
  statPending: $("#statPending"),
  statDone: $("#statDone"),
  statNext: $("#statNext"),

  scheduleList: $("#scheduleList"),
  emptyState: $("#emptyState"),
  timeline: $("#timeline"),

  q: $("#q"),
  filterDate: $("#filterDate"),
  filterStatus: $("#filterStatus"),
  tabUpcoming: $("#tabUpcoming"),
  tabAll: $("#tabAll"),
  emptyTitle: $("#emptyTitle"),
  emptySubtitle: $("#emptySubtitle"),

  btnAdd: $("#btnAdd"),
  btnSettings: $("#btnSettings"),
  btnTheme: $("#btnTheme"),
  btnExport: $("#btnExport"),
  btnImport: $("#btnImport"),
  importFile: $("#importFile"),

  toastHost: $("#toastHost"),

  dlgEdit: $("#dlgEdit"),
  editForm: $("#editForm"),
  dlgTitle: $("#dlgTitle"),
  editId: $("#editId"),
  editTitle: $("#editTitle"),
  editDate: $("#editDate"),
  editTime: $("#editTime"),
  editNotes: $("#editNotes"),
  editRepeat: $("#editRepeat"),
  editRepeatEnd: $("#editRepeatEnd"),
  btnDelete: $("#btnDelete"),

  dlgSettings: $("#dlgSettings"),
  voiceSelect: $("#voiceSelect"),
  voiceRate: $("#voiceRate"),
  voicePitch: $("#voicePitch"),
  voiceRateVal: $("#voiceRateVal"),
  voicePitchVal: $("#voicePitchVal"),
  testText: $("#testText"),
  btnTestVoice: $("#btnTestVoice"),
  btnStopVoice: $("#btnStopVoice"),
  leadSeconds: $("#leadSeconds"),
  repeatTimes: $("#repeatTimes"),
  enableNotifications: $("#enableNotifications"),
  btnAskNotify: $("#btnAskNotify"),
  btnTestNotify: $("#btnTestNotify"),
  btnReset: $("#btnReset"),
};

/** @type {Settings} */
let settings = loadSettings();

/** @type {Schedule[]} */
let schedules = loadSchedules();

/** @type {"upcoming"|"all"} */
let listMode = "upcoming";

/** 记录提醒过的实例，避免重复播报（key: instanceId） */
const fired = new Map();

/** speech voices */
let voices = [];
let voicesReady = false;

/** 上次提醒检查时间（用于后台/卡顿补触发） */
let lastReminderCheckAt = Date.now();

let modalEdit = null;
let modalSettings = null;

function systemPrefersDark() {
  return Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

function getThemePref() {
  try {
    const t = localStorage.getItem(THEME_KEY) || "system";
    if (t === "light" || t === "dark" || t === "system") return t;
    return "system";
  } catch {
    return "system";
  }
}

function setThemePref(t) {
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {}
}

function applyTheme() {
  const t = getThemePref();
  const theme = t === "system" ? (systemPrefersDark() ? "dark" : "light") : t;
  document.documentElement.setAttribute("data-bs-theme", theme);
  if (el.btnTheme) {
    const label = t === "system" ? "跟随系统" : t === "dark" ? "深色" : "浅色";
    el.btnTheme.textContent = `主题：${label}`;
  }
}

function ensureBootstrapModals() {
  const bs = window.bootstrap;
  if (!bs?.Modal) return;
  if (el.dlgEdit && !modalEdit) modalEdit = bs.Modal.getOrCreateInstance(el.dlgEdit);
  if (el.dlgSettings && !modalSettings) modalSettings = bs.Modal.getOrCreateInstance(el.dlgSettings);
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatHM(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatHMS(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function parseYmd(ymd) {
  const [y, m, dd] = ymd.split("-").map((x) => Number(x));
  return new Date(y, m - 1, dd, 0, 0, 0, 0);
}

function dateAddDays(d, days) {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
}

function clamp(n, a, b) {
  return Math.min(b, Math.max(a, n));
}

function uid() {
  // 够用的短 id
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function loadSchedules() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(Boolean)
      .map((s) => ({
        id: String(s.id || uid()),
        title: String(s.title || ""),
        notes: String(s.notes || ""),
        date: String(s.date || formatDate(new Date())),
        time: String(s.time || "09:00:00"),
        repeat: s.repeat === "daily" || s.repeat === "weekdays" || s.repeat === "weekly" ? s.repeat : "none",
        repeatEnd: s.repeatEnd ? String(s.repeatEnd) : "",
        doneAt: s.doneAt ? String(s.doneAt) : null,
        createdAt: Number(s.createdAt || Date.now()),
        updatedAt: Number(s.updatedAt || Date.now()),
      }));
  } catch {
    return [];
  }
}

function saveSchedules() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(schedules));
}

function defaultSettings() {
  /** @type {Settings} */
  return {
    voiceURI: null,
    rate: 1,
    pitch: 1,
    leadSeconds: 0,
    repeatTimes: 2,
    enableNotifications: false,
    testText: "到时间了，现在是 {{time}}。请开始：{{title}}。",
  };
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const base = defaultSettings();
    if (!raw) return base;
    const x = JSON.parse(raw);
    return {
      voiceURI: x.voiceURI ? String(x.voiceURI) : null,
      rate: clamp(Number(x.rate ?? base.rate), 0.7, 1.3),
      pitch: clamp(Number(x.pitch ?? base.pitch), 0.8, 1.2),
      leadSeconds: clamp(Number(x.leadSeconds ?? base.leadSeconds), 0, 300),
      repeatTimes: clamp(Number(x.repeatTimes ?? base.repeatTimes), 1, 5),
      enableNotifications: Boolean(x.enableNotifications ?? base.enableNotifications),
      testText: String(x.testText ?? base.testText),
    };
  } catch {
    return defaultSettings();
  }
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function toastActionBtnClass(variant) {
  if (variant === "btn-primary") return "btn btn-primary btn-sm";
  if (variant === "btn-danger") return "btn btn-outline-danger btn-sm";
  return "btn btn-outline-secondary btn-sm";
}

function toast(title, subtitle, opts = {}) {
  const t = document.createElement("div");
  t.className = "toast sb-toast sb-toast-enter show";
  t.setAttribute("role", "alert");
  t.setAttribute("aria-live", "assertive");
  t.setAttribute("aria-atomic", "true");

  const header = document.createElement("div");
  header.className = "toast-header";
  const strong = document.createElement("strong");
  strong.className = "me-auto";
  strong.textContent = title;
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "btn-close";
  closeBtn.setAttribute("aria-label", "关闭");
  closeBtn.addEventListener("click", () => t.remove());
  header.appendChild(strong);
  header.appendChild(closeBtn);

  const body = document.createElement("div");
  body.className = "toast-body";
  if (subtitle) {
    const p = document.createElement("div");
    p.textContent = subtitle;
    body.appendChild(p);
  }
  if (opts.actions?.length) {
    const act = document.createElement("div");
    act.className = "d-flex flex-wrap justify-content-end gap-2 mt-2";
    for (const a of opts.actions) {
      const b = document.createElement("button");
      b.className = toastActionBtnClass(a.variant || "btn-ghost");
      b.type = "button";
      b.textContent = a.label;
      b.addEventListener("click", () => {
        try {
          a.onClick?.();
        } finally {
          t.remove();
        }
      });
      act.appendChild(b);
    }
    body.appendChild(act);
  }

  t.appendChild(header);
  t.appendChild(body);
  el.toastHost.appendChild(t);

  const timeout = typeof opts.timeout === "number" ? opts.timeout : 9000;
  if (timeout > 0) setTimeout(() => t.remove(), timeout);
}

function stopSpeaking() {
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // ignore
  }
}

function pickNiceDefaultVoiceURI() {
  if (!voices.length) return null;

  // 优先：中文普通话/中国
  const prefer = voices.find((v) => /zh/i.test(v.lang) && /(cn|china|mandarin|普通话|国语)/i.test(v.name + " " + v.voiceURI));
  if (prefer) return prefer.voiceURI;

  const zh = voices.find((v) => /zh/i.test(v.lang));
  if (zh) return zh.voiceURI;

  // 否则用默认 voice
  const def = voices.find((v) => v.default);
  return def ? def.voiceURI : voices[0].voiceURI;
}

function getSelectedVoice() {
  if (!voices.length) return null;
  const uri = settings.voiceURI;
  if (uri) {
    const v = voices.find((x) => x.voiceURI === uri);
    if (v) return v;
  }
  return voices.find((x) => x.default) || voices[0];
}

function renderVoices() {
  el.voiceSelect.innerHTML = "";
  for (const v of voices) {
    const opt = document.createElement("option");
    opt.value = v.voiceURI;
    const tag = [];
    if (v.default) tag.push("默认");
    if (/zh/i.test(v.lang)) tag.push("中文");
    opt.textContent = `${v.name} (${v.lang})${tag.length ? " · " + tag.join(" / ") : ""}`;
    el.voiceSelect.appendChild(opt);
  }
  if (!settings.voiceURI) settings.voiceURI = pickNiceDefaultVoiceURI();
  const selected = getSelectedVoice();
  if (selected) el.voiceSelect.value = selected.voiceURI;
  saveSettings();
}

function ensureVoicesReady() {
  try {
    voices = window.speechSynthesis?.getVoices?.() || [];
    if (voices.length) {
      voicesReady = true;
      renderVoices();
    }
  } catch {
    // ignore
  }
}

function speak(text, opts = {}) {
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
    toast("无法语音播报", "当前浏览器不支持 Web Speech 语音合成（speechSynthesis）。");
    return false;
  }
  if (!text?.trim()) return false;

  stopSpeaking();
  const u = new SpeechSynthesisUtterance(text);
  const v = getSelectedVoice();
  if (v) u.voice = v;
  u.rate = clamp(settings.rate, 0.7, 1.3);
  u.pitch = clamp(settings.pitch, 0.8, 1.2);
  u.volume = 1;

  try {
    synth.speak(u);
    return true;
  } catch (e) {
    toast("语音播报失败", String(e?.message || e));
    return false;
  }
}

function notificationSupported() {
  return typeof Notification !== "undefined";
}

async function askNotificationPermission() {
  if (!notificationSupported()) {
    toast("不支持系统通知", "当前浏览器不支持 Notification API。");
    return;
  }
  try {
    const p = await Notification.requestPermission();
    toast("通知权限结果", `当前状态：${p}`);
  } catch (e) {
    toast("申请失败", String(e?.message || e));
  }
}

function sendNotification(title, body) {
  if (!settings.enableNotifications) return;
  if (!notificationSupported()) return;
  if (Notification.permission !== "granted") return;
  try {
    new Notification(title, { body });
  } catch {
    // ignore
  }
}

function normalizeTime(t) {
  // 允许 HH:MM 或 HH:MM:SS
  const parts = String(t || "").split(":").map((x) => Number(x));
  const hh = clamp(parts[0] || 0, 0, 23);
  const mm = clamp(parts[1] || 0, 0, 59);
  const ss = clamp(parts[2] || 0, 0, 59);
  return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

function scheduleToDateTime(s, dateOverrideYmd = null) {
  const ymd = dateOverrideYmd || s.date;
  const [hh, mm, ss] = normalizeTime(s.time).split(":").map((x) => Number(x));
  const base = parseYmd(ymd);
  base.setHours(hh, mm, ss, 0);
  return base;
}

function isWeekday(d) {
  const day = d.getDay(); // 0 Sun .. 6 Sat
  return day >= 1 && day <= 5;
}

function occursOnDate(s, ymd) {
  // ymd 是当天日期，判断这条 schedule 是否在这一天生效（考虑重复）
  const target = parseYmd(ymd);
  const start = parseYmd(s.date);
  const repeatEnd = s.repeatEnd ? parseYmd(s.repeatEnd) : null;

  if (target < start) return false;
  if (repeatEnd && target > repeatEnd) return false;

  if (s.repeat === "none") return ymd === s.date;
  if (s.repeat === "daily") return true;
  if (s.repeat === "weekdays") return isWeekday(target);
  if (s.repeat === "weekly") {
    // 同星期几
    return target.getDay() === start.getDay();
  }
  return false;
}

function instanceId(s, ymd) {
  return `${s.id}@${ymd}`;
}

function getInstanceDone(s, ymd) {
  // doneAt 存一个时间戳字符串，但我们按天实例判定：doneAt 的日期 == ymd 即视为当天实例完成
  if (!s.doneAt) return false;
  const d = new Date(s.doneAt);
  return formatDate(d) === ymd;
}

function markInstanceDone(s, ymd, done) {
  if (done) {
    s.doneAt = new Date().toISOString();
  } else {
    // 如果取消完成，只在 doneAt 是当日的情况下清空
    if (s.doneAt) {
      const d = new Date(s.doneAt);
      if (formatDate(d) === ymd) s.doneAt = null;
    }
  }
  s.updatedAt = Date.now();
}

function upcomingWindowDays() {
  // “即将到来”展示近 7 天
  return 7;
}

function buildInstances(rangeDays = 7) {
  const now = new Date();
  const out = [];
  for (let dayOffset = -1; dayOffset <= rangeDays; dayOffset++) {
    const d = dateAddDays(now, dayOffset);
    const ymd = formatDate(d);
    for (const s of schedules) {
      if (!occursOnDate(s, ymd)) continue;
      const when = scheduleToDateTime(s, ymd);
      out.push({
        instanceId: instanceId(s, ymd),
        ymd,
        when,
        schedule: s,
        done: getInstanceDone(s, ymd),
      });
    }
  }
  out.sort((a, b) => a.when - b.when);
  return out;
}

function renderNow() {
  const now = new Date();
  el.nowTime.textContent = formatHMS(now);
  const weekday = ["周日","周一","周二","周三","周四","周五","周六"][now.getDay()];
  el.nowDate.textContent = `${formatDate(now)} ${weekday}`;
}

function getFilters() {
  const q = el.q.value.trim().toLowerCase();
  const date = el.filterDate.value || "";
  const status = el.filterStatus.value || "all";
  return { q, date, status };
}

function applyFilters(instances) {
  const { q, date, status } = getFilters();
  let list = instances;
  if (date) list = list.filter((x) => x.ymd === date);
  if (status === "pending") list = list.filter((x) => !x.done);
  if (status === "done") list = list.filter((x) => x.done);
  if (q) {
    list = list.filter((x) => {
      const s = x.schedule;
      return (
        s.title.toLowerCase().includes(q) ||
        (s.notes || "").toLowerCase().includes(q) ||
        (s.repeat || "").toLowerCase().includes(q)
      );
    });
  }
  if (listMode === "upcoming") {
    const now = new Date();
    list = list.filter((x) => x.when.getTime() >= now.getTime() - 30_000);
  }
  return list;
}

function humanRepeat(s) {
  if (s.repeat === "none") return "不重复";
  if (s.repeat === "daily") return "每天";
  if (s.repeat === "weekdays") return "工作日";
  if (s.repeat === "weekly") return "每周";
  return "不重复";
}

function renderList() {
  const instances = buildInstances(upcomingWindowDays());
  const list = applyFilters(instances);

  el.scheduleList.innerHTML = "";
  if (list.length === 0) {
    el.emptyState.hidden = false;
    if (schedules.length === 0) {
      if (el.emptyTitle) el.emptyTitle.textContent = "还没有日程";
      if (el.emptySubtitle) el.emptySubtitle.textContent = "点击右上角「新增日程」，到点会语音提醒你。";
    } else {
      if (el.emptyTitle) el.emptyTitle.textContent = "没有匹配结果";
      if (el.emptySubtitle) el.emptySubtitle.textContent = "可以试试清空筛选条件或切换「全部」。";
    }
  } else {
    el.emptyState.hidden = true;
  }

  for (const it of list) {
    const s = it.schedule;
    const row = document.createElement("div");
    row.className = "card shadow-sm sb-enter sb-schedule-card";

    const body = document.createElement("div");
    body.className = "card-body d-flex flex-column flex-md-row gap-3 align-items-start";

    const timebox = document.createElement("div");
    timebox.className = "text-center border rounded-3 bg-body-tertiary px-3 py-2 sb-timebox";
    timebox.style.minWidth = "92px";
    const hm = document.createElement("div");
    hm.className = "font-monospace fw-bold";
    hm.textContent = normalizeTime(s.time).slice(0, 5);
    const dt = document.createElement("div");
    dt.className = "small text-body-secondary";
    dt.textContent = it.ymd.slice(5);
    timebox.appendChild(hm);
    timebox.appendChild(dt);

    const mid = document.createElement("div");
    mid.className = "flex-grow-1";
    const title = document.createElement("div");
    title.className = "fw-bold";
    title.textContent = s.title;

    const badges = document.createElement("div");
    badges.className = "d-flex flex-wrap gap-2 mt-2";
    const b1 = document.createElement("span");
    b1.className = "badge text-bg-secondary";
    b1.textContent = humanRepeat(s) + (s.repeatEnd ? ` · 截止 ${s.repeatEnd}` : "");
    const b2 = document.createElement("span");
    const now = new Date();
    const diff = it.when.getTime() - now.getTime();
    let tag = "";
    let b2cls = "badge ";
    if (it.done) {
      tag = "已完成";
      b2cls += "text-bg-success";
    } else if (diff < -60_000) {
      tag = "已错过";
      b2cls += "text-bg-danger";
    } else if (diff <= 15 * 60_000) {
      tag = "即将开始";
      b2cls += "text-bg-warning";
    } else {
      tag = "待执行";
      b2cls += "text-bg-primary";
    }
    b2.className = b2cls;
    b2.textContent = tag;
    badges.appendChild(b1);
    badges.appendChild(b2);

    mid.appendChild(title);
    if (s.notes) {
      const notes = document.createElement("div");
      notes.className = "small text-body-secondary mt-1";
      notes.textContent = s.notes;
      mid.appendChild(notes);
    }
    mid.appendChild(badges);

    const actions = document.createElement("div");
    actions.className = "d-flex gap-2 ms-md-auto";

    const btnDone = document.createElement("button");
    btnDone.className = "btn btn-outline-secondary btn-sm";
    btnDone.type = "button";
    btnDone.title = it.done ? "取消完成" : "标记完成";
    btnDone.textContent = it.done ? "↩" : "✓";
    btnDone.addEventListener("click", () => {
      markInstanceDone(s, it.ymd, !it.done);
      saveSchedules();
      renderAll();
    });

    const btnEdit = document.createElement("button");
    btnEdit.className = "btn btn-outline-secondary btn-sm";
    btnEdit.type = "button";
    btnEdit.title = "编辑";
    btnEdit.textContent = "✎";
    btnEdit.addEventListener("click", () => openEditDialog(s));

    const btnSpeak = document.createElement("button");
    btnSpeak.className = "btn btn-outline-secondary btn-sm";
    btnSpeak.type = "button";
    btnSpeak.title = "立即播报一次";
    btnSpeak.textContent = "🔊";
    btnSpeak.addEventListener("click", () => {
      const now2 = new Date();
      const text = renderTemplate(settings.testText, {
        time: formatHM(now2),
        title: s.title,
      });
      speak(text);
    });

    const btnDel = document.createElement("button");
    btnDel.className = "btn btn-outline-danger btn-sm";
    btnDel.type = "button";
    btnDel.title = "删除该日程";
    btnDel.textContent = "🗑";
    btnDel.addEventListener("click", () => deleteScheduleNoConfirm(s.id));

    actions.appendChild(btnDone);
    actions.appendChild(btnEdit);
    actions.appendChild(btnSpeak);
    actions.appendChild(btnDel);

    body.appendChild(timebox);
    body.appendChild(mid);
    body.appendChild(actions);
    row.appendChild(body);
    el.scheduleList.appendChild(row);
  }
}

function renderTimeline() {
  const today = formatDate(new Date());
  const instances = buildInstances(0).filter((x) => x.ymd === today);
  // 24 rows
  el.timeline.innerHTML = "";
  for (let h = 0; h < 24; h++) {
    const row = document.createElement("div");
    row.className = "d-flex align-items-center gap-2";
    const hour = document.createElement("div");
    hour.className = "small text-body-secondary font-monospace";
    hour.style.minWidth = "56px";
    hour.style.textAlign = "right";
    hour.textContent = `${pad2(h)}:00`;
    const bar = document.createElement("div");
    bar.className = "sb-tbar flex-grow-1";

    const within = instances.filter((x) => x.when.getHours() === h);
    for (const x of within) {
      const dot = document.createElement("div");
      dot.className = "sb-tdot" + (x.done ? " done" : "");
      // minute position in bar
      const minute = x.when.getMinutes() + x.when.getSeconds() / 60;
      const left = (minute / 60) * 100;
      dot.style.left = `${left}%`;
      dot.title = `${normalizeTime(x.schedule.time)} · ${x.schedule.title}${x.done ? "（已完成）" : ""}`;
      bar.appendChild(dot);
    }
    row.appendChild(hour);
    row.appendChild(bar);
    el.timeline.appendChild(row);
  }
}

function renderStats() {
  const today = formatDate(new Date());
  const instances = buildInstances(0).filter((x) => x.ymd === today);
  const pending = instances.filter((x) => !x.done).length;
  const done = instances.filter((x) => x.done).length;
  el.statPending.textContent = String(pending);
  el.statDone.textContent = String(done);

  const now = new Date();
  const next = instances
    .filter((x) => !x.done)
    .filter((x) => x.when.getTime() >= now.getTime() - 30_000)
    .sort((a, b) => a.when - b.when)[0];

  el.statNext.textContent = next ? `${normalizeTime(next.schedule.time).slice(0, 5)} · ${next.schedule.title}` : "—";

  const weekday = ["周日","周一","周二","周三","周四","周五","周六"][new Date().getDay()];
  el.todaySummary.textContent = `今天（${today} ${weekday}）共 ${instances.length} 项`;
}

function renderAll() {
  renderStats();
  renderList();
  renderTimeline();
}

function openEditDialog(s = null) {
  ensureBootstrapModals();
  if (s) {
    el.dlgTitle.textContent = "编辑日程";
    el.editId.value = s.id;
    el.editTitle.value = s.title;
    el.editDate.value = s.date;
    el.editTime.value = normalizeTime(s.time);
    el.editNotes.value = s.notes || "";
    el.editRepeat.value = s.repeat || "none";
    el.editRepeatEnd.value = s.repeatEnd || "";
    el.btnDelete.hidden = false;
  } else {
    el.dlgTitle.textContent = "新增日程";
    el.editId.value = "";
    el.editTitle.value = "";
    const now = new Date();
    el.editDate.value = formatDate(now);
    // 默认下一个整 5 分钟
    const x = new Date(now);
    x.setSeconds(0, 0);
    x.setMinutes(x.getMinutes() + (5 - (x.getMinutes() % 5 || 5)));
    el.editTime.value = `${pad2(x.getHours())}:${pad2(x.getMinutes())}:00`;
    el.editNotes.value = "";
    el.editRepeat.value = "none";
    el.editRepeatEnd.value = "";
    el.btnDelete.hidden = true;
  }
  modalEdit?.show();
}

function validateEditForm() {
  const title = el.editTitle.value.trim();
  const date = el.editDate.value;
  const time = el.editTime.value;
  if (!title) return { ok: false, msg: "请填写「要做什么」。" };
  if (!date) return { ok: false, msg: "请选择日期。" };
  if (!time) return { ok: false, msg: "请选择时间。" };
  return { ok: true };
}

function upsertScheduleFromForm() {
  const v = validateEditForm();
  if (!v.ok) {
    toast("无法保存", v.msg || "表单不完整。");
    return false;
  }
  const id = el.editId.value || uid();
  const now = Date.now();
  const existing = schedules.find((x) => x.id === id);
  const next = /** @type {Schedule} */ ({
    id,
    title: el.editTitle.value.trim(),
    notes: el.editNotes.value.trim(),
    date: el.editDate.value,
    time: normalizeTime(el.editTime.value),
    repeat: el.editRepeat.value,
    repeatEnd: el.editRepeatEnd.value || "",
    doneAt: existing?.doneAt ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });

  if (existing) {
    Object.assign(existing, next);
  } else {
    schedules.push(next);
  }
  schedules.sort((a, b) => scheduleToDateTime(a).getTime() - scheduleToDateTime(b).getTime());
  saveSchedules();
  renderAll();
  toast("已保存", `${next.date} ${normalizeTime(next.time).slice(0, 5)} · ${next.title}`, { timeout: 2500 });
  return true;
}

function deleteSchedule(id) {
  const idx = schedules.findIndex((x) => x.id === id);
  if (idx >= 0) {
    const s = schedules[idx];
    schedules.splice(idx, 1);
    saveSchedules();
    renderAll();
    toast("已删除", s.title, { timeout: 2500 });
  }
}

function deleteScheduleNoConfirm(id) {
  const idx = schedules.findIndex((x) => x.id === id);
  if (idx < 0) return;
  const removed = schedules[idx];
  schedules.splice(idx, 1);
  saveSchedules();
  renderAll();
  toast("已删除", removed.title, {
    timeout: 4500,
    actions: [
      {
        label: "撤销",
        variant: "btn-ghost",
        onClick: () => {
          const insertAt = clamp(idx, 0, schedules.length);
          schedules.splice(insertAt, 0, removed);
          saveSchedules();
          renderAll();
          toast("已撤销", removed.title, { timeout: 2000 });
        },
      },
    ],
  });
}

function exportData() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    schedules,
    settings,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `日程管家导出-${formatDate(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function importDataFromFile(file) {
  const text = await file.text();
  const data = JSON.parse(text);
  if (!data || typeof data !== "object") throw new Error("文件格式不正确。");
  if (!Array.isArray(data.schedules)) throw new Error("缺少 schedules。");

  const imported = data.schedules.map((s) => ({
    id: String(s.id || uid()),
    title: String(s.title || ""),
    notes: String(s.notes || ""),
    date: String(s.date || formatDate(new Date())),
    time: normalizeTime(s.time || "09:00:00"),
    repeat: s.repeat === "daily" || s.repeat === "weekdays" || s.repeat === "weekly" ? s.repeat : "none",
    repeatEnd: s.repeatEnd ? String(s.repeatEnd) : "",
    doneAt: s.doneAt ? String(s.doneAt) : null,
    createdAt: Number(s.createdAt || Date.now()),
    updatedAt: Number(s.updatedAt || Date.now()),
  }));

  // 合并：按 id 覆盖
  const map = new Map(schedules.map((x) => [x.id, x]));
  for (const s of imported) map.set(s.id, s);
  schedules = Array.from(map.values());
  saveSchedules();

  if (data.settings) {
    // 仅导入部分设置（避免导入恶意字段）
    settings = {
      ...settings,
      voiceURI: data.settings.voiceURI ? String(data.settings.voiceURI) : settings.voiceURI,
      rate: clamp(Number(data.settings.rate ?? settings.rate), 0.7, 1.3),
      pitch: clamp(Number(data.settings.pitch ?? settings.pitch), 0.8, 1.2),
      leadSeconds: clamp(Number(data.settings.leadSeconds ?? settings.leadSeconds), 0, 300),
      repeatTimes: clamp(Number(data.settings.repeatTimes ?? settings.repeatTimes), 1, 5),
      enableNotifications: Boolean(data.settings.enableNotifications ?? settings.enableNotifications),
      testText: String(data.settings.testText ?? settings.testText),
    };
    saveSettings();
    renderSettings();
  }

  renderAll();
  toast("导入成功", `已导入/合并 ${imported.length} 条日程`, { timeout: 3500 });
}

function renderTemplate(tpl, vars) {
  return String(tpl || "")
    .replaceAll("{{time}}", vars.time ?? "")
    .replaceAll("{{title}}", vars.title ?? "");
}

function renderSettings() {
  el.voiceRate.value = String(settings.rate);
  el.voicePitch.value = String(settings.pitch);
  el.voiceRateVal.textContent = settings.rate.toFixed(2);
  el.voicePitchVal.textContent = settings.pitch.toFixed(2);
  el.leadSeconds.value = String(settings.leadSeconds);
  el.repeatTimes.value = String(settings.repeatTimes);
  el.enableNotifications.checked = settings.enableNotifications;
  el.testText.value = settings.testText;
  if (voicesReady) renderVoices();
}

function openSettingsDialog() {
  ensureBootstrapModals();
  renderSettings();
  modalSettings?.show();
}

function getNextTickDelayMs() {
  // 对齐到下一秒边界，减少漂移
  const now = Date.now();
  return 1000 - (now % 1000) + 5; // 轻微偏移，避免刚好卡边界
}

function shouldFireInstance(it, now, prev) {
  if (it.done) return false;
  const leadMs = settings.leadSeconds * 1000;
  const target = it.when.getTime() - leadMs;
  // 补提醒窗口：用于睡眠/后台导致错过时，恢复后仍能提醒
  const catchUpMs = 10 * 60_000; // 10 分钟
  // 常规：目标时间落在 (prev, now] 区间（含轻微容忍）
  const inNormalRange = target > prev - 300 && target <= now + 300;
  // 补触发：在 catchUpMs 内的“刚错过”的提醒，也触发一次
  const inCatchUpRange = target <= now && now - target <= catchUpMs;
  return inNormalRange || inCatchUpRange;
}

function buildReminderText(it) {
  const now = new Date();
  return renderTemplate(settings.testText, {
    time: formatHM(now),
    title: it.schedule.title,
  });
}

function fireReminder(it) {
  const key = it.instanceId;
  if (fired.has(key)) return;
  fired.set(key, Date.now());

  const whenText = `${it.ymd} ${normalizeTime(it.schedule.time).slice(0, 5)}`;
  const subtitle = `${whenText} · ${it.schedule.title}`;

  toast("到时间了", subtitle, {
    timeout: 0,
    actions: [
      {
        label: "已完成",
        variant: "btn-primary",
        onClick: () => {
          markInstanceDone(it.schedule, it.ymd, true);
          saveSchedules();
          renderAll();
        },
      },
      {
        label: "延后 5 分钟",
        variant: "btn-ghost",
        onClick: () => snooze(it, 5),
      },
      {
        label: "停止语音",
        variant: "btn-ghost",
        onClick: () => stopSpeaking(),
      },
    ],
  });

  sendNotification("到时间了", subtitle);

  const text = buildReminderText(it);
  // 重复播报：间隔 2.2s
  const times = clamp(settings.repeatTimes, 1, 5);
  let i = 0;
  const loop = () => {
    i += 1;
    speak(text);
    if (i < times) setTimeout(loop, 2200);
  };
  loop();
}

function snooze(it, minutes) {
  // 生成一条一次性“延后”日程（不修改原重复规则）
  const base = new Date(it.when);
  base.setMinutes(base.getMinutes() + minutes);
  const s = /** @type {Schedule} */ ({
    id: uid(),
    title: `（延后）${it.schedule.title}`,
    notes: it.schedule.notes || "",
    date: formatDate(base),
    time: `${pad2(base.getHours())}:${pad2(base.getMinutes())}:${pad2(base.getSeconds())}`,
    repeat: "none",
    repeatEnd: "",
    doneAt: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  schedules.push(s);
  saveSchedules();
  renderAll();
  toast("已延后", `${formatHM(base)} · ${s.title}`, { timeout: 2500 });
}

function reminderLoop() {
  const now = Date.now();
  const prev = lastReminderCheckAt;
  lastReminderCheckAt = now;
  // 只检查今天与明天，避免扫描过大
  const instances = buildInstances(1);
  for (const it of instances) {
    if (shouldFireInstance(it, now, prev)) fireReminder(it);
  }
  setTimeout(reminderLoop, getNextTickDelayMs());
}

function wireEvents() {
  el.btnAdd.addEventListener("click", () => openEditDialog(null));
  el.btnSettings.addEventListener("click", () => openSettingsDialog());

  el.editForm.addEventListener("submit", (e) => {
    e.preventDefault();
    // 回车提交时 submitter 可能为空：默认按“保存”处理
    const ok = upsertScheduleFromForm();
    if (!ok) return;
    ensureBootstrapModals();
    modalEdit?.hide();
  });

  el.btnDelete.addEventListener("click", () => {
    const id = el.editId.value;
    if (!id) return;
    deleteScheduleNoConfirm(id);
    ensureBootstrapModals();
    modalEdit?.hide();
  });

  const rerender = () => renderAll();
  el.q.addEventListener("input", rerender);
  el.filterDate.addEventListener("change", rerender);
  el.filterStatus.addEventListener("change", rerender);

  el.tabUpcoming.addEventListener("click", () => {
    listMode = "upcoming";
    el.tabUpcoming.classList.remove("btn-outline-primary");
    el.tabUpcoming.classList.add("btn-primary");
    el.tabAll.classList.remove("btn-primary");
    el.tabAll.classList.add("btn-outline-primary");
    renderAll();
  });
  el.tabAll.addEventListener("click", () => {
    listMode = "all";
    el.tabAll.classList.remove("btn-outline-primary");
    el.tabAll.classList.add("btn-primary");
    el.tabUpcoming.classList.remove("btn-primary");
    el.tabUpcoming.classList.add("btn-outline-primary");
    renderAll();
  });

  if (el.btnTheme) {
    el.btnTheme.addEventListener("click", () => {
      const t = getThemePref();
      // 轻量切换：system -> dark -> light -> system
      const next = t === "system" ? "dark" : t === "dark" ? "light" : "system";
      setThemePref(next);
      applyTheme();
      toast("主题已切换", next === "system" ? "跟随系统" : next === "dark" ? "深色" : "浅色", { timeout: 1800 });
    });
  }

  el.btnExport.addEventListener("click", exportData);
  el.btnImport.addEventListener("click", () => el.importFile.click());
  el.importFile.addEventListener("change", async () => {
    const f = el.importFile.files?.[0];
    el.importFile.value = "";
    if (!f) return;
    try {
      await importDataFromFile(f);
    } catch (e) {
      toast("导入失败", String(e?.message || e));
    }
  });

  // settings
  el.voiceSelect.addEventListener("change", () => {
    settings.voiceURI = el.voiceSelect.value || null;
    saveSettings();
  });
  el.voiceRate.addEventListener("input", () => {
    settings.rate = clamp(Number(el.voiceRate.value), 0.7, 1.3);
    el.voiceRateVal.textContent = settings.rate.toFixed(2);
    saveSettings();
  });
  el.voicePitch.addEventListener("input", () => {
    settings.pitch = clamp(Number(el.voicePitch.value), 0.8, 1.2);
    el.voicePitchVal.textContent = settings.pitch.toFixed(2);
    saveSettings();
  });
  el.leadSeconds.addEventListener("input", () => {
    settings.leadSeconds = clamp(Number(el.leadSeconds.value), 0, 300);
    saveSettings();
  });
  el.repeatTimes.addEventListener("input", () => {
    settings.repeatTimes = clamp(Number(el.repeatTimes.value), 1, 5);
    saveSettings();
  });
  el.enableNotifications.addEventListener("change", () => {
    settings.enableNotifications = el.enableNotifications.checked;
    saveSettings();
    if (settings.enableNotifications && location.protocol === "file:") {
      toast("提示", "系统通知在很多浏览器里需要在 http://localhost 或 https 环境下才能授权/生效。你现在是 file:// 打开的。", { timeout: 8000 });
    }
    if (settings.enableNotifications && notificationSupported() && Notification.permission !== "granted") {
      toast("提示", "你已开启系统通知，但还未授权。可点击「申请通知权限」。", { timeout: 6000 });
    }
  });
  el.testText.addEventListener("input", () => {
    settings.testText = el.testText.value;
    saveSettings();
  });
  el.btnTestVoice.addEventListener("click", () => {
    const now = new Date();
    const t = renderTemplate(settings.testText, { time: formatHM(now), title: "写一份漂亮的周计划" });
    speak(t);
  });
  el.btnStopVoice.addEventListener("click", () => stopSpeaking());
  el.btnAskNotify.addEventListener("click", () => askNotificationPermission());
  el.btnTestNotify.addEventListener("click", () => {
    if (!notificationSupported()) {
      toast("不支持系统通知", "当前浏览器不支持 Notification API。");
      return;
    }
    if (Notification.permission !== "granted") {
      toast("未授权", "请先点击「申请通知权限」。");
      return;
    }
    sendNotification("测试通知", "如果你看到了这条通知，说明系统通知可用。");
  });
  el.btnReset.addEventListener("click", () => {
    const ok = confirm("确定恢复默认设置？（仅影响语音与提醒设置）");
    if (!ok) return;
    settings = defaultSettings();
    saveSettings();
    ensureVoicesReady();
    renderSettings();
    toast("已恢复默认", "语音与提醒设置已重置。", { timeout: 2500 });
  });
}

function init() {
  applyTheme();
  // 系统主题变化时（仅在 system 模式下）跟随刷新
  try {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener?.("change", () => {
      if (getThemePref() === "system") applyTheme();
    });
  } catch {}

  ensureBootstrapModals();

  // voices 可能异步加载
  ensureVoicesReady();
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => {
    ensureVoicesReady();
  });

  renderNow();
  renderAll();
  renderSettings();
  wireEvents();

  setInterval(renderNow, 250);
  reminderLoop();

  // 后台恢复时立刻刷新+检查（补触发）
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      renderAll();
      // 允许补触发：清理过老 fired（超过 6 小时）
      const now = Date.now();
      for (const [k, ts] of fired.entries()) {
        if (now - ts > 6 * 3600_000) fired.delete(k);
      }
    }
  });
}

init();

