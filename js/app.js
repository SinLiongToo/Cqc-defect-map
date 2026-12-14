// A named function (not an anonymous IIFE) so "Save as offline HTML" can
// copy the app's own source into the snapshot file via toString().
function cqcDefectMapApp() {
  'use strict';

  // The page's markup before any rendering, minus <script> tags -- the
  // template a saved snapshot is built from. A snapshot carries its data in
  // window.__CQC_EMBED__ and loads it on startup instead of an empty page.
  const PRISTINE_BODY = (() => {
    const clone = document.body.cloneNode(true);
    clone.querySelectorAll('script').forEach((n) => n.remove());
    return clone.innerHTML.trim();
  })();
  const EMBED = window.__CQC_EMBED__ || null;

  /* ===================== Constants ===================== */
  // Bumped by hand on each ship (see the "ship" skill) -- there's no build
  // step to derive this from automatically, so it's the one thing that has
  // to be remembered and edited alongside a release rather than computed.
  const APP_VERSION = 'v1.8.1';
  const APP_UPDATED = '2026-12-14 15:37 (UTC+8)';
  const WAFER_DIAMETER_MM = { 8: 200, 12: 300 };
  const NOTCH_ANGLE_DEG = { down: 0, right: 90, up: 180, left: 270 };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const WAFER_VIEWBOX = 640;
  const WAFER_MARGIN = 36; // px reserved for notch mark + stroke
  const DIE_VIEWBOX = 480;
  const DIE_MARGIN = 40;

  const HEADER_ALIASES = {
    dieX: ['diex', 'xcoordinate', 'x'],
    dieY: ['diey', 'ycoordinate', 'y'],
    gdsX: ['gdsx'],
    gdsY: ['gdsy'],
    ecid: ['ecid', 'cqcnumber', 'cqcno', 'cqcid', 'cqc'],
  };

  /* ===================== State ===================== */
  const state = {
    waferInch: 12,
    dieSizeX: 5,
    dieSizeY: 5,
    scribeLaneUm: 80,
    edgeExclusionMm: 3,
    centerOffsetX: 0,
    centerOffsetY: 0,
    gdsOffsetXUm: 0,
    gdsOffsetYUm: 0,
    // Set by auto-calibrate: the absolute GDS-X/Y center derived purely from
    // loaded data (min+max midpoint), independent of Die Size. When set, this
    // takes priority over gdsOffsetXUm/YUm so the calibration stays correct
    // even if Die Size changes afterward. Cleared the moment the user edits
    // the offset fields manually.
    gdsCalibratedCenterXUm: null,
    gdsCalibratedCenterYUm: null,
    dieRotationDeg: 0,
    dieMirrorH: false,
    dieMirrorV: false,
    gridLineColor: '#ff3b3b', // defaults to red; user can repick via the Grid Color input
    showCoordNumbers: true,   // toggles the die defect map's ruler tick-value labels
    notch: 'down',
    allRecords: [],          // all parsed defect rows (unfiltered)
    records: [],             // active rows after the Year/Month date filter
    recordsById: new Map(),  // recId -> record, for O(1) lookup
    defectsByDie: new Map(), // key "x,y" -> records[]
    // Selection is tracked per individual defect (recId), not per die, so the
    // die defect map's composite plot can highlight exactly the dots picked
    // (e.g. via drag-select) without lighting up a die's other, unrelated
    // defects elsewhere on the plot. Clicking a die on the wafer map (which
    // has no way to target one specific defect) still selects that whole
    // die's defects as a block, by adding all of their recIds at once.
    selectedDefects: new Set(), // Set of recId numbers
    // True while the selection is just the busiest-die highlight made on file
    // load -- the Pareto/Trend charts ignore that one (it would otherwise open
    // them scoped to a single die) and only follow a selection the user made.
    selectionAuto: false,
    // Set while the selection came from clicking Pareto bars: { base, labels }.
    // base = the recIds the Pareto was summarizing at the first click (null =
    // every record), kept so the chart doesn't re-scope to the bars just
    // picked (that would collapse it to a single 100% bar); labels = picked
    // bar labels. Any map-side selection change clears it.
    paretoPick: null,
    rawBytes: null,         // Uint8Array of the last-loaded text file, kept for re-decoding on encoding change
    workbook: null,         // SheetJS workbook, kept for re-parsing on sheet change (xlsx/xls only)
    // Maps the fixed record fields back to the original CSV/XLSX header they
    // came from, so the Pareto column picker (and getColumnValue) can offer
    // and read ANY loaded column -- not just the free-form "extra" ones --
    // using the same header names the file actually had.
    columnMap: { dieX: null, dieY: null, gdsX: null, gdsY: null, ecid: null },
    extraColumns: [],  // headers not recognized as dieX/dieY/gdsX/gdsY/ecid
    paretoColumns: [], // all headers, in file order, offered by the Pareto column select
    paretoColumn: null, // currently selected header for the Pareto chart
    paretoGroupColumn: '', // currently selected header to stack/split each Pareto bar by; '' = no grouping
    trendColumns: [],   // headers whose name contains "date" (case-insensitive), offered by the Trend chart
    trendColumn: null,  // currently selected header for the Trend chart
    trendDateFormat: 'source', // X-axis label format: 'source' (match file) | 'iso' (YYYY-MM-DD / YYYY-Www)
    dateFilterColumn: null,      // date column driving the global Year/Month filter
    dateFilterYears: new Set(),  // empty = all years, or Set of '2025', ...
    dateFilterMonths: new Set(), // empty = all months, or Set of '1'..'12'
    sidebarCollapsed: false, // desktop left-sidebar visibility toggle
    zoneScheme: 'ring', // zonal analysis layout: 'ring' | 'sector' | 'ringSector'
    zoneRings: 4,       // equal-area radial rings (3-5)
    zoneSectors: 4,     // angular sectors (4 quadrants or 8 octants)
    zoneRankBy: 'rate', // 'rate' | 'density' | 'cqcs' | 'defects'
    // Set while the selection came from clicking a zone: { base, zoneId, name },
    // same idea as paretoPick -- base is what the zonal analysis summarized
    // before the click, so it doesn't collapse to the picked zone alone.
    zonePick: null,
    histColumn: null,     // currently selected header for the Histogram
    histGroupColumn: '',  // header to split each column value side-by-side by; '' = none, '__zone__' = current wafer zone
    histSort: 'value',    // 'value' (natural A-Z / 0-9) | 'count' (descending total)
    // Set while the selection came from clicking Histogram bar(s), category
    // label(s), or legend group(s): { base, keys }, where each key is
    // 'cat:<val>', 'grp:<group>', or 'bar:<val>\0<group>'.
    histPick: null,
    // Die layout background: { src (data URL), name, natW, natH, trim {l,t,r,b}
    // content box as image fractions, autoTrim, opacity, fit 'die'|'custom',
    // extent {x0,x1,y0,y1} GDS µm of the content box when fit = 'custom' }.
    dieImage: null,
  };

  function dieKey(x, y) { return `${x},${y}`; }

  // Distinct dies represented among the currently selected defects. The
  // wafer map only has die-level granularity, so this is what it outlines.
  function getSelectedDieKeys() {
    const keys = new Set();
    for (const recId of state.selectedDefects) {
      const rec = state.recordsById.get(recId);
      if (rec) keys.add(dieKey(rec.dieX, rec.dieY));
    }
    return keys;
  }

  // Records the Pareto/Trend charts summarize: the user's current selection
  // when there is one, otherwise every loaded record.
  function chartsFollowSelection() {
    return state.selectedDefects.size > 0 && !state.selectionAuto;
  }
  // The on-load busiest-die highlight is a placeholder, not something the
  // user picked -- the first Ctrl/Shift add-to-selection replaces it instead
  // of silently carrying those unrelated defects along.
  function dropAutoSelection() {
    if (state.selectionAuto) { state.selectedDefects = new Set(); state.selectionAuto = false; }
  }
  function getChartRecords() {
    return chartsFollowSelection()
      ? state.records.filter((r) => state.selectedDefects.has(r.recId))
      : state.records;
  }

  /* ===================== DOM refs ===================== */
  const el = (id) => document.getElementById(id);
  const waferSizeSel = el('waferSize');
  const dieSizeXInput = el('dieSizeX');
  const dieSizeYInput = el('dieSizeY');
  const scribeLaneInput = el('scribeLane');
  const edgeExclusionInput = el('edgeExclusion');
  const centerOffsetXInput = el('centerOffsetX');
  const centerOffsetYInput = el('centerOffsetY');
  const autoCenterBtn = el('autoCenterBtn');
  const dieSizeHint = el('dieSizeHint');
  const dieSizeHintText = el('dieSizeHintText');
  const applyDieSizeSuggestion = el('applyDieSizeSuggestion');
  const autoCalibrateDieSizeBtn = el('autoCalibrateDieSizeBtn');
  const notchSel = el('notchDir');
  const csvInput = el('csvInput');
  const dropzone = el('dropzone');
  const dropzoneLabel = el('dropzoneLabel');
  const csvFileName = el('csvFileName');
  const csvEncoding = el('csvEncoding');
  const csvEncodingField = el('csvEncodingField');
  const csvEncodingNote = el('csvEncodingNote');
  const sheetSelectField = el('sheetSelectField');
  const sheetSelect = el('sheetSelect');
  const csvError = el('csvError');
  const csvSkippedNote = el('csvSkippedNote');
  const statsPanel = el('statsPanel');
  const statTotalDies = el('statTotalDies');
  const statUsableDies = el('statUsableDies');
  const statExcludedDies = el('statExcludedDies');
  const statDefectDies = el('statDefectDies');
  const statTotalDefects = el('statTotalDefects');
  const legend = el('legend');
  const waferSvg = el('waferSvg');
  const waferEmptyState = el('waferEmptyState');
  const waferStage = el('waferStage');
  const waferSelectionBox = el('waferSelectionBox');
  const waferCard = el('waferCard');
  const waferFullViewBtn = el('waferFullViewBtn');
  const dieCard = el('dieCard');
  const dieCardTitle = el('dieCardTitle');
  const dieSvg = el('dieSvg');
  const dieSvgWrap = el('dieSvgWrap');
  const dieSelectionBox = el('dieSelectionBox');
  const dieEmptyState = el('dieEmptyState');
  const DIE_EMPTY_DEFAULT_TEXT = dieEmptyState.textContent;
  const dieDefectList = el('dieDefectList');
  const closeDieCard = el('closeDieCard');
  const gdsOffsetXInput = el('gdsOffsetX');
  const gdsOffsetYInput = el('gdsOffsetY');
  const autoCalibrateGdsBtn = el('autoCalibrateGdsBtn');
  const dieRotationSel = el('dieRotation');
  const dieMirrorHBtn = el('dieMirrorHBtn');
  const dieMirrorVBtn = el('dieMirrorVBtn');
  const gridLineColorInput = el('gridLineColor');
  const tooltip = el('tooltip');
  const themeToggle = el('themeToggle');
  const themeIconMoon = el('themeIconMoon');
  const themeIconSun = el('themeIconSun');
  const appLayout = el('appLayout');
  const sidebarToggle = el('sidebarToggle');
  const sidebar = el('sidebar');
  const sidebarBackdrop = el('sidebarBackdrop');
  const dateFilterBar = el('dateFilterBar');
  const dateFilterColumnSel = el('dateFilterColumn');
  const dateFilterYearWrap = el('dateFilterYearWrap');
  const dateFilterYearBtn = el('dateFilterYearBtn');
  const dateFilterYearMenu = el('dateFilterYearMenu');
  const dateFilterMonthWrap = el('dateFilterMonthWrap');
  const dateFilterMonthBtn = el('dateFilterMonthBtn');
  const dateFilterMonthMenu = el('dateFilterMonthMenu');
  const dateFilterStatus = el('dateFilterStatus');
  const dateFilterClearBtn = el('dateFilterClearBtn');
  const helpBtn = el('helpBtn');
  const helpModal = el('helpModal');
  const closeHelpModal = el('closeHelpModal');
  const dieStage = el('dieStage');
  const dieToolbar = el('dieToolbar');
  const toggleCoordNumbersBtn = el('toggleCoordNumbersBtn');
  const dieImageBtn = el('dieImageBtn');
  const dieImageBtnLabel = el('dieImageBtnLabel');
  const dieImageInput = el('dieImageInput');
  const dieImageControls = el('dieImageControls');
  const dieImageOpacity = el('dieImageOpacity');
  const dieImageTrim = el('dieImageTrim');
  const dieImageFitBtn = el('dieImageFitBtn');
  const dieImageRemoveBtn = el('dieImageRemoveBtn');
  const dieImageStatus = el('dieImageStatus');
  const dieImageX0 = el('dieImageX0');
  const dieImageX1 = el('dieImageX1');
  const dieImageY0 = el('dieImageY0');
  const dieImageY1 = el('dieImageY1');
  const fullViewBtn = el('fullViewBtn');
  const fullViewModal = el('fullViewModal');
  const fullViewBody = el('fullViewBody');
  const fullViewTitle = el('fullViewTitle');
  const closeFullView = el('closeFullView');
  const paretoCard = el('paretoCard');
  const paretoColumnInput = el('paretoColumnInput');
  const paretoColumnList = el('paretoColumnList');
  const paretoGroupInput = el('paretoGroupInput');
  const paretoGroupList = el('paretoGroupList');
  const paretoSvg = el('paretoSvg');
  const paretoEmptyState = el('paretoEmptyState');
  const paretoList = el('paretoList');
  const paretoLegend = el('paretoLegend');
  const paretoStage = el('paretoStage');
  const paretoFullViewBtn = el('paretoFullViewBtn');
  const trendCard = el('trendCard');
  const trendColumnInput = el('trendColumnInput');
  const trendColumnList = el('trendColumnList');
  const trendDateFormatSel = el('trendDateFormat');
  const trendSvg = el('trendSvg');
  const trendEmptyState = el('trendEmptyState');
  const trendExcludedNote = el('trendExcludedNote');
  const paretoScopeNote = el('paretoScopeNote');
  const trendScopeNote = el('trendScopeNote');
  const trendSvgWrap = el('trendSvgWrap');
  const trendFullViewBtn = el('trendFullViewBtn');
  const appVersionInfo = el('appVersionInfo');
  const zonalCard = el('zonalCard');
  const zonalSvg = el('zonalSvg');
  const zonalList = el('zonalList');
  const zonalStage = el('zonalStage');
  const zonalSummary = el('zonalSummary');
  const zonalScopeNote = el('zonalScopeNote');
  const zonalEmptyState = el('zonalEmptyState');
  const zonalKey = el('zonalKey');
  const zoneSchemeSel = el('zoneScheme');
  const zoneRingsSel = el('zoneRings');
  const zoneSectorsSel = el('zoneSectors');
  const zoneRankBySel = el('zoneRankBy');
  const zoneRingsField = el('zoneRingsField');
  const zoneSectorsField = el('zoneSectorsField');
  const histCard = el('histCard');
  const histColumnInput = el('histColumnInput');
  const histColumnList = el('histColumnList');
  const histGroupInput = el('histGroupInput');
  const histGroupList = el('histGroupList');
  const histSortSel = el('histSort');
  const histSvg = el('histSvg');
  const histEmptyState = el('histEmptyState');
  const histList = el('histList');
  const histLegend = el('histLegend');
  const histStage = el('histStage');
  const histScopeNote = el('histScopeNote');
  const histFullViewBtn = el('histFullViewBtn');

  /* ===================== Searchable combobox ===================== */
  // A lightweight typeahead replacement for a plain <select> -- filters as
  // you type instead of requiring a long scroll through native options,
  // which gets slow once a CSV has many columns. getOptions() is re-read on
  // every open/keystroke so it always reflects the latest available
  // columns (they can change on every file load); onSelect(value) fires
  // exactly like a <select>'s 'change' event, once per actual choice.
  function createCombobox({ inputEl, listEl, getOptions, onSelect }) {
    let filtered = [];
    let highlightIndex = -1;
    let currentValue = null;

    function labelFor(value) {
      const found = getOptions().find((o) => o.value === value);
      return found ? found.label : '';
    }

    function renderList(query) {
      const all = getOptions();
      const q = query.trim().toLowerCase();
      filtered = q ? all.filter((o) => o.label.toLowerCase().includes(q)) : all;
      listEl.innerHTML = '';
      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'combo-empty';
        empty.textContent = 'No matches';
        listEl.appendChild(empty);
        return;
      }
      filtered.forEach((opt, i) => {
        const item = document.createElement('div');
        item.className = 'combo-option'
          + (i === highlightIndex ? ' active' : '')
          + (opt.value === currentValue ? ' selected' : '');
        item.textContent = opt.label;
        item.setAttribute('role', 'option');
        // mousedown (not click) + preventDefault stops the input from
        // blurring first -- a blur would close the list and revert the
        // input's text before the click had a chance to register as a
        // choice.
        item.addEventListener('mousedown', (e) => { e.preventDefault(); choose(opt); });
        listEl.appendChild(item);
        if (i === highlightIndex) item.scrollIntoView({ block: 'nearest' });
      });
    }

    function choose(opt) {
      currentValue = opt.value;
      inputEl.value = opt.label;
      close();
      onSelect(opt.value);
    }

    function open() {
      highlightIndex = -1;
      renderList('');
      listEl.hidden = false;
      inputEl.setAttribute('aria-expanded', 'true');
    }

    function close() {
      listEl.hidden = true;
      inputEl.setAttribute('aria-expanded', 'false');
      highlightIndex = -1;
    }

    inputEl.addEventListener('focus', () => { inputEl.select(); open(); });
    inputEl.addEventListener('input', () => {
      highlightIndex = -1;
      renderList(inputEl.value);
      listEl.hidden = false;
    });
    inputEl.addEventListener('blur', () => {
      inputEl.value = labelFor(currentValue);
      close();
    });
    inputEl.addEventListener('keydown', (e) => {
      if (listEl.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        open();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        highlightIndex = Math.min(highlightIndex + 1, filtered.length - 1);
        renderList(inputEl.value);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        highlightIndex = Math.max(highlightIndex - 1, 0);
        renderList(inputEl.value);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (highlightIndex >= 0 && filtered[highlightIndex]) choose(filtered[highlightIndex]);
        else if (filtered.length === 1) choose(filtered[0]);
      } else if (e.key === 'Escape') {
        inputEl.value = labelFor(currentValue);
        close();
        inputEl.blur();
      }
    });

    return {
      // Sets the combobox's current value (and enables it) -- called after
      // (re)populating its option list, e.g. on file load.
      setValue(value) {
        currentValue = value;
        inputEl.value = labelFor(value);
        inputEl.disabled = false;
      },
      disable() {
        currentValue = null;
        inputEl.disabled = true;
        inputEl.value = '';
        close();
      },
    };
  }

  /* ===================== Modals ===================== */
  function openModal(modal) { modal.hidden = false; }
  function closeModal(modal) { modal.hidden = true; }

  helpBtn.addEventListener('click', () => openModal(helpModal));
  closeHelpModal.addEventListener('click', () => closeModal(helpModal));
  helpModal.addEventListener('click', (e) => { if (e.target === helpModal) closeModal(helpModal); });

  // One shared modal serves every plot's "full view" (only one can be open
  // at a time anyway) -- fullViewReturn remembers where to put the borrowed
  // elements back when it closes, since they're moved (not cloned), so the
  // originals keep their live SVG/state and event listeners either way.
  let fullViewReturn = null;
  function openFullView(cardEl, elements, title) {
    fullViewReturn = { parent: cardEl, elements };
    fullViewTitle.textContent = title;
    for (const node of elements) fullViewBody.appendChild(node);
    openModal(fullViewModal);
  }
  function exitFullView() {
    if (fullViewReturn) {
      for (const node of fullViewReturn.elements) fullViewReturn.parent.appendChild(node);
      fullViewReturn = null;
    }
    closeModal(fullViewModal);
  }
  waferFullViewBtn.addEventListener('click', () => openFullView(waferCard, [waferStage], 'Wafer Map — Full View'));
  fullViewBtn.addEventListener('click', () => openFullView(dieCard, [dieToolbar, dieStage], 'Die Defect Map — Full View'));
  paretoFullViewBtn.addEventListener('click', () => openFullView(paretoCard, [paretoScopeNote, paretoStage], 'Pareto Chart — Full View'));
  el('zonalFullViewBtn').addEventListener('click', () => openFullView(zonalCard, [zonalScopeNote, zonalSummary, zonalStage], 'Zonal Analysis — Full View'));
  histFullViewBtn.addEventListener('click', () => openFullView(histCard, [histScopeNote, histStage], 'Histogram — Full View'));
  trendFullViewBtn.addEventListener('click', () => openFullView(trendCard, [trendScopeNote, trendSvgWrap, trendExcludedNote], 'Trend Chart — Full View'));
  closeFullView.addEventListener('click', exitFullView);
  fullViewModal.addEventListener('click', (e) => { if (e.target === fullViewModal) exitFullView(); });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!fullViewModal.hidden) exitFullView();
    else if (!helpModal.hidden) closeModal(helpModal);
  });

  /* ===================== Theme ===================== */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    themeIconMoon.style.display = theme === 'dark' ? '' : 'none';
    themeIconSun.style.display = theme === 'dark' ? 'none' : '';
    try { localStorage.setItem('cqc-defect-map-theme', theme); } catch (e) { /* ignore */ }
  }

  function initTheme() {
    let theme = 'dark';
    try {
      const stored = localStorage.getItem('cqc-defect-map-theme');
      if (stored === 'dark' || stored === 'light') {
        theme = stored;
      } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
        theme = 'light';
      }
    } catch (e) { /* ignore */ }
    applyTheme(theme);
  }

  themeToggle.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  /* ===================== Sidebar toggle (desktop + mobile) ===================== */
  const mobileSidebarMq = window.matchMedia('(max-width: 900px)');
  function setSidebarOpen(open) {
    sidebar.classList.toggle('open', open);
    sidebarBackdrop.classList.toggle('open', open);
    sidebarToggle.setAttribute('aria-expanded', String(open));
    sidebarToggle.title = open ? 'Hide sidebar' : 'Show sidebar';
  }
  function setSidebarCollapsed(collapsed) {
    state.sidebarCollapsed = !!collapsed;
    appLayout.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
    sidebarToggle.setAttribute('aria-expanded', String(!state.sidebarCollapsed));
    sidebarToggle.title = state.sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar';
  }
  sidebarToggle.addEventListener('click', () => {
    if (mobileSidebarMq.matches) setSidebarOpen(!sidebar.classList.contains('open'));
    else setSidebarCollapsed(!state.sidebarCollapsed);
  });
  sidebarBackdrop.addEventListener('click', () => setSidebarOpen(false));

  /* ===================== Tooltip ===================== */
  function showTooltip(x, y, text) {
    tooltip.textContent = text;
    tooltip.hidden = false;
    const pad = 14;
    let left = x + pad;
    let top = y + pad;
    const rect = tooltip.getBoundingClientRect();
    if (left + rect.width > window.innerWidth) left = x - rect.width - pad;
    if (top + rect.height > window.innerHeight) top = y - rect.height - pad;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }
  function hideTooltip() { tooltip.hidden = true; }

  /* ===================== CSV parsing ===================== */
  function normalizeHeader(h) {
    return String(h || '').toLowerCase().replace(/[\s_-]+/g, '');
  }

  function matchColumn(headers, aliasList) {
    const normalized = headers.map(normalizeHeader);
    for (const alias of aliasList) {
      const idx = normalized.indexOf(alias);
      if (idx !== -1) return headers[idx];
    }
    return null;
  }

  // Number('') and Number('  ') both evaluate to 0, not NaN -- so a blank cell
  // in a required numeric column would otherwise be silently treated as a real
  // 0 value instead of being skipped as missing data.
  function parseNumericCell(value) {
    if (value === null || value === undefined) return NaN;
    const trimmed = String(value).trim();
    if (trimmed === '') return NaN;
    return Number(trimmed);
  }

  const BOM_SIGNATURES = [
    { bytes: [0xEF, 0xBB, 0xBF], encoding: 'utf-8', length: 3 },
    { bytes: [0xFF, 0xFE], encoding: 'utf-16le', length: 2 },
    { bytes: [0xFE, 0xFF], encoding: 'utf-16be', length: 2 },
  ];

  function detectBom(bytes) {
    for (const sig of BOM_SIGNATURES) {
      if (bytes.length >= sig.bytes.length && sig.bytes.every((b, i) => bytes[i] === b)) {
        return sig;
      }
    }
    return null;
  }

  function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('Failed to read file.'));
      reader.readAsArrayBuffer(file);
    });
  }

  function decodeCsvBytes(bytes, manualEncoding) {
    const bom = detectBom(bytes);
    const encoding = bom ? bom.encoding : manualEncoding;
    const offset = bom ? bom.length : 0;
    let text;
    try {
      text = new TextDecoder(encoding, { fatal: false }).decode(bytes.subarray(offset));
    } catch (e) {
      text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(offset));
    }
    text = text.replace(/^﻿/, '');
    return { text, detectedEncoding: bom ? bom.encoding : null };
  }

  function fileExt(file) {
    const parts = file.name.toLowerCase().split('.');
    return parts.length > 1 ? parts.pop() : '';
  }

  async function handleFileSelected(file) {
    csvError.hidden = true;
    csvSkippedNote.hidden = true;
    csvEncodingNote.textContent = '';
    const ext = fileExt(file);
    try {
      if (ext === 'xlsx' || ext === 'xls') {
        await loadXlsxFile(file);
      } else {
        state.workbook = null;
        sheetSelectField.hidden = true;
        csvEncodingField.hidden = false;
        const buffer = await readFileAsArrayBuffer(file);
        state.rawBytes = new Uint8Array(buffer);
        decodeAndParseText();
      }
    } catch (err) {
      showCsvError(err.message || 'Failed to read file.');
    }
  }

  function decodeAndParseText() {
    if (!state.rawBytes) return;
    csvError.hidden = true;
    const { text, detectedEncoding } = decodeCsvBytes(state.rawBytes, csvEncoding.value);
    if (detectedEncoding) {
      csvEncoding.value = detectedEncoding;
      csvEncodingNote.textContent = `Detected a ${detectedEncoding.toUpperCase()} byte-order mark — using it automatically.`;
    } else {
      csvEncodingNote.textContent = '';
    }
    if (parserMissing('Papa')) return;
    Papa.parse(text, {
      header: true,
      skipEmptyLines: true,
      delimitersToGuess: [',', '\t', ';', '|'],
      complete: (results) => {
        try {
          handleParsedCsv(results.data, results.meta.fields || []);
        } catch (err) {
          showCsvError(err.message);
        }
      },
      error: (err) => showCsvError(err.message || 'Failed to parse file.'),
    });
  }

  async function loadXlsxFile(file) {
    state.rawBytes = null;
    csvEncodingField.hidden = true;
    if (parserMissing('XLSX')) return;
    const buffer = await readFileAsArrayBuffer(file);
    // cellDates: true lets SheetJS mark real Excel date cells (t === 'd')
    // instead of leaking raw serial numbers like 44316 while keeping true
    // numeric cells (die_X, GDS-X, YYWW work weeks like 2405) as numbers.
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
    if (!workbook.SheetNames.length) {
      throw new Error('Workbook has no sheets.');
    }
    state.workbook = workbook;

    sheetSelect.innerHTML = '';
    for (const name of workbook.SheetNames) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      sheetSelect.appendChild(opt);
    }
    sheetSelectField.hidden = workbook.SheetNames.length < 2;

    parseWorkbookSheet(workbook.SheetNames[0]);
  }

  function parseWorkbookSheet(sheetName) {
    if (!state.workbook || !state.workbook.Sheets[sheetName]) return;
    csvError.hidden = true;
    sheetSelect.value = sheetName;
    const sheet = state.workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: true });
    const formattedRows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
    // Replace Date objects from Excel date-formatted cells with the formatted
    // text Excel displays (e.g. "Friday, April 30, 2021") so tooltips, tables,
    // Pareto/Histogram, and Trend X-axis all match the workbook instead of
    // showing serial numbers (44316) or JS Date.toString() timestamps.
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const fRow = formattedRows[i] || {};
      for (const k of Object.keys(row)) {
        const v = row[k];
        if (v instanceof Date && !Number.isNaN(v.getTime())) {
          const text = fRow[k] !== undefined && fRow[k] !== null ? String(fRow[k]).trim() : '';
          row[k] = text || `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
        }
      }
    }
    const headerRow = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true })[0] || [];
    const headers = headerRow.map((h) => String(h));
    try {
      handleParsedCsv(rows, headers);
    } catch (err) {
      showCsvError(err.message);
    }
  }

  function showCsvError(msg) {
    csvError.textContent = msg;
    csvError.hidden = false;
  }

  function handleParsedCsv(rows, headers) {
    const dieXCol = matchColumn(headers, HEADER_ALIASES.dieX);
    const dieYCol = matchColumn(headers, HEADER_ALIASES.dieY);
    const gdsXCol = matchColumn(headers, HEADER_ALIASES.gdsX);
    const gdsYCol = matchColumn(headers, HEADER_ALIASES.gdsY);
    const ecidCol = matchColumn(headers, HEADER_ALIASES.ecid); // optional

    const missing = [];
    if (!dieXCol) missing.push('die_X / X coordinate');
    if (!dieYCol) missing.push('die_Y / Y coordinate');
    if (!gdsXCol) missing.push('GDS-X');
    if (!gdsYCol) missing.push('GDS-Y');
    if (missing.length) {
      throw new Error(`CSV is missing required column(s): ${missing.join(', ')}`);
    }

    const knownCols = new Set([dieXCol, dieYCol, gdsXCol, gdsYCol, ecidCol].filter(Boolean));
    const extraCols = headers.filter((h) => !knownCols.has(h));

    state.columnMap = { dieX: dieXCol, dieY: dieYCol, gdsX: gdsXCol, gdsY: gdsYCol, ecid: ecidCol };
    state.extraColumns = extraCols;
    state.paretoColumns = [dieXCol, dieYCol, gdsXCol, gdsYCol, ...(ecidCol ? [ecidCol] : []), ...extraCols];

    const records = [];
    let skippedCount = 0;   // blank/invalid die_X or die_Y -- unusable anywhere, dropped entirely
    let noGdsCount = 0;     // valid die_X/die_Y but blank/invalid GDS-X or GDS-Y
    for (const row of rows) {
      const dieX = parseNumericCell(row[dieXCol]);
      const dieY = parseNumericCell(row[dieYCol]);
      if (!Number.isFinite(dieX) || !Number.isFinite(dieY)) {
        skippedCount++; // no die to attribute this row to -- can't count it anywhere
        continue;
      }
      const gdsXUmRaw = parseNumericCell(row[gdsXCol]);
      const gdsYUmRaw = parseNumericCell(row[gdsYCol]);
      const hasGds = Number.isFinite(gdsXUmRaw) && Number.isFinite(gdsYUmRaw);
      if (!hasGds) noGdsCount++;
      const raw = {};
      for (const col of extraCols) raw[col] = row[col];
      const ecid = ecidCol ? row[ecidCol] : null;
      // GDS-X/GDS-Y are absolute die-local coordinates in micrometers, origin at
      // the die's own corner (die center sits at dieSize/2) -- not an offset from
      // the die center. Kept raw here; converted to a centered mm offset for
      // plotting wherever the die size is known (it can change after parsing).
      // A row with a valid die but blank/invalid GDS still counts toward the
      // wafer map's per-die defect count -- it just can't be plotted as a dot
      // in the die defect map (gdsXUm/gdsYUm are null when missing).
      records.push({
        recId: records.length,
        dieX, dieY,
        gdsXUm: hasGds ? gdsXUmRaw : null,
        gdsYUm: hasGds ? gdsYUmRaw : null,
        ecid, raw,
      });
    }

    if (!records.length) {
      throw new Error('No valid defect rows found in CSV.');
    }

    const noteParts = [];
    if (skippedCount > 0) {
      noteParts.push(`${skippedCount} row${skippedCount === 1 ? '' : 's'} skipped (blank/non-numeric die_X or die_Y).`);
    }
    if (noGdsCount > 0) {
      noteParts.push(
        `${noGdsCount} defect${noGdsCount === 1 ? '' : 's'} missing GDS-X/GDS-Y — ` +
        `still counted on the wafer map, but not plotted in the die defect map.`
      );
    }
    if (noteParts.length) {
      csvSkippedNote.textContent = noteParts.join(' ');
      csvSkippedNote.hidden = false;
    } else {
      csvSkippedNote.hidden = true;
    }

    state.allRecords = records;
    exportCsvBtn.disabled = false;
    saveHtmlBtn.disabled = false;
    state.lastParsed = { headers, rows }; // raw parsed rows, embedded by "Save as offline HTML"
    state.selectedDefects = new Set();
    state.paretoPick = null;
    state.zonePick = null;
    state.histPick = null;
    populateParetoColumnSelect();
    populateParetoGroupSelect();
    populateHistColumnSelect();
    populateHistGroupSelect();
    populateTrendColumnSelect();
    populateDateFilter();
    applyDateFilter({ renderAfter: false });
    // Auto-select the die with the most defects so both maps are populated immediately.
    let busiestKey = null;
    let busiestCount = -1;
    for (const [key, defects] of state.defectsByDie) {
      if (defects.length > busiestCount) { busiestCount = defects.length; busiestKey = key; }
    }
    render();
    if (busiestKey) {
      const [bx, by] = busiestKey.split(',').map(Number);
      selectDie(bx, by, { auto: true });
    }
  }

  // Rebuilds the Pareto column dropdown from the just-parsed file's headers.
  // Keeps the previous column selected across a reload if it still exists
  // (e.g. re-uploading a corrected version of the same file); otherwise
  // falls back to the first "extra" column, since that's most likely to hold
  // a categorical defect classification -- die index / GDS coordinates /
  // ECID are technically selectable too, but rarely what someone actually
  // wants a Pareto breakdown of.
  const paretoColumnCombo = createCombobox({
    inputEl: paretoColumnInput, listEl: paretoColumnList,
    getOptions: () => state.paretoColumns.map((c) => ({ value: c, label: c })),
    onSelect: (value) => { state.paretoColumn = value; if (!dropParetoPick()) { renderPareto(); renderZonal(); } },
  });

  function populateParetoColumnSelect() {
    const prev = state.paretoColumn;
    const fallback = state.extraColumns[0] || state.columnMap.ecid || state.columnMap.dieX;
    state.paretoColumn = state.paretoColumns.includes(prev) ? prev : fallback;
    paretoColumnCombo.setValue(state.paretoColumn);
  }

  // Rebuilds the "Group by" dropdown the same way, but defaults to off
  // ('' = no grouping) rather than auto-picking a column -- unlike the main
  // Pareto column, stacking is an opt-in refinement, not something that
  // should suddenly appear (and repaint every bar) just because a new file
  // happened to load.
  const paretoGroupCombo = createCombobox({
    inputEl: paretoGroupInput, listEl: paretoGroupList,
    getOptions: () => [{ value: '', label: '(None)' }, ...state.paretoColumns.map((c) => ({ value: c, label: c }))],
    onSelect: (value) => { state.paretoGroupColumn = value; renderPareto(); },
  });

  function populateParetoGroupSelect() {
    const prev = state.paretoGroupColumn;
    state.paretoGroupColumn = prev === '' || state.paretoColumns.includes(prev) ? prev : '';
    paretoGroupCombo.setValue(state.paretoGroupColumn);
  }

  // Histogram column and group-by pickers. Group-by also offers the special
  // '(Wafer zone)' option so defects per column value can be split directly
  // by the Zonal Analysis rings/sectors sitting beside this card.
  const HIST_ZONE_GROUP = '__zone__';
  const histColumnCombo = createCombobox({
    inputEl: histColumnInput, listEl: histColumnList,
    getOptions: () => state.paretoColumns.map((c) => ({ value: c, label: c })),
    onSelect: (value) => { state.histColumn = value; if (!dropHistPick()) renderHistogram(); },
  });

  function populateHistColumnSelect() {
    const prev = state.histColumn;
    const fallback = state.extraColumns[0] || state.columnMap.ecid || state.columnMap.dieX;
    state.histColumn = state.paretoColumns.includes(prev) ? prev : fallback;
    histColumnCombo.setValue(state.histColumn);
  }

  const histGroupCombo = createCombobox({
    inputEl: histGroupInput, listEl: histGroupList,
    getOptions: () => [
      { value: '', label: '(None)' },
      { value: HIST_ZONE_GROUP, label: '(Wafer zone)' },
      ...state.paretoColumns.map((c) => ({ value: c, label: c })),
    ],
    onSelect: (value) => { state.histGroupColumn = value; if (!dropHistPick()) renderHistogram(); },
  });

  function populateHistGroupSelect() {
    const prev = state.histGroupColumn;
    const valid = prev === '' || prev === HIST_ZONE_GROUP || state.paretoColumns.includes(prev);
    state.histGroupColumn = valid ? prev : '';
    histGroupCombo.setValue(state.histGroupColumn);
  }

  histSortSel.addEventListener('change', () => {
    state.histSort = histSortSel.value === 'count' ? 'count' : 'value';
    renderHistogram();
  });

  // Reads a record's value for any loaded column, whether it's one of the
  // fixed fields (die_X, die_Y, GDS-X, GDS-Y, ECID) or a free-form "extra"
  // column -- the Pareto chart lets the user pick any of them.
  function getColumnValue(rec, colKey) {
    const map = state.columnMap;
    if (colKey === map.dieX) return rec.dieX;
    if (colKey === map.dieY) return rec.dieY;
    if (colKey === map.gdsX) return rec.gdsXUm;
    if (colKey === map.gdsY) return rec.gdsYUm;
    if (colKey === map.ecid) return rec.ecid;
    return rec.raw[colKey];
  }

  // Rebuilds the Trend chart's date-column dropdown, scoped to only the
  // headers whose name contains "date" (case-insensitive) -- unlike the
  // Pareto column, this one can't offer every column, since a trend chart
  // is meaningless without something date-like on its x-axis.
  const trendColumnCombo = createCombobox({
    inputEl: trendColumnInput, listEl: trendColumnList,
    getOptions: () => state.trendColumns.map((c) => ({ value: c, label: c })),
    onSelect: (value) => { state.trendColumn = value; renderTrend(); },
  });

  function populateTrendColumnSelect() {
    const prev = state.trendColumn;
    state.trendColumns = state.paretoColumns.filter((col) => col.toLowerCase().includes('date'));
    state.trendColumn = state.trendColumns.includes(prev) ? prev : (state.trendColumns[0] || null);
    if (state.trendColumn) trendColumnCombo.setValue(state.trendColumn);
    else trendColumnCombo.disable();
  }

  /* ===================== Global Year / Month date filter ===================== */
  const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let dateFilterYearItems = [];
  let dateFilterMonthItems = [];

  function setMultiSelectOpen(btnEl, menuEl, open) {
    menuEl.hidden = !open;
    btnEl.setAttribute('aria-expanded', String(open));
  }

  function closeDateFilterMenus() {
    setMultiSelectOpen(dateFilterYearBtn, dateFilterYearMenu, false);
    setMultiSelectOpen(dateFilterMonthBtn, dateFilterMonthMenu, false);
  }

  function updateMultiSelectButton(btnEl, items, selected, { allLabel, unitPlural, formatShort }) {
    btnEl.disabled = items.length === 0;
    if (!selected.size) {
      btnEl.textContent = allLabel;
      btnEl.title = allLabel;
      btnEl.classList.remove('has-selection');
      return;
    }
    const chosen = items.filter((it) => selected.has(it.value));
    const fullTitle = chosen.map((it) => it.label).join(', ');
    if (chosen.length === 1) {
      btnEl.textContent = chosen[0].label;
    } else if (chosen.length <= 3) {
      btnEl.textContent = chosen.map((it) => (formatShort ? formatShort(it) : it.label)).join(', ');
    } else {
      btnEl.textContent = `${chosen.length} ${unitPlural}`;
    }
    btnEl.title = fullTitle;
    btnEl.classList.add('has-selection');
  }

  function syncMultiSelectCheckboxes(menuEl, selected) {
    for (const cb of menuEl.querySelectorAll('input[type="checkbox"]')) {
      cb.checked = selected.has(cb.value);
    }
  }

  function renderMultiSelectMenu(menuEl, btnEl, { items, selected, allLabel, unitPlural, formatShort, onChange }) {
    menuEl.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'multi-select-empty';
      empty.textContent = 'No dates';
      menuEl.appendChild(empty);
      updateMultiSelectButton(btnEl, items, selected, { allLabel, unitPlural, formatShort });
      return;
    }
    const actions = document.createElement('div');
    actions.className = 'multi-select-actions';
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'multi-select-action';
    allBtn.textContent = 'Select all';
    allBtn.addEventListener('click', () => {
      selected.clear();
      for (const it of items) selected.add(it.value);
      syncMultiSelectCheckboxes(menuEl, selected);
      updateMultiSelectButton(btnEl, items, selected, { allLabel, unitPlural, formatShort });
      onChange();
    });
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'multi-select-action';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => {
      if (!selected.size) return;
      selected.clear();
      syncMultiSelectCheckboxes(menuEl, selected);
      updateMultiSelectButton(btnEl, items, selected, { allLabel, unitPlural, formatShort });
      onChange();
    });
    actions.appendChild(allBtn);
    actions.appendChild(clearBtn);
    menuEl.appendChild(actions);

    const list = document.createElement('div');
    list.className = 'multi-select-list';
    for (const it of items) {
      const row = document.createElement('label');
      row.className = 'multi-select-opt';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = it.value;
      cb.checked = selected.has(it.value);
      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(it.value);
        else selected.delete(it.value);
        updateMultiSelectButton(btnEl, items, selected, { allLabel, unitPlural, formatShort });
        onChange();
      });
      const text = document.createElement('span');
      text.textContent = it.label;
      const cnt = document.createElement('span');
      cnt.className = 'multi-select-count';
      cnt.textContent = it.count.toLocaleString();
      row.appendChild(cb);
      row.appendChild(text);
      row.appendChild(cnt);
      list.appendChild(row);
    }
    menuEl.appendChild(list);
    updateMultiSelectButton(btnEl, items, selected, { allLabel, unitPlural, formatShort });
  }

  function populateDateFilter() {
    closeDateFilterMenus();
    if (!state.allRecords.length || !state.trendColumns.length) {
      dateFilterBar.hidden = true;
      state.dateFilterColumn = null;
      state.dateFilterYears = new Set();
      state.dateFilterMonths = new Set();
      return;
    }
    dateFilterBar.hidden = false;
    const prevCol = state.dateFilterColumn;
    state.dateFilterColumn = state.trendColumns.includes(prevCol) ? prevCol : state.trendColumns[0];
    dateFilterColumnSel.innerHTML = '';
    for (const col of state.trendColumns) {
      const opt = document.createElement('option');
      opt.value = col;
      opt.textContent = col;
      dateFilterColumnSel.appendChild(opt);
    }
    dateFilterColumnSel.value = state.dateFilterColumn;
    refreshDateFilterOptions({ rebuildYears: true });
  }

  function refreshDateFilterOptions({ rebuildYears = true } = {}) {
    const col = state.dateFilterColumn;
    const yearCounts = new Map();        // year -> count
    const monthCountsByYear = new Map(); // year -> Map<month, count>
    if (col) {
      const mdOrder = detectSlashDateOrder(state.allRecords, col);
      for (const rec of state.allRecords) {
        const raw = getColumnValue(rec, col);
        if (raw === null || raw === undefined || String(raw).trim() === '') continue;
        const parsed = parseTrendValue(raw, mdOrder);
        if (!parsed) continue;
        yearCounts.set(parsed.year, (yearCounts.get(parsed.year) || 0) + 1);
        let mMap = monthCountsByYear.get(parsed.year);
        if (!mMap) { mMap = new Map(); monthCountsByYear.set(parsed.year, mMap); }
        mMap.set(parsed.month, (mMap.get(parsed.month) || 0) + 1);
      }
    }
    const sortedYears = [...yearCounts.keys()].sort((a, b) => a - b);
    const validYearSet = new Set(sortedYears.map(String));
    for (const y of [...state.dateFilterYears]) {
      if (!validYearSet.has(y)) state.dateFilterYears.delete(y);
    }
    dateFilterYearItems = sortedYears.map((y) => ({
      value: String(y),
      label: String(y),
      count: yearCounts.get(y),
    }));
    const yearOpts = {
      items: dateFilterYearItems,
      selected: state.dateFilterYears,
      allLabel: 'All years',
      unitPlural: 'years',
      onChange: () => {
        refreshDateFilterOptions({ rebuildYears: false });
        applyDateFilter();
      },
    };
    if (rebuildYears) {
      renderMultiSelectMenu(dateFilterYearMenu, dateFilterYearBtn, yearOpts);
    } else {
      syncMultiSelectCheckboxes(dateFilterYearMenu, state.dateFilterYears);
      updateMultiSelectButton(dateFilterYearBtn, dateFilterYearItems, state.dateFilterYears, yearOpts);
    }

    // Aggregate valid months across selected years (or all years when none selected).
    const activeYears = state.dateFilterYears.size
      ? sortedYears.filter((y) => state.dateFilterYears.has(String(y)))
      : sortedYears;
    const monthCounts = new Map();
    for (const y of activeYears) {
      const mMap = monthCountsByYear.get(y);
      if (!mMap) continue;
      for (const [m, c] of mMap.entries()) {
        monthCounts.set(m, (monthCounts.get(m) || 0) + c);
      }
    }
    const sortedMonths = [...monthCounts.keys()].sort((a, b) => a - b);
    const validMonthSet = new Set(sortedMonths.map(String));
    for (const m of [...state.dateFilterMonths]) {
      if (!validMonthSet.has(m)) state.dateFilterMonths.delete(m);
    }
    dateFilterMonthItems = sortedMonths.map((m) => ({
      value: String(m),
      label: `${String(m).padStart(2, '0')} (${MONTH_LABELS[m - 1]})`,
      shortLabel: MONTH_LABELS[m - 1],
      count: monthCounts.get(m),
    }));
    renderMultiSelectMenu(dateFilterMonthMenu, dateFilterMonthBtn, {
      items: dateFilterMonthItems,
      selected: state.dateFilterMonths,
      allLabel: 'All months',
      unitPlural: 'months',
      formatShort: (it) => it.shortLabel,
      onChange: () => applyDateFilter(),
    });
  }

  function applyDateFilter({ renderAfter = true } = {}) {
    const col = state.dateFilterColumn;
    const wantYears = state.dateFilterYears.size
      ? new Set([...state.dateFilterYears].map(Number))
      : null;
    const wantMonths = state.dateFilterMonths.size
      ? new Set([...state.dateFilterMonths].map(Number))
      : null;
    const isFiltered = !!(col && (wantYears !== null || wantMonths !== null));

    let active = state.allRecords;
    if (isFiltered) {
      const mdOrder = detectSlashDateOrder(state.allRecords, col);
      active = state.allRecords.filter((rec) => {
        const raw = getColumnValue(rec, col);
        if (raw === null || raw === undefined || String(raw).trim() === '') return false;
        const parsed = parseTrendValue(raw, mdOrder);
        if (!parsed) return false;
        if (wantYears !== null && !wantYears.has(parsed.year)) return false;
        if (wantMonths !== null && !wantMonths.has(parsed.month)) return false;
        return true;
      });
    }

    state.records = active;
    state.recordsById = new Map();
    state.defectsByDie = new Map();
    for (const rec of active) {
      state.recordsById.set(rec.recId, rec);
      const key = `${rec.dieX},${rec.dieY}`;
      if (!state.defectsByDie.has(key)) state.defectsByDie.set(key, []);
      state.defectsByDie.get(key).push(rec);
    }

    const total = state.allRecords.length;
    dateFilterBar.classList.toggle('active', isFiltered);
    dateFilterClearBtn.hidden = !isFiltered;
    if (!dateFilterBar.hidden) {
      dateFilterStatus.innerHTML = isFiltered
        ? `Showing <strong>${active.length.toLocaleString()}</strong> of ${total.toLocaleString()} defects`
        : `${total.toLocaleString()} defect${total === 1 ? '' : 's'} (all dates)`;
    }

    if (renderAfter) {
      state.paretoPick = null;
      state.zonePick = null;
      state.histPick = null;
      state.selectedDefects = new Set([...state.selectedDefects].filter((id) => state.recordsById.has(id)));
      if (!state.selectedDefects.size) state.selectionAuto = false;
      updateDieCardTitle();
      if (!state.records.length) {
        dieSvg.innerHTML = '';
        dieDefectList.innerHTML = '';
        dieEmptyState.textContent = 'No defects match the active Year/Month filter.';
        dieEmptyState.hidden = false;
      }
      render();
    }
  }

  dateFilterYearBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = dateFilterYearMenu.hidden;
    setMultiSelectOpen(dateFilterMonthBtn, dateFilterMonthMenu, false);
    setMultiSelectOpen(dateFilterYearBtn, dateFilterYearMenu, opening);
  });
  dateFilterMonthBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = dateFilterMonthMenu.hidden;
    setMultiSelectOpen(dateFilterYearBtn, dateFilterYearMenu, false);
    setMultiSelectOpen(dateFilterMonthBtn, dateFilterMonthMenu, opening);
  });
  dateFilterYearMenu.addEventListener('click', (e) => e.stopPropagation());
  dateFilterMonthMenu.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', (e) => {
    if (!dateFilterYearMenu.hidden && !dateFilterYearWrap.contains(e.target)) {
      setMultiSelectOpen(dateFilterYearBtn, dateFilterYearMenu, false);
    }
    if (!dateFilterMonthMenu.hidden && !dateFilterMonthWrap.contains(e.target)) {
      setMultiSelectOpen(dateFilterMonthBtn, dateFilterMonthMenu, false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (!dateFilterYearMenu.hidden || !dateFilterMonthMenu.hidden)) {
      closeDateFilterMenus();
    }
  });

  dateFilterColumnSel.addEventListener('change', () => {
    closeDateFilterMenus();
    state.dateFilterColumn = dateFilterColumnSel.value || null;
    refreshDateFilterOptions({ rebuildYears: true });
    applyDateFilter();
  });
  dateFilterClearBtn.addEventListener('click', () => {
    closeDateFilterMenus();
    state.dateFilterYears.clear();
    state.dateFilterMonths.clear();
    refreshDateFilterOptions({ rebuildYears: true });
    applyDateFilter();
  });

  csvInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (parserMissing(/\.xlsx?$/i.test(file.name) ? 'XLSX' : 'Papa')) return;
    csvFileName.textContent = file.name;
    dropzoneLabel.textContent = 'Replace file';
    handleFileSelected(file);
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove('dragover'); });
  });
  dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    if (parserMissing(/\.xlsx?$/i.test(file.name) ? 'XLSX' : 'Papa')) return;
    csvInput.files = e.dataTransfer.files;
    csvFileName.textContent = file.name;
    dropzoneLabel.textContent = 'Replace file';
    handleFileSelected(file);
  });

  csvEncoding.addEventListener('change', () => decodeAndParseText());
  sheetSelect.addEventListener('change', () => parseWorkbookSheet(sheetSelect.value));

  /* ===================== Sample test data ===================== */
  // Generates a mock defect file (12" wafer, 5mm x 5mm die, 80µm scribe --
  // the UI defaults) with a few recognizable signatures layered over random
  // noise, so every view has something worth looking at without a real file:
  // an edge-ring cluster on the wafer map, a scratch line crossing several
  // dies, an in-die systematic hotspot on the die defect map, and a Void
  // count that rises over the YYWW fab work weeks for the Trend chart, and a
  // tp_version column (which test program revision tested each CQC) where
  // TP_V1.1 over-calls Pattern Defect -- a test-program issue the Pareto
  // chart exposes when grouped by tp_version.
  // Seeded PRNG keeps the data identical on every load.
  function generateSampleCsv() {
    let seed = 20251023;
    const rand = () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // Separate stream for tp_version so adding it doesn't reshuffle the rest.
    let tpSeed = 7349;
    const tpRand = () => { tpSeed = (tpSeed * 16807) % 2147483647; return tpSeed / 2147483647; };
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    const gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());

    const DIE_MM = 5;
    const PITCH_MM = DIE_MM + 0.08;
    const CENTER_INDEX = 31; // matches computeDieGrid's center index for these settings
    const WEEKS = ['2531', '2532', '2533', '2534', '2535', '2536', '2537', '2538', '2539', '2540', '2541', '2542'];
    const LOTS = ['LOT-A2501', 'LOT-A2502', 'LOT-B2503', 'LOT-B2504'];
    const TOOLS = ['ETCH-01', 'ETCH-02', 'CMP-03', 'LITHO-04'];
    const rows = [];
    let cqcSeq = 200000;

    // Wafer-level position (mm from wafer center) -> die index + die-local
    // GDS µm; positions landing in a scribe lane are nudged into the die.
    // TP rollout by test week: V1.0 -> V1.1 (from wk idx 4) -> V2.0 (from idx 8),
    // with some lots still on the previous revision during each transition.
    function tpVersionFor(weekIdx) {
      if (weekIdx < 4) return 'TP_V1.0';
      if (weekIdx < 8) return tpRand() < 0.25 ? 'TP_V1.0' : 'TP_V1.1';
      return tpRand() < 0.2 ? 'TP_V1.1' : 'TP_V2.0';
    }
    function addDefect(wx, wy, defectClass, sizeUm, week, tpVersion) {
      const i = Math.round(wx / PITCH_MM);
      const j = Math.round(wy / PITCH_MM);
      const clampUm = (v) => Math.min(DIE_MM * 1000 - 20, Math.max(20, Math.round(v)));
      const gx = clampUm((wx - i * PITCH_MM + DIE_MM / 2) * 1000);
      const gy = clampUm((wy - j * PITCH_MM + DIE_MM / 2) * 1000);
      const wk = week || pick(WEEKS);
      const weekIdx = WEEKS.indexOf(wk);
      // Test date lands a few weeks after the fab work week (ISO date column).
      const test = new Date(2025, 7, 4 + weekIdx * 7 + 21 + Math.floor(rand() * 6));
      const testDate = `${test.getFullYear()}-${String(test.getMonth() + 1).padStart(2, '0')}-${String(test.getDate()).padStart(2, '0')}`;
      rows.push([
        `CQC-${cqcSeq++}`, i + CENTER_INDEX, j + CENTER_INDEX, gx, gy,
        defectClass, sizeUm.toFixed(1), LOTS[Math.min(LOTS.length - 1, Math.floor(weekIdx / 3))],
        pick(TOOLS), wk, testDate, tpVersion || tpVersionFor(weekIdx),
      ]);
    }
    const randomOnWafer = (maxR) => {
      const r = maxR * Math.sqrt(rand());
      const a = rand() * 2 * Math.PI;
      return [r * Math.cos(a), r * Math.sin(a)];
    };

    // Random background particles / residue anywhere on the wafer.
    for (let n = 0; n < 110; n++) {
      const [wx, wy] = randomOnWafer(140);
      addDefect(wx, wy, pick(['Particle', 'Particle', 'Particle', 'Residue', 'Pattern Defect']), 0.3 + rand() * 1.5);
    }
    // Edge-ring cluster, concentrated on the lower-left arc.
    for (let n = 0; n < 55; n++) {
      const r = 122 + rand() * 18;
      const a = (200 + gauss() * 25) * Math.PI / 180;
      addDefect(r * Math.cos(a), r * Math.sin(a), pick(['Edge Chip', 'Edge Chip', 'Particle']), 1 + rand() * 3);
    }
    // One long scratch crossing the upper-right quadrant, all from one week.
    for (let n = 0; n < 40; n++) {
      const t = n / 39;
      addDefect(20 + t * 70 + gauss() * 0.3, 30 + t * 45 + gauss() * 0.3, 'Scratch', 2 + rand() * 2, '2537');
    }
    // In-die systematic hotspot (same die-local spot on many dies), rising over time.
    WEEKS.forEach((wk, idx) => {
      for (let n = 0; n < 2 + idx; n++) {
        const [wx, wy] = randomOnWafer(110);
        const i = Math.round(wx / PITCH_MM);
        const j = Math.round(wy / PITCH_MM);
        const lx = -1.3 + gauss() * 0.08;
        const ly = 1.3 + gauss() * 0.08;
        addDefect(i * PITCH_MM + lx, j * PITCH_MM + ly, 'Void', 1.5 + rand() * 1.5, wk);
      }
    });

    // TP_V1.1 false calls: extra small Pattern Defects scattered at random,
    // only on CQCs tested with that program (fixed again in TP_V2.0).
    for (let n = 0; n < 30; n++) {
      const [wx, wy] = randomOnWafer(140);
      addDefect(wx, wy, 'Pattern Defect', 0.2 + rand() * 0.4, WEEKS[4 + Math.floor(rand() * 6)], 'TP_V1.1');
    }

    const header = ['CQC number', 'die_X', 'die_Y', 'GDS-X', 'GDS-Y', 'defect_class', 'defect_size_um', 'lot_id', 'tool', 'fab_date', 'test_date', 'tp_version'];
    return [header, ...rows].map((r) => r.join(',')).join('\n');
  }

  function loadSampleData() {
    if (parserMissing('Papa')) return;
    // Reset wafer setup to the geometry the sample data was generated for.
    waferSizeSel.value = '12';
    dieSizeXInput.value = '5';
    dieSizeYInput.value = '5';
    scribeLaneInput.value = '80';
    centerOffsetXInput.value = '0';
    centerOffsetYInput.value = '0';
    readInputs();

    csvInput.value = '';
    csvFileName.textContent = 'sample_test_data.csv (mock)';
    dropzoneLabel.textContent = 'Replace file';
    csvError.hidden = true;
    csvSkippedNote.hidden = true;
    state.workbook = null;
    sheetSelectField.hidden = true;
    csvEncodingField.hidden = false;
    csvEncoding.value = 'utf-8';
    state.rawBytes = new TextEncoder().encode(generateSampleCsv());
    decodeAndParseText();
  }
  el('loadSampleBtn').addEventListener('click', loadSampleData);

  /* ===================== Export CSV ===================== */
  // Writes every loaded defect row back out under its original column
  // headers (rows dropped at parse time for a missing die_X/die_Y aren't
  // included), so a file -- XLSX, odd encoding, or the mock sample data --
  // can be shared as a plain CSV that re-loads cleanly into this app.
  const exportCsvBtn = el('exportCsvBtn');
  const saveHtmlBtn = el('saveHtmlBtn');
  function exportCsv() {
    if (!state.records.length) return;
    const headers = state.paretoColumns;
    const rows = state.records.map((rec) => headers.map((col) => {
      const v = getColumnValue(rec, col);
      return v === null || v === undefined ? '' : v;
    }));
    // UTF-8 BOM so Excel opens non-ASCII (e.g. Chinese) values correctly;
    // this app's own BOM detection reads it back fine.
    const csv = '﻿' + toCsv(headers, rows);
    const base = sourceFileName().replace(/\s*\(mock\)$/, '').replace(/\.[^.]+$/, '');
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}_export_${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  exportCsvBtn.addEventListener('click', exportCsv);

  /* ===================== Inputs ===================== */
  function readInputs() {
    state.waferInch = Number(waferSizeSel.value);
    state.dieSizeX = Math.max(0.1, Number(dieSizeXInput.value) || 5);
    state.dieSizeY = Math.max(0.1, Number(dieSizeYInput.value) || 5);
    state.scribeLaneUm = Math.max(0, Number(scribeLaneInput.value) || 0);
    state.edgeExclusionMm = Math.max(0, Number(edgeExclusionInput.value) || 0);
    state.centerOffsetX = Math.round(Number(centerOffsetXInput.value) || 0);
    state.centerOffsetY = Math.round(Number(centerOffsetYInput.value) || 0);
    state.gdsOffsetXUm = Math.round(Number(gdsOffsetXInput.value) || 0);
    state.gdsOffsetYUm = Math.round(Number(gdsOffsetYInput.value) || 0);
    state.dieRotationDeg = Number(dieRotationSel.value) || 0;
    state.notch = notchSel.value;
  }
  [
    waferSizeSel, dieSizeXInput, dieSizeYInput, scribeLaneInput, edgeExclusionInput,
    centerOffsetXInput, centerOffsetYInput, gdsOffsetXInput, gdsOffsetYInput, dieRotationSel, notchSel,
  ].forEach((input) => {
    input.addEventListener('change', () => { readInputs(); render(); });
  });
  // Live-link Die Size inputs so typing or clicking steppers updates the die
  // outline and fitted background image immediately (ignoring transient empty
  // or too-small mid-edit states until blur/change).
  for (const input of [dieSizeXInput, dieSizeYInput]) {
    input.addEventListener('input', () => {
      const v = Number(input.value);
      if (!Number.isFinite(v) || v < 0.1) return;
      readInputs();
      render();
    });
  }

  // Manually editing the offset fields overrides (and drops) any prior
  // auto-calibration lock, so the typed value actually takes effect instead
  // of being recomputed from the locked calibrated center on next render.
  gdsOffsetXInput.addEventListener('input', () => { state.gdsCalibratedCenterXUm = null; });
  gdsOffsetYInput.addEventListener('input', () => { state.gdsCalibratedCenterYUm = null; });

  // 'input' (not 'change') for live preview while dragging the color picker.
  gridLineColorInput.addEventListener('input', () => {
    state.gridLineColor = gridLineColorInput.value;
    if (state.records.length) renderDieDetail();
  });

  toggleCoordNumbersBtn.addEventListener('click', () => {
    state.showCoordNumbers = !state.showCoordNumbers;
    toggleCoordNumbersBtn.setAttribute('aria-pressed', String(state.showCoordNumbers));
    if (state.records.length) renderDieDetail();
  });

  dieMirrorHBtn.addEventListener('click', () => {
    state.dieMirrorH = !state.dieMirrorH;
    dieMirrorHBtn.setAttribute('aria-pressed', String(state.dieMirrorH));
    if (state.records.length) renderDieDetail();
  });

  dieMirrorVBtn.addEventListener('click', () => {
    state.dieMirrorV = !state.dieMirrorV;
    dieMirrorVBtn.setAttribute('aria-pressed', String(state.dieMirrorV));
    if (state.records.length) renderDieDetail();
  });

  autoCenterBtn.addEventListener('click', () => {
    if (!state.records.length) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const rec of state.records) {
      minX = Math.min(minX, rec.dieX);
      maxX = Math.max(maxX, rec.dieX);
      minY = Math.min(minY, rec.dieY);
      maxY = Math.max(maxY, rec.dieY);
    }
    readInputs();
    const { maxI, maxJ } = computeDieGrid(); // geometric center, independent of any existing offset
    state.centerOffsetX = Math.round((minX + maxX) / 2) - maxI;
    state.centerOffsetY = Math.round((minY + maxY) / 2) - maxJ;
    centerOffsetXInput.value = state.centerOffsetX;
    centerOffsetYInput.value = state.centerOffsetY;
    render();
  });

  // GDS Origin Offset: like the wafer map's auto-center, but for the die
  // defect map -- nudges the assumed die center (normally dieSize/2) so that
  // the midpoint of all loaded defects' GDS-X/GDS-Y lines up with it, correcting
  // a systematic calibration bias in the inspection tool's coordinate output.
  // The calibrated center is derived purely from the data (its min/max
  // midpoint) with no reference to Die Size, so it stays correct even if Die
  // Size is changed afterward -- see gdsCalibratedCenterXUm/YUm.
  autoCalibrateGdsBtn.addEventListener('click', () => {
    if (!state.records.length) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const rec of state.records) {
      if (rec.gdsXUm === null || rec.gdsYUm === null) continue; // no GDS location
      minX = Math.min(minX, rec.gdsXUm);
      maxX = Math.max(maxX, rec.gdsXUm);
      minY = Math.min(minY, rec.gdsYUm);
      maxY = Math.max(maxY, rec.gdsYUm);
    }
    if (!Number.isFinite(minX)) return; // no defect had a GDS location to calibrate from
    state.gdsCalibratedCenterXUm = (minX + maxX) / 2;
    state.gdsCalibratedCenterYUm = (minY + maxY) / 2;
    render(); // updates the offset fields' displayed value too, see renderDieDetail
  });

  /* ===================== Wafer geometry ===================== */
  function computeDieGrid() {
    const diameterMm = WAFER_DIAMETER_MM[state.waferInch];
    const radiusMm = diameterMm / 2;
    const { dieSizeX, dieSizeY, scribeLaneUm, edgeExclusionMm } = state;
    // Die pitch (center-to-center spacing) includes the scribe lane (saw street)
    // between dies -- dies are drawn at their actual size, but spaced by pitch.
    const scribeLaneMm = scribeLaneUm / 1000;
    const pitchX = dieSizeX + scribeLaneMm;
    const pitchY = dieSizeY + scribeLaneMm;
    const usableRadiusMm = Math.max(radiusMm - edgeExclusionMm, 0);
    const maxI = Math.ceil(radiusMm / pitchX) + 1;
    const maxJ = Math.ceil(radiusMm / pitchY) + 1;
    const dies = [];

    // die_X/die_Y in the CSV are non-negative (first-quadrant indexing), with the
    // wafer center falling at index (maxI + centerOffsetX, maxJ + centerOffsetY) —
    // i.e. index 0 is the corner of the theoretical grid's bounding square, not
    // the wafer center itself. The offset lets the index labeling be nudged to
    // match a fab's actual numbering without moving any die's physical position.
    const offsetX = state.centerOffsetX || 0;
    const offsetY = state.centerOffsetY || 0;
    for (let i = -maxI; i <= maxI; i++) {
      for (let j = -maxJ; j <= maxJ; j++) {
        const cx = i * pitchX;
        const cy = j * pitchY;
        const halfX = dieSizeX / 2;
        const halfY = dieSizeY / 2;
        // closest point on die rect to wafer center (0,0) -- decides whether the
        // die physically fits on the wafer at all.
        const closestX = Math.max(cx - halfX, Math.min(0, cx + halfX));
        const closestY = Math.max(cy - halfY, Math.min(0, cy + halfY));
        const dist = Math.hypot(closestX, closestY);
        if (dist <= radiusMm) {
          // farthest point on die rect from wafer center -- a die only counts as
          // usable if it sits entirely clear of the edge exclusion ring.
          const farthestDist = Math.hypot(Math.abs(cx) + halfX, Math.abs(cy) + halfY);
          const usable = farthestDist <= usableRadiusMm;
          dies.push({ i: i + maxI + offsetX, j: j + maxJ + offsetY, cx, cy, usable });
        }
      }
    }
    return { dies, radiusMm, diameterMm, usableRadiusMm, maxI, maxJ };
  }

  function defectBucketColor(count) {
    if (count <= 0) return null;
    if (count <= 2) return 'var(--sev-low)';
    if (count <= 5) return 'var(--sev-mid)';
    return 'var(--sev-high)';
  }

  function formatEcidList(defects) {
    if (!defects || !defects.length) return null;
    const seen = [];
    for (const rec of defects) {
      const val = rec.ecid;
      if (val !== null && val !== undefined && val !== '' && !seen.includes(val)) seen.push(val);
    }
    if (!seen.length) return null;
    const MAX_SHOWN = 4;
    const shown = seen.slice(0, MAX_SHOWN).join(', ');
    return seen.length > MAX_SHOWN ? `${shown}, +${seen.length - MAX_SHOWN} more` : shown;
  }

  function dieHoverText(x, y, defects, usable) {
    const count = defects ? defects.length : 0;
    const lines = [`Die (${x}, ${y})`, `Defects: ${count}`];
    const ecidList = formatEcidList(defects);
    if (ecidList) lines.push(`ECID: ${ecidList}`);
    if (usable === false) lines.push('Edge exclusion (unusable)');
    return lines.join('\n');
  }

  function renderLegend() {
    legend.innerHTML = '';
    const items = [
      { label: 'No defect', color: 'var(--die-empty-fill)' },
      { label: '1–2 defects', color: 'var(--sev-low)' },
      { label: '3–5 defects', color: 'var(--sev-mid)' },
      { label: '6+ defects', color: 'var(--sev-high)' },
    ];
    for (const item of items) {
      const wrap = document.createElement('span');
      wrap.className = 'legend-item';
      wrap.innerHTML = `<span class="legend-swatch" style="background:${item.color}"></span>${item.label}`;
      legend.appendChild(wrap);
    }
    const excludedWrap = document.createElement('span');
    excludedWrap.className = 'legend-item';
    excludedWrap.innerHTML = '<span class="legend-swatch excluded-swatch"></span>Edge exclusion';
    legend.appendChild(excludedWrap);
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  function renderWafer() {
    readInputs();
    waferSvg.innerHTML = '';

    const { dies, radiusMm, diameterMm, usableRadiusMm } = computeDieGrid();
    const waferRadiusPx = (WAFER_VIEWBOX / 2) - WAFER_MARGIN;
    const mmToPx = waferRadiusPx / radiusMm;
    const centerPx = WAFER_VIEWBOX / 2;

    const group = svgEl('g', {
      transform: `rotate(${NOTCH_ANGLE_DEG[state.notch]} ${centerPx} ${centerPx})`,
    });

    // wafer circle
    group.appendChild(svgEl('circle', {
      class: 'wafer-circle', cx: centerPx, cy: centerPx, r: waferRadiusPx,
    }));

    // edge exclusion boundary (dashed ring) -- dies outside this ring are unusable
    if (state.edgeExclusionMm > 0 && usableRadiusMm > 0) {
      group.appendChild(svgEl('circle', {
        class: 'exclusion-ring', cx: centerPx, cy: centerPx, r: usableRadiusMm * mmToPx,
      }));
    }

    // notch mark (bottom, before rotation)
    const notchSize = 10;
    const ny = centerPx + waferRadiusPx;
    group.appendChild(svgEl('path', {
      class: 'notch-mark',
      d: `M ${centerPx - notchSize} ${ny} L ${centerPx} ${ny - notchSize} L ${centerPx + notchSize} ${ny} Z`,
    }));

    let defectDieCount = 0;
    let totalDefects = 0;
    let usableDieCount = 0;

    for (const die of dies) {
      const key = `${die.i},${die.j}`;
      const defects = state.defectsByDie.get(key);
      const count = defects ? defects.length : 0;
      if (count > 0) { defectDieCount++; totalDefects += count; }
      if (die.usable) usableDieCount++;

      const w = state.dieSizeX * mmToPx;
      const h = state.dieSizeY * mmToPx;
      const x = centerPx + die.cx * mmToPx - w / 2;
      const y = centerPx - die.cy * mmToPx - h / 2;

      const fill = defectBucketColor(count) || 'var(--die-empty-fill)';
      const rectClass = die.usable ? 'die-rect' : 'die-rect excluded';
      const rect = svgEl('rect', {
        class: rectClass, x, y, width: Math.max(w - 0.6, 0.5), height: Math.max(h - 0.6, 0.5),
        fill, stroke: 'var(--die-empty-stroke)',
        'data-die-x': die.i, 'data-die-y': die.j, 'data-count': count,
      });
      const dieTip = dieHoverText(die.i, die.j, defects, die.usable);
      rect.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, dieTip));
      rect.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, dieTip));
      rect.addEventListener('mouseleave', hideTooltip);
      rect.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) toggleDieSelection(die.i, die.j);
        else selectDie(die.i, die.j);
      });
      group.appendChild(rect);
    }

    waferSvg.appendChild(group);
    const hasFile = state.allRecords.length > 0;
    waferEmptyState.hidden = hasFile;

    statsPanel.hidden = !hasFile;
    statTotalDies.textContent = dies.length.toLocaleString();
    statUsableDies.textContent = usableDieCount.toLocaleString();
    statExcludedDies.textContent = (dies.length - usableDieCount).toLocaleString();
    statDefectDies.textContent = defectDieCount.toLocaleString();
    statTotalDefects.textContent = totalDefects.toLocaleString();
    renderLegend();

    // reflect current selection highlight(s), if any -- a die is outlined if
    // any one of its defects is selected (the wafer map can't show partial
    // per-defect selection at this zoom level).
    for (const key of getSelectedDieKeys()) {
      const [sx, sy] = key.split(',');
      const sel = waferSvg.querySelector(`.die-rect[data-die-x="${sx}"][data-die-y="${sy}"]`);
      if (sel) sel.classList.add('selected');
    }
  }

  /* ===================== Die inspector ===================== */
  function updateDieCardTitle() {
    const selectedCount = state.selectedDefects.size;
    if (selectedCount === 0) {
      dieCardTitle.textContent = 'All dies';
      return;
    }
    const dieKeys = [...getSelectedDieKeys()];
    if (dieKeys.length === 1) {
      const [x, y] = dieKeys[0].split(',');
      const total = (state.defectsByDie.get(dieKeys[0]) || []).length;
      dieCardTitle.textContent = selectedCount === total
        ? `Die (${x}, ${y}) — ${total} defect${total === 1 ? '' : 's'}`
        : `Die (${x}, ${y}) — ${selectedCount} of ${total} defect${total === 1 ? '' : 's'} selected`;
    } else {
      dieCardTitle.textContent =
        `${selectedCount} defect${selectedCount === 1 ? '' : 's'} selected across ${dieKeys.length} dies`;
    }
  }

  // Wafer map plain click: select this die's entire set of defects (replacing
  // any existing selection) -- the wafer map has no way to target one
  // specific defect, only a die as a whole.
  function selectDie(x, y, { auto = false } = {}) {
    const defects = state.defectsByDie.get(dieKey(x, y)) || [];
    state.selectedDefects = new Set(defects.map((r) => r.recId));
    refreshSelectionViews({ auto });
    // Don't scroll the (now mostly empty) card into view while its contents
    // are reparented into the full-view modal.
    if (fullViewModal.hidden) dieCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // Wafer map Ctrl/Cmd/Shift-click: add or remove this die's whole set of
  // defects from the current selection, for inspecting several dies together.
  function toggleDieSelection(x, y) {
    dropAutoSelection();
    const defects = state.defectsByDie.get(dieKey(x, y)) || [];
    const allSelected = defects.length > 0 && defects.every((r) => state.selectedDefects.has(r.recId));
    for (const rec of defects) {
      if (allSelected) state.selectedDefects.delete(rec.recId);
      else state.selectedDefects.add(rec.recId);
    }
    refreshSelectionViews();
  }

  // Die defect map plain click on a dot: select just that ONE defect
  // (replacing any existing selection) -- unlike the wafer map, individual
  // dots ARE precise enough to target a single defect.
  function selectDefect(recId) {
    state.selectedDefects = new Set([recId]);
    refreshSelectionViews();
  }

  // Die defect map Ctrl/Cmd/Shift-click on a dot: add or remove just that one
  // defect from the current selection.
  function toggleDefectSelection(recId) {
    dropAutoSelection();
    if (state.selectedDefects.has(recId)) state.selectedDefects.delete(recId);
    else state.selectedDefects.add(recId);
    refreshSelectionViews();
  }

  // Every selection change funnels through here so all four views -- wafer
  // outline, die defect map, and the Pareto/Trend charts -- stay in sync.
  function refreshSelectionViews({ auto = false, keepParetoPick = false, keepZonePick = false, keepHistPick = false } = {}) {
    state.selectionAuto = auto;
    if (!keepParetoPick) state.paretoPick = null;
    if (!keepZonePick) state.zonePick = null;
    if (!keepHistPick) state.histPick = null;
    updateDieCardTitle();
    renderDieDetail();
    renderWafer();
    renderZonal();
    renderHistogram();
    renderPareto();
    renderTrend();
  }

  function clearSelection() {
    if (state.selectedDefects.size === 0) return;
    state.selectedDefects = new Set();
    refreshSelectionViews();
  }

  // Rubber-band multi-select, usable on both the wafer map (over .die-rect,
  // selecting a whole die's defects per rect touched) and the die defect
  // map's composite plot (over .defect-dot, selecting only the exact defects
  // touched -- getRecIds decides which). Hold Ctrl/Cmd/Shift and drag to draw
  // a box, adding every matching element's recId(s) to the selection (on top
  // of individual Ctrl/Shift-click). A plain click on empty background, with
  // no drag, clears the selection instead. Both surfaces tile almost
  // edge-to-edge (dies) or can be densely packed (dots), so the drag has to
  // be allowed to start ON an item too -- it's only treated as a real drag
  // once the mouse actually moves; a same-spot mousedown+mouseup still lets
  // that item's own click handler run untouched (native click semantics:
  // click won't fire at all if the mouse moved off the original element by
  // mouseup).
  function setupDragSelect(container, selectionBoxEl, itemSelector, getRecIds) {
    let drag = null;

    container.addEventListener('mousedown', (e) => {
      drag = {
        modifier: e.ctrlKey || e.metaKey || e.shiftKey,
        startX: e.clientX, startY: e.clientY, moved: false,
        startedOnItem: !!e.target.closest(itemSelector),
      };
    });

    document.addEventListener('mousemove', (e) => {
      if (!drag) return;
      if (Math.abs(e.clientX - drag.startX) > 3 || Math.abs(e.clientY - drag.startY) > 3) drag.moved = true;
      if (drag.modifier && drag.moved) {
        const left = Math.min(drag.startX, e.clientX);
        const top = Math.min(drag.startY, e.clientY);
        selectionBoxEl.style.left = `${left}px`;
        selectionBoxEl.style.top = `${top}px`;
        selectionBoxEl.style.width = `${Math.abs(e.clientX - drag.startX)}px`;
        selectionBoxEl.style.height = `${Math.abs(e.clientY - drag.startY)}px`;
        selectionBoxEl.hidden = false;
      }
    });

    document.addEventListener('mouseup', (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      selectionBoxEl.hidden = true;

      if (d.modifier && d.moved) {
        const left = Math.min(d.startX, e.clientX);
        const right = Math.max(d.startX, e.clientX);
        const top = Math.min(d.startY, e.clientY);
        const bottom = Math.max(d.startY, e.clientY);
        const hadAuto = state.selectionAuto;
        dropAutoSelection();
        let changed = hadAuto;
        document.querySelectorAll(itemSelector).forEach((el) => {
          const r = el.getBoundingClientRect();
          const intersects = r.left < right && r.right > left && r.top < bottom && r.bottom > top;
          if (intersects) {
            for (const recId of getRecIds(el)) {
              if (!state.selectedDefects.has(recId)) { state.selectedDefects.add(recId); changed = true; }
            }
          }
        });
        if (changed) refreshSelectionViews();
      } else if (!d.modifier && !d.moved && !d.startedOnItem) {
        // Background click with no drag and no modifier -- clear the selection.
        // (A same-spot click that started on an item is left entirely to that
        // item's own click handler, whether or not a modifier was held.)
        clearSelection();
      }
    });
  }

  setupDragSelect(waferStage, waferSelectionBox, '.die-rect', (el) => {
    const key = dieKey(Number(el.getAttribute('data-die-x')), Number(el.getAttribute('data-die-y')));
    return (state.defectsByDie.get(key) || []).map((r) => r.recId);
  });
  setupDragSelect(dieSvgWrap, dieSelectionBox, '.defect-dot', (el) => [Number(el.getAttribute('data-rec-id'))]);

  function niceStep(rough) {
    if (!(rough > 0)) return 1;
    const exp = Math.floor(Math.log10(rough));
    const base = Math.pow(10, exp);
    const fraction = rough / base;
    let niceFraction;
    if (fraction <= 1) niceFraction = 1;
    else if (fraction <= 2) niceFraction = 2;
    else if (fraction <= 5) niceFraction = 5;
    else niceFraction = 10;
    return niceFraction * base;
  }

  function renderDieDetail() {
    dieSvg.innerHTML = '';
    dieDefectList.innerHTML = '';
    dieSvg.classList.toggle('hide-coord-numbers', !state.showCoordNumbers);

    // Composite view: every defect from every die is plotted (all dies share
    // the same Die Size, so they all fit the same box); only the selected
    // die's (or dies', if multiple are selected) own points are drawn
    // highlighted. Hidden only if nothing anywhere has a plottable location.
    const anyPlottable = state.records.some((r) => r.gdsXUm !== null && r.gdsYUm !== null);
    if (!anyPlottable) {
      dieEmptyState.textContent = 'No defects have a GDS-X/GDS-Y location to plot.';
      dieEmptyState.hidden = false;
      return;
    }
    dieEmptyState.hidden = true;

    const usableHalf = (DIE_VIEWBOX / 2) - DIE_MARGIN;
    const halfMmX = state.dieSizeX / 2;
    const halfMmY = state.dieSizeY / 2;
    const centerPx = DIE_VIEWBOX / 2;

    // The whole plot (outline, background image, grid, ticks, dots) transforms
    // as one rigid group (rotate first, then mirror in screen space so H/V
    // always flip left↔right and top↔bottom as currently viewed). Text labels
    // apply the inverse linear transform around their own anchor so they stay
    // upright, un-mirrored, and readable at any rotation/mirror combination.
    const rotationDeg = state.dieRotationDeg || 0;
    const mirrorScaleX = state.dieMirrorH ? -1 : 1;
    const mirrorScaleY = state.dieMirrorV ? -1 : 1;
    const isMirrored = mirrorScaleX !== 1 || mirrorScaleY !== 1;
    const groupTransforms = [];
    if (isMirrored) {
      groupTransforms.push(`translate(${centerPx} ${centerPx}) scale(${mirrorScaleX} ${mirrorScaleY}) translate(${-centerPx} ${-centerPx})`);
    }
    if (rotationDeg) {
      groupTransforms.push(`rotate(${rotationDeg} ${centerPx} ${centerPx})`);
    }
    const group = svgEl('g', groupTransforms.length ? { transform: groupTransforms.join(' ') } : {});
    function mapDir(dx, dy) {
      let rx = dx;
      let ry = dy;
      if (rotationDeg === 90) { rx = -dy; ry = dx; }
      else if (rotationDeg === 180) { rx = -dx; ry = -dy; }
      else if (rotationDeg === 270) { rx = dy; ry = -dx; }
      return [rx * mirrorScaleX, ry * mirrorScaleY];
    }
    function textEl(attrs) {
      const node = svgEl('text', attrs);
      if (rotationDeg || isMirrored) {
        const parts = [];
        if (rotationDeg) parts.push(`rotate(${-rotationDeg})`);
        if (isMirrored) parts.push(`scale(${mirrorScaleX} ${mirrorScaleY})`);
        node.setAttribute('transform', `translate(${attrs.x} ${attrs.y}) ${parts.join(' ')} translate(${-attrs.x} ${-attrs.y})`);
      }
      return node;
    }
    // A presentation attribute like fill/stroke has the LOWEST possible CSS
    // priority and would be overridden by the .grid-line class rule -- use an
    // inline style instead, which behaves like a normal high-priority author
    // style and actually wins.
    function gridLine(attrs) {
      const node = svgEl('line', { class: 'grid-line', ...attrs });
      if (state.gridLineColor) node.style.stroke = state.gridLineColor;
      return node;
    }

    // The assumed center (where GDS-X/Y = dieSize/2 normally lands) can be
    // nudged by the GDS Origin Offset calibration, to correct a systematic
    // measurement bias. Once auto-calibrated, the absolute center
    // (data-derived, independent of Die Size) takes priority over the offset
    // so it stays correct across Die Size changes; the offset fields are kept
    // in sync purely for display.
    const dieHalfWidthUm = halfMmX * 1000;
    const dieHalfHeightUm = halfMmY * 1000;
    const isCalibratedX = state.gdsCalibratedCenterXUm !== null;
    const isCalibratedY = state.gdsCalibratedCenterYUm !== null;
    const assumedCenterXUm = isCalibratedX ? state.gdsCalibratedCenterXUm : dieHalfWidthUm + state.gdsOffsetXUm;
    const assumedCenterYUm = isCalibratedY ? state.gdsCalibratedCenterYUm : dieHalfHeightUm + state.gdsOffsetYUm;
    if (isCalibratedX) {
      state.gdsOffsetXUm = Math.round(assumedCenterXUm - dieHalfWidthUm);
      gdsOffsetXInput.value = state.gdsOffsetXUm;
    }
    if (isCalibratedY) {
      state.gdsOffsetYUm = Math.round(assumedCenterYUm - dieHalfHeightUm);
      gdsOffsetYInput.value = state.gdsOffsetYUm;
    }

    // The plot's scale is based on whichever is bigger: the configured Die
    // Size, or the actual spread of the loaded data around the assumed
    // center. Using Die Size alone would silently clip real defects outside
    // it -- an SVG's root element clips content past its viewBox by default,
    // so a defect further out than Die Size wouldn't just render outside the
    // drawn die-outline rectangle (as intended), it could vanish entirely.
    let halfWidthUm = dieHalfWidthUm;
    let halfHeightUm = dieHalfHeightUm;
    for (const rec of state.records) {
      if (rec.gdsXUm === null || rec.gdsYUm === null) continue;
      halfWidthUm = Math.max(halfWidthUm, Math.abs(rec.gdsXUm - assumedCenterXUm));
      halfHeightUm = Math.max(halfHeightUm, Math.abs(rec.gdsYUm - assumedCenterYUm));
    }
    // A background image placed at typed GDS edges must fit in view too.
    const imageExtent = dieImageContentExtent(assumedCenterXUm, assumedCenterYUm, dieHalfWidthUm, dieHalfHeightUm);
    if (imageExtent && state.dieImage.fit === 'custom') {
      halfWidthUm = Math.max(halfWidthUm, Math.abs(imageExtent.x0 - assumedCenterXUm), Math.abs(imageExtent.x1 - assumedCenterXUm));
      halfHeightUm = Math.max(halfHeightUm, Math.abs(imageExtent.y0 - assumedCenterYUm), Math.abs(imageExtent.y1 - assumedCenterYUm));
    }
    const mmToPx = usableHalf / Math.max(halfWidthUm, halfHeightUm) * 1000;

    // Die outline is drawn at its true (possibly smaller) size in this scale,
    // so it's visually obvious when real defects fall outside the die.
    const dieW = state.dieSizeX * mmToPx;
    const dieH = state.dieSizeY * mmToPx;
    group.appendChild(svgEl('rect', {
      class: 'die-outline',
      x: centerPx - dieW / 2, y: centerPx - dieH / 2, width: dieW, height: dieH,
    }));
    // Layout background: above the die outline's fill, under grid and dots.
    if (imageExtent) {
      const pxPerUmImg = mmToPx / 1000;
      drawDieImage(group, imageExtent,
        (xUm) => centerPx + (xUm - assumedCenterXUm) * pxPerUmImg,
        (yUm) => centerPx - (yUm - assumedCenterYUm) * pxPerUmImg,
        pxPerUmImg);
    }

    // Ruler: grid lines + tick marks + um labels along both axes, spaced at a
    // "nice" round interval, covering the full plotted extent (not just the
    // die outline).
    const pxPerUm = mmToPx / 1000;
    const TARGET_TICKS = 8;
    const stepUm = niceStep(Math.max(halfWidthUm, halfHeightUm) / TARGET_TICKS);
    const TICK_LEN = 5;
    // Grid lines, crosshair, and axis labels span the full plotted extent
    // (which may be larger than the die outline itself, see above) so every
    // defect has a ruler/grid reference, not just ones inside the die box.
    const plotHalfWidthPx = halfWidthUm * pxPerUm;
    const plotHalfHeightPx = halfHeightUm * pxPerUm;

    const [xTickOx, xTickOy] = mapDir(0, 1);
    const xTickOffsetPx = xTickOx === 0 ? TICK_LEN + 11 : TICK_LEN + 4;
    const xTickAnchor = xTickOx === 0 ? 'middle' : (xTickOx < 0 ? 'end' : 'start');
    const xTickDy = xTickOx === 0 ? (xTickOy < 0 ? '0.7em' : '0') : '0.35em';
    for (let vUm = stepUm; vUm <= halfWidthUm + 1e-6; vUm += stepUm) {
      for (const sign of [1, -1]) {
        const tx = centerPx + sign * vUm * pxPerUm;
        group.appendChild(gridLine({ x1: tx, y1: centerPx - plotHalfHeightPx, x2: tx, y2: centerPx + plotHalfHeightPx }));
        group.appendChild(svgEl('line', {
          class: 'tick-mark', x1: tx, y1: centerPx - TICK_LEN, x2: tx, y2: centerPx + TICK_LEN,
        }));
        group.appendChild(textEl({
          class: 'axis-label tick-label', x: tx, y: centerPx + xTickOffsetPx, 'text-anchor': xTickAnchor, dy: xTickDy,
        // Label with the absolute GDS-X value (origin at the die's corner,
        // adjusted by any calibration offset), matching the raw tooltip value.
        })).textContent = `${Math.round(assumedCenterXUm + sign * vUm)}`;
      }
    }
    const [yTickOx, yTickOy] = mapDir(-1, 0);
    const yTickOffsetPx = yTickOx === 0 ? TICK_LEN + 11 : TICK_LEN + 4;
    const yTickAnchor = yTickOx === 0 ? 'middle' : (yTickOx < 0 ? 'end' : 'start');
    const yTickDy = yTickOx === 0 ? (yTickOy < 0 ? '0.7em' : '0') : '0.35em';
    for (let vUm = stepUm; vUm <= halfHeightUm + 1e-6; vUm += stepUm) {
      for (const sign of [1, -1]) {
        const ty = centerPx - sign * vUm * pxPerUm;
        group.appendChild(gridLine({ x1: centerPx - plotHalfWidthPx, y1: ty, x2: centerPx + plotHalfWidthPx, y2: ty }));
        group.appendChild(svgEl('line', {
          class: 'tick-mark', x1: centerPx - TICK_LEN, y1: ty, x2: centerPx + TICK_LEN, y2: ty,
        }));
        group.appendChild(textEl({
          class: 'axis-label tick-label', x: centerPx - yTickOffsetPx, y: ty, 'text-anchor': yTickAnchor, dy: yTickDy,
        })).textContent = `${Math.round(assumedCenterYUm + sign * vUm)}`;
      }
    }

    // Center crosshair (the die's own axes), drawn over the grid lines.
    group.appendChild(svgEl('line', {
      class: 'axis-line', x1: centerPx - plotHalfWidthPx, y1: centerPx, x2: centerPx + plotHalfWidthPx, y2: centerPx,
    }));
    group.appendChild(svgEl('line', {
      class: 'axis-line', x1: centerPx, y1: centerPx - plotHalfHeightPx, x2: centerPx, y2: centerPx + plotHalfHeightPx,
    }));
    const [xLabInX, xLabInY] = mapDir(-1, 0);
    const [xLabSideX, xLabSideY] = mapDir(0, -1);
    const xLabAnchor = xLabInX !== 0 ? (xLabInX < 0 ? 'end' : 'start') : (xLabSideX > 0 ? 'start' : 'end');
    const xLabDy = (xLabSideY > 0 || xLabInY > 0) ? '0.85em' : '0';
    group.appendChild(textEl({
      class: 'axis-label', x: centerPx + plotHalfWidthPx - 4, y: centerPx - 6, 'text-anchor': xLabAnchor, dy: xLabDy,
    })).textContent = `+X`;

    const [yLabSideX, yLabSideY] = mapDir(1, 0);
    const [yLabInX] = mapDir(0, 1);
    const yLabAnchor = yLabSideX !== 0 ? (yLabSideX > 0 ? 'start' : 'end') : (yLabInX > 0 ? 'start' : 'end');
    const yLabDy = yLabSideY > 0 ? '0.85em' : '0';
    group.appendChild(textEl({
      class: 'axis-label', x: centerPx + 6, y: centerPx - plotHalfHeightPx + 10, 'text-anchor': yLabAnchor, dy: yLabDy,
    })).textContent = `+Y`;

    const [unitInX] = mapDir(1, 1);
    group.appendChild(textEl({
      class: 'axis-label tick-label', x: centerPx - plotHalfWidthPx + 4, y: centerPx - plotHalfHeightPx + 12,
      'text-anchor': unitInX > 0 ? 'start' : 'end',
    })).textContent = 'µm';

    // Plot every plottable defect from every die. When one or more individual
    // defects are selected, exactly those points are drawn on top, larger and
    // in the accent color, while everything else (including other defects
    // from the SAME die) is dimmed for pattern context -- selection is
    // per-defect, not per-die, so picking one corner of a die doesn't light
    // up that die's unrelated defects elsewhere on the plot. With no
    // selection, every dot is drawn the same (no dimming) since nothing is
    // being emphasized.
    const hasSelection = state.selectedDefects.size > 0;
    const isSelectedRec = (rec) => hasSelection && state.selectedDefects.has(rec.recId);
    const plotOrder = state.records
      .filter((rec) => rec.gdsXUm !== null && rec.gdsYUm !== null)
      .sort((a, b) => Number(isSelectedRec(a)) - Number(isSelectedRec(b))); // selected drawn last (on top)

    for (const rec of plotOrder) {
      const selected = isSelectedRec(rec);
      // GDS-X/GDS-Y are absolute, corner-origin coordinates (die center =
      // dieSize/2, nudged by the GDS Origin Offset calibration); convert to a
      // centered mm offset for plotting against the centered die box.
      const gdsXCenteredMm = (rec.gdsXUm - assumedCenterXUm) / 1000;
      const gdsYCenteredMm = (rec.gdsYUm - assumedCenterYUm) / 1000;
      const px = centerPx + gdsXCenteredMm * mmToPx;
      const py = centerPx - gdsYCenteredMm * mmToPx;
      const dotClass = !hasSelection ? 'defect-dot' : (selected ? 'defect-dot highlighted' : 'defect-dot dimmed');
      const dot = svgEl('circle', {
        class: dotClass, cx: px, cy: py, r: !hasSelection ? 4 : (selected ? 5 : 3),
        'data-die-x': rec.dieX, 'data-die-y': rec.dieY, 'data-rec-id': rec.recId,
      });
      const tipLines = [`Die (${rec.dieX}, ${rec.dieY})`];
      if (rec.ecid !== null && rec.ecid !== undefined && rec.ecid !== '') tipLines.push(`ECID: ${rec.ecid}`);
      tipLines.push(`GDS-X: ${rec.gdsXUm} µm`, `GDS-Y: ${rec.gdsYUm} µm`);
      for (const [k, v] of Object.entries(rec.raw)) tipLines.push(`${k}: ${v}`);
      const tipText = tipLines.join('\n');
      dot.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, tipText));
      dot.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, tipText));
      dot.addEventListener('mouseleave', hideTooltip);
      dot.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) toggleDefectSelection(rec.recId);
        else selectDefect(rec.recId);
      });
      group.appendChild(dot);
    }

    dieSvg.appendChild(group);

    // Defect list stays scoped to exactly the selected defect(s), regardless
    // of how many different dies they belong to.
    if (!hasSelection) {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.textContent = 'Click a die on the wafer map, or a defect dot below, to see it here.';
      dieDefectList.appendChild(p);
      return;
    }
    const combinedDefects = state.records.filter(isSelectedRec);
    const multiSelect = getSelectedDieKeys().size > 1;
    if (!combinedDefects.length) {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.textContent = 'This die has no recorded defects.';
      dieDefectList.appendChild(p);
      return;
    }

    combinedDefects.forEach((rec) => {
      const hasGds = rec.gdsXUm !== null && rec.gdsYUm !== null;
      const gdsXText = hasGds ? `${rec.gdsXUm} µm` : 'N/A';
      const gdsYText = hasGds ? `${rec.gdsYUm} µm` : 'N/A';

      const row = document.createElement('div');
      row.className = 'defect-row';
      let rowHtml = '';
      if (multiSelect) {
        rowHtml += `<div><span class="k">Die</span><span>(${rec.dieX}, ${rec.dieY})</span></div>`;
      }
      if (rec.ecid !== null && rec.ecid !== undefined && rec.ecid !== '') {
        rowHtml += `<div><span class="k">ECID</span><span>${escapeHtml(String(rec.ecid))}</span></div>`;
      }
      rowHtml += `<div><span class="k">GDS-X</span><span>${gdsXText}</span></div><div><span class="k">GDS-Y</span><span>${gdsYText}</span></div>`;
      if (!hasGds) {
        rowHtml += `<div><span class="k">Note</span><span>not plotted (missing GDS)</span></div>`;
      }
      for (const [k, v] of Object.entries(rec.raw)) {
        rowHtml += `<div><span class="k">${escapeHtml(k)}</span><span>${escapeHtml(String(v))}</span></div>`;
      }
      row.innerHTML = rowHtml;
      dieDefectList.appendChild(row);
    });
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  closeDieCard.addEventListener('click', () => {
    state.selectedDefects = new Set();
    state.selectionAuto = false;
    state.paretoPick = null;
    state.zonePick = null;
    state.histPick = null;
    dieCardTitle.textContent = 'All dies';
    if (state.records.length) {
      renderDieDetail();
    } else {
      dieSvg.innerHTML = '';
      dieDefectList.innerHTML = '';
      dieEmptyState.textContent = DIE_EMPTY_DEFAULT_TEXT;
      dieEmptyState.hidden = false;
    }
    renderWafer();
    renderZonal();
    renderHistogram();
    renderPareto();
    renderTrend();
  });

  /* ===================== Data-driven die size suggestion ===================== */
  // Wafer size and scribe lane have no signal in this data model (die_X/die_Y are
  // unitless grid indices), but die size can be validated: GDS-X/GDS-Y are
  // absolute, corner-origin coordinates within the die, so a defect's GDS value
  // can never exceed the true die size -- a value larger than the current Die
  // Size setting proves that setting is too small.
  function computeMinDieSizeFromData() {
    if (!state.allRecords.length) return null;
    let maxX = 0;
    let maxY = 0;
    let sawGds = false;
    for (const rec of state.allRecords) {
      if (rec.gdsXUm === null || rec.gdsYUm === null) continue; // no GDS location to measure
      sawGds = true;
      maxX = Math.max(maxX, Math.abs(rec.gdsXUm) / 1000);
      maxY = Math.max(maxY, Math.abs(rec.gdsYUm) / 1000);
    }
    if (!sawGds) return null;
    const roundUpToHalf = (v) => Math.max(Math.ceil(v / 0.5) * 0.5, 0.5);
    return { minX: roundUpToHalf(maxX), minY: roundUpToHalf(maxY) };
  }

  function updateDieSizeHint() {
    const minSize = computeMinDieSizeFromData();
    if (!minSize) { dieSizeHint.hidden = true; return; }
    const needsX = minSize.minX > state.dieSizeX + 1e-9;
    const needsY = minSize.minY > state.dieSizeY + 1e-9;
    if (!needsX && !needsY) { dieSizeHint.hidden = true; return; }
    dieSizeHintText.textContent =
      `Defects reach up to ${minSize.minX}×${minSize.minY} mm from the die's origin corner — ` +
      `larger than the current Die Size (${state.dieSizeX}×${state.dieSizeY} mm).`;
    dieSizeHint.dataset.suggestX = minSize.minX;
    dieSizeHint.dataset.suggestY = minSize.minY;
    dieSizeHint.hidden = false;
  }

  applyDieSizeSuggestion.addEventListener('click', () => {
    dieSizeXInput.value = dieSizeHint.dataset.suggestX;
    dieSizeYInput.value = dieSizeHint.dataset.suggestY;
    readInputs();
    render();
  });

  // Like the wafer map's auto-center icon, this lets Die Size be recalculated
  // from the loaded data on demand, not just via the reactive too-small hint.
  autoCalibrateDieSizeBtn.addEventListener('click', () => {
    const minSize = computeMinDieSizeFromData();
    if (!minSize) return;
    dieSizeXInput.value = minSize.minX;
    dieSizeYInput.value = minSize.minY;
    readInputs();
    render();
  });

  /* ===================== Pareto chart ===================== */
  // Beyond this many distinct values, the tail is collapsed into a single
  // "Others" bucket -- a column like a raw coordinate can have hundreds of
  // near-unique values, and a bar per value would make the chart unreadable
  // (and its labels illegible) without actually adding insight.
  const PARETO_MAX_CATEGORIES = 15;
  const PARETO_VIEWBOX_W = 640;
  const PARETO_VIEWBOX_H = 380;
  const PARETO_MARGIN = { top: 20, right: 54, bottom: 100, left: 50 };
  // A validated 8-color categorical palette (css/style.css --series-1..8) is
  // the hard cap on distinct colored segments in a stacked bar -- past that,
  // a 9th color is never manufactured, it folds into a shared "Other"
  // segment (dataviz skill: "color follows the entity, never its rank").
  const PARETO_GROUP_MAX_SERIES = 8;

  // Ranks the "Group by" column's values by their OVERALL frequency across
  // every loaded record (not per-bar), and assigns the top
  // PARETO_GROUP_MAX_SERIES a fixed color-slot index. Computed once and
  // reused for every bar's segments so a given group value always gets the
  // same color everywhere on the chart -- color identity must not depend on
  // which bar happens to be showing it.
  function computeGroupColorRanks() {
    const ranks = new Map(); // groupLabel -> 0-based rank
    if (!state.paretoGroupColumn) return ranks;
    const totals = new Map();
    for (const rec of state.allRecords) {
      const raw = getColumnValue(rec, state.paretoGroupColumn);
      const label = (raw === null || raw === undefined || String(raw).trim() === '') ? '(blank)' : String(raw);
      totals.set(label, (totals.get(label) || 0) + 1);
    }
    [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, PARETO_GROUP_MAX_SERIES)
      .forEach(([label], i) => ranks.set(label, i));
    return ranks;
  }
  function seriesColorVar(rank) { return `var(--series-${rank + 1})`; }

  // Counts how often each value of the selected column occurs, sorted most-
  // to-least common, with a running cumulative percentage -- the two things
  // a Pareto chart needs. Follows the maps' selection (see getChartRecords)
  // so a cluster boxed on the die defect map can be broken down by class,
  // lot, tool, etc.; with nothing selected it covers every loaded record.
  // Group-by colors are still ranked over the whole dataset, so a group
  // value keeps the same color whether or not a selection is active.
  //
  // When a "Group by" column is set, each entry also gets a `segments` array
  // (label/count/color, ordered by the fixed global color rank, "Other"
  // last) so the bar can be drawn stacked instead of solid. The returned
  // `legend` lists every color actually used, in the same fixed order.
  function computeParetoData() {
    const hasGroup = !!state.paretoGroupColumn;
    const groupRanks = hasGroup ? computeGroupColorRanks() : null;
    const pick = state.paretoPick;
    const records = pick
      ? (pick.base ? state.records.filter((r) => pick.base.has(r.recId)) : state.records)
      : getChartRecords();
    const counts = new Map();
    const recIdsByLabel = new Map(); // label -> [recId], so a clicked bar can select its defects
    const groupBreakdown = new Map(); // mainLabel -> Map(groupLabel -> count)
    for (const rec of records) {
      const raw = getColumnValue(rec, state.paretoColumn);
      const label = (raw === null || raw === undefined || String(raw).trim() === '') ? '(blank)' : String(raw);
      counts.set(label, (counts.get(label) || 0) + 1);
      if (!recIdsByLabel.has(label)) recIdsByLabel.set(label, []);
      recIdsByLabel.get(label).push(rec.recId);
      if (hasGroup) {
        const graw = getColumnValue(rec, state.paretoGroupColumn);
        const glabel = (graw === null || graw === undefined || String(graw).trim() === '') ? '(blank)' : String(graw);
        if (!groupBreakdown.has(label)) groupBreakdown.set(label, new Map());
        const gm = groupBreakdown.get(label);
        gm.set(glabel, (gm.get(glabel) || 0) + 1);
      }
    }
    let entries = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (entries.length > PARETO_MAX_CATEGORIES) {
      const top = entries.slice(0, PARETO_MAX_CATEGORIES - 1);
      const rest = entries.slice(PARETO_MAX_CATEGORIES - 1);
      const othersCount = rest.reduce((sum, [, c]) => sum + c, 0);
      const othersLabel = `Others (${rest.length} values)`;
      top.push([othersLabel, othersCount]);
      recIdsByLabel.set(othersLabel, rest.flatMap(([l]) => recIdsByLabel.get(l)));
      if (hasGroup) {
        // The collapsed categories' own group breakdowns merge into one, so
        // the "Others" bar can still be split by group like any other bar.
        const merged = new Map();
        for (const [mainLabel] of rest) {
          const gm = groupBreakdown.get(mainLabel);
          if (!gm) continue;
          for (const [g, c] of gm) merged.set(g, (merged.get(g) || 0) + c);
        }
        groupBreakdown.set(othersLabel, merged);
      }
      entries = top;
    }
    const total = records.length;
    let running = 0;
    const legendUsed = new Map(); // label -> color, insertion order
    let othersUsedInLegend = false;
    const data = entries.map(([label, count]) => {
      running += count;
      const result = {
        label, count, pct: (count / total) * 100, cumPct: (running / total) * 100,
        recIds: recIdsByLabel.get(label) || [],
      };
      if (hasGroup) {
        const gm = groupBreakdown.get(label) || new Map();
        const named = [];
        let otherCount = 0;
        for (const [g, c] of gm) {
          if (groupRanks.has(g)) named.push([g, c, groupRanks.get(g)]);
          else otherCount += c;
        }
        named.sort((a, b) => a[2] - b[2]);
        const segments = named.map(([g, c, rank]) => ({ label: g, count: c, color: seriesColorVar(rank) }));
        if (otherCount > 0) { segments.push({ label: 'Other', count: otherCount, color: 'var(--text-muted)' }); othersUsedInLegend = true; }
        for (const seg of segments) if (!legendUsed.has(seg.label)) legendUsed.set(seg.label, seg.color);
        result.segments = segments;
      }
      return result;
    });
    // Legend order follows the fixed color rank (not first-appearance), plus
    // "Other" last if it was ever used -- matches the stacking order within
    // each bar so the legend reads as a key to what's on screen.
    let legend = [];
    if (hasGroup) {
      legend = [...groupRanks.entries()]
        .sort((a, b) => a[1] - b[1])
        .filter(([label]) => legendUsed.has(label))
        .map(([label, rank]) => ({ label, color: seriesColorVar(rank) }));
      if (othersUsedInLegend) legend.push({ label: 'Other', color: 'var(--text-muted)' });
    }
    return { data, legend };
  }

  // Pareto -> maps: clicking a bar (or its label / list row) selects every
  // defect in that category, so the wafer map outlines their dies and the
  // die defect map highlights the dots. Ctrl/Shift-click adds or removes
  // bars; plain-clicking the only picked bar again un-picks it. Picks are
  // made within whatever the Pareto was showing at the time (e.g. a cluster
  // boxed on the die map), and that scope is restored when un-picking.
  function pickParetoBar(entry, additive, data) {
    const prev = state.paretoPick;
    const base = prev ? prev.base : (chartsFollowSelection() ? new Set(state.selectedDefects) : null);
    let labels;
    if (additive) {
      labels = new Set(prev ? prev.labels : []);
      if (labels.has(entry.label)) labels.delete(entry.label);
      else labels.add(entry.label);
    } else {
      labels = prev && prev.labels.size === 1 && prev.labels.has(entry.label) ? new Set() : new Set([entry.label]);
    }
    if (!labels.size) { restoreParetoBase(base); return; }
    state.paretoPick = { base, labels };
    state.selectedDefects = new Set(data.filter((e) => labels.has(e.label)).flatMap((e) => e.recIds));
    refreshSelectionViews({ keepParetoPick: true });
  }
  function restoreParetoBase(base) {
    state.paretoPick = null;
    state.selectedDefects = base ? new Set(base) : new Set();
    refreshSelectionViews();
  }
  // Drops an active pick (e.g. the Pareto column changed, so the picked
  // labels no longer mean anything). Returns true if it re-rendered.
  function dropParetoPick() {
    if (!state.paretoPick) return false;
    restoreParetoBase(state.paretoPick.base);
    return true;
  }

  // "Showing N selected of M" note above a chart, with a Show all button
  // (clears the selection), so it's never ambiguous what a chart covers.
  function updateScopeNote(noteEl) {
    if (!chartsFollowSelection()) { noteEl.hidden = true; return; }
    const n = state.selectedDefects.size;
    noteEl.innerHTML = `Showing <strong>${n.toLocaleString()}</strong> selected defect${n === 1 ? '' : 's'} of ${state.records.length.toLocaleString()} `
      + '<button type="button" class="text-btn scope-show-all">Show all</button>';
    noteEl.querySelector('.scope-show-all').addEventListener('click', clearSelection);
    noteEl.hidden = false;
  }

  function renderPareto() {
    paretoSvg.innerHTML = '';
    if (state.paretoPick) {
      const { base, labels } = state.paretoPick;
      const n = state.selectedDefects.size;
      const names = [...labels].map((l) => `<strong>${escapeHtml(l)}</strong>`).join(', ');
      paretoScopeNote.innerHTML = `Highlighting ${names} — ${n.toLocaleString()} defect${n === 1 ? '' : 's'} on the maps`
        + (base ? ` (within ${base.size.toLocaleString()} selected)` : '')
        + ' <button type="button" class="text-btn pick-clear">Clear pick</button>'
        + '<button type="button" class="text-btn scope-show-all">Show all</button>';
      paretoScopeNote.querySelector('.pick-clear').addEventListener('click', dropParetoPick);
      paretoScopeNote.querySelector('.scope-show-all').addEventListener('click', () => restoreParetoBase(null));
      paretoScopeNote.hidden = false;
    } else {
      updateScopeNote(paretoScopeNote);
    }
    if (!state.records.length || !state.paretoColumn) {
      paretoEmptyState.hidden = false;
      paretoList.innerHTML = '';
      paretoLegend.hidden = true;
      paretoLegend.innerHTML = '';
      return;
    }
    paretoEmptyState.hidden = true;

    const { data, legend } = computeParetoData();
    const x0 = PARETO_MARGIN.left;
    const x1 = PARETO_VIEWBOX_W - PARETO_MARGIN.right;
    const y0 = PARETO_MARGIN.top;
    const y1 = PARETO_VIEWBOX_H - PARETO_MARGIN.bottom;
    const plotW = x1 - x0;
    const plotH = y1 - y0;
    const n = data.length;
    const bandW = plotW / n;
    const barW = Math.min(bandW * 0.55, 48);

    const rawMax = data.reduce((m, e) => Math.max(m, e.count), 0) || 1;
    const step = niceStep(rawMax / 5);
    const yMax = Math.ceil(rawMax / step) * step;

    // First bar whose cumulative % reaches the classic Pareto 80% cutoff --
    // marks the "vital few" categories that account for most of the count.
    const cutoffIndex = data.findIndex((e) => e.cumPct >= 80);

    const frag = document.createDocumentFragment();

    // Left axis: absolute count, gridlines + ticks at a "nice" interval.
    for (let v = 0; v <= yMax + 1e-9; v += step) {
      const y = y1 - (v / yMax) * plotH;
      frag.appendChild(svgEl('line', { class: 'grid-line', x1: x0, y1: y, x2: x1, y2: y }));
      frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0 - 5, y1: y, x2: x0, y2: y }));
      const label = svgEl('text', { class: 'axis-label tick-label', x: x0 - 8, y: y + 3, 'text-anchor': 'end' });
      label.textContent = String(Math.round(v));
      frag.appendChild(label);
    }

    // Right axis: cumulative percentage, fixed 0-100% in steps of 20. The 80%
    // tick is skipped here and drawn separately below, in the cutoff-line's
    // own warning color, so the two don't render as an overlapping duplicate
    // "80%" label at the same y position.
    for (let p = 0; p <= 100; p += 20) {
      if (p === 80) continue;
      const y = y1 - (p / 100) * plotH;
      frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x1, y1: y, x2: x1 + 5, y2: y }));
      const label = svgEl('text', { class: 'axis-label tick-label', x: x1 + 8, y: y + 3, 'text-anchor': 'start' });
      label.textContent = `${p}%`;
      frag.appendChild(label);
    }

    // 80% reference line, so the "vital few" cutoff is visible at a glance,
    // not just implied by the bar coloring.
    const y80 = y1 - (80 / 100) * plotH;
    frag.appendChild(svgEl('line', { class: 'axis-line pareto-cutoff-line', x1: x0, y1: y80, x2: x1, y2: y80 }));
    frag.appendChild(svgEl('line', { class: 'tick-mark pareto-cutoff-line', x1: x1, y1: y80, x2: x1 + 5, y2: y80 }));
    const cutoffLabel = svgEl('text', {
      class: 'axis-label tick-label pareto-cutoff-label', x: x1 + 8, y: y80 + 3, 'text-anchor': 'start',
    });
    cutoffLabel.textContent = '80%';
    frag.appendChild(cutoffLabel);

    frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0, y1: y0, x2: x0, y2: y1 }));
    frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0, y1: y1, x2: x1, y2: y1 }));

    const linePoints = [];

    // 2px-ish gap between stacked segments (and it doubles as breathing room
    // above/below a solid bar) -- separates touching marks with surface-
    // color air instead of a border, per the dataviz skill's stacked-bar
    // mark spec.
    const SEGMENT_GAP = 1.5;

    const picked = state.paretoPick ? state.paretoPick.labels : null;
    const onPick = (entry) => (e) => { hideTooltip(); pickParetoBar(entry, e.ctrlKey || e.metaKey || e.shiftKey, data); };

    data.forEach((entry, i) => {
      const cx = x0 + bandW * (i + 0.5);
      const isPicked = !!picked && picked.has(entry.label);
      // "Vital few" bars (up through the 80% cumulative cutoff) are drawn at
      // full opacity; the "trivial many" tail is dimmed, same visual
      // language as the die defect map's selected-vs-dimmed dots. This
      // opacity layer applies whether or not the bar is also split into
      // group-colored segments -- it says "how much this bar matters
      // overall," which is orthogonal to what a grouped bar's colors say
      // ("what this bar is made of").
      const vital = i <= cutoffIndex;
      // While bars are picked, the unpicked ones fade back so the pick reads.
      const opacity = picked ? (isPicked ? 1 : 0.2) : (vital ? 0.9 : 0.45);
      const wholeBarTip = `${entry.label}\nCount: ${entry.count} (${entry.pct.toFixed(1)}%)\nCumulative: ${entry.cumPct.toFixed(1)}%`;

      if (entry.segments) {
        let cumCount = 0;
        for (const seg of entry.segments) {
          const segTopCount = cumCount + seg.count;
          const segTopY = y1 - (segTopCount / yMax) * plotH;
          const segBottomY = y1 - (cumCount / yMax) * plotH;
          const rawH = segBottomY - segTopY;
          const insetH = Math.max(rawH - SEGMENT_GAP, 0.5);
          const segY = segTopY + (rawH - insetH) / 2;
          const rect = svgEl('rect', {
            class: 'pareto-bar', x: cx - barW / 2, y: segY, width: barW, height: insetH,
            fill: seg.color, opacity,
          });
          const segPct = entry.count > 0 ? (seg.count / entry.count) * 100 : 0;
          const segTip = `${entry.label} — ${seg.label}\nCount: ${seg.count} (${segPct.toFixed(1)}% of this bar)\nBar total: ${entry.count}`;
          rect.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, segTip));
          rect.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, segTip));
          rect.addEventListener('mouseleave', hideTooltip);
          rect.addEventListener('click', onPick(entry));
          frag.appendChild(rect);
          cumCount = segTopCount;
        }
      } else {
        const barH = (entry.count / yMax) * plotH;
        const by = y1 - barH;
        const bar = svgEl('rect', {
          class: 'pareto-bar', x: cx - barW / 2, y: by, width: barW, height: Math.max(barH, 0.5),
          fill: vital ? 'var(--accent-2)' : 'var(--text-muted)', opacity,
        });
        bar.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, wholeBarTip));
        bar.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, wholeBarTip));
        bar.addEventListener('mouseleave', hideTooltip);
        bar.addEventListener('click', onPick(entry));
        frag.appendChild(bar);
      }

      const labelText = entry.label.length > 16 ? `${entry.label.slice(0, 14)}…` : entry.label;
      const xLabel = svgEl('text', {
        class: 'axis-label tick-label', x: cx, y: y1 + 14, 'text-anchor': 'end',
        transform: `rotate(-40 ${cx} ${y1 + 14})`,
      });
      xLabel.textContent = labelText;
      xLabel.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, wholeBarTip));
      xLabel.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, wholeBarTip));
      xLabel.addEventListener('mouseleave', hideTooltip);
      xLabel.addEventListener('click', onPick(entry));
      xLabel.style.cursor = 'pointer';
      frag.appendChild(xLabel);
      if (isPicked) {
        // Outline around the whole picked bar (works for stacked bars too).
        const barTop = y1 - (entry.count / yMax) * plotH;
        frag.appendChild(svgEl('rect', {
          class: 'pareto-pick-outline', x: cx - barW / 2 - 3, y: barTop - 3,
          width: barW + 6, height: Math.max(y1 - barTop, 0.5) + 6, rx: 3,
        }));
      }

      linePoints.push([cx, y1 - (entry.cumPct / 100) * plotH, wholeBarTip]);
    });

    // Cumulative-% line, drawn over the bars.
    const polyline = svgEl('polyline', {
      class: 'pareto-line', points: linePoints.map(([px, py]) => `${px},${py}`).join(' '),
    });
    polyline.style.stroke = 'var(--accent)';
    frag.appendChild(polyline);

    linePoints.forEach(([px, py, tip]) => {
      const dot = svgEl('circle', { class: 'pareto-point', cx: px, cy: py, r: 3, fill: 'var(--accent)' });
      dot.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, tip));
      dot.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, tip));
      dot.addEventListener('mouseleave', hideTooltip);
      frag.appendChild(dot);
    });

    paretoSvg.appendChild(frag);

    // Legend: the dependable identity channel for >=2 series, per the
    // dataviz skill -- readers shouldn't have to color-match segments to
    // values unaided. A single (or zero) series needs no legend box.
    paretoLegend.innerHTML = '';
    if (legend.length >= 2) {
      for (const item of legend) {
        const el = document.createElement('span');
        el.className = 'pareto-legend-item';
        el.innerHTML = `<span class="pareto-legend-swatch" style="background:${item.color}"></span>${escapeHtml(item.label)}`;
        paretoLegend.appendChild(el);
      }
      paretoLegend.hidden = false;
    } else {
      paretoLegend.hidden = true;
    }

    paretoList.innerHTML = '';
    data.forEach((entry, i) => {
      const row = document.createElement('div');
      row.className = 'pareto-row' + (i <= cutoffIndex ? ' vital' : '')
        + (picked ? (picked.has(entry.label) ? ' picked' : ' unpicked') : '');
      row.title = 'Click to highlight these defects on the maps (Ctrl/Shift-click to add)';
      row.addEventListener('click', onPick(entry));
      let html = `
        <div class="pareto-row-head"><span>#${i + 1} ${escapeHtml(entry.label)}</span><span>${entry.count}</span></div>
        <div class="pareto-row-sub"><span>${entry.pct.toFixed(1)}% of total</span><span>Cum ${entry.cumPct.toFixed(1)}%</span></div>
      `;
      if (entry.segments && entry.segments.length) {
        html += '<div class="pareto-row-groups">' + entry.segments.map((seg) =>
          `<span class="pareto-row-group"><span class="pareto-legend-swatch" style="background:${seg.color}"></span>${escapeHtml(seg.label)}: ${seg.count}</span>`
        ).join('') + '</div>';
      }
      row.innerHTML = html;
      paretoList.appendChild(row);
    });
  }

  /* ===================== Zonal analysis ===================== */
  // Splits the wafer into radial rings and/or angular sectors and compares
  // each zone's defect burden, normalized by how many dies the zone holds
  // (an outer ring has far more dies than the center, so raw counts alone
  // would always blame it). Rings are equal-AREA (boundaries at
  // R*sqrt(k/n)) so every ring holds a similar number of dies and the rates
  // are comparably stable. Sectors are named in the wafer map's *displayed*
  // frame (after the notch rotation), so "Lower-left" means lower-left as
  // the user sees it on the wafer map.
  const ZONAL_VIEWBOX = 420;
  const ZONAL_RADIUS_PX = 180;
  const RING_NAMES = {
    3: ['Center', 'Middle', 'Edge'],
    4: ['Center', 'Inner', 'Outer', 'Edge'],
    5: ['Center', 'Inner', 'Middle', 'Outer', 'Edge'],
  };
  // Math-convention angles (0° = right, counter-clockwise, y up).
  const SECTOR_DEFS = {
    4: { names: ['Upper-right', 'Upper-left', 'Lower-left', 'Lower-right'], start: 0 },
    8: { names: ['Right', 'Upper-right', 'Top', 'Upper-left', 'Left', 'Lower-left', 'Bottom', 'Lower-right'], start: -22.5 },
  };
  const ZONE_RANK_LABELS = {
    rate: 'CQC die rate', density: 'defects / 100 dies', cqcs: 'CQCs', defects: 'defects',
  };

  // Wafer-frame position (mm, y up) -> display angle in degrees, applying the
  // same rotation the wafer map's <g> uses for the notch direction.
  function displayAngleDeg(cx, cy) {
    const rot = (NOTCH_ANGLE_DEG[state.notch] || 0) * Math.PI / 180;
    const x0 = cx;
    const y0 = -cy; // SVG y grows downward
    const sx = x0 * Math.cos(rot) - y0 * Math.sin(rot);
    const sy = x0 * Math.sin(rot) + y0 * Math.cos(rot);
    return (Math.atan2(-sy, sx) * 180 / Math.PI + 360) % 360;
  }

  function buildZones(radiusMm) {
    const scheme = state.zoneScheme;
    const nRings = scheme === 'sector' ? 1 : state.zoneRings;
    const nSectors = scheme === 'ring' ? 1 : state.zoneSectors;
    const ringNames = RING_NAMES[nRings] || [];
    const sectorDef = SECTOR_DEFS[nSectors];
    const zones = [];
    for (let ri = 0; ri < nRings; ri++) {
      for (let si = 0; si < nSectors; si++) {
        const r0 = radiusMm * Math.sqrt(ri / nRings);
        const r1 = radiusMm * Math.sqrt((ri + 1) / nRings);
        const span = 360 / nSectors;
        const a0 = nSectors === 1 ? 0 : sectorDef.start + si * span;
        const parts = [];
        if (nRings > 1) parts.push(ringNames[ri]);
        if (nSectors > 1) parts.push(sectorDef.names[si]);
        zones.push({
          id: `${scheme}:${nRings}:${nSectors}:${ri}:${si}`, name: parts.join(' · '),
          ri, si, r0, r1, a0, a1: a0 + (nSectors === 1 ? 360 : span),
          dies: 0, defDies: 0, defects: 0, cqcSet: new Set(), recIds: [], dieCenters: [], valueCounts: new Map(),
        });
      }
    }
    const zoneFor = (cx, cy) => {
      const r = Math.hypot(cx, cy);
      const ri = Math.min(nRings - 1, Math.floor(nRings * (r / radiusMm) ** 2));
      let si = 0;
      if (nSectors > 1) {
        const a = (displayAngleDeg(cx, cy) - sectorDef.start + 360) % 360;
        si = Math.min(nSectors - 1, Math.floor(a / (360 / nSectors)));
      }
      return zones[ri * nSectors + si];
    };
    return { zones, zoneFor };
  }

  // Two-sample z-score: the zone vs. the rest of the wafer. For the die-rate
  // metric it's a two-proportion z-test (k dies with a CQC out of n dies);
  // for the count metrics it treats counts as Poisson per die.
  function zoneZScore(k1, n1, k2, n2, binomial) {
    if (n1 <= 0 || n2 <= 0) return 0;
    const pooled = (k1 + k2) / (n1 + n2);
    const variance = binomial
      ? pooled * (1 - pooled) * (1 / n1 + 1 / n2)
      : pooled * (1 / n1 + 1 / n2);
    if (variance <= 0) return 0;
    return (k1 / n1 - k2 / n2) / Math.sqrt(variance);
  }

  // Records the zonal analysis summarizes: while a zone is picked, whatever
  // it was summarizing at the time of the pick (so it doesn't collapse to
  // the picked zone alone); otherwise the same scope as the Pareto/Trend.
  function getZonalRecords() {
    if (state.zonePick) {
      const { base } = state.zonePick;
      return base ? state.records.filter((r) => base.has(r.recId)) : state.records;
    }
    return getChartRecords();
  }

  function computeZonalData() {
    const grid = computeDieGrid();
    const { zones, zoneFor } = buildZones(grid.radiusMm);
    // Denominator = dies that could actually ship (usable, i.e. clear of the
    // edge exclusion), plus any excluded die that has defects in the file
    // anyway. Counting partial edge dies that can never become a CQC would
    // dilute the Edge zone and make it look healthier than it is.
    const dieZone = new Map();
    for (const die of grid.dies) {
      const key = dieKey(die.i, die.j);
      if (!die.usable && !state.defectsByDie.has(key)) continue;
      const zone = zoneFor(die.cx, die.cy);
      zone.dies++;
      dieZone.set(key, { zone, die });
    }
    const records = getZonalRecords();
    const valueCol = state.paretoColumn;
    const defDieSeen = new Set();
    let offGrid = 0;
    for (const rec of records) {
      const key = dieKey(rec.dieX, rec.dieY);
      const hit = dieZone.get(key);
      if (!hit) { offGrid++; continue; }
      const { zone, die } = hit;
      zone.defects++;
      zone.recIds.push(rec.recId);
      if (!defDieSeen.has(key)) { defDieSeen.add(key); zone.defDies++; zone.dieCenters.push([die.cx, die.cy]); }
      const cqc = rec.ecid !== null && rec.ecid !== undefined && String(rec.ecid).trim() !== '' ? String(rec.ecid) : `die:${key}`;
      zone.cqcSet.add(cqc);
      if (valueCol) {
        const v = getColumnValue(rec, valueCol);
        const label = v === null || v === undefined || String(v).trim() === '' ? '(blank)' : String(v);
        zone.valueCounts.set(label, (zone.valueCounts.get(label) || 0) + 1);
      }
    }

    const totals = zones.reduce((t, z) => ({
      dies: t.dies + z.dies, defDies: t.defDies + z.defDies,
      defects: t.defects + z.defects, cqcs: t.cqcs + z.cqcSet.size,
    }), { dies: 0, defDies: 0, defects: 0, cqcs: 0 });

    const rankBy = state.zoneRankBy;
    // The "k" each metric is built from (rate: dies with a CQC; density and
    // defects: defect rows; cqcs: distinct CQC numbers) -- the ×avg and z
    // columns always compare per-die rates of that k, never raw counts.
    const kOf = (z) => (rankBy === 'rate' ? z.defDies : rankBy === 'cqcs' ? z.cqcSet.size : z.defects);
    const kTotal = rankBy === 'rate' ? totals.defDies : rankBy === 'cqcs' ? totals.cqcs : totals.defects;
    const avgRate = totals.dies ? kTotal / totals.dies : 0;
    for (const z of zones) {
      z.cqcs = z.cqcSet.size;
      z.ratePct = z.dies ? (z.defDies / z.dies) * 100 : 0;
      z.per100 = z.dies ? (z.defects / z.dies) * 100 : 0;
      const k = kOf(z);
      z.value = rankBy === 'rate' ? z.ratePct : rankBy === 'density' ? z.per100 : k;
      z.ratio = z.dies && avgRate ? (k / z.dies) / avgRate : 0;
      z.z = zoneZScore(k, z.dies, kTotal - k, totals.dies - z.dies, rankBy === 'rate');
      let top = null;
      for (const [label, count] of z.valueCounts) if (!top || count > top.count) top = { label, count };
      z.top = top;
    }
    const ranked = zones.filter((z) => z.dies > 0)
      .sort((a, b) => b.value - a.value || b.defects - a.defects);
    return { grid, zones, ranked, totals, avgRate, offGrid, recordCount: records.length, valueCol };
  }

  function formatZoneValue(z, rankBy) {
    if (rankBy === 'rate') return `${z.ratePct.toFixed(1)}%`;
    if (rankBy === 'density') return z.per100.toFixed(1);
    return String(z.value);
  }

  function zoneHeatTag(z) {
    if (z.ratio >= 1.5 && z.z >= 2) return '<span class="zone-tag hot">HOT</span>';
    if (z.ratio >= 1.2 && z.z >= 1.5) return '<span class="zone-tag warm">elevated</span>';
    if (z.ratio <= 0.67 && z.z <= -2) return '<span class="zone-tag cool">low</span>';
    return '';
  }

  // Annular sector path (ring segment) in the zonal SVG's display frame.
  function zonePathD(r0, r1, a0, a1) {
    const c = ZONAL_VIEWBOX / 2;
    const pt = (r, aDeg) => {
      const a = aDeg * Math.PI / 180;
      return `${(c + r * Math.cos(a)).toFixed(2)} ${(c - r * Math.sin(a)).toFixed(2)}`;
    };
    if (a1 - a0 >= 360) {
      const circle = (r) => `M ${c + r} ${c} A ${r} ${r} 0 1 0 ${c - r} ${c} A ${r} ${r} 0 1 0 ${c + r} ${c} Z`;
      return circle(r1) + (r0 > 0 ? ' ' + circle(r0) : '');
    }
    const large = a1 - a0 > 180 ? 1 : 0;
    // Increasing math angle runs counter-clockwise on screen -> sweep-flag 0.
    let d = `M ${pt(r1, a0)} A ${r1} ${r1} 0 ${large} 0 ${pt(r1, a1)}`;
    if (r0 > 0) d += ` L ${pt(r0, a1)} A ${r0} ${r0} 0 ${large} 1 ${pt(r0, a0)} Z`;
    else d += ` L ${c} ${c} Z`;
    return d;
  }

  // Click a zone: select its defects (within whatever the zonal analysis was
  // summarizing), so the maps, Pareto and Trend all narrow to that zone.
  // Clicking the picked zone again restores the previous selection.
  function pickZone(zone) {
    if (!zone.recIds.length) return;
    const prev = state.zonePick;
    const base = prev ? prev.base : (chartsFollowSelection() ? new Set(state.selectedDefects) : null);
    if (prev && prev.zoneId === zone.id) { restoreZoneBase(base); return; }
    state.zonePick = { base, zoneId: zone.id, name: zone.name };
    state.selectedDefects = new Set(zone.recIds);
    refreshSelectionViews({ keepZonePick: true });
  }
  function restoreZoneBase(base) {
    state.zonePick = null;
    state.selectedDefects = base ? new Set(base) : new Set();
    refreshSelectionViews();
  }
  function dropZonePick() {
    if (!state.zonePick) return false;
    restoreZoneBase(state.zonePick.base);
    return true;
  }

  function renderZonal() {
    zonalSvg.innerHTML = '';
    zonalList.innerHTML = '';
    zoneRingsField.hidden = state.zoneScheme === 'sector';
    zoneSectorsField.hidden = state.zoneScheme === 'ring';

    if (state.zonePick) {
      const n = state.selectedDefects.size;
      zonalScopeNote.innerHTML = `Highlighting zone <strong>${escapeHtml(state.zonePick.name)}</strong> — ${n.toLocaleString()} defect${n === 1 ? '' : 's'} on the maps `
        + '<button type="button" class="text-btn zone-pick-clear">Clear pick</button>';
      zonalScopeNote.querySelector('.zone-pick-clear').addEventListener('click', dropZonePick);
      zonalScopeNote.hidden = false;
    } else {
      updateScopeNote(zonalScopeNote);
    }

    if (!state.records.length) {
      zonalEmptyState.hidden = false;
      zonalSummary.hidden = true;
      zonalKey.hidden = true;
      return;
    }
    zonalEmptyState.hidden = true;

    const data = computeZonalData();
    const { ranked, totals, avgRate, grid } = data;
    const rankBy = state.zoneRankBy;
    const pickedId = state.zonePick ? state.zonePick.zoneId : null;
    const worst = ranked.length && ranked[0].value > 0 ? ranked[0] : null;
    const maxValue = ranked.length ? Math.max(...ranked.map((z) => z.value)) : 0;
    const mmToPx = ZONAL_RADIUS_PX / grid.radiusMm;
    const c = ZONAL_VIEWBOX / 2;

    // Zones, shaded by how far above the wafer average they are (×avg), not
    // by value ÷ max -- otherwise near-uniform zones would all look equally
    // dark. ~1× avg is mid-tone; 2.5×+ is fully saturated.
    for (const z of data.zones) {
      if (!z.dies) continue;
      const share = Math.min(1, Math.max(0, (z.ratio - 0.5) / 2));
      const path = svgEl('path', {
        class: 'zone-path' + (z === worst ? ' worst' : '') + (z.id === pickedId ? ' picked' : '') + (z.recIds.length ? '' : ' empty'),
        d: zonePathD(z.r0 * mmToPx, z.r1 * mmToPx, z.a0, z.a1),
        'fill-rule': 'evenodd',
        fill: 'var(--sev-high)',
        'fill-opacity': (0.08 + 0.8 * share).toFixed(3),
      });
      const tip = [
        z.name || 'Whole wafer',
        `Dies: ${z.dies} · with CQC: ${z.defDies} (${z.ratePct.toFixed(1)}%)`,
        `CQCs: ${z.cqcs} · Defects: ${z.defects} (${z.per100.toFixed(1)} / 100 dies)`,
        `${z.ratio.toFixed(2)}× wafer avg · z = ${z.z.toFixed(1)}`,
        z.top ? `Top ${data.valueCol}: ${z.top.label} (${z.top.count})` : null,
      ].filter(Boolean).join('\n');
      path.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, tip));
      path.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, tip));
      path.addEventListener('mouseleave', hideTooltip);
      path.addEventListener('click', () => pickZone(z));
      zonalSvg.appendChild(path);
    }
    // Re-draw the worst/picked outlines on top so neighbours don't cover them.
    for (const z of data.zones) {
      if (z !== worst && z.id !== pickedId) continue;
      zonalSvg.appendChild(svgEl('path', {
        class: 'zone-path ' + (z.id === pickedId ? 'picked' : 'worst'),
        d: zonePathD(z.r0 * mmToPx, z.r1 * mmToPx, z.a0, z.a1),
        'fill-rule': 'evenodd', fill: 'none', 'pointer-events': 'none',
      }));
    }

    // Dies that have at least one CQC, as dots -- shows whether a zone's
    // rate comes from a tight cluster or is spread across the zone.
    for (const z of data.zones) {
      for (const [cx, cy] of z.dieCenters) {
        const a = displayAngleDeg(cx, cy) * Math.PI / 180;
        const r = Math.hypot(cx, cy) * mmToPx;
        zonalSvg.appendChild(svgEl('circle', {
          class: 'zone-die-dot', cx: (c + r * Math.cos(a)).toFixed(2), cy: (c - r * Math.sin(a)).toFixed(2), r: 1.8,
        }));
      }
    }

    zonalSvg.appendChild(svgEl('circle', { class: 'zone-outline', cx: c, cy: c, r: ZONAL_RADIUS_PX }));
    // Notch, placed where the wafer map shows it.
    const na = displayAngleDeg(0, -1) * Math.PI / 180;
    const nx = c + ZONAL_RADIUS_PX * Math.cos(na);
    const ny = c - ZONAL_RADIUS_PX * Math.sin(na);
    const ix = c + (ZONAL_RADIUS_PX - 10) * Math.cos(na);
    const iy = c - (ZONAL_RADIUS_PX - 10) * Math.sin(na);
    const px = -Math.sin(na) * 8;
    const py = -Math.cos(na) * 8;
    zonalSvg.appendChild(svgEl('path', {
      class: 'zone-notch', d: `M ${nx + px} ${ny + py} L ${ix} ${iy} L ${nx - px} ${ny - py} Z`,
    }));

    // Value labels at each zone's middle. Full rings: all on the side
    // opposite the notch. Ring segments run along the arc (kept upright),
    // since the outer equal-area rings are too thin radially for
    // horizontal text.
    const awayFromNotch = (displayAngleDeg(0, -1) + 180) % 360;
    for (const z of data.zones) {
      if (!z.dies) continue;
      const full = z.a1 - z.a0 >= 360;
      const rMid = full && z.r0 === 0 ? 0 : (z.r0 + z.r1) / 2 * mmToPx;
      const aMidDeg = full ? awayFromNotch : (z.a0 + z.a1) / 2;
      const aMid = aMidDeg * Math.PI / 180;
      const x = c + rMid * Math.cos(aMid);
      const y = c - rMid * Math.sin(aMid);
      let rot = 0;
      if (!full && z.r0 > 0) {
        rot = (((90 - aMidDeg) % 180) + 180) % 180;
        if (rot > 90) rot -= 180;
      }
      const label = svgEl('text', {
        class: 'zone-label', x: x.toFixed(2), y: y.toFixed(2),
        'text-anchor': 'middle', 'dominant-baseline': 'central',
        transform: rot ? `rotate(${rot.toFixed(1)} ${x.toFixed(2)} ${y.toFixed(2)})` : '',
      });
      label.textContent = formatZoneValue(z, rankBy);
      zonalSvg.appendChild(label);
    }

    zonalKey.textContent = `Shading = ${ZONE_RANK_LABELS[rankBy]} vs. wafer average (darker = worse; ~1× = mid-tone) · red outline = most severe zone · dots = dies with a CQC`
      + (data.offGrid ? ` · ${data.offGrid} defect${data.offGrid === 1 ? '' : 's'} on dies outside this wafer's grid not counted` : '');
    zonalKey.hidden = false;

    // Summary: which zone is the worst, by how much, and what's in it.
    if (worst) {
      const avgText = rankBy === 'rate'
        ? `${(avgRate * 100).toFixed(1)}%`
        : rankBy === 'density' ? `${(avgRate * 100).toFixed(1)} / 100 dies` : `${(avgRate * 100).toFixed(1)} per 100 dies`;
      const sig = worst.z >= 2 ? 'statistically significant' : worst.z >= 1.5 ? 'borderline' : 'not significant — could be chance';
      const topText = worst.top
        ? ` Top <strong>${escapeHtml(data.valueCol)}</strong> there: <strong>${escapeHtml(worst.top.label)}</strong> (${worst.top.count} of ${worst.defects}, ${(worst.top.count / worst.defects * 100).toFixed(0)}%).`
        : '';
      zonalSummary.innerHTML = `Most severe zone: <strong>${escapeHtml(worst.name || 'Whole wafer')}</strong> — `
        + `${formatZoneValue(worst, rankBy)} ${rankBy === 'rate' ? 'of its dies have a CQC' : ZONE_RANK_LABELS[rankBy]}, `
        + `<strong>${worst.ratio.toFixed(2)}×</strong> the wafer average (${avgText}); z = ${worst.z.toFixed(1)} (${sig}).${topText}`
        + `<span class="muted small">${totals.defects.toLocaleString()} defects · ${totals.cqcs.toLocaleString()} CQCs on ${totals.defDies.toLocaleString()} of ${totals.dies.toLocaleString()} dies, across ${ranked.length} zones.</span>`;
      zonalSummary.hidden = false;
    } else {
      zonalSummary.hidden = true;
    }

    // Ranked list.
    ranked.forEach((z, i) => {
      const row = document.createElement('div');
      row.className = 'pareto-row' + (z === worst ? ' worst' : '')
        + (pickedId ? (z.id === pickedId ? ' picked' : ' unpicked') : '');
      row.title = z.recIds.length ? 'Click to highlight this zone\'s defects on the maps and charts' : 'No defects in this zone';
      row.addEventListener('click', () => pickZone(z));
      const share = maxValue > 0 ? z.value / maxValue : 0;
      row.innerHTML = `
        <div class="pareto-row-head"><span>#${i + 1} ${escapeHtml(z.name || 'Whole wafer')}${zoneHeatTag(z)}</span><span>${formatZoneValue(z, rankBy)}</span></div>
        <div class="pareto-row-sub"><span>${z.defDies}/${z.dies} dies · ${z.cqcs} CQC · ${z.defects} defects</span><span>${z.ratio.toFixed(2)}× avg · z ${z.z.toFixed(1)}</span></div>
        ${z.top ? `<div class="pareto-row-sub"><span>Top ${escapeHtml(data.valueCol)}: ${escapeHtml(z.top.label)}</span><span>${z.top.count}/${z.defects}</span></div>` : ''}
        <div class="zone-bar" style="width:${(share * 100).toFixed(1)}%;opacity:${(0.25 + 0.75 * share).toFixed(2)}"></div>
      `;
      zonalList.appendChild(row);
    });
  }

  for (const [sel, key, parse] of [
    [zoneSchemeSel, 'zoneScheme', String], [zoneRingsSel, 'zoneRings', Number],
    [zoneSectorsSel, 'zoneSectors', Number], [zoneRankBySel, 'zoneRankBy', String],
  ]) {
    sel.addEventListener('change', () => {
      state[key] = parse(sel.value);
      // Zone ids change with the layout, so a picked zone (or zone-grouped
      // histogram pick) no longer matches.
      if (key !== 'zoneRankBy') {
        if (dropZonePick()) return;
        if (state.histGroupColumn === HIST_ZONE_GROUP && dropHistPick()) return;
      }
      renderZonal();
      if (key !== 'zoneRankBy' && state.histGroupColumn === HIST_ZONE_GROUP) renderHistogram();
    });
  }

  /* ===================== Histogram (count per column & group) ===================== */
  const HIST_MAX_CATEGORIES = 15;
  const HIST_GROUP_MAX_SERIES = 8;
  const HIST_VIEWBOX_W = 640;
  const HIST_VIEWBOX_H = 380;
  const HIST_MARGIN = { top: 24, right: 20, bottom: 100, left: 50 };

  function compareHistLabels(a, b) {
    if (a === b) return 0;
    if (a === '(blank)') return 1;
    if (b === '(blank)') return -1;
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb) && a.trim() !== '' && b.trim() !== '') {
      if (na !== nb) return na - nb;
    }
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  }

  // Maps every wafer die to its current Zonal Analysis zone name, reusing the
  // exact same geometry as Zonal Analysis so '(Wafer zone)' grouping matches it.
  function buildDieZoneNameMap() {
    const grid = computeDieGrid();
    const { zones, zoneFor } = buildZones(grid.radiusMm);
    const dieZoneName = new Map();
    for (const die of grid.dies) {
      dieZoneName.set(dieKey(die.i, die.j), zoneFor(die.cx, die.cy).name || 'Whole wafer');
    }
    return { zones, dieZoneName };
  }

  function getHistGroupValue(rec, dieZoneName) {
    if (state.histGroupColumn === HIST_ZONE_GROUP) {
      return dieZoneName.get(dieKey(rec.dieX, rec.dieY)) || '(off-wafer)';
    }
    const raw = getColumnValue(rec, state.histGroupColumn);
    return (raw === null || raw === undefined || String(raw).trim() === '') ? '(blank)' : String(raw);
  }

  // Fixed color-slot ranking across all loaded records (or in natural zone
  // order when grouping by <=8 wafer zones), so group colors never jump around
  // when a selection changes.
  function computeHistGroupRanks(dieZoneInfo) {
    const ranks = new Map();
    if (!state.histGroupColumn) return ranks;
    if (state.histGroupColumn === HIST_ZONE_GROUP && dieZoneInfo && dieZoneInfo.zones.length <= HIST_GROUP_MAX_SERIES) {
      dieZoneInfo.zones.forEach((z, i) => ranks.set(z.name || 'Whole wafer', i));
      return ranks;
    }
    const totals = new Map();
    const dieZoneName = dieZoneInfo ? dieZoneInfo.dieZoneName : null;
    for (const rec of state.allRecords) {
      const label = getHistGroupValue(rec, dieZoneName);
      totals.set(label, (totals.get(label) || 0) + 1);
    }
    [...totals.entries()]
      .sort((a, b) => b[1] - a[1] || compareHistLabels(a[0], b[0]))
      .slice(0, HIST_GROUP_MAX_SERIES)
      .forEach(([label], i) => ranks.set(label, i));
    return ranks;
  }

  function computeHistData() {
    const hasGroup = !!state.histGroupColumn;
    const dieZoneInfo = state.histGroupColumn === HIST_ZONE_GROUP ? buildDieZoneNameMap() : null;
    const dieZoneName = dieZoneInfo ? dieZoneInfo.dieZoneName : null;
    const groupRanks = hasGroup ? computeHistGroupRanks(dieZoneInfo) : null;
    const pick = state.histPick;
    const records = pick
      ? (pick.base ? state.records.filter((r) => pick.base.has(r.recId)) : state.records)
      : getChartRecords();

    const counts = new Map();
    const recIdsByLabel = new Map();
    const groupRecsByLabel = new Map(); // catLabel -> Map(groupSeriesLabel -> recId[])
    const legendRecIds = new Map();     // groupSeriesLabel -> recId[]
    let otherUsed = false;

    for (const rec of records) {
      const raw = getColumnValue(rec, state.histColumn);
      const label = (raw === null || raw === undefined || String(raw).trim() === '') ? '(blank)' : String(raw);
      counts.set(label, (counts.get(label) || 0) + 1);
      if (!recIdsByLabel.has(label)) recIdsByLabel.set(label, []);
      recIdsByLabel.get(label).push(rec.recId);
      if (hasGroup) {
        const rawGroup = getHistGroupValue(rec, dieZoneName);
        const seriesLabel = groupRanks.has(rawGroup) ? rawGroup : 'Other';
        if (seriesLabel === 'Other') otherUsed = true;
        if (!groupRecsByLabel.has(label)) groupRecsByLabel.set(label, new Map());
        const gm = groupRecsByLabel.get(label);
        if (!gm.has(seriesLabel)) gm.set(seriesLabel, []);
        gm.get(seriesLabel).push(rec.recId);
        if (!legendRecIds.has(seriesLabel)) legendRecIds.set(seriesLabel, []);
        legendRecIds.get(seriesLabel).push(rec.recId);
      }
    }

    // Cap distinct X-axis values to keep bars readable; keep the top values by
    // count and fold the tail into "Others", then apply the user's sort order.
    let entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || compareHistLabels(a[0], b[0]));
    let othersEntry = null;
    if (entries.length > HIST_MAX_CATEGORIES) {
      const top = entries.slice(0, HIST_MAX_CATEGORIES - 1);
      const rest = entries.slice(HIST_MAX_CATEGORIES - 1);
      const othersCount = rest.reduce((sum, [, c]) => sum + c, 0);
      const othersLabel = `Others (${rest.length} values)`;
      recIdsByLabel.set(othersLabel, rest.flatMap(([l]) => recIdsByLabel.get(l)));
      if (hasGroup) {
        const merged = new Map();
        for (const [cat] of rest) {
          const gm = groupRecsByLabel.get(cat);
          if (!gm) continue;
          for (const [g, ids] of gm) {
            if (!merged.has(g)) merged.set(g, []);
            merged.get(g).push(...ids);
          }
        }
        groupRecsByLabel.set(othersLabel, merged);
      }
      entries = top;
      othersEntry = [othersLabel, othersCount];
    }

    if (state.histSort === 'value') {
      entries.sort((a, b) => compareHistLabels(a[0], b[0]));
    } else {
      entries.sort((a, b) => b[1] - a[1] || compareHistLabels(a[0], b[0]));
    }
    if (othersEntry) entries.push(othersEntry);

    let legend = [];
    if (hasGroup) {
      legend = [...groupRanks.entries()]
        .sort((a, b) => a[1] - b[1])
        .filter(([label]) => legendRecIds.has(label))
        .map(([label, rank]) => {
          const ids = legendRecIds.get(label) || [];
          return { label, color: seriesColorVar(rank), count: ids.length, recIds: ids };
        });
      if (otherUsed && legendRecIds.has('Other')) {
        const ids = legendRecIds.get('Other');
        legend.push({ label: 'Other', color: 'var(--text-muted)', count: ids.length, recIds: ids });
      }
    }

    const total = records.length;
    const data = entries.map(([label, count]) => {
      const result = {
        label, count, pct: total > 0 ? (count / total) * 100 : 0,
        recIds: recIdsByLabel.get(label) || [],
      };
      if (hasGroup) {
        const gm = groupRecsByLabel.get(label) || new Map();
        const groups = [];
        const groupsByName = new Map();
        for (const item of legend) {
          const ids = gm.get(item.label);
          if (ids && ids.length) {
            const gObj = { label: item.label, count: ids.length, color: item.color, recIds: ids };
            groups.push(gObj);
            groupsByName.set(item.label, gObj);
          }
        }
        result.groups = groups;
        result.groupsByName = groupsByName;
      }
      return result;
    });

    return { data, legend, total, hasGroup };
  }

  function histKeyLabel(key) {
    if (key.startsWith('bar:')) {
      const [cat, grp] = key.slice(4).split('\0');
      return `${cat} · ${grp}`;
    }
    if (key.startsWith('grp:')) return `Group: ${key.slice(4)}`;
    if (key.startsWith('cat:')) return key.slice(4);
    return key;
  }

  function histRecIdsForKeys(keys, data, legend) {
    const ids = new Set();
    for (const key of keys) {
      if (key.startsWith('cat:')) {
        const cat = key.slice(4);
        const entry = data.find((e) => e.label === cat);
        if (entry) for (const id of entry.recIds) ids.add(id);
      } else if (key.startsWith('grp:')) {
        const grp = key.slice(4);
        const item = legend.find((l) => l.label === grp);
        if (item) for (const id of item.recIds) ids.add(id);
      } else if (key.startsWith('bar:')) {
        const [cat, grp] = key.slice(4).split('\0');
        const entry = data.find((e) => e.label === cat);
        const gObj = entry && entry.groupsByName ? entry.groupsByName.get(grp) : null;
        if (gObj) for (const id of gObj.recIds) ids.add(id);
      }
    }
    return ids;
  }

  // Histogram -> maps & charts: clicking a bar picks that exact (column value,
  // group) slice; clicking a category label/row picks the whole column value;
  // clicking a legend item picks the whole group. Ctrl/Shift-click toggles
  // additional picks; plain-clicking the only active pick restores the prior
  // scope.
  function pickHistKey(key, additive, data, legend) {
    const prev = state.histPick;
    const base = prev ? prev.base : (chartsFollowSelection() ? new Set(state.selectedDefects) : null);
    let keys;
    if (additive) {
      keys = new Set(prev ? prev.keys : []);
      if (keys.has(key)) keys.delete(key);
      else keys.add(key);
    } else {
      keys = prev && prev.keys.size === 1 && prev.keys.has(key) ? new Set() : new Set([key]);
    }
    if (!keys.size) { restoreHistBase(base); return; }
    state.histPick = { base, keys };
    state.selectedDefects = histRecIdsForKeys(keys, data, legend);
    refreshSelectionViews({ keepHistPick: true });
  }

  function restoreHistBase(base) {
    state.histPick = null;
    state.selectedDefects = base ? new Set(base) : new Set();
    refreshSelectionViews();
  }

  function dropHistPick() {
    if (!state.histPick) return false;
    restoreHistBase(state.histPick.base);
    return true;
  }

  function renderHistogram() {
    histSvg.innerHTML = '';
    if (state.histPick) {
      const { base, keys } = state.histPick;
      const n = state.selectedDefects.size;
      const names = [...keys].map((k) => `<strong>${escapeHtml(histKeyLabel(k))}</strong>`).join(', ');
      histScopeNote.innerHTML = `Highlighting ${names} — ${n.toLocaleString()} defect${n === 1 ? '' : 's'} on the maps`
        + (base ? ` (within ${base.size.toLocaleString()} selected)` : '')
        + ' <button type="button" class="text-btn pick-clear">Clear pick</button>'
        + '<button type="button" class="text-btn scope-show-all">Show all</button>';
      histScopeNote.querySelector('.pick-clear').addEventListener('click', dropHistPick);
      histScopeNote.querySelector('.scope-show-all').addEventListener('click', () => restoreHistBase(null));
      histScopeNote.hidden = false;
    } else {
      updateScopeNote(histScopeNote);
    }

    if (!state.records.length || !state.histColumn) {
      histEmptyState.hidden = false;
      histList.innerHTML = '';
      histLegend.hidden = true;
      histLegend.innerHTML = '';
      return;
    }

    const { data, legend, total, hasGroup } = computeHistData();
    if (!data.length || total === 0) {
      histEmptyState.hidden = false;
      histList.innerHTML = '';
      histLegend.hidden = true;
      histLegend.innerHTML = '';
      return;
    }
    histEmptyState.hidden = true;

    const x0 = HIST_MARGIN.left;
    const x1 = HIST_VIEWBOX_W - HIST_MARGIN.right;
    const y0 = HIST_MARGIN.top;
    const y1 = HIST_VIEWBOX_H - HIST_MARGIN.bottom;
    const plotW = x1 - x0;
    const plotH = y1 - y0;
    const n = data.length;
    const bandW = plotW / n;

    let rawMax = 0;
    if (hasGroup) {
      for (const entry of data) {
        for (const g of entry.groups) rawMax = Math.max(rawMax, g.count);
      }
    } else {
      for (const entry of data) rawMax = Math.max(rawMax, entry.count);
    }
    rawMax = rawMax || 1;
    const step = niceStep(rawMax / 5);
    const yMax = Math.ceil(rawMax / step) * step;

    const frag = document.createDocumentFragment();

    // Left axis: defect count, gridlines + ticks at a "nice" interval.
    for (let v = 0; v <= yMax + 1e-9; v += step) {
      const y = y1 - (v / yMax) * plotH;
      frag.appendChild(svgEl('line', { class: 'grid-line', x1: x0, y1: y, x2: x1, y2: y }));
      frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0 - 5, y1: y, x2: x0, y2: y }));
      const label = svgEl('text', { class: 'axis-label tick-label', x: x0 - 8, y: y + 3, 'text-anchor': 'end' });
      label.textContent = String(Math.round(v));
      frag.appendChild(label);
    }
    frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0, y1: y0, x2: x0, y2: y1 }));
    frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0, y1: y1, x2: x1, y2: y1 }));

    const picked = state.histPick ? state.histPick.keys : null;
    const onPick = (key) => (e) => {
      e.stopPropagation();
      hideTooltip();
      pickHistKey(key, e.ctrlKey || e.metaKey || e.shiftKey, data, legend);
    };

    const nGroups = hasGroup ? Math.max(legend.length, 1) : 1;
    const singleBarW = Math.min(bandW * 0.6, 48);
    const clusterW = Math.min(bandW * 0.82, Math.max(44, nGroups * 26));
    const subGap = nGroups > 1 ? 1.5 : 0;
    const subBarW = Math.max(2, (clusterW - subGap * (nGroups - 1)) / nGroups);

    data.forEach((entry, i) => {
      const cx = x0 + bandW * (i + 0.5);
      const catKey = `cat:${entry.label}`;
      const isCatPicked = !!picked && picked.has(catKey);
      const wholeTip = `${entry.label}\nCount: ${entry.count} (${entry.pct.toFixed(1)}% of total)`;

      if (hasGroup) {
        const clusterLeft = cx - clusterW / 2;
        legend.forEach((item, gi) => {
          const g = entry.groupsByName.get(item.label);
          if (!g) return;
          const barKey = `bar:${entry.label}\0${g.label}`;
          const grpKey = `grp:${g.label}`;
          const isBarPicked = !!picked && (picked.has(barKey) || isCatPicked || picked.has(grpKey));
          const opacity = picked ? (isBarPicked ? 1 : 0.2) : 0.9;
          const bx = clusterLeft + gi * (subBarW + subGap);
          const barH = (g.count / yMax) * plotH;
          const by = y1 - barH;
          const rect = svgEl('rect', {
            class: 'pareto-bar', x: bx, y: by, width: subBarW, height: Math.max(barH, 0.5),
            fill: g.color, opacity,
          });
          const catPct = entry.count > 0 ? (g.count / entry.count) * 100 : 0;
          const totPct = total > 0 ? (g.count / total) * 100 : 0;
          const tip = `${entry.label} · ${g.label}\nCount: ${g.count} (${catPct.toFixed(1)}% of ${entry.label}, ${totPct.toFixed(1)}% of total)\nCategory total: ${entry.count}`;
          rect.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, tip));
          rect.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, tip));
          rect.addEventListener('mouseleave', hideTooltip);
          rect.addEventListener('click', onPick(barKey));
          frag.appendChild(rect);

          if (subBarW >= 14) {
            const valLabel = svgEl('text', {
              class: 'hist-bar-value', x: bx + subBarW / 2, y: by - 3, 'text-anchor': 'middle',
              opacity: picked ? (isBarPicked ? 1 : 0.3) : 1,
            });
            valLabel.textContent = String(g.count);
            frag.appendChild(valLabel);
          }
          if (isBarPicked) {
            frag.appendChild(svgEl('rect', {
              class: 'pareto-pick-outline', x: bx - 2, y: by - 2,
              width: subBarW + 4, height: Math.max(barH, 0.5) + 4, rx: 2,
            }));
          }
        });
      } else {
        const opacity = picked ? (isCatPicked ? 1 : 0.2) : 0.9;
        const barH = (entry.count / yMax) * plotH;
        const by = y1 - barH;
        const bx = cx - singleBarW / 2;
        const bar = svgEl('rect', {
          class: 'pareto-bar', x: bx, y: by, width: singleBarW, height: Math.max(barH, 0.5),
          fill: 'var(--accent-2)', opacity,
        });
        bar.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, wholeTip));
        bar.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, wholeTip));
        bar.addEventListener('mouseleave', hideTooltip);
        bar.addEventListener('click', onPick(catKey));
        frag.appendChild(bar);

        if (singleBarW >= 16) {
          const valLabel = svgEl('text', {
            class: 'hist-bar-value', x: cx, y: by - 4, 'text-anchor': 'middle',
            opacity: picked ? (isCatPicked ? 1 : 0.3) : 1,
          });
          valLabel.textContent = String(entry.count);
          frag.appendChild(valLabel);
        }
        if (isCatPicked) {
          frag.appendChild(svgEl('rect', {
            class: 'pareto-pick-outline', x: bx - 3, y: by - 3,
            width: singleBarW + 6, height: Math.max(barH, 0.5) + 6, rx: 3,
          }));
        }
      }

      const labelText = entry.label.length > 16 ? `${entry.label.slice(0, 14)}…` : entry.label;
      const xLabel = svgEl('text', {
        class: 'axis-label tick-label', x: cx, y: y1 + 14, 'text-anchor': 'end',
        transform: `rotate(-40 ${cx} ${y1 + 14})`,
      });
      xLabel.textContent = labelText;
      xLabel.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, wholeTip));
      xLabel.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, wholeTip));
      xLabel.addEventListener('mouseleave', hideTooltip);
      xLabel.addEventListener('click', onPick(catKey));
      xLabel.style.cursor = 'pointer';
      frag.appendChild(xLabel);
    });

    histSvg.appendChild(frag);

    // Interactive group legend: clicking a group chip picks every defect in
    // that group across all column values.
    histLegend.innerHTML = '';
    if (hasGroup && legend.length >= 1) {
      for (const item of legend) {
        const grpKey = `grp:${item.label}`;
        const isGrpPicked = !!picked && picked.has(grpKey);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pareto-legend-item hist-legend-btn'
          + (picked ? (isGrpPicked ? ' picked' : ' unpicked') : '');
        btn.title = 'Click to highlight all defects in this group (Ctrl/Shift-click to add)';
        btn.innerHTML = `<span class="pareto-legend-swatch" style="background:${item.color}"></span>${escapeHtml(item.label)} (${item.count})`;
        btn.addEventListener('click', onPick(grpKey));
        histLegend.appendChild(btn);
      }
      histLegend.hidden = false;
    } else {
      histLegend.hidden = true;
    }

    // Side breakdown list: one row per column value, with clickable per-group
    // chips when grouped.
    histList.innerHTML = '';
    data.forEach((entry) => {
      const catKey = `cat:${entry.label}`;
      const anyGroupPicked = !!picked && hasGroup && entry.groups.some((g) =>
        picked.has(`bar:${entry.label}\0${g.label}`) || picked.has(`grp:${g.label}`),
      );
      const isRowPicked = !!picked && (picked.has(catKey) || anyGroupPicked);
      const row = document.createElement('div');
      row.className = 'pareto-row' + (picked ? (isRowPicked ? ' picked' : ' unpicked') : '');
      row.title = 'Click to highlight all defects with this column value (Ctrl/Shift-click to add)';
      row.addEventListener('click', onPick(catKey));
      row.innerHTML = `
        <div class="pareto-row-head"><span>${escapeHtml(entry.label)}</span><span>${entry.count}</span></div>
        <div class="pareto-row-sub"><span>${entry.pct.toFixed(1)}% of total</span><span>${hasGroup ? `${entry.groups.length} group${entry.groups.length === 1 ? '' : 's'}` : ''}</span></div>
      `;
      if (hasGroup && entry.groups.length) {
        const groupsDiv = document.createElement('div');
        groupsDiv.className = 'pareto-row-groups';
        for (const g of entry.groups) {
          const barKey = `bar:${entry.label}\0${g.label}`;
          const grpKey = `grp:${g.label}`;
          const isChipPicked = !!picked && (picked.has(barKey) || picked.has(catKey) || picked.has(grpKey));
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'hist-row-group' + (isChipPicked ? ' picked' : '');
          chip.title = 'Click to highlight just this column value + group (Ctrl/Shift-click to add)';
          chip.innerHTML = `<span class="pareto-legend-swatch" style="background:${g.color}"></span>${escapeHtml(g.label)}: ${g.count}`;
          chip.addEventListener('click', onPick(barKey));
          groupsDiv.appendChild(chip);
        }
        row.appendChild(groupsDiv);
      }
      histList.appendChild(row);
    });
  }

  /* ===================== Trend chart ===================== */
  const TREND_VIEWBOX_W = 640;
  const TREND_VIEWBOX_H = 380;
  const TREND_MARGIN = { top: 20, right: 20, bottom: 70, left: 50 };
  // Beyond this many plotted dates, most x-axis text labels are skipped (the
  // points themselves are still all drawn) so long date ranges don't turn
  // the axis into an illegible smear of overlapping text -- hovering a point
  // still shows its exact date and count.
  const TREND_MAX_LABELS = 12;

  // A bare 4-digit value in a "date" column is a fab work-week code (YYWW:
  // 2-digit year + 2-digit ISO week, e.g. "2405" = 2024, week 5) -- not a
  // literal calendar year. Explicit work-week codes (WW2405, 2024-W05,
  // 2024W05, 24W05) are also recognized below.
  const YYWW_RE = /^(\d{2})(\d{2})$/;
  const EXPLICIT_WEEK_RE_1 = /^(?:WW|W)(\d{2})[-_/]?(\d{2})$/i;
  const EXPLICIT_WEEK_RE_2 = /^(\d{2}|\d{4})[-_/\s]?(?:WW|W)(\d{1,2})$/i;
  const EXCEL_SERIAL_RE = /^\d{5}(?:\.\d+)?$/;
  const COMPACT_YMD_RE = /^(\d{4})(\d{2})(\d{2})$/;
  const YMD_RE = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/;
  const CJK_YMD_RE = /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/;
  const MDY_RE = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/;
  const EN_MDY_RE = /^(?:(?:mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun)(?:day)?\.?\s*,?\s*)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,\s*|\s+)(\d{2}|\d{4})$/i;
  const EN_DMY_RE = /^(?:(?:mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun)(?:day)?\.?\s*,?\s*)?(\d{1,2})(?:st|nd|rd|th)?[\s\-/]+([a-z]{3,9})\.?[\s\-/,]+(\d{2}|\d{4})$/i;
  const TIME_TAIL_RE = /(?:T|\s+)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*(?:AM|PM|Z|[+-]\d{2}:?\d{2}))?$/i;
  const MONTH_NAMES = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
    may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
    sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  };

  function expandYear(yStr) {
    const y = Number(yStr);
    if (String(yStr).length === 2) return y < 70 ? 2000 + y : 1900 + y;
    return y;
  }

  function makeCalendarTrendDate(year, month, day, sourceLabel) {
    if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const local = new Date(year, month - 1, day);
    if (local.getFullYear() !== year || local.getMonth() !== month - 1 || local.getDate() !== day) return null;
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { sortKey: local.getTime(), bucketKey: iso, isoLabel: iso, sourceLabel: sourceLabel || iso, year, month };
  }

  // Monday of the given ISO-8601 week (week 1 is defined as the week
  // containing the year's first Thursday, equivalently the week containing
  // Jan 4th) -- gives a real, correctly-orderable date for a YYWW code.
  function isoWeekMonday(year, week) {
    const jan4 = new Date(year, 0, 4);
    const jan4WeekdayMon0 = (jan4.getDay() + 6) % 7; // Monday=0 ... Sunday=6
    const week1Monday = new Date(year, 0, 4 - jan4WeekdayMon0);
    return new Date(week1Monday.getFullYear(), week1Monday.getMonth(), week1Monday.getDate() + (week - 1) * 7);
  }

  function makeWeekTrendDate(year, week, sourceLabel) {
    if (week < 1 || week > 53) return null;
    const monday = isoWeekMonday(year, week);
    const iso = `${year}-W${String(week).padStart(2, '0')}`;
    return {
      sortKey: monday.getTime(), bucketKey: iso, isoLabel: iso, sourceLabel: sourceLabel || iso,
      year, month: monday.getMonth() + 1,
    };
  }

  // Scans slash/dash numeric dates (A/B/YYYY) across the column so a DMY
  // file (e.g. 15/04/2021 + 05/04/2021) parses every row consistently instead
  // of flipping ambiguous rows to MDY.
  function detectSlashDateOrder(records, col) {
    let sawDmy = false;
    let sawMdy = false;
    for (const rec of records) {
      const raw = getColumnValue(rec, col);
      if (raw === null || raw === undefined) continue;
      const dateOnly = String(raw).trim().replace(TIME_TAIL_RE, '').trim();
      const m = MDY_RE.exec(dateOnly);
      if (!m) continue;
      const a = Number(m[1]);
      const b = Number(m[2]);
      if (a > 12 && b <= 12) sawDmy = true;
      else if (b > 12 && a <= 12) sawMdy = true;
    }
    return sawDmy && !sawMdy ? 'DMY' : 'MDY';
  }

  // Parses one raw cell value into { sortKey, bucketKey, isoLabel, sourceLabel },
  // or null if unrecognizable. Handles YYWW / ISO work weeks, Excel serial
  // dates, YYYYMMDD, YYYY-MM-DD / YYYY/M/D (without UTC timezone drift),
  // CJK dates, English weekday/month names (e.g. "Friday, April 30,2021" or
  // "30-Apr-2021"), and M/D/Y or D/M/Y.
  function parseTrendValue(raw, mdOrder = 'MDY') {
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      return makeCalendarTrendDate(raw.getFullYear(), raw.getMonth() + 1, raw.getDate());
    }
    const trimmed = String(raw).trim();
    if (!trimmed) return null;

    const yyww = YYWW_RE.exec(trimmed);
    if (yyww) return makeWeekTrendDate(2000 + Number(yyww[1]), Number(yyww[2]), trimmed);

    const w1 = EXPLICIT_WEEK_RE_1.exec(trimmed);
    if (w1) return makeWeekTrendDate(2000 + Number(w1[1]), Number(w1[2]), trimmed);

    const w2 = EXPLICIT_WEEK_RE_2.exec(trimmed);
    if (w2) return makeWeekTrendDate(expandYear(w2[1]), Number(w2[2]), trimmed);

    if (EXCEL_SERIAL_RE.test(trimmed)) {
      const serial = Number(trimmed);
      if (serial >= 20000 && serial <= 80000) {
        const utc = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
        return makeCalendarTrendDate(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
      }
      return null;
    }

    const dateOnly = trimmed.replace(TIME_TAIL_RE, '').trim();

    const compact = COMPACT_YMD_RE.exec(dateOnly);
    if (compact) return makeCalendarTrendDate(Number(compact[1]), Number(compact[2]), Number(compact[3]), dateOnly);

    const ymd = YMD_RE.exec(dateOnly);
    if (ymd) return makeCalendarTrendDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]), dateOnly);

    const cjk = CJK_YMD_RE.exec(dateOnly);
    if (cjk) return makeCalendarTrendDate(Number(cjk[1]), Number(cjk[2]), Number(cjk[3]), dateOnly);

    const enMdy = EN_MDY_RE.exec(dateOnly);
    if (enMdy) {
      const month = MONTH_NAMES[enMdy[1].toLowerCase()];
      if (month) return makeCalendarTrendDate(expandYear(enMdy[3]), month, Number(enMdy[2]), dateOnly);
    }

    const enDmy = EN_DMY_RE.exec(dateOnly);
    if (enDmy) {
      const month = MONTH_NAMES[enDmy[2].toLowerCase()];
      if (month) return makeCalendarTrendDate(expandYear(enDmy[3]), month, Number(enDmy[1]), dateOnly);
    }

    const mdy = MDY_RE.exec(dateOnly);
    if (mdy) {
      const a = Number(mdy[1]);
      const b = Number(mdy[2]);
      const year = expandYear(mdy[3]);
      const useDmy = (a > 12 && b <= 12) || (mdOrder === 'DMY' && !(b > 12 && a <= 12));
      return makeCalendarTrendDate(year, useDmy ? b : a, useDmy ? a : b, dateOnly);
    }

    // Fallback for uncommon valid JS date strings, but reject pure numbers so
    // arbitrary IDs/serials aren't silently interpreted as calendar years.
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return null;
    return makeCalendarTrendDate(d.getFullYear(), d.getMonth() + 1, d.getDate(), dateOnly);
  }

  // Groups records by the selected date-like column's parsed value and
  // counts rows per bucket. Rows whose value is blank or unparseable are
  // excluded (a trend line has no sensible place to put them), and buckets
  // are sorted chronologically by their real timestamp, not by label text.
  function computeTrendData() {
    const records = getChartRecords();
    const mdOrder = detectSlashDateOrder(state.allRecords, state.trendColumn);
    const groups = new Map(); // bucketKey -> { count, sortKey, isoLabel, sourceLabel }
    let excluded = 0;
    for (const rec of records) {
      const raw = getColumnValue(rec, state.trendColumn);
      if (raw === null || raw === undefined || String(raw).trim() === '') { excluded++; continue; }
      const parsed = parseTrendValue(raw, mdOrder);
      if (!parsed) { excluded++; continue; }
      const g = groups.get(parsed.bucketKey);
      if (g) g.count++;
      else groups.set(parsed.bucketKey, {
        count: 1, sortKey: parsed.sortKey, isoLabel: parsed.isoLabel, sourceLabel: parsed.sourceLabel,
      });
    }
    const useIso = state.trendDateFormat === 'iso';
    const data = [...groups.values()]
      .sort((a, b) => a.sortKey - b.sortKey)
      .map((g) => ({
        date: useIso ? g.isoLabel : g.sourceLabel,
        isoLabel: g.isoLabel,
        sourceLabel: g.sourceLabel,
        count: g.count,
      }));
    return { data, excluded };
  }

  trendDateFormatSel.addEventListener('change', () => {
    state.trendDateFormat = trendDateFormatSel.value === 'iso' ? 'iso' : 'source';
    renderTrend();
  });

  function renderTrend() {
    trendSvg.innerHTML = '';
    updateScopeNote(trendScopeNote);
    trendExcludedNote.hidden = true;
    if (!state.records.length || !state.trendColumn) {
      trendEmptyState.textContent = state.records.length && !state.trendColumns.length
        ? 'No column with "date" in its name was found in this file.'
        : 'Upload a CSV with a date-like column to see a defect-count trend.';
      trendEmptyState.hidden = false;
      return;
    }

    const { data, excluded } = computeTrendData();
    if (!data.length) {
      trendEmptyState.textContent = `No valid dates found in column "${state.trendColumn}".`;
      trendEmptyState.hidden = false;
      return;
    }
    trendEmptyState.hidden = true;

    const n = data.length;
    // Only label every Nth point when there are many, to keep the axis
    // readable -- but every point is still plotted and hoverable.
    const labelStride = Math.max(1, Math.ceil(n / TREND_MAX_LABELS));
    const displayLabel = (s) => (s.length > 26 ? `${s.slice(0, 24)}…` : s);
    let maxLabelLen = 0;
    let firstLabelLen = 0;
    data.forEach((entry, i) => {
      if (i % labelStride === 0 || i === n - 1) {
        const len = displayLabel(entry.date).length;
        if (len > maxLabelLen) maxLabelLen = len;
        if (i === 0) firstLabelLen = len;
      }
    });
    // Adapt left/bottom margins for longer file-format dates (such as
    // "Friday, April 30,2021") so rotated -40° labels aren't clipped.
    const bottomMargin = Math.min(130, Math.max(TREND_MARGIN.bottom, Math.round(maxLabelLen * 3.9) + 24));
    const leftMargin = n > 1
      ? Math.max(TREND_MARGIN.left, Math.min(125, Math.round(firstLabelLen * 4.4) + 12))
      : TREND_MARGIN.left;

    const x0 = leftMargin;
    const x1 = TREND_VIEWBOX_W - TREND_MARGIN.right;
    const y0 = TREND_MARGIN.top;
    const y1 = TREND_VIEWBOX_H - bottomMargin;
    const plotW = x1 - x0;
    const plotH = y1 - y0;
    const bandW = n > 1 ? plotW / (n - 1) : 0;

    const rawMax = data.reduce((m, e) => Math.max(m, e.count), 0) || 1;
    const step = niceStep(rawMax / 5);
    const yMax = Math.ceil(rawMax / step) * step;

    const frag = document.createDocumentFragment();

    for (let v = 0; v <= yMax + 1e-9; v += step) {
      const y = y1 - (v / yMax) * plotH;
      frag.appendChild(svgEl('line', { class: 'grid-line', x1: x0, y1: y, x2: x1, y2: y }));
      frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0 - 5, y1: y, x2: x0, y2: y }));
      const label = svgEl('text', { class: 'axis-label tick-label', x: x0 - 8, y: y + 3, 'text-anchor': 'end' });
      label.textContent = String(Math.round(v));
      frag.appendChild(label);
    }
    frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0, y1: y0, x2: x0, y2: y1 }));
    frag.appendChild(svgEl('line', { class: 'tick-mark', x1: x0, y1: y1, x2: x1, y2: y1 }));

    const points = data.map((entry, i) => {
      const cx = n > 1 ? x0 + bandW * i : (x0 + x1) / 2;
      const cy = y1 - (entry.count / yMax) * plotH;
      return { ...entry, cx, cy };
    });

    const polyline = svgEl('polyline', {
      class: 'trend-line', points: points.map((p) => `${p.cx},${p.cy}`).join(' '),
    });
    polyline.style.stroke = 'var(--accent)';
    frag.appendChild(polyline);

    points.forEach((p, i) => {
      const header = p.sourceLabel !== p.isoLabel ? `${p.sourceLabel} (${p.isoLabel})` : p.isoLabel;
      const tip = `${header}\nCount: ${p.count}`;
      const dot = svgEl('circle', { class: 'trend-point', cx: p.cx, cy: p.cy, r: 3, fill: 'var(--accent)' });
      dot.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, tip));
      dot.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, tip));
      dot.addEventListener('mouseleave', hideTooltip);
      frag.appendChild(dot);

      if (i % labelStride === 0 || i === n - 1) {
        const xLabel = svgEl('text', {
          class: 'axis-label tick-label', x: p.cx, y: y1 + 14, 'text-anchor': 'end',
          transform: `rotate(-40 ${p.cx} ${y1 + 14})`,
        });
        xLabel.textContent = displayLabel(p.date);
        xLabel.addEventListener('mouseenter', (e) => showTooltip(e.clientX, e.clientY, tip));
        xLabel.addEventListener('mousemove', (e) => showTooltip(e.clientX, e.clientY, tip));
        xLabel.addEventListener('mouseleave', hideTooltip);
        frag.appendChild(xLabel);
      }
    });

    trendSvg.appendChild(frag);

    if (excluded > 0) {
      trendExcludedNote.textContent =
        `${excluded} record${excluded === 1 ? '' : 's'} missing/unparseable "${state.trendColumn}" excluded from the trend.`;
      trendExcludedNote.hidden = false;
    }
  }



  /* ===================== Die layout background image ===================== */
  // A die layout / GDS screenshot drawn under the defect dots, placed in GDS
  // coordinates. "Auto-fit": the image's plain-colored margins (a screenshot
  // usually has some) are detected, and the remaining content box is mapped
  // exactly onto the die outline -- the same GDS box the dots are drawn
  // against -- so the layout lines up with no manual work. If the image
  // covers some other area, its content box's GDS edges can be typed in.
  const DIE_IMAGE_MAX_PX = 4096; // longer side; bigger uploads are downscaled to keep snapshots sane

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('Could not read the image file.'));
      reader.readAsDataURL(file);
    });
  }
  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('This file could not be opened as an image.'));
      img.src = src;
    });
  }

  // Bounding box of the image's content, as fractions of its width/height
  // ({l, t, r, b}; t/b measured from the top). Uses perimeter color voting (so
  // a 1-2px screenshot border or corner watermark doesn't fool it) and 2D
  // connected components (so internal blank/black channels inside a die stay
  // whole while detached captions, legends, and scale bars in the margin are
  // excluded). Returns the full image if no uniform margin is found.
  function detectContentBox(img, w, h) {
    const full = { l: 0, t: 0, r: 1, b: 1 };
    try {
      const scale = Math.min(1, 600 / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * scale));
      const ch = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, cw, ch);
      const data = ctx.getImageData(0, 0, cw, ch).data;

      // 1. Sample all 4 edges (2px inset to skip 1-2px screenshot frames).
      const pad = cw >= 20 && ch >= 20 ? 2 : 0;
      const step = Math.max(1, Math.floor((cw + ch) / 120));
      const samples = [];
      const pushPx = (x, y) => {
        const i = (y * cw + x) * 4;
        samples.push([data[i], data[i + 1], data[i + 2], data[i + 3]]);
      };
      for (let x = pad; x < cw - pad; x += step) {
        pushPx(x, pad);
        pushPx(x, ch - 1 - pad);
      }
      for (let y = pad + step; y < ch - pad - step; y += step) {
        pushPx(pad, y);
        pushPx(cw - 1 - pad, y);
      }
      if (!samples.length) return full;

      const transparentCount = samples.filter((c) => c[3] < 16).length;
      const transparentBg = transparentCount >= samples.length * 0.5;
      let bg = [0, 0, 0];
      if (!transparentBg) {
        const opaque = samples.filter((c) => c[3] >= 16);
        if (!opaque.length) return full;
        // Quantize perimeter colors to find the dominant margin color.
        const buckets = new Map();
        for (const c of opaque) {
          const key = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4);
          let b = buckets.get(key);
          if (!b) { b = { r: 0, g: 0, b: 0, n: 0 }; buckets.set(key, b); }
          b.r += c[0]; b.g += c[1]; b.b += c[2]; b.n++;
        }
        const candidates = [...buckets.values()]
          .sort((a, b) => b.n - a.n)
          .slice(0, 6)
          .map((b) => [b.r / b.n, b.g / b.n, b.b / b.n]);
        const close = (a, c) => Math.max(Math.abs(a[0] - c[0]), Math.abs(a[1] - c[1]), Math.abs(a[2] - c[2])) <= 24;
        let bestCluster = [];
        for (const cand of candidates) {
          const matched = opaque.filter((c) => close(c, cand));
          if (matched.length > bestCluster.length) bestCluster = matched;
        }
        if (bestCluster.length < samples.length * 0.45) return full; // no uniform margin
        bg = [
          bestCluster.reduce((s, c) => s + c[0], 0) / bestCluster.length,
          bestCluster.reduce((s, c) => s + c[1], 0) / bestCluster.length,
          bestCluster.reduce((s, c) => s + c[2], 0) / bestCluster.length,
        ];
      }

      // 2. Build content pixel mask and strip any 1-2px outer window-frame line.
      const mask = new Uint8Array(cw * ch);
      for (let y = 0; y < ch; y++) {
        const rowOff = y * cw;
        for (let x = 0; x < cw; x++) {
          const i = (rowOff + x) * 4;
          const a = data[i + 3];
          const hit = transparentBg
            ? a >= 16
            : a >= 16 && Math.max(Math.abs(data[i] - bg[0]), Math.abs(data[i + 1] - bg[1]), Math.abs(data[i + 2] - bg[2])) > 28;
          if (hit) mask[rowOff + x] = 1;
        }
      }
      if (cw >= 20 && ch >= 20) {
        const rowSum = (y) => { let s = 0; for (let x = 0; x < cw; x++) s += mask[y * cw + x]; return s; };
        const colSum = (x) => { let s = 0; for (let y = 0; y < ch; y++) s += mask[y * cw + x]; return s; };
        const emptyRow = Math.max(1, cw * 0.005);
        const emptyCol = Math.max(1, ch * 0.005);
        if (rowSum(2) < emptyRow) { mask.fill(0, 0, 2 * cw); }
        if (rowSum(ch - 3) < emptyRow) { mask.fill(0, (ch - 2) * cw, ch * cw); }
        if (colSum(2) < emptyCol) { for (let y = 0; y < ch; y++) { mask[y * cw] = 0; mask[y * cw + 1] = 0; } }
        if (colSum(cw - 3) < emptyCol) { for (let y = 0; y < ch; y++) { mask[y * cw + cw - 1] = 0; mask[y * cw + cw - 2] = 0; } }
      }

      // 3. Group content into 2D connected components on a coarse grid (~150 cells
      //    on the shorter side) with a 2-cell dilation bridge so fine traces and
      //    seal-ring segments unify while detached captions/scale bars stay separate.
      const minDim = Math.min(cw, ch);
      const bs = Math.max(1, Math.round(minDim / 150));
      const gw = Math.ceil(cw / bs);
      const gh = Math.ceil(ch / bs);
      const cellOcc = new Uint8Array(gw * gh);
      for (let y = 0; y < ch; y++) {
        const gy = (y / bs) | 0;
        const rowOff = y * cw;
        const gRowOff = gy * gw;
        for (let x = 0; x < cw; x++) {
          if (mask[rowOff + x]) cellOcc[gRowOff + ((x / bs) | 0)] = 1;
        }
      }
      const dilated = new Uint8Array(gw * gh);
      const bridge = 2;
      for (let gy = 0; gy < gh; gy++) {
        const gRowOff = gy * gw;
        for (let gx = 0; gx < gw; gx++) {
          if (!cellOcc[gRowOff + gx]) continue;
          const y0 = Math.max(0, gy - bridge);
          const y1 = Math.min(gh - 1, gy + bridge);
          const x0 = Math.max(0, gx - bridge);
          const x1 = Math.min(gw - 1, gx + bridge);
          for (let ny = y0; ny <= y1; ny++) {
            const nOff = ny * gw;
            for (let nx = x0; nx <= x1; nx++) dilated[nOff + nx] = 1;
          }
        }
      }

      const visited = new Uint8Array(gw * gh);
      const queue = new Int32Array(gw * gh);
      const comps = [];
      for (let idx = 0; idx < gw * gh; idx++) {
        if (!dilated[idx] || visited[idx]) continue;
        visited[idx] = 1;
        let qh = 0; let qt = 0;
        queue[qt++] = idx;
        let minX = cw; let minY = ch; let maxX = -1; let maxY = -1;
        let pixelCount = 0;
        while (qh < qt) {
          const cur = queue[qh++];
          const gx = cur % gw;
          const gy = (cur / gw) | 0;
          if (cellOcc[cur]) {
            const px0 = gx * bs;
            const py0 = gy * bs;
            const px1 = Math.min(cw, px0 + bs);
            const py1 = Math.min(ch, py0 + bs);
            for (let py = py0; py < py1; py++) {
              const rowOff = py * cw;
              for (let px = px0; px < px1; px++) {
                if (mask[rowOff + px]) {
                  pixelCount++;
                  if (px < minX) minX = px;
                  if (px > maxX) maxX = px;
                  if (py < minY) minY = py;
                  if (py > maxY) maxY = py;
                }
              }
            }
          }
          for (let dy = -1; dy <= 1; dy++) {
            const ny = gy + dy;
            if (ny < 0 || ny >= gh) continue;
            const nRowOff = ny * gw;
            for (let dx = -1; dx <= 1; dx++) {
              const nx = gx + dx;
              if (nx < 0 || nx >= gw) continue;
              const nIdx = nRowOff + nx;
              if (dilated[nIdx] && !visited[nIdx]) {
                visited[nIdx] = 1;
                queue[qt++] = nIdx;
              }
            }
          }
        }
        if (pixelCount >= 4 && maxX >= minX && maxY >= minY) {
          const bw = maxX - minX + 1;
          const bh = maxY - minY + 1;
          comps.push({ minX, minY, maxX, maxY, w: bw, h: bh, bboxArea: bw * bh, pixelCount });
        }
      }
      if (!comps.length) return full;

      // 4. Pick the primary die component (largest bbox/pixel mass) and merge any
      //    substantial sibling die blocks (e.g. a multi-block die split by an
      //    internal black/white routing channel) while excluding thin margin
      //    captions, titles, colorbars, and scale bars.
      comps.sort((a, b) => Math.max(b.bboxArea, b.pixelCount) - Math.max(a.bboxArea, a.pixelCount));
      const main = comps[0];
      let l = main.minX; let t = main.minY; let r = main.maxX; let b = main.maxY;
      for (let i = 1; i < comps.length; i++) {
        const c = comps[i];
        const substantial = c.bboxArea >= main.bboxArea * 0.12 || c.pixelCount >= main.pixelCount * 0.12;
        const notThinStrip = c.w >= minDim * 0.06 && c.h >= minDim * 0.06;
        if (substantial && notThinStrip) {
          if (c.minX < l) l = c.minX;
          if (c.minY < t) t = c.minY;
          if (c.maxX > r) r = c.maxX;
          if (c.maxY > b) b = c.maxY;
        }
      }
      if (l >= r || t >= b) return full;
      const box = { l: l / cw, t: t / ch, r: (r + 1) / cw, b: (b + 1) / ch };
      // Too small a margin to matter, or a suspiciously tiny "content" box.
      if (box.l < 0.005 && box.t < 0.005 && box.r > 0.995 && box.b > 0.995) return full;
      if ((box.r - box.l) < 0.1 || (box.b - box.t) < 0.1) return full;
      return box;
    } catch (e) {
      return full; // e.g. a canvas that can't be read back -- just use the whole image
    }
  }

  async function loadDieImage(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      setDieImageStatus(`"${file.name}" isn't an image file (PNG, JPG, GIF, WebP, BMP or SVG).`, true);
      return;
    }
    try {
      let src = await readFileAsDataUrl(file);
      let img = await loadImageElement(src);
      let w = img.naturalWidth || 1000;
      let h = img.naturalHeight || 1000;
      const longSide = Math.max(w, h);
      if (longSide > DIE_IMAGE_MAX_PX) {
        const k = DIE_IMAGE_MAX_PX / longSide;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        src = canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92);
        img = await loadImageElement(src);
        w = canvas.width; h = canvas.height;
      }
      state.dieImage = {
        src, name: file.name, natW: w, natH: h,
        trim: detectContentBox(img, w, h),
        autoTrim: dieImageTrim.checked,
        opacity: Number(dieImageOpacity.value) / 100,
        fit: 'die', extent: null,
      };
      syncDieImageControls();
      if (state.records.length) renderDieDetail();
      else setDieImageStatus(`${file.name} loaded — it will appear once a defect file is loaded.`, false);
    } catch (err) {
      setDieImageStatus(err.message || 'Could not load the image.', true);
    }
  }

  function setDieImageStatus(text, warn, action) {
    dieImageStatus.textContent = '';
    if (text) {
      const span = document.createElement('span');
      span.textContent = text;
      dieImageStatus.appendChild(span);
      if (action) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'text-btn';
        btn.textContent = action.label;
        btn.addEventListener('click', action.onClick);
        dieImageStatus.appendChild(btn);
      }
    }
    dieImageStatus.classList.toggle('warn', !!warn);
    dieImageStatus.hidden = !text;
  }

  function syncDieImageControls() {
    const img = state.dieImage;
    dieImageControls.hidden = !img;
    dieImageBtnLabel.textContent = img ? 'Replace image' : 'Background image';
    if (!img) { setDieImageStatus('', false); return; }
    dieImageOpacity.value = Math.round(img.opacity * 100);
    dieImageTrim.checked = img.autoTrim;
    dieImageFitBtn.setAttribute('aria-pressed', String(img.fit !== 'custom'));
  }

  // The GDS box (µm) the image's content is mapped onto: the die outline
  // as currently drawn (fit = 'die'), or the user's typed edges.
  function dieImageContentExtent(centerXUm, centerYUm, halfWUm, halfHUm) {
    const img = state.dieImage;
    if (!img) return null;
    if (img.fit === 'custom' && img.extent) return img.extent;
    return { x0: centerXUm - halfWUm, x1: centerXUm + halfWUm, y0: centerYUm - halfHUm, y1: centerYUm + halfHUm };
  }

  // Appends the <image> (inside the transformed group, so it rotates and
  // mirrors with the map) and refreshes the extent fields + status line.
  function drawDieImage(group, ext, toPx, toPy, pxPerUm) {
    const img = state.dieImage;
    dieImageFitBtn.setAttribute('aria-pressed', String(img.fit !== 'custom'));
    const box = img.autoTrim ? img.trim : { l: 0, t: 0, r: 1, b: 1 };
    // Content box -> GDS extent; the trimmed margins extend past it in
    // proportion, so the whole picture is drawn and only its content lines up.
    const fullWUm = (ext.x1 - ext.x0) / (box.r - box.l);
    const fullHUm = (ext.y1 - ext.y0) / (box.b - box.t);
    const leftUm = ext.x0 - box.l * fullWUm;
    const topUm = ext.y1 + box.t * fullHUm;
    const imageNode = svgEl('image', {
      class: 'die-bg-image', href: img.src,
      x: toPx(leftUm), y: toPy(topUm), width: fullWUm * pxPerUm, height: fullHUm * pxPerUm,
      preserveAspectRatio: 'none', opacity: img.opacity,
    });
    // Trimmed margins aren't part of the die -- clip them away so only the
    // layout itself shows (both live in the transformed group, so the clip
    // rotates and mirrors with it).
    if (img.autoTrim) {
      const clip = svgEl('clipPath', { id: 'dieBgImageClip' });
      clip.appendChild(svgEl('rect', {
        x: toPx(ext.x0), y: toPy(ext.y1), width: (ext.x1 - ext.x0) * pxPerUm, height: (ext.y1 - ext.y0) * pxPerUm,
      }));
      group.appendChild(clip);
      imageNode.setAttribute('clip-path', 'url(#dieBgImageClip)');
    }
    group.appendChild(imageNode);

    for (const [input, v] of [[dieImageX0, ext.x0], [dieImageX1, ext.x1], [dieImageY0, ext.y0], [dieImageY1, ext.y1]]) {
      if (document.activeElement !== input) input.value = Math.round(v);
    }
    const contentW = img.natW * (box.r - box.l);
    const contentH = img.natH * (box.b - box.t);
    const imageAspect = contentW / contentH;
    const gdsAspect = (ext.x1 - ext.x0) / (ext.y1 - ext.y0);
    const mismatch = Math.abs(imageAspect / gdsAspect - 1);
    const trimmed = img.autoTrim && (box.l > 0 || box.t > 0 || box.r < 1 || box.b < 1);
    let text = `${img.name} · ${img.natW}×${img.natH}px`
      + (trimmed ? ` · margins trimmed → content ${Math.round(contentW)}×${Math.round(contentH)}px` : ' · whole image used')
      + (img.fit === 'custom' ? ' · placed at the typed GDS edges' : ' · fitted to the die outline')
      + ` · ${(pxPerUm > 0 ? (ext.x1 - ext.x0) / contentW : 0).toFixed(2)} µm/px`;
    let warn = false;
    let action = null;
    if (mismatch > 0.03) {
      warn = true;
      text += ` — ⚠ image shape ${imageAspect.toFixed(3)} vs GDS box ${gdsAspect.toFixed(3)} (${(mismatch * 100).toFixed(0)}% off): it is being stretched. `
        + (img.autoTrim ? 'Check Die Size, or turn off Auto-trim if the margins are part of the die.' : 'Check Die Size, or turn on Auto-trim to cut the margins.');
      if (img.fit !== 'custom' && Number.isFinite(imageAspect) && imageAspect > 0) {
        const round2 = (v) => Math.max(0.1, Math.round(v * 100) / 100);
        const targetX = imageAspect > gdsAspect ? round2(state.dieSizeY * imageAspect) : state.dieSizeX;
        const targetY = imageAspect < gdsAspect ? round2(state.dieSizeX / imageAspect) : state.dieSizeY;
        action = {
          label: `Set Die Size to ${targetX}×${targetY} mm`,
          onClick: () => {
            dieSizeXInput.value = targetX;
            dieSizeYInput.value = targetY;
            readInputs();
            render();
          },
        };
      }
    }
    setDieImageStatus(text, warn, action);
  }

  dieImageBtn.addEventListener('click', () => dieImageInput.click());
  dieImageInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    dieImageInput.value = ''; // allow re-picking the same file
    loadDieImage(file);
  });
  dieImageOpacity.addEventListener('input', () => {
    if (!state.dieImage) return;
    state.dieImage.opacity = Number(dieImageOpacity.value) / 100;
    const node = dieSvg.querySelector('.die-bg-image');
    if (node) node.setAttribute('opacity', state.dieImage.opacity);
  });
  dieImageTrim.addEventListener('change', () => {
    if (!state.dieImage) return;
    state.dieImage.autoTrim = dieImageTrim.checked;
    renderDieDetail();
  });
  dieImageFitBtn.addEventListener('click', () => {
    if (!state.dieImage) return;
    state.dieImage.fit = 'die';
    state.dieImage.extent = null;
    renderDieDetail();
  });
  for (const input of [dieImageX0, dieImageX1, dieImageY0, dieImageY1]) {
    input.addEventListener('change', () => {
      if (!state.dieImage) return;
      const ext = {
        x0: Number(dieImageX0.value), x1: Number(dieImageX1.value),
        y0: Number(dieImageY0.value), y1: Number(dieImageY1.value),
      };
      if (![ext.x0, ext.x1, ext.y0, ext.y1].every(Number.isFinite) || ext.x1 <= ext.x0 || ext.y1 <= ext.y0) {
        setDieImageStatus('Image X/Y: the right edge must be greater than the left, and the top greater than the bottom.', true);
        return;
      }
      state.dieImage.fit = 'custom';
      state.dieImage.extent = ext;
      renderDieDetail();
    });
  }
  dieImageRemoveBtn.addEventListener('click', () => {
    state.dieImage = null;
    syncDieImageControls();
    if (state.records.length) renderDieDetail();
  });
  // Drop an image straight onto the die map.
  dieSvgWrap.addEventListener('dragover', (e) => {
    if (![...(e.dataTransfer.items || [])].some((it) => it.kind === 'file' && /^image\//.test(it.type))) return;
    e.preventDefault();
    dieSvgWrap.classList.add('image-dragover');
  });
  dieSvgWrap.addEventListener('dragleave', () => dieSvgWrap.classList.remove('image-dragover'));
  dieSvgWrap.addEventListener('drop', (e) => {
    dieSvgWrap.classList.remove('image-dragover');
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file || !/^image\//.test(file.type)) return;
    e.preventDefault();
    loadDieImage(file);
  });

  /* ===================== Save as offline HTML ===================== */
  // Writes ONE self-contained .html file -- this page's markup and styles,
  // the app's own source (via Function.prototype.toString, so it works even
  // when this page was itself opened from disk, where fetch() of sibling
  // files is blocked), plus the parsed data and current settings as JSON --
  // that a recipient can double-click and use fully offline. The CDN parser
  // scripts are kept as tags but aren't needed to view the embedded data.
  const SNAPSHOT_INPUT_IDS = [
    'waferSize', 'dieSizeX', 'dieSizeY', 'scribeLane', 'edgeExclusion', 'centerOffsetX', 'centerOffsetY',
    'notchDir', 'gdsOffsetX', 'gdsOffsetY', 'dieRotation', 'gridLineColor',
    'zoneScheme', 'zoneRings', 'zoneSectors', 'zoneRankBy', 'histSort', 'trendDateFormat',
  ];
  const SNAPSHOT_TAG = ' · offline snapshot saved ';

  function sourceFileName() {
    return (csvFileName.textContent || 'defects').split(SNAPSHOT_TAG)[0];
  }

  function saveOfflineHtml() {
    if (!state.lastParsed) return;
    const { headers, rows } = state.lastParsed;
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const savedAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const fileName = sourceFileName();
    const inputs = {};
    for (const id of SNAPSHOT_INPUT_IDS) inputs[id] = el(id).value;
    const keepSelection = state.selectedDefects.size > 0 && !state.selectionAuto;
    const embed = {
      format: 1, appVersion: APP_VERSION, fileName, savedAt,
      data: { headers, rows: rows.map((r) => headers.map((h) => (r[h] === undefined || r[h] === null ? '' : r[h]))) },
      settings: {
        theme: document.documentElement.getAttribute('data-theme') || 'dark',
        inputs,
        gdsCalibratedCenterXUm: state.gdsCalibratedCenterXUm,
        gdsCalibratedCenterYUm: state.gdsCalibratedCenterYUm,
        showCoordNumbers: state.showCoordNumbers,
        dieMirrorH: state.dieMirrorH,
        dieMirrorV: state.dieMirrorV,
        dieImage: state.dieImage,
        paretoColumn: state.paretoColumn,
        paretoGroupColumn: state.paretoGroupColumn,
        histColumn: state.histColumn,
        histGroupColumn: state.histGroupColumn,
        trendColumn: state.trendColumn,
        dateFilterColumn: state.dateFilterColumn,
        dateFilterYears: [...state.dateFilterYears],
        dateFilterMonths: [...state.dateFilterMonths],
        sidebarCollapsed: state.sidebarCollapsed,
        selection: keepSelection ? [...state.selectedDefects] : [],
        paretoPick: keepSelection && state.paretoPick
          ? { base: state.paretoPick.base ? [...state.paretoPick.base] : null, labels: [...state.paretoPick.labels] } : null,
        zonePick: keepSelection && state.zonePick
          ? { base: state.zonePick.base ? [...state.zonePick.base] : null, zoneId: state.zonePick.zoneId, name: state.zonePick.name } : null,
        histPick: keepSelection && state.histPick
          ? { base: state.histPick.base ? [...state.histPick.base] : null, keys: [...state.histPick.keys] } : null,
      },
    };
    // Keep "</script>" and line separators from ending/breaking the inline
    // script early: JSON-escape them inside the data, and escape the slash in
    // any "</script" text inside the source (identical meaning in JS).
    const json = JSON.stringify(embed)
      .replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    // The standalone build (build/build-standalone.mjs) inlines the
    // (obfuscated) app as <script id="appScript"> -- copy that text as-is,
    // since obfuscator helpers live outside this function. From the plain
    // dev page (external js/app.js), fall back to this function's source.
    const inlineApp = document.getElementById('appScript');
    const src = inlineApp && inlineApp.textContent.trim()
      ? inlineApp.textContent
      : `${cqcDefectMapApp.toString().replace(/<\/(script)/gi, '<\\/$1')}\ncqcDefectMapApp();`;
    const headLinks = [...document.querySelectorAll('link[rel="preconnect"], link[href*="fonts.googleapis"], link[rel="icon"]')]
      .map((n) => n.outerHTML).join('\n');
    // CDN tags on the dev page; inlined copies (data-lib) in the standalone
    // build, so a snapshot made from the build can also load new files offline.
    const libScripts = [...document.querySelectorAll('script[src^="https://"], script[data-lib]')]
      .map((n) => n.outerHTML).join('\n');
    const html = [
      '<!DOCTYPE html>',
      `<html lang="en" data-theme="${embed.settings.theme}">`,
      '<head>',
      '<meta charset="UTF-8" />',
      '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
      '<meta name="author" content="Masa Tu" />',
      `<title>${escapeHtml(`CQC Defect Map — ${fileName} (snapshot ${savedAt})`)}</title>`,
      headLinks,
      `<style id="appStyles">${el('appStyles').textContent}</style>`,
      '</head>',
      '<body>',
      PRISTINE_BODY,
      libScripts,
      `<script>window.__CQC_EMBED__ = ${json};<\/script>`,
      `<script id="appScript">\n${src}\n<\/script>`,
      '</body>',
      '</html>',
      '',
    ].join('\n');
    const stamp = savedAt.slice(0, 10).replace(/-/g, '');
    const base = fileName.replace(/\s*\(mock\)$/, '').replace(/\.[^.]+$/, '');
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}_snapshot_${stamp}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  saveHtmlBtn.addEventListener('click', saveOfflineHtml);

  // Startup path of a saved snapshot: restore settings, then feed the
  // embedded rows through the normal parse so everything renders as usual.
  function loadEmbedded(embed) {
    const s = embed.settings || {};
    for (const [id, value] of Object.entries(s.inputs || {})) {
      const node = el(id);
      if (node && value !== undefined && value !== null) node.value = value;
    }
    readInputs();
    state.gridLineColor = gridLineColorInput.value;
    state.showCoordNumbers = s.showCoordNumbers !== false;
    toggleCoordNumbersBtn.setAttribute('aria-pressed', String(state.showCoordNumbers));
    state.dieMirrorH = !!s.dieMirrorH;
    state.dieMirrorV = !!s.dieMirrorV;
    dieMirrorHBtn.setAttribute('aria-pressed', String(state.dieMirrorH));
    dieMirrorVBtn.setAttribute('aria-pressed', String(state.dieMirrorV));
    state.zoneScheme = zoneSchemeSel.value;
    state.zoneRings = Number(zoneRingsSel.value);
    state.zoneSectors = Number(zoneSectorsSel.value);
    state.zoneRankBy = zoneRankBySel.value;
    state.histSort = histSortSel.value === 'count' ? 'count' : 'value';
    state.trendDateFormat = trendDateFormatSel.value === 'iso' ? 'iso' : 'source';
    if (s.sidebarCollapsed) setSidebarCollapsed(true);
    state.dieImage = s.dieImage && s.dieImage.src ? s.dieImage : null;
    syncDieImageControls();
    state.gdsCalibratedCenterXUm = s.gdsCalibratedCenterXUm ?? null;
    state.gdsCalibratedCenterYUm = s.gdsCalibratedCenterYUm ?? null;
    // Set before parsing: the column pickers keep a previous choice that
    // still exists in the loaded headers.
    state.paretoColumn = s.paretoColumn || null;
    state.paretoGroupColumn = s.paretoGroupColumn || '';
    state.histColumn = s.histColumn || null;
    state.histGroupColumn = s.histGroupColumn || '';
    state.trendColumn = s.trendColumn || null;
    state.dateFilterColumn = s.dateFilterColumn || null;
    state.dateFilterYears = new Set(
      Array.isArray(s.dateFilterYears) ? s.dateFilterYears.map(String)
        : (s.dateFilterYear ? [String(s.dateFilterYear)] : [])
    );
    state.dateFilterMonths = new Set(
      Array.isArray(s.dateFilterMonths) ? s.dateFilterMonths.map(String)
        : (s.dateFilterMonth ? [String(s.dateFilterMonth)] : [])
    );
    if (s.theme === 'dark' || s.theme === 'light') applyTheme(s.theme);

    const headers = embed.data.headers;
    const rows = embed.data.rows.map((arr) => Object.fromEntries(headers.map((h, i) => [h, arr[i]])));
    csvEncodingField.hidden = true;
    dropzoneLabel.textContent = 'Replace file';
    csvFileName.textContent = `${embed.fileName}${SNAPSHOT_TAG}${embed.savedAt}`;
    handleParsedCsv(rows, headers);

    if (s.selection && s.selection.length) {
      state.selectedDefects = new Set(s.selection.filter((id) => state.recordsById.has(id)));
      state.paretoPick = s.paretoPick
        ? { base: s.paretoPick.base ? new Set(s.paretoPick.base) : null, labels: new Set(s.paretoPick.labels) } : null;
      state.zonePick = s.zonePick
        ? { base: s.zonePick.base ? new Set(s.zonePick.base) : null, zoneId: s.zonePick.zoneId, name: s.zonePick.name } : null;
      state.histPick = s.histPick
        ? { base: s.histPick.base ? new Set(s.histPick.base) : null, keys: new Set(s.histPick.keys) } : null;
      refreshSelectionViews({ keepParetoPick: true, keepZonePick: true, keepHistPick: true });
    }
  }

  // In a saved snapshot opened offline the CDN parsers didn't load; viewing
  // the embedded data doesn't need them, only loading a different file does.
  function parserMissing(name) {
    if (typeof window[name] !== 'undefined') return false;
    showCsvError('Loading a new file needs an internet connection the first time (the CSV/XLSX parser library could not be loaded). The data already in this page still works offline.');
    return true;
  }

  // Minimal RFC 4180 CSV writer, so Export CSV also works offline.
  function toCsv(headers, rows) {
    const cell = (v) => {
      const str = v === null || v === undefined ? '' : String(v);
      return /[",\r\n]/.test(str) || /^\s|\s$/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    return [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  }

  /* ===================== Render orchestration ===================== */
  function render() {
    renderWafer();
    updateDieSizeHint();
    if (state.records.length) renderDieDetail();
    renderZonal();
    renderHistogram();
    renderPareto();
    renderTrend();
  }

  /* ===================== Init ===================== */
  appVersionInfo.textContent = `Version ${APP_VERSION} · Updated ${APP_UPDATED}`;
  initTheme();
  if (EMBED && EMBED.data) loadEmbedded(EMBED);
  else render();
}
cqcDefectMapApp();
