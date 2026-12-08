'use strict';

const { Plugin, ItemView, Modal, Notice } = require('obsidian');

const VIEW_TYPE = 'gantt-shared-prototype-view';
const DATA_FOLDER = 'ガント共有版';
const DATA_PATH = DATA_FOLDER + '/data.json';
const MEMO_PATH = DATA_FOLDER + '/作品の進捗メモ.md';
const OLD_MEMO_PATHS = [DATA_FOLDER + '/ガント共有版のメモ.md', DATA_FOLDER + '/メモ.md'];
const MEMO_FRONT_MATTER = '---\n作成者: Muse(時彦)\n種別: 作品の進捗メモ\n---\n';
// メモ（報告）の行の形：
//   - YYYY-MM-DD HH:MM 本文 [work:作品ID] [phase:工程ID] [progress:数値]
// 作品・工程・進捗の印は、どれも任意である。メモを書く入口はメモスペース側で、
// プラグインはメモ.mdを読んで、作品についたメモを表示するだけである
// （2026-12-04の決定）。
function parseMemoLine(line) {
  const m = line.match(/^- (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) (.*)$/);
  if (!m) return null;
  const memo = { at: `${m[1]} ${m[2]}`, text: '', projectId: null, phaseId: null, progress: null };
  let text = m[3];
  const tagRe = /\[(work|phase|progress):([^\]]*)\]\s*$/;
  let t;
  while ((t = text.match(tagRe)) !== null) {
    if (t[1] === 'work') memo.projectId = t[2];
    else if (t[1] === 'phase') memo.phaseId = t[2];
    else memo.progress = Number(t[2]);
    text = text.slice(0, t.index).replace(/\s+$/, '');
  }
  memo.text = text;
  return memo;
}
function memoDisplayText(project, memo) {
  let text = memo.text;
  if (memo.phaseId && project) {
    const ph = (project.phases || []).find((p) => p.id === memo.phaseId);
    if (ph) text = `${ph.name}：${text}`;
  }
  if (memo.progress != null) text += `（進捗 ${memo.progress}%）`;
  return text;
}
function memoLineFromReport(report) {
  // メモは1行の形なので、本文の改行は空白へ直す。
  let line = `- ${fmtDateTime(report.createdAt)} ${String(report.text).replace(/\r?\n/g, ' ')}`;
  if (report.projectId) line += ` [work:${report.projectId}]`;
  if (report.phaseId) line += ` [phase:${report.phaseId}]`;
  if (report.progressAfter != null) line += ` [progress:${report.progressAfter}]`;
  return line;
}

const OWNER_LABELS = { izumi: '鰐崎', oshida: 'NaOH', joint: 'ふたり' };
const OWNER_COLORS = { izumi: '#E08A3C', oshida: '#5B84AE', joint: '#8E6CC8' };
const SUB_OWNERS = ['izumi', 'oshida'];
const KIND_LABELS = { novel: '小説', manga: 'マンガ', game: 'ゲーム', illustration: 'イラスト', other: 'その他' };
// 作品追加のテンプレート（スペース側と同じ工程の組）。
// 小説は、本人の推敲とは別に、他の人に読んでもらう工程を挟む（2026-12-04の泉さんの言葉）。
// その工程の名前は、説明ではない短い名前という泉さんの決めで「下読み」とする。
const TEMPLATES = {
  none: { label: 'テンプレなし（工程はあとで追加）', phases: [] },
  manga: { label: '漫画', phases: [['プロット', 'project'], ['ネーム', 'unit'], ['下描き', 'unit'], ['ペン入れ', 'unit'], ['仕上げ', 'unit'], ['入稿', 'project']] },
  novel: { label: '小説', phases: [['構想', 'project'], ['初稿', 'unit'], ['推敲', 'unit'], ['下読み', 'unit'], ['完成', 'project']] },
};
// テンプレートから工程を作る。開始日と終わりの日が両方あれば、期間を
// 工程へ割り振る（スペース側の splitRange と同じ割り振り方）。終わりの
// 日は、完成目標日があればその日、無ければ締切である。無ければ日付なし。
function templatePhases(templateKey, owner, startDate, deadline) {
  const tpl = TEMPLATES[templateKey];
  if (!tpl || tpl.phases.length === 0) return [];
  const entries = tpl.phases;
  const mk = (entry, s, e, i) => ({
    id: uid(), name: entry[0], scope: entry[1], owner, startDate: s, endDate: e, progress: 0,
    status: 'not_started', completedAt: null, note: '', dependsOnPhaseId: null,
    sortOrder: i, workAmount: null, unit: '',
  });
  if (!startDate || !deadline || deadline < startDate) {
    return entries.map((entry, i) => mk(entry, null, null, i));
  }
  const start = parseDate(startDate);
  let end = parseDate(deadline);
  const minEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate() + entries.length - 1);
  if (end < minEnd) end = minEnd;
  const total = Math.round((end - start) / 86400000);
  const at = (days) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + days);
    return fmtDate(d);
  };
  return entries.map((entry, i) => {
    const s = at(Math.round((total * i) / entries.length));
    const e = i === entries.length - 1 ? fmtDate(end) : at(Math.round((total * (i + 1)) / entries.length) - 1);
    return mk(entry, s, e, i);
  });
}
const PROJECT_STATUS_LABELS = { active: '進行中', done: '完了', submitted: '応募済み' };
const PHASE_STATUS_LABELS = { not_started: '未着手', in_progress: '進行中', done: '完了', on_hold: '保留' };

const RANGE_START = '2026-01-01';
const RANGE_END = '2028-12-31';
const ZOOMS = {
  year: { label: '年', px: 0.35 },
  half: { label: '半年', px: 0.7 },
  month: { label: '月', px: 6 },
  week: { label: '週', px: 26 },
  day: { label: '日', px: 90 },
};

// ---------- 日付ユーティリティ（YYYY-MM-DD を地方時の日付として扱う） ----------
function parseDate(s) {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function fmtDate(d) {
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}
function todayStr() {
  return fmtDate(new Date());
}
function daysBetween(a, b) {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da || !db) return null;
  return Math.round((db - da) / 86400000);
}
// 締切の日時。終了時刻（deadlineTime）が無ければ締切日の23:59。
function deadlineDateTime(project) {
  if (!project || !project.deadline) return null;
  const d = parseDate(project.deadline);
  if (!d) return null;
  const t = /^(\d{1,2}):(\d{2})/.exec(project.deadlineTime || '');
  if (t) d.setHours(Number(t[1]), Number(t[2]), 0, 0);
  else d.setHours(23, 59, 0, 0);
  return d;
}
// 残り時間の情報。hours は連続値（小数）。urgent は残り24時間未満。
function remainingInfo(project, now) {
  const dt = deadlineDateTime(project);
  if (!dt) return null;
  const ms = dt - (now || new Date());
  return { ms, hours: ms / 3600000, past: ms <= 0, urgent: ms > 0 && ms < 86400000 };
}
// 判定の基準日。完成目標日があればその日、無ければ締切（2026-12-04の
// 泉さんの決定：判定は完成目標日を基準にする）。完成目標日が無い作品の
// 扱い自体は、設計の点として未決定のまま残してある。
function judgeBasisDate(project) {
  return project.targetDate || project.deadline || null;
}
function judgeBasisDateTime(project) {
  if (project.targetDate) {
    const d = parseDate(project.targetDate);
    if (!d) return null;
    d.setHours(23, 59, 0, 0);
    return d;
  }
  return deadlineDateTime(project);
}
function remainingInfoBasis(project, now) {
  const dt = judgeBasisDateTime(project);
  if (!dt) return null;
  const ms = dt - (now || new Date());
  return { ms, hours: ms / 3600000, past: ms <= 0, urgent: ms > 0 && ms < 86400000 };
}
function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${d.getFullYear()}-${mo}-${da} ${hh}:${mi}`;
}
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ---------- データの正規化（旧形式を今の形へ寄せる） ----------
function normalizePhase(p) {
  return {
    id: String(p.id != null ? p.id : uid()),
    name: p.name || '',
    owner: p.owner || 'oshida',
    startDate: p.startDate || p.start || null,
    endDate: p.endDate || p.end || null,
    progress: typeof p.progress === 'number' ? p.progress : 0,
    status: p.status || 'not_started',
    completedAt: p.completedAt || null,
    note: p.note || '',
    dependsOnPhaseId: p.dependsOnPhaseId != null ? String(p.dependsOnPhaseId) : null,
    sortOrder: typeof p.sortOrder === 'number' ? p.sortOrder : 0,
    workAmount: p.workAmount != null ? p.workAmount : null,
    unit: p.unit || '',
    scope: p.scope === 'unit' ? 'unit' : 'project',
  };
}
function normalizeData(data) {
  let changed = false;
  if (!data || typeof data !== 'object') {
    return { projects: [], reports: [], ideas: [], measurements: [] };
  }
  if (!Array.isArray(data.projects)) { data.projects = []; changed = true; }
  if (!Array.isArray(data.reports)) { data.reports = []; changed = true; }
  if (!Array.isArray(data.ideas)) { data.ideas = []; changed = true; }
  if (!Array.isArray(data.measurements)) { data.measurements = []; changed = true; }
  const topPhases = Array.isArray(data.phases) ? data.phases : null;
  for (const pr of data.projects) {
    if (pr.id != null) pr.id = String(pr.id);
    if (pr.startDate === undefined && pr.start !== undefined) { pr.startDate = pr.start; delete pr.start; changed = true; }
    if (pr.kind === undefined) { pr.kind = 'other'; changed = true; }
    if (pr.status === undefined) { pr.status = 'active'; changed = true; }
    if (pr.completedAt === undefined) { pr.completedAt = null; changed = true; }
    if (pr.deadlineTime === undefined) { pr.deadlineTime = null; changed = true; }
    if (pr.targetDate === undefined) { pr.targetDate = null; changed = true; }
    if (pr.unitTargetCount === undefined) { pr.unitTargetCount = null; changed = true; }
    if (!Array.isArray(pr.units)) { pr.units = []; changed = true; }
    for (const u of pr.units) {
      if (u.id != null) u.id = String(u.id);
      if (u.phaseId != null) u.phaseId = String(u.phaseId);
      if (u.completedAt === undefined) u.completedAt = null;
    }
    if (pr.parentId === undefined) { pr.parentId = null; changed = true; }
    if (pr.parentId != null) pr.parentId = String(pr.parentId);
    if (pr.venue === undefined) { pr.venue = ''; changed = true; }
    if (pr.note === undefined) { pr.note = ''; changed = true; }
    if (!Array.isArray(pr.phases)) pr.phases = [];
    if (topPhases) {
      const mine = topPhases.filter((p) => String(p.projectId) === String(pr.id));
      for (const p of mine) pr.phases.push(p);
    }
    pr.phases = pr.phases.map(normalizePhase).sort((a, b) => a.sortOrder - b.sortOrder);
  }
  if (topPhases) { delete data.phases; changed = true; }
  for (const r of data.reports) {
    if (r.id != null) r.id = String(r.id);
    if (r.projectId != null) r.projectId = String(r.projectId);
    if (r.phaseId != null) r.phaseId = String(r.phaseId);
  }
  for (const i of data.ideas) {
    if (i.id != null) i.id = String(i.id);
    if (i.title === undefined && i.text !== undefined) { i.title = i.text; delete i.text; changed = true; }
    if (i.owner === undefined) { i.owner = 'izumi'; changed = true; }
    if (i.kind === undefined) { i.kind = 'other'; changed = true; }
    if (i.note === undefined) { i.note = ''; changed = true; }
  }
  for (const m of data.measurements) {
    if (m.id != null) m.id = String(m.id);
    if (m.projectId != null) m.projectId = String(m.projectId);
  }
  data._normalizedChanged = changed;
  return data;
}

function dummyData() {
  return {
    projects: [
      {
        id: uid(), title: '試作サンプル小説', kind: 'novel', owner: 'oshida', venue: 'サンプル新人賞',
        note: '', startDate: '2026-11-01', deadline: '2026-12-31', status: 'active', completedAt: null, parentId: null,
        phases: [
          { id: uid(), name: '構想', owner: 'oshida', startDate: '2026-11-01', endDate: '2026-11-20', progress: 100, status: 'done', completedAt: '2026-11-20', note: '', dependsOnPhaseId: null, sortOrder: 0, workAmount: null, unit: '' },
          { id: uid(), name: '初稿', owner: 'oshida', startDate: '2026-11-21', endDate: '2026-12-20', progress: 40, status: 'in_progress', completedAt: null, note: '', dependsOnPhaseId: null, sortOrder: 1, workAmount: null, unit: '' },
        ],
      },
    ],
    reports: [],
    ideas: [],
    measurements: [],
  };
}

// ---------- 計算 ----------
// ページ・章ごとの工程（unit-scope）を、並び順で返す。
function unitPhasesOf(project) {
  return [...(project.phases || [])]
    .filter((p) => p.scope === 'unit')
    .sort((a, b) => a.sortOrder - b.sortOrder);
}
// 工程の実効の進捗。ページ・章ごとの工程は、単位が登録されていれば、
// その工程を通り過ぎた単位の割合から出す。無ければ、工程自身の進捗。
function phaseEffectiveProgress(project, phase) {
  if (phase.scope !== 'unit') return phase.progress || 0;
  const units = project.units || [];
  if (units.length === 0) return phase.progress || 0;
  const ups = unitPhasesOf(project);
  const idx = ups.findIndex((p) => p.id === phase.id);
  if (idx < 0) return phase.progress || 0;
  const posOf = (u) => {
    if (!u.phaseId) return ups.length; // 完了は最後の工程の先
    const i = ups.findIndex((p) => p.id === u.phaseId);
    return i < 0 ? 0 : i;
  };
  const passed = units.filter((u) => posOf(u) > idx).length;
  return Math.round((passed / units.length) * 100);
}
function projectProgress(data, project) {
  const children = data.projects.filter((p) => p.parentId === project.id);
  if (children.length > 0) {
    const sum = children.reduce((acc, c) => acc + projectProgress(data, c), 0);
    return Math.round(sum / children.length);
  }
  if (project.phases && project.phases.length > 0) {
    const sum = project.phases.reduce((acc, p) => acc + phaseEffectiveProgress(project, p), 0);
    return Math.round(sum / project.phases.length);
  }
  return 0;
}
// 単位の名前（デスクトップ版と同じ付け方）。
function unitLabelFor(project, index) {
  if (project.kind === 'manga') return `${index}ページ`;
  if (project.kind === 'novel') return `第${index}章`;
  return `作業単位${index}`;
}
function projectDelayDays(project) {
  const t = todayStr();
  let max = 0;
  for (const p of project.phases || []) {
    if (p.status !== 'done' && p.endDate) {
      const d = daysBetween(p.endDate, t);
      if (d && d > max) max = d;
    }
  }
  return max;
}
// 日付に月数を足す。日がその月に無ければ、その月の末日に寄せる。
function addMonthsClamped(dateStr, months) {
  const d = parseDate(dateStr);
  if (!d) return null;
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return fmtDate(d);
}
// 残り期間の表示（スペース側の fmtDaysLeft と同じ形）。
// 「あと◯日」「あと◯か月」「あと◯か月と◯日」「◯日超過」のいずれか。
function fmtDaysLeftText(fromStr, deadlineStr) {
  const days = daysBetween(fromStr, deadlineStr);
  if (days == null) return '';
  if (days < 0) return `${-days}日超過`;
  let months = 0;
  while (true) {
    const next = addMonthsClamped(fromStr, months + 1);
    if (!next || next > deadlineStr) break;
    months += 1;
  }
  if (months === 0) return `あと${days}日`;
  const rest = daysBetween(addMonthsClamped(fromStr, months), deadlineStr);
  return rest > 0 ? `あと${months}か月と${rest}日` : `あと${months}か月`;
}
// 実測による判定（スペース側の judgeProject と同じ考え方）。
// 作品の担当と合う実測だけを使い、実測ごとの「所要日数 − 休止日数」の
// 最大値を物差しにする。締切を過ぎていれば「締切超過」、実測が無ければ
// ラベルなし、残り日数が物差し未満なら「遅れ注意」、足りていれば「問題なし」。
function judgeByMeasurements(data, project) {
  const basis = judgeBasisDate(project);
  const daysLeft = basis ? daysBetween(todayStr(), basis) : null;
  const deadlineDaysLeft = project.deadline ? daysBetween(todayStr(), project.deadline) : null;
  const used = (data.measurements || []).filter((m) =>
    String(m.projectId) === String(project.id) &&
    (project.owner === 'joint' || m.person === project.owner));
  const paces = used.map((m) => (m.calendarDays || 0) - (m.idleDays || 0));
  const rulerDays = paces.length > 0 ? Math.max.apply(null, paces) : null;
  // 「締切超過」は、締切そのものを過ぎたときだけ付ける。完成目標日を
  // 過ぎただけのときは、残りが物差し未満になるため「遅れ注意」になる。
  if (deadlineDaysLeft != null && deadlineDaysLeft < 0) return { level: 'over', label: '締切超過', rulerDays, daysLeft };
  if (rulerDays == null || daysLeft == null) return { level: 'none', label: '', rulerDays, daysLeft };
  return daysLeft < rulerDays
    ? { level: 'warn', label: '遅れ注意', rulerDays, daysLeft }
    : { level: 'ok', label: '問題なし', rulerDays, daysLeft };
}

// ---------- プラグイン本体 ----------
class GanttPlugin extends Plugin {
  async onload() {
    await this.ensureDataFile();
    await this.loadData();
    await this.loadMemos();
    this.registerView(VIEW_TYPE, (leaf) => new GanttView(leaf, this));
    this.addRibbonIcon('gantt-chart', 'ガント共有版を開く', async () => {
      await this.activateView();
    });
    this.addCommand({
      id: 'open-gantt-shared',
      name: 'ガント共有版を開く',
      callback: async () => { await this.activateView(); },
    });
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  async ensureDataFile() {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(DATA_FOLDER))) {
      await adapter.mkdir(DATA_FOLDER);
    }
    if (!(await adapter.exists(DATA_PATH))) {
      await adapter.write(DATA_PATH, JSON.stringify(dummyData(), null, 2));
    }
  }

  async loadData() {
    const raw = await this.app.vault.adapter.read(DATA_PATH);
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      new Notice('ガント共有版：data.json の読み込みに失敗しました');
      parsed = { projects: [], reports: [], ideas: [], measurements: [] };
    }
    this.data = normalizeData(parsed);
    if (this.data._normalizedChanged) {
      delete this.data._normalizedChanged;
      await this.saveData();
    } else {
      delete this.data._normalizedChanged;
    }
  }

  async saveData() {
    await this.app.vault.adapter.write(DATA_PATH, JSON.stringify(this.data, null, 2));
  }

  async loadMemos() {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(MEMO_PATH))) {
      let oldPath = null;
      for (const p of OLD_MEMO_PATHS) {
        if (await adapter.exists(p)) { oldPath = p; break; }
      }
      if (oldPath) {
        // 旧名のファイルがあれば、新しい名前へ移す（フロントマターを足す）。
        let body = await adapter.read(oldPath);
        if (!body.startsWith('---')) body = MEMO_FRONT_MATTER + body;
        await adapter.write(MEMO_PATH, body);
      } else {
        // 初回だけ、data.json の報告をメモへ移す。
        const lines = [...((this.data && this.data.reports) || [])]
          .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
          .map((r) => memoLineFromReport(r));
        await adapter.write(MEMO_PATH, MEMO_FRONT_MATTER + (lines.length > 0 ? lines.join('\n') + '\n' : ''));
      }
    }
    const raw = await adapter.read(MEMO_PATH);
    this.memos = raw.split('\n').map(parseMemoLine).filter(Boolean);
  }

  findProject(id) {
    return this.data.projects.find((p) => p.id === id) || null;
  }
}

// ---------- ビュー ----------
class GanttView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.tab = 'gantt';
    this.zoom = 'month';
    this.ownerFilter = 'all';
    this.expanded = new Set();      // 作品タブ・ガントの小項目で開いている作品ID
    this.showClosedVerdict = false; // 判定タブの完了・応募済みの折りたたみ
    this.showClosedGantt = false;   // ガントタブの完了・応募済みの折りたたみ
    this.centerToday = true;        // ガントを開いた直後は今日を中央に出す
    this.ganttScrollLeft = 0;       // ガントの横スクロール位置（描き直しで保つ）
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'ガント共有版'; }
  getIcon() { return 'gantt-chart'; }

  async onOpen() { await this.plugin.loadMemos(); this.render(); }

  render() {
    const el = this.contentEl;
    el.empty();
    el.addClass('gsp-root');
    this.renderHeader(el);
    if (this.tab === 'gantt') this.renderGantt(el);
    else if (this.tab === 'verdict') this.renderVerdict(el);
    else if (this.tab === 'reports') this.renderReports(el);
    else if (this.tab === 'projects') this.renderProjects(el);
    else if (this.tab === 'ideas') this.renderIdeas(el);
  }

  renderHeader(el) {
    const header = el.createDiv({ cls: 'gsp-header' });
    const tabs = header.createDiv({ cls: 'gsp-tabs' });
    const defs = [
      ['gantt', 'ガント'],
      ['verdict', '判定'],
      ['reports', '報告'],
      ['projects', '作品'],
      ['ideas', 'アイデア'],
    ];
    for (const [id, label] of defs) {
      const b = tabs.createEl('button', { cls: 'gsp-tab' + (this.tab === id ? ' gsp-tab-active' : ''), text: label });
      b.addEventListener('click', () => { this.tab = id; if (id === 'gantt') this.centerToday = true; this.render(); });
    }
    const help = header.createEl('button', { cls: 'gsp-help-button', text: '?' });
    help.addEventListener('click', () => new HelpModal(this.app).open());

    const filterRow = el.createDiv({ cls: 'gsp-filter-row' });
    const filters = [['all', '全部'], ['izumi', '鰐崎'], ['oshida', 'NaOH'], ['joint', 'ふたり']];
    for (const [id, label] of filters) {
      const chip = filterRow.createEl('button', {
        cls: 'gsp-chip' + (this.ownerFilter === id ? ' gsp-chip-active' : ''),
        text: label,
      });
      if (id !== 'all') {
        const dot = chip.createSpan({ cls: 'gsp-chip-dot' });
        dot.style.backgroundColor = OWNER_COLORS[id];
        chip.prepend(dot);
      }
      chip.addEventListener('click', () => { this.ownerFilter = id; this.centerToday = true; this.render(); });
    }
    if (this.tab === 'gantt') {
      const zoomWrap = filterRow.createDiv({ cls: 'gsp-zoom' });
      for (const [id, z] of Object.entries(ZOOMS)) {
        const b = zoomWrap.createEl('button', {
          cls: 'gsp-chip' + (this.zoom === id ? ' gsp-chip-active' : ''),
          text: z.label,
        });
        b.addEventListener('click', () => { this.zoom = id; this.centerToday = true; this.render(); });
      }
    }
  }

  visibleTopProjects() {
    return this.plugin.data.projects
      .filter((p) => !p.parentId)
      .filter((p) => this.ownerFilter === 'all' || p.owner === this.ownerFilter)
      .sort((a, b) => (a.deadline || '9999') < (b.deadline || '9999') ? -1 : 1);
  }

  // ---------- ガントタブ ----------
  renderGantt(el) {
    const data = this.plugin.data;
    const px = ZOOMS[this.zoom].px;
    const totalDays = daysBetween(RANGE_START, RANGE_END) + 1;
    const width = Math.round(totalDays * px);
    const xOf = (dateStr) => {
      const d = daysBetween(RANGE_START, dateStr);
      return d == null ? null : Math.round(d * px);
    };

    const scroll = el.createDiv({ cls: 'gsp-gantt-scroll' });
    const inner = scroll.createDiv({ cls: 'gsp-gantt-inner' });
    inner.style.width = (180 + width) + 'px';

    // 目盛り（スペース側と同じ2段：上段は月、下段はズームの単位）
    const axisRow = inner.createDiv({ cls: 'gsp-row gsp-axis-row' });
    axisRow.createDiv({ cls: 'gsp-row-label' });
    const axis = axisRow.createDiv({ cls: 'gsp-axis' });
    axis.style.width = width + 'px';
    const monthRowEl = axis.createDiv({ cls: 'gsp-axis-months' });
    {
      const startD = parseDate(RANGE_START);
      const endD = parseDate(RANGE_END);
      const cur = new Date(startD.getFullYear(), startD.getMonth(), 1);
      while (cur <= endD) {
        const y = cur.getFullYear();
        const m = cur.getMonth() + 1;
        const x = xOf(fmtDate(cur));
        if (x != null) {
          const label = m === 1 ? (this.zoom === 'year' ? `${y}年` : `${y}年1月`) : `${m}月`;
          const tick = monthRowEl.createDiv({ cls: 'gsp-tick', text: label });
          tick.style.left = (x + 3) + 'px';
        }
        cur.setMonth(cur.getMonth() + 1);
      }
    }
    if (this.zoom !== 'year') {
      const tickRowEl = axis.createDiv({ cls: 'gsp-axis-ticks' });
      if (this.zoom === 'week' || this.zoom === 'day') tickRowEl.addClass('gsp-axis-ticks-days');
      for (const t of this.axisTicks()) {
        const x = xOf(t.date);
        if (x == null) continue;
        if (t.weekday != null) {
          const cell = tickRowEl.createDiv({ cls: 'gsp-daytick' });
          cell.style.left = x + 'px';
          cell.style.width = px + 'px';
          cell.createDiv({ text: t.label });
          const wd = cell.createDiv({ cls: 'gsp-daytick-wd', text: t.weekday });
          if (t.weekday === '日') wd.addClass('gsp-wd-sun');
          if (t.weekday === '土') wd.addClass('gsp-wd-sat');
        } else {
          const tick = tickRowEl.createDiv({ cls: 'gsp-tick', text: t.label });
          tick.style.left = (x + 3) + 'px';
        }
      }
    }

    const todayX = xOf(todayStr());
    const projects = this.visibleTopProjects();
    const active = projects.filter((p) => p.status === 'active');
    const closed = projects.filter((p) => p.status !== 'active');
    const renderRows = (list) => {
      for (const project of list) {
        this.renderGanttRow(inner, project, 0, width, xOf, todayX);
        const children = data.projects.filter((p) => p.parentId === project.id);
        if (children.length > 0 && this.expanded.has(project.id)) {
          for (const child of children) {
            this.renderGanttRow(inner, child, 1, width, xOf, todayX);
          }
        }
      }
    };
    renderRows(active);
    if (this.showClosedGantt) renderRows(closed);
    if (projects.length === 0) {
      inner.createDiv({ cls: 'gsp-empty', text: '作品がありません' });
    }
    if (closed.length > 0) {
      // 終わった作品は、ガントでは畳んで出す。開閉のチップは横スクロールに
      // 巻き込まれないよう、チャートの下に置く。
      const toggle = el.createEl('button', {
        cls: 'gsp-chip',
        text: (this.showClosedGantt ? '▾ ' : '▸ ') + `完了・応募済み（${closed.length}件）`,
      });
      toggle.style.marginTop = '8px';
      toggle.addEventListener('click', () => { this.showClosedGantt = !this.showClosedGantt; this.render(); });
    }

    // 開いたとき、ガントへ切り替えたとき、ズームと絞り込みを変えたときは、
    // 軸の先頭ではなく今日の線が画面の中央に来る位置まで横スクロール
    // しておく（スペース側と同じ形）。小項目の開閉など、それ以外の
    // 描き直しでは、それまでのスクロール位置を保つ。
    scroll.addEventListener('scroll', () => { this.ganttScrollLeft = scroll.scrollLeft; });
    if (todayX != null && this.centerToday) {
      this.centerToday = false;
      requestAnimationFrame(() => {
        const viewWidth = scroll.clientWidth;
        if (!viewWidth) return;
        const target = 180 + todayX - viewWidth / 2;
        const max = Math.max(0, scroll.scrollWidth - viewWidth);
        scroll.scrollLeft = Math.min(Math.max(0, target), max);
      });
    } else if (this.ganttScrollLeft) {
      const restore = this.ganttScrollLeft;
      requestAnimationFrame(() => { scroll.scrollLeft = restore; });
    }
  }

  axisTicks() {
    // 目盛りの下段（ズームの単位）。年のときは下段は無い。
    const ticks = [];
    const start = parseDate(RANGE_START);
    const end = parseDate(RANGE_END);
    if (this.zoom === 'half' || this.zoom === 'month') {
      const days = this.zoom === 'half' ? [1, 15] : [1, 10, 20];
      const cur = new Date(start.getFullYear(), start.getMonth(), 1);
      while (cur <= end) {
        for (const d of days) {
          const dd = new Date(cur.getFullYear(), cur.getMonth(), d);
          if (dd >= start && dd <= end) {
            ticks.push({ date: fmtDate(dd), label: `${cur.getMonth() + 1}/${d}` });
          }
        }
        cur.setMonth(cur.getMonth() + 1);
      }
    } else if (this.zoom === 'week' || this.zoom === 'day') {
      const total = daysBetween(RANGE_START, RANGE_END);
      const wdChars = ['日', '月', '火', '水', '木', '金', '土'];
      for (let i = 0; i <= total; i++) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        ticks.push({
          date: fmtDate(d),
          label: this.zoom === 'day' ? `${d.getMonth() + 1}/${d.getDate()}` : String(d.getDate()),
          weekday: wdChars[d.getDay()],
        });
      }
    }
    return ticks;
  }

  renderGanttRow(inner, project, depth, width, xOf, todayX) {
    const data = this.plugin.data;
    const row = inner.createDiv({ cls: 'gsp-row' });
    const label = row.createDiv({ cls: 'gsp-row-label' });
    if (depth > 0) label.style.paddingLeft = '24px';
    const children = data.projects.filter((p) => p.parentId === project.id);
    if (children.length > 0) {
      const toggle = label.createEl('button', {
        cls: 'gsp-toggle',
        text: this.expanded.has(project.id) ? '▾' : '▸',
      });
      toggle.addEventListener('click', () => {
        if (this.expanded.has(project.id)) this.expanded.delete(project.id);
        else this.expanded.add(project.id);
        this.render();
      });
    }
    label.createDiv({ cls: 'gsp-row-title', text: project.title });
    label.createDiv({ cls: 'gsp-row-deadline', text: project.deadline ? `締切 ${project.deadline}` : '締切なし' });

    const track = row.createDiv({ cls: 'gsp-track' });
    track.style.width = width + 'px';
    if (todayX != null) {
      const line = track.createDiv({ cls: 'gsp-today-line' });
      line.style.left = todayX + 'px';
    }
    if (project.startDate && project.deadline) {
      const x1 = xOf(project.startDate);
      const x2 = xOf(project.deadline);
      if (x1 != null && x2 != null) {
        const bar = track.createDiv({ cls: 'gsp-bar' });
        bar.style.left = x1 + 'px';
        bar.style.width = Math.max(2, x2 - x1 + Math.max(1, Math.round(ZOOMS[this.zoom].px))) + 'px';
        bar.style.backgroundColor = OWNER_COLORS[project.owner] + '55';
        const progress = projectProgress(data, project);
        if (progress > 0) {
          const fill = bar.createDiv({ cls: 'gsp-bar-fill' });
          fill.style.width = progress + '%';
          fill.style.backgroundColor = OWNER_COLORS[project.owner];
        }
        // 工程はバーの中の区切りとしてだけ出す（名前は出さない）
        for (const phase of project.phases || []) {
          if (phase.startDate && phase.endDate) {
            const px1 = xOf(phase.startDate);
            const px2 = xOf(phase.endDate);
            if (px1 != null && px2 != null && px2 > x1) {
              const seg = bar.createDiv({ cls: 'gsp-bar-seg' });
              seg.style.left = (px1 - x1) + 'px';
              seg.style.width = Math.max(1, px2 - px1) + 'px';
            }
          }
        }
        bar.addEventListener('click', () => {
          this.tab = 'projects';
          this.expanded.add(project.id);
          this.render();
        });
      }
    }
  }

  // ---------- 判定タブ ----------
  renderVerdict(el) {
    const data = this.plugin.data;
    const now = new Date();
    const projects = this.visibleTopProjects();
    const active = projects.filter((p) => p.status === 'active');
    const closed = projects.filter((p) => p.status !== 'active');
    // 並びはスペース側と同じ：遅れの大きい順、その次に残りの短い順。
    const daysLeftOf = (p) => {
      const basis = judgeBasisDate(p);
      const d = basis ? daysBetween(todayStr(), basis) : null;
      return d == null ? Infinity : d;
    };
    const rows = active.map((p) => ({ project: p, delay: projectDelayDays(p), daysLeft: daysLeftOf(p) }));
    rows.sort((a, b) => (b.delay - a.delay) || (a.daysLeft - b.daysLeft));
    closed.sort((a, b) => daysLeftOf(a) - daysLeftOf(b));

    for (const { project, delay } of rows) {
      const item = el.createDiv({ cls: 'gsp-verdict-item' });
      const line = item.createDiv({ cls: 'gsp-verdict-line' });
      const band = line.createDiv({ cls: 'gsp-verdict-band' });
      band.style.backgroundColor = OWNER_COLORS[project.owner];
      line.createDiv({ cls: 'gsp-verdict-title', text: project.title });
      const rem = remainingInfoBasis(project, now);
      let deadlineText = '締切なし';
      if (project.targetDate) {
        const dl = project.deadline
          ? `締切 ${project.deadline}${project.deadlineTime ? ` ${project.deadlineTime}` : ''}`
          : '締切なし';
        if (!rem) deadlineText = `${dl}（完成目標 ${project.targetDate}）`;
        else if (rem.past) deadlineText = `${dl}（完成目標 ${project.targetDate}、${fmtDaysLeftText(todayStr(), project.targetDate)}）`;
        else if (rem.urgent) {
          const totalMin = Math.floor(rem.ms / 60000);
          deadlineText = `${dl}（完成目標 ${project.targetDate}、残り${Math.floor(totalMin / 60)}時間${totalMin % 60}分）`;
        } else {
          deadlineText = `${dl}（完成目標 ${project.targetDate}、${fmtDaysLeftText(todayStr(), project.targetDate)}）`;
        }
      } else if (project.deadline) {
        const timePart = project.deadlineTime ? ` ${project.deadlineTime}` : '';
        if (!rem) deadlineText = `締切 ${project.deadline}${timePart}`;
        else if (rem.past) deadlineText = `締切 ${project.deadline}${timePart}（${fmtDaysLeftText(todayStr(), project.deadline)}）`;
        else if (rem.urgent) {
          const totalMin = Math.floor(rem.ms / 60000);
          deadlineText = `締切 ${project.deadline} ${project.deadlineTime || '23:59'}（残り${Math.floor(totalMin / 60)}時間${totalMin % 60}分）`;
        } else {
          deadlineText = `締切 ${project.deadline}${timePart}（${fmtDaysLeftText(todayStr(), project.deadline)}）`;
        }
      }
      line.createDiv({ cls: 'gsp-verdict-deadline', text: deadlineText });
      // 並べ方は役割で分ける。印を判定として前に置き、ペースなどの
      // 数字はその下に置く（2026-12-04の決定）。
      const judge = judgeByMeasurements(data, project);
      if (judge.label) {
        line.createDiv({ cls: 'gsp-verdict-result' })
          .createSpan({ cls: 'gsp-judge gsp-judge-' + judge.level, text: judge.label });
      }
      const progress = projectProgress(data, project);
      const parts = [];
      if (delay > 0) parts.push(`遅れ ${delay}日`);
      if (rem && !rem.past && progress < 100) {
        if (rem.urgent) {
          const paceH = (100 - progress) / rem.hours;
          parts.push(`必要ペース ${paceH.toFixed(1)}%/時`);
        } else {
          const paceD = (100 - progress) / (rem.hours / 24);
          parts.push(`必要ペース ${paceD.toFixed(1)}%/日`);
        }
      }
      if (rem && rem.past && progress < 100) {
        const pastDeadline = project.deadline ? daysBetween(todayStr(), project.deadline) < 0 : false;
        if (pastDeadline) {
          if (judge.level !== 'over') parts.push('締切過ぎ');
        } else if (project.targetDate) {
          parts.push('完成目標過ぎ');
        } else if (judge.level !== 'over') {
          parts.push('締切過ぎ');
        }
      }
      const numbers = item.createDiv({
        cls: 'gsp-verdict-numbers',
        text: parts.length > 0 ? parts.join('　') : `進捗 ${progress}%`,
      });
      if (delay > 0) numbers.addClass('gsp-verdict-late');
      if (rem && rem.urgent && progress < 100) {
        item.addClass('gsp-verdict-urgent');
        numbers.addClass('gsp-verdict-urgent-text');
      }
    }
    if (active.length === 0) {
      el.createDiv({ cls: 'gsp-empty', text: '進行中の作品がありません' });
    }

    if (closed.length > 0) {
      const toggle = el.createEl('button', {
        cls: 'gsp-chip',
        text: (this.showClosedVerdict ? '▾ ' : '▸ ') + `完了・応募済み（${closed.length}件）`,
      });
      toggle.addEventListener('click', () => { this.showClosedVerdict = !this.showClosedVerdict; this.render(); });
      if (this.showClosedVerdict) {
        for (const project of closed) {
          const line = el.createDiv({ cls: 'gsp-verdict-line gsp-verdict-closed' });
          const band = line.createDiv({ cls: 'gsp-verdict-band' });
          band.style.backgroundColor = OWNER_COLORS[project.owner];
          line.createDiv({ cls: 'gsp-verdict-title', text: project.title });
          line.createDiv({
            cls: 'gsp-verdict-deadline',
            text: project.deadline ? `締切 ${project.deadline}` : '締切なし',
          });
          line.createDiv({ cls: 'gsp-verdict-result', text: PROJECT_STATUS_LABELS[project.status] });
        }
      }
    }
  }

  // ---------- 報告タブ（メモの表示） ----------
  // メモを書く入口はメモスペース側。ここでは、作品についたメモを
  // 新しい順に表示するだけである。
  renderReports(el) {
    const memos = (this.plugin.memos || []).filter((m) => m.projectId);
    const sorted = [...memos].sort((a, b) => (a.at < b.at ? 1 : -1));
    const history = el.createDiv({ cls: 'gsp-report-history' });
    for (const memo of sorted) {
      const line = history.createDiv({ cls: 'gsp-report-line' });
      line.createSpan({ cls: 'gsp-report-date', text: memo.at });
      const proj = this.plugin.findProject(memo.projectId);
      line.createSpan({ cls: 'gsp-report-project', text: proj ? proj.title : '' });
      line.createSpan({ cls: 'gsp-report-text', text: memoDisplayText(proj, memo) });
    }
    if (sorted.length === 0) {
      history.createDiv({ cls: 'gsp-empty', text: 'メモがありません' });
    }
  }

  // ---------- 作品タブ ----------
  renderProjects(el) {
    const data = this.plugin.data;
    const addBtn = el.createEl('button', { cls: 'gsp-submit', text: '作品を追加' });
    addBtn.addEventListener('click', () => {
      new ProjectModal(this.app, this.plugin, null, null, () => this.render()).open();
    });
    const projects = this.visibleTopProjects();
    for (const project of projects) {
      this.renderProjectBlock(el, project, 0);
    }
    if (projects.length === 0) {
      el.createDiv({ cls: 'gsp-empty', text: '作品がありません' });
    }
  }

  renderProjectBlock(el, project, depth) {
    const data = this.plugin.data;
    const block = el.createDiv({ cls: 'gsp-project-block' });
    if (depth > 0) block.style.marginLeft = '24px';
    const head = block.createDiv({ cls: 'gsp-project-head' });
    const dot = head.createSpan({ cls: 'gsp-owner-dot' });
    dot.style.backgroundColor = OWNER_COLORS[project.owner];
    head.createSpan({ cls: 'gsp-project-title', text: project.title });
    head.createSpan({ cls: 'gsp-project-deadline', text: project.deadline ? `締切 ${project.deadline}` : '締切なし' });
    head.createSpan({ cls: 'gsp-project-progress', text: `${projectProgress(data, project)}%` });
    if (project.status !== 'active') {
      head.createSpan({ cls: 'gsp-project-status', text: PROJECT_STATUS_LABELS[project.status] });
    }
    const toggle = head.createEl('button', {
      cls: 'gsp-toggle',
      text: this.expanded.has(project.id) ? '▾' : '▸',
    });
    toggle.addEventListener('click', () => {
      if (this.expanded.has(project.id)) this.expanded.delete(project.id);
      else this.expanded.add(project.id);
      this.render();
    });
    if (!this.expanded.has(project.id)) return;

    const body = block.createDiv({ cls: 'gsp-project-body' });
    const meta = body.createDiv({ cls: 'gsp-project-meta' });
    const metaParts = [];
    metaParts.push(`種類：${KIND_LABELS[project.kind] || project.kind}`);
    metaParts.push(`担当：${OWNER_LABELS[project.owner]}`);
    if (project.venue) metaParts.push(`応募先：${project.venue}`);
    if (project.startDate) metaParts.push(`開始：${project.startDate}`);
    if (project.targetDate) metaParts.push(`完成目標：${project.targetDate}`);
    meta.setText(metaParts.join('　'));
    if (project.note) {
      body.createDiv({ cls: 'gsp-project-note', text: project.note });
    }
    const actions = body.createDiv({ cls: 'gsp-project-actions' });
    const editBtn = actions.createEl('button', { cls: 'gsp-chip', text: '作品を編集' });
    editBtn.addEventListener('click', () => {
      new ProjectModal(this.app, this.plugin, project, project.parentId, () => this.render()).open();
    });
    for (const [status, label] of [['done', '完了にする'], ['submitted', '応募済みにする'], ['active', '進行中に戻す']]) {
      if (project.status === status) continue;
      const b = actions.createEl('button', { cls: 'gsp-chip', text: label });
      b.addEventListener('click', async () => {
        project.status = status;
        project.completedAt = status === 'active' ? null : todayStr();
        await this.plugin.saveData();
        this.render();
      });
    }

    const phases = [...(project.phases || [])].sort((a, b) => a.sortOrder - b.sortOrder);
    const phaseList = body.createDiv({ cls: 'gsp-phase-list' });
    phases.forEach((phase, idx) => {
      const line = phaseList.createDiv({ cls: 'gsp-phase-line' });
      const pdot = line.createSpan({ cls: 'gsp-owner-dot' });
      pdot.style.backgroundColor = OWNER_COLORS[phase.owner] || '#999';
      line.createSpan({ cls: 'gsp-phase-name', text: phase.name });
      line.createSpan({
        cls: 'gsp-phase-dates',
        text: phase.startDate || phase.endDate ? `${phase.startDate || '―'} 〜 ${phase.endDate || '―'}` : '日付なし',
      });
      line.createSpan({ cls: 'gsp-phase-status', text: PHASE_STATUS_LABELS[phase.status] || phase.status });
      line.createSpan({ cls: 'gsp-phase-progress', text: `${phaseEffectiveProgress(project, phase)}%` });
      const up = line.createEl('button', { cls: 'gsp-mini-button', text: '↑' });
      up.disabled = idx === 0;
      up.addEventListener('click', async () => {
        const other = phases[idx - 1];
        const tmp = other.sortOrder; other.sortOrder = phase.sortOrder; phase.sortOrder = tmp;
        await this.plugin.saveData();
        this.render();
      });
      const down = line.createEl('button', { cls: 'gsp-mini-button', text: '↓' });
      down.disabled = idx === phases.length - 1;
      down.addEventListener('click', async () => {
        const other = phases[idx + 1];
        const tmp = other.sortOrder; other.sortOrder = phase.sortOrder; phase.sortOrder = tmp;
        await this.plugin.saveData();
        this.render();
      });
      const edit = line.createEl('button', { cls: 'gsp-mini-button', text: '編集' });
      edit.addEventListener('click', () => {
        new PhaseModal(this.app, this.plugin, project, phase, () => this.render()).open();
      });
    });
    // ページ・章ごとの進み具合（単位）。単位ごとの工程がある作品にだけ出す。
    const unitPhases = unitPhasesOf(project);
    if (unitPhases.length > 0) {
      const units = project.units || (project.units = []);
      body.createDiv({ cls: 'gsp-phases-head', text: 'ページ・章' });
      const doneCount = units.filter((u) => !u.phaseId).length;
      const summary = body.createDiv({ cls: 'gsp-project-meta' });
      summary.setText(project.unitTargetCount != null
        ? `登録済み ${units.length} / ${project.unitTargetCount}件・完了 ${doneCount}件`
        : `登録済み ${units.length}件・完了 ${doneCount}件`);
      const unitList = body.createDiv({ cls: 'gsp-phase-list' });
      const posOfUnit = (u) => {
        if (!u.phaseId) return unitPhases.length;
        const i = unitPhases.findIndex((p) => p.id === u.phaseId);
        return i < 0 ? 0 : i;
      };
      for (const unit of units) {
        const line = unitList.createDiv({ cls: 'gsp-phase-line' });
        line.createSpan({ cls: 'gsp-phase-name', text: unit.label });
        const pos = posOfUnit(unit);
        line.createSpan({
          cls: 'gsp-phase-status',
          text: !unit.phaseId ? `完了${unit.completedAt ? ` ${unit.completedAt}` : ''}` : (unitPhases[pos] ? unitPhases[pos].name : unitPhases[0].name),
        });
        const moveUnit = async (dir) => {
          const target = Math.min(unitPhases.length, Math.max(0, pos + dir));
          if (target === pos) return;
          const wasComplete = !unit.phaseId;
          unit.phaseId = target < unitPhases.length ? unitPhases[target].id : null;
          const isComplete = !unit.phaseId;
          if (isComplete && !wasComplete) unit.completedAt = todayStr();
          if (!isComplete && wasComplete) unit.completedAt = null;
          await this.plugin.saveData();
          this.render();
        };
        const prev = line.createEl('button', { cls: 'gsp-mini-button', text: '前工程へ' });
        prev.disabled = pos === 0;
        prev.addEventListener('click', () => moveUnit(-1));
        const next = line.createEl('button', { cls: 'gsp-mini-button', text: '次工程へ' });
        next.disabled = pos === unitPhases.length;
        next.addEventListener('click', () => moveUnit(1));
        const del = line.createEl('button', { cls: 'gsp-mini-button', text: '削除' });
        del.addEventListener('click', async () => {
          project.units = units.filter((u) => u.id !== unit.id);
          await this.plugin.saveData();
          this.render();
        });
      }
      const unitBtns = body.createDiv();
      const addUnits = unitBtns.createEl('button', { cls: 'gsp-chip', text: '目標数まで登録' });
      addUnits.disabled = project.unitTargetCount == null || units.length >= project.unitTargetCount;
      addUnits.addEventListener('click', async () => {
        const existing = new Set(units.map((u) => u.label));
        let index = 1;
        while (units.length < project.unitTargetCount) {
          while (existing.has(unitLabelFor(project, index))) index++;
          const label = unitLabelFor(project, index);
          existing.add(label);
          units.push({ id: uid(), label, phaseId: unitPhases[0].id, completedAt: null });
          index++;
        }
        await this.plugin.saveData();
        this.render();
      });
      const addOne = unitBtns.createEl('button', { cls: 'gsp-chip', text: '1件追加' });
      addOne.style.marginLeft = '8px';
      addOne.addEventListener('click', async () => {
        const existing = new Set(units.map((u) => u.label));
        let index = 1;
        while (existing.has(unitLabelFor(project, index))) index++;
        units.push({ id: uid(), label: unitLabelFor(project, index), phaseId: unitPhases[0].id, completedAt: null });
        await this.plugin.saveData();
        this.render();
      });
    }
    // この作品についたメモ（メモ.mdから読んだもの。表示だけ）。
    const projMemos = (this.plugin.memos || []).filter((m) => m.projectId === project.id);
    if (projMemos.length > 0) {
      body.createDiv({ cls: 'gsp-phases-head', text: 'メモ' });
      const memoList = body.createDiv({ cls: 'gsp-phase-list' });
      for (const memo of [...projMemos].sort((a, b) => (a.at < b.at ? 1 : -1))) {
        const line = memoList.createDiv({ cls: 'gsp-phase-line' });
        line.createSpan({ cls: 'gsp-report-date', text: memo.at });
        line.createSpan({ text: memoDisplayText(project, memo) });
      }
    }
    const addPhase = body.createEl('button', { cls: 'gsp-chip', text: '工程を追加' });
    addPhase.style.marginTop = '8px';
    addPhase.addEventListener('click', () => {
      new PhaseModal(this.app, this.plugin, project, null, () => this.render()).open();
    });
    if (project.kind === 'novel') {
      // 二稿以降のセットを、押すたびに伸ばす形で追加する（2026-12-04の泉さんの言葉）。
      const addDraft = body.createEl('button', { cls: 'gsp-chip', text: '次の稿のセットを追加' });
      addDraft.style.marginLeft = '8px';
      addDraft.addEventListener('click', async () => {
        const sorted = [...(project.phases || [])].sort((a, b) => a.sortOrder - b.sortOrder);
        let maxN = 1;
        for (const p of sorted) {
          const m = /^第(\d+)稿/.exec(p.name || '');
          if (m) maxN = Math.max(maxN, Number(m[1]));
        }
        const n = maxN + 1;
        const mk = (name) => ({
          id: uid(), name, scope: 'unit', owner: project.owner, startDate: null, endDate: null,
          progress: 0, status: 'not_started', completedAt: null, note: '',
          dependsOnPhaseId: null, sortOrder: 0, workAmount: null, unit: '',
        });
        const setPhases = [mk(`第${n}稿`), mk(`第${n}稿の推敲`), mk(`第${n}稿の下読み`)];
        const lastIdx = sorted.length - 1;
        const insertAt = lastIdx >= 0 && sorted[lastIdx].name === '完成' ? lastIdx : sorted.length;
        sorted.splice(insertAt, 0, ...setPhases);
        sorted.forEach((p, i) => { p.sortOrder = i; });
        project.phases = sorted;
        await this.plugin.saveData();
        this.render();
      });
    }

    const children = data.projects.filter((p) => p.parentId === project.id);
    if (children.length > 0 || depth === 0) {
      const subHead = body.createDiv({ cls: 'gsp-sub-head', text: '小項目' });
      for (const child of children) {
        this.renderProjectBlock(el, child, depth + 1);
      }
      const addSub = body.createEl('button', { cls: 'gsp-chip', text: '小項目を追加' });
      addSub.addEventListener('click', () => {
        new ProjectModal(this.app, this.plugin, null, project.id, () => this.render()).open();
      });
    }
  }

  // ---------- アイデアタブ ----------
  renderIdeas(el) {
    const data = this.plugin.data;
    const compose = el.createDiv({ cls: 'gsp-idea-compose' });
    const input = compose.createEl('input', { cls: 'gsp-report-input', attr: { type: 'text', placeholder: 'アイデアの題名' } });
    const ownerSel = compose.createEl('select', { cls: 'gsp-select' });
    for (const [id, label] of Object.entries(OWNER_LABELS)) {
      ownerSel.createEl('option', { text: label, attr: { value: id } });
    }
    const kindSel = compose.createEl('select', { cls: 'gsp-select' });
    for (const [id, label] of Object.entries(KIND_LABELS)) {
      kindSel.createEl('option', { text: label, attr: { value: id } });
    }
    const add = compose.createEl('button', { cls: 'gsp-submit', text: '追加する' });
    add.addEventListener('click', async () => {
      const title = input.value.trim();
      if (!title) { new Notice('題名が空です'); return; }
      data.ideas.push({ id: uid(), title, owner: ownerSel.value, kind: kindSel.value, note: '' });
      await this.plugin.saveData();
      this.render();
    });

    const list = el.createDiv({ cls: 'gsp-idea-list' });
    const ideas = (data.ideas || []).filter((i) => this.ownerFilter === 'all' || i.owner === this.ownerFilter);
    for (const idea of ideas) {
      const line = list.createDiv({ cls: 'gsp-idea-line' });
      const dot = line.createSpan({ cls: 'gsp-owner-dot' });
      dot.style.backgroundColor = OWNER_COLORS[idea.owner] || '#999';
      line.createSpan({ cls: 'gsp-idea-title', text: idea.title });
      line.createSpan({ cls: 'gsp-idea-kind', text: KIND_LABELS[idea.kind] || idea.kind });
      line.addEventListener('click', () => {
        new IdeaModal(this.app, this.plugin, idea, () => this.render()).open();
      });
    }
    if (ideas.length === 0) {
      list.createDiv({ cls: 'gsp-empty', text: 'アイデアがありません' });
    }
  }
}

// ---------- モーダル共通 ----------
function chipRow(container, options, current, onPick) {
  const row = container.createDiv({ cls: 'gsp-modal-chips' });
  const buttons = {};
  for (const [value, label] of options) {
    const b = row.createEl('button', {
      cls: 'gsp-chip' + (current === value ? ' gsp-chip-active' : ''),
      text: label,
    });
    buttons[value] = b;
    b.addEventListener('click', () => {
      onPick(value);
      for (const [v, btn] of Object.entries(buttons)) {
        btn.toggleClass('gsp-chip-active', v === value);
      }
    });
  }
  return row;
}
function labeledInput(container, label, input) {
  const wrap = container.createDiv({ cls: 'gsp-modal-field' });
  wrap.createDiv({ cls: 'gsp-modal-label', text: label });
  wrap.appendChild(input);
  return input;
}
function textInput(value, type) {
  const input = document.createElement('input');
  input.type = type || 'text';
  input.value = value || '';
  input.addClass('gsp-modal-input');
  return input;
}

class HelpModal extends Modal {
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: '見方' });
    contentEl.createEl('h3', { text: '色' });
    const ul = contentEl.createEl('ul');
    ul.createEl('li', { text: '鰐崎（オレンジ）' });
    ul.createEl('li', { text: 'NaOH（青）' });
    ul.createEl('li', { text: 'ふたり（紫）' });
    contentEl.createEl('h3', { text: '判定の言葉' });
    const ul2 = contentEl.createEl('ul');
    ul2.createEl('li', { text: '遅れ注意：締切に間に合わない恐れがある作品に付く印です' });
    ul2.createEl('li', { text: '締切超過：締切日を過ぎても完了していない作品に付く印です' });
    ul2.createEl('li', { text: '問題なし：実測の記録があり、締切までの残りが足りている作品に付きます' });
    ul2.createEl('li', { text: '実測が無い作品には、判定のラベルが付きません' });
    ul2.createEl('li', { text: '完了した作品と応募済みの作品には、判定は付きません' });
    ul2.createEl('li', { text: '実測の物差し：その作品の実測ごとに、所要日数から休止日数を引いた日数の最大値' });
    ul2.createEl('li', { text: '遅れ：工程の終了日を過ぎても完了していない日数' });
    ul2.createEl('li', { text: '必要ペース：締切までに終えるために必要な進捗の速さ。残りの進捗％ ÷ 残り時間で、残り時間は締切の日時から連続して計算する' });
    ul2.createEl('li', { text: '残りが24時間を切ると、表示が時間単位（残り◯時間◯分、必要ペース ◯％/時）に切り替わる' });
    contentEl.createEl('h3', { text: '締切までの残り期間' });
    const ul4 = contentEl.createEl('ul');
    ul4.createEl('li', { text: '残り期間は「あと◯か月と◯日」と出ます。残りが1か月未満の作品は「あと◯日」と出ます。残りがちょうど◯か月の作品は「あと◯か月」と出ます。締切を過ぎた作品は「◯日超過」と出ます' });
    ul4.createEl('li', { text: '終了時刻：作品ごとに任意で設定できる。未設定のときは締切日の23:59' });
    ul4.createEl('li', { text: '完成目標日：締切とは別に、終える目標として任意で設定できる日。設定した作品は、判定は完成目標日を基準にします' });
    ul4.createEl('li', { text: '進捗％：工程の進捗の平均。小項目がある作品は、小項目の進捗の平均' });
    contentEl.createEl('h3', { text: '作品の状態' });
    const ul3 = contentEl.createEl('ul');
    ul3.createEl('li', { text: '進行中：まだ終わっていない作品です' });
    ul3.createEl('li', { text: '完了：終わった作品です' });
    ul3.createEl('li', { text: '応募済み：応募を出した作品です' });
    ul3.createEl('li', { text: '完了は進捗100％とは別の状態で、完了した日を記録します' });
    contentEl.createEl('h3', { text: '工程の状態' });
    const ul5 = contentEl.createEl('ul');
    ul5.createEl('li', { text: '未着手：まだ始めていない工程です' });
    ul5.createEl('li', { text: '進行中：着手している工程です' });
    ul5.createEl('li', { text: '完了：終わった工程です' });
    ul5.createEl('li', { text: '保留：止めている工程です' });
    ul5.createEl('li', { text: '工程の日付は、決まっていなければ付けなくて構いません' });
  }
  onClose() { this.contentEl.empty(); }
}

class ProjectModal extends Modal {
  constructor(app, plugin, project, parentId, onDone) {
    super(app);
    this.plugin = plugin;
    this.project = project;
    this.parentId = parentId;
    this.onDone = onDone;
    const owners = parentId ? SUB_OWNERS : Object.keys(OWNER_LABELS);
    this.values = {
      title: project ? project.title : '',
      deadline: project ? project.deadline : '',
      deadlineTime: project ? (project.deadlineTime || '') : '',
      targetDate: project ? (project.targetDate || '') : '',
      unitTargetCount: project && project.unitTargetCount != null ? String(project.unitTargetCount) : '',
      kind: project ? project.kind : 'novel',
      owner: project ? project.owner : owners[0],
      venue: project ? project.venue : '',
      startDate: project ? project.startDate : '',
      status: project ? project.status : 'active',
      note: project ? project.note : '',
      template: 'none',
    };
    if (!project && !parentId) {
      this.values.template = this.values.kind === 'manga' ? 'manga'
        : this.values.kind === 'novel' ? 'novel' : 'none';
    }
  }

  onOpen() {
    const { contentEl } = this;
    const v = this.values;
    contentEl.createEl('h2', { text: this.project ? '作品を編集' : (this.parentId ? '小項目を追加' : '作品を追加') });

    const titleInput = labeledInput(contentEl, '題名', textInput(v.title));
    titleInput.addEventListener('input', () => { v.title = titleInput.value; });
    const deadlineInput = labeledInput(contentEl, '締切', textInput(v.deadline, 'date'));
    deadlineInput.addEventListener('change', () => { v.deadline = deadlineInput.value || null; });
    const deadlineTimeInput = labeledInput(contentEl, '終了時刻（任意）', textInput(v.deadlineTime, 'time'));
    deadlineTimeInput.addEventListener('change', () => { v.deadlineTime = deadlineTimeInput.value || ''; });
    const targetInput = labeledInput(contentEl, '完成目標日（任意）', textInput(v.targetDate, 'date'));
    targetInput.addEventListener('change', () => { v.targetDate = targetInput.value || null; });

    const detailHead = contentEl.createEl('button', { cls: 'gsp-chip', text: '詳細' });
    const detail = contentEl.createDiv({ cls: 'gsp-modal-detail' });
    detail.style.display = this.project ? '' : 'none';
    detailHead.addEventListener('click', () => {
      detail.style.display = detail.style.display === 'none' ? '' : 'none';
    });

    const kindWrap = detail.createDiv({ cls: 'gsp-modal-field' });
    kindWrap.createDiv({ cls: 'gsp-modal-label', text: '種類' });
    chipRow(kindWrap, Object.entries(KIND_LABELS), v.kind, (val) => { v.kind = val; });

    if (!this.project && !this.parentId) {
      const tplWrap = detail.createDiv({ cls: 'gsp-modal-field' });
      tplWrap.createDiv({ cls: 'gsp-modal-label', text: 'テンプレート' });
      const tplSel = tplWrap.createEl('select', { cls: 'gsp-select' });
      for (const [key, tpl] of Object.entries(TEMPLATES)) {
        tplSel.createEl('option', { text: tpl.label, attr: { value: key } });
      }
      tplSel.value = v.template;
      const tplHint = tplWrap.createDiv({ cls: 'gsp-modal-hint' });
      const showTplHint = () => {
        const names = TEMPLATES[v.template].phases.map((e) => e[0]);
        tplHint.setText(names.length > 0 ? `工程：${names.join('、')}` : '');
      };
      showTplHint();
      tplSel.addEventListener('change', () => { v.template = tplSel.value; showTplHint(); });
    }

    const ownerWrap = detail.createDiv({ cls: 'gsp-modal-field' });
    ownerWrap.createDiv({ cls: 'gsp-modal-label', text: '担当' });
    const ownerOptions = (this.parentId ? SUB_OWNERS : Object.keys(OWNER_LABELS)).map((o) => [o, OWNER_LABELS[o]]);
    chipRow(ownerWrap, ownerOptions, v.owner, (val) => { v.owner = val; });

    const startInput = labeledInput(detail, '開始日', textInput(v.startDate, 'date'));
    startInput.addEventListener('change', () => { v.startDate = startInput.value || null; });
    const unitCountInput = labeledInput(detail, '全体の量（ページ数・章数、任意）', textInput(v.unitTargetCount, 'number'));
    unitCountInput.addEventListener('input', () => { v.unitTargetCount = unitCountInput.value; });
    const venueInput = labeledInput(detail, '応募先', textInput(v.venue));
    venueInput.addEventListener('input', () => { v.venue = venueInput.value; });

    const statusWrap = detail.createDiv({ cls: 'gsp-modal-field' });
    statusWrap.createDiv({ cls: 'gsp-modal-label', text: '状態' });
    chipRow(statusWrap, Object.entries(PROJECT_STATUS_LABELS), v.status, (val) => { v.status = val; });

    const noteWrap = detail.createDiv({ cls: 'gsp-modal-field' });
    noteWrap.createDiv({ cls: 'gsp-modal-label', text: 'メモ' });
    const noteArea = noteWrap.createEl('textarea', { cls: 'gsp-modal-textarea' });
    noteArea.value = v.note || '';
    noteArea.addEventListener('input', () => { v.note = noteArea.value; });

    const btnRow = contentEl.createDiv({ cls: 'gsp-modal-buttons' });
    const save = btnRow.createEl('button', { cls: 'gsp-submit', text: this.project ? '保存する' : '追加する' });
    save.addEventListener('click', async () => {
      if (!v.title.trim()) { new Notice('題名が空です'); return; }
      if (this.project) {
        Object.assign(this.project, {
          title: v.title.trim(), deadline: v.deadline || null, deadlineTime: v.deadlineTime || null,
          targetDate: v.targetDate || null,
          unitTargetCount: v.unitTargetCount === '' ? null : Number(v.unitTargetCount),
          kind: v.kind, owner: v.owner,
          venue: v.venue, startDate: v.startDate || null, status: v.status, note: v.note,
          completedAt: v.status === 'active' ? null : (this.project.completedAt || todayStr()),
        });
      } else {
        const phases = this.parentId ? []
          : templatePhases(v.template, v.owner, v.startDate || null, v.targetDate || v.deadline || null);
        this.plugin.data.projects.push({
          id: uid(), title: v.title.trim(), kind: v.kind, owner: v.owner, venue: v.venue,
          note: v.note, startDate: v.startDate || null, deadline: v.deadline || null,
          deadlineTime: v.deadlineTime || null, targetDate: v.targetDate || null,
          unitTargetCount: v.unitTargetCount === '' ? null : Number(v.unitTargetCount),
          units: [],
          status: v.status, completedAt: v.status === 'active' ? null : todayStr(),
          parentId: this.parentId || null, phases,
        });
      }
      await this.plugin.saveData();
      this.close();
      this.onDone();
    });
    if (this.project) {
      const del = btnRow.createEl('button', { cls: 'gsp-danger', text: '削除する' });
      del.addEventListener('click', async () => {
        const id = this.project.id;
        for (const p of this.plugin.data.projects) {
          if (p.parentId === id) p.parentId = null;
        }
        this.plugin.data.projects = this.plugin.data.projects.filter((p) => p.id !== id);
        await this.plugin.saveData();
        this.close();
        this.onDone();
      });
    }
  }
  onClose() { this.contentEl.empty(); }
}

class PhaseModal extends Modal {
  constructor(app, plugin, project, phase, onDone) {
    super(app);
    this.plugin = plugin;
    this.project = project;
    this.phase = phase;
    this.onDone = onDone;
    this.values = {
      name: phase ? phase.name : '',
      progress: phase ? phase.progress : 0,
      owner: phase ? phase.owner : project.owner === 'joint' ? 'oshida' : project.owner,
      status: phase ? phase.status : 'not_started',
      startDate: phase ? phase.startDate : '',
      endDate: phase ? phase.endDate : '',
      dependsOnPhaseId: phase ? phase.dependsOnPhaseId : null,
      workAmount: phase && phase.workAmount != null ? String(phase.workAmount) : '',
      unit: phase ? phase.unit : '',
      note: phase ? phase.note : '',
      scope: phase ? (phase.scope || 'project') : 'project',
    };
  }

  onOpen() {
    const { contentEl } = this;
    const v = this.values;
    contentEl.createEl('h2', { text: this.phase ? '工程を編集' : '工程を追加' });

    const nameInput = labeledInput(contentEl, '工程名', textInput(v.name));
    nameInput.addEventListener('input', () => { v.name = nameInput.value; });

    const progressWrap = contentEl.createDiv({ cls: 'gsp-modal-field' });
    progressWrap.createDiv({ cls: 'gsp-modal-label', text: '進捗' });
    const sliderRow = progressWrap.createDiv({ cls: 'gsp-slider-row' });
    const slider = sliderRow.createEl('input', { attr: { type: 'range', min: '0', max: '100', step: '1' } });
    slider.value = String(v.progress);
    const readout = sliderRow.createSpan({ cls: 'gsp-slider-readout', text: `${v.progress}%` });
    slider.addEventListener('input', () => {
      v.progress = Number(slider.value);
      readout.setText(`${v.progress}%`);
    });

    const ownerWrap = contentEl.createDiv({ cls: 'gsp-modal-field' });
    ownerWrap.createDiv({ cls: 'gsp-modal-label', text: '担当' });
    chipRow(ownerWrap, Object.entries(OWNER_LABELS), v.owner, (val) => { v.owner = val; });

    const statusWrap = contentEl.createDiv({ cls: 'gsp-modal-field' });
    statusWrap.createDiv({ cls: 'gsp-modal-label', text: '状態' });
    chipRow(statusWrap, Object.entries(PHASE_STATUS_LABELS), v.status, (val) => { v.status = val; });

    const scopeWrap = contentEl.createDiv({ cls: 'gsp-modal-field' });
    scopeWrap.createDiv({ cls: 'gsp-modal-label', text: '対象' });
    chipRow(scopeWrap, [['project', '作品全体'], ['unit', 'ページ・章ごと']], v.scope, (val) => { v.scope = val; });
    if ((this.project.units || []).length > 0) {
      scopeWrap.createDiv({ cls: 'gsp-modal-hint', text: 'ページ・章ごとの工程の進捗は、単位の進み具合から計算されます' });
    }

    const detailHead = contentEl.createEl('button', { cls: 'gsp-chip', text: '詳細' });
    const detail = contentEl.createDiv({ cls: 'gsp-modal-detail' });
    detail.style.display = 'none';
    detailHead.addEventListener('click', () => {
      detail.style.display = detail.style.display === 'none' ? '' : 'none';
    });

    const startInput = labeledInput(detail, '開始日', textInput(v.startDate, 'date'));
    startInput.addEventListener('change', () => { v.startDate = startInput.value || null; });
    const endInput = labeledInput(detail, '終了日', textInput(v.endDate, 'date'));
    endInput.addEventListener('change', () => { v.endDate = endInput.value || null; });

    const depWrap = detail.createDiv({ cls: 'gsp-modal-field' });
    depWrap.createDiv({ cls: 'gsp-modal-label', text: '前の工程' });
    const depSel = depWrap.createEl('select', { cls: 'gsp-select' });
    depSel.createEl('option', { text: 'なし', attr: { value: '' } });
    for (const ph of this.project.phases || []) {
      if (this.phase && ph.id === this.phase.id) continue;
      depSel.createEl('option', { text: ph.name, attr: { value: ph.id } });
    }
    depSel.value = v.dependsOnPhaseId || '';
    depSel.addEventListener('change', () => { v.dependsOnPhaseId = depSel.value || null; });

    const amountInput = labeledInput(detail, '作業量', textInput(v.workAmount, 'number'));
    amountInput.addEventListener('input', () => { v.workAmount = amountInput.value; });
    const unitInput = labeledInput(detail, '単位', textInput(v.unit));
    unitInput.addEventListener('input', () => { v.unit = unitInput.value; });

    const noteWrap = detail.createDiv({ cls: 'gsp-modal-field' });
    noteWrap.createDiv({ cls: 'gsp-modal-label', text: 'メモ' });
    const noteArea = noteWrap.createEl('textarea', { cls: 'gsp-modal-textarea' });
    noteArea.value = v.note || '';
    noteArea.addEventListener('input', () => { v.note = noteArea.value; });

    const btnRow = contentEl.createDiv({ cls: 'gsp-modal-buttons' });
    const save = btnRow.createEl('button', { cls: 'gsp-submit', text: this.phase ? '保存する' : '追加する' });
    save.addEventListener('click', async () => {
      if (!v.name.trim()) { new Notice('工程名が空です'); return; }
      const fields = {
        name: v.name.trim(), progress: v.progress, owner: v.owner, status: v.status,
        scope: v.scope,
        startDate: v.startDate || null, endDate: v.endDate || null,
        dependsOnPhaseId: v.dependsOnPhaseId || null,
        workAmount: v.workAmount === '' ? null : Number(v.workAmount),
        unit: v.unit, note: v.note,
        completedAt: v.status === 'done' ? (this.phase && this.phase.completedAt ? this.phase.completedAt : todayStr()) : null,
      };
      if (this.phase) {
        Object.assign(this.phase, fields);
      } else {
        const maxOrder = (this.project.phases || []).reduce((acc, p) => Math.max(acc, p.sortOrder || 0), -1);
        this.project.phases.push(Object.assign({ id: uid(), sortOrder: maxOrder + 1 }, fields));
      }
      await this.plugin.saveData();
      this.close();
      this.onDone();
    });
    if (this.phase) {
      const del = btnRow.createEl('button', { cls: 'gsp-danger', text: '削除する' });
      del.addEventListener('click', async () => {
        this.project.phases = this.project.phases.filter((p) => p.id !== this.phase.id);
        await this.plugin.saveData();
        this.close();
        this.onDone();
      });
    }
  }
  onClose() { this.contentEl.empty(); }
}

class IdeaModal extends Modal {
  constructor(app, plugin, idea, onDone) {
    super(app);
    this.plugin = plugin;
    this.idea = idea;
    this.onDone = onDone;
    this.values = { title: idea.title, owner: idea.owner, kind: idea.kind, note: idea.note || '' };
  }

  onOpen() {
    const { contentEl } = this;
    const v = this.values;
    contentEl.createEl('h2', { text: 'アイデアを編集' });
    const titleInput = labeledInput(contentEl, '題名', textInput(v.title));
    titleInput.addEventListener('input', () => { v.title = titleInput.value; });
    const ownerWrap = contentEl.createDiv({ cls: 'gsp-modal-field' });
    ownerWrap.createDiv({ cls: 'gsp-modal-label', text: '担当' });
    chipRow(ownerWrap, Object.entries(OWNER_LABELS), v.owner, (val) => { v.owner = val; });
    const kindSel = labeledInput(contentEl, '種類', document.createElement('select'));
    kindSel.addClass('gsp-select');
    for (const [id, label] of Object.entries(KIND_LABELS)) {
      kindSel.createEl('option', { text: label, attr: { value: id } });
    }
    kindSel.value = v.kind;
    kindSel.addEventListener('change', () => { v.kind = kindSel.value; });
    const noteWrap = contentEl.createDiv({ cls: 'gsp-modal-field' });
    noteWrap.createDiv({ cls: 'gsp-modal-label', text: 'メモ' });
    const noteArea = noteWrap.createEl('textarea', { cls: 'gsp-modal-textarea' });
    noteArea.value = v.note;
    noteArea.addEventListener('input', () => { v.note = noteArea.value; });

    const btnRow = contentEl.createDiv({ cls: 'gsp-modal-buttons' });
    const save = btnRow.createEl('button', { cls: 'gsp-submit', text: '保存する' });
    save.addEventListener('click', async () => {
      if (!v.title.trim()) { new Notice('題名が空です'); return; }
      Object.assign(this.idea, { title: v.title.trim(), owner: v.owner, kind: v.kind, note: v.note });
      await this.plugin.saveData();
      this.close();
      this.onDone();
    });
    const del = btnRow.createEl('button', { cls: 'gsp-danger', text: '削除する' });
    del.addEventListener('click', async () => {
      this.plugin.data.ideas = this.plugin.data.ideas.filter((i) => i.id !== this.idea.id);
      await this.plugin.saveData();
      this.close();
      this.onDone();
    });
  }
  onClose() { this.contentEl.empty(); }
}

module.exports = GanttPlugin;
