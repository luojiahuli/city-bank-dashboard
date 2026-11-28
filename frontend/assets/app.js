/* 城商行进度看板 — static, no external API calls. */
(function () {
  "use strict";

  const CATEGORY = {
    policy: { label: "政策", color: "#71517e" },
    compliance: { label: "合规", color: "#b0442f" },
    financial: { label: "财报", color: "#1f6f63" },
    it: { label: "IT投入", color: "#2f5f86" },
    recruit: { label: "招聘", color: "#a67c2e" },
    tender: { label: "标书", color: "#6e5a3a" },
    case: { label: "案例", color: "#3c6b4f" }
  };
  const CATEGORY_ORDER = ["policy", "compliance", "financial", "it", "recruit", "tender", "case"];
  const REGION_COLOR = {
    "华北": "#a94f39", "东北": "#8a6a3f", "华东": "#1f6f63",
    "华中": "#a67c2e", "华南": "#71517e", "西南": "#2f5f86", "西北": "#7b5b4a"
  };
  const FONT = 'Inter, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif';
  const MONO = '"SFMono-Regular", "JetBrains Mono", Menlo, monospace';

  const state = {
    view: "overview",
    meta: null,
    banks: [],
    intel: [],
    bankById: {},
    bankByName: {},
    provinceByName: {},
    regionByName: {},
    mapMetric: "asset",
    selectedProvince: null,
    selectedRegion: null,
    filters: { q: "", region: "", province: "", tier: "", listed: "" },
    sort: { key: "rank_asset", dir: 1 },
    intelFilters: { category: "all", region: "", range: "all", q: "" },
    rendered: {},
    charts: {}
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function safeUrl(url) {
    return /^https?:\/\//i.test(url || "") ? url : "#";
  }
  function num(value, digits = 0) {
    if (value == null || Number.isNaN(value)) return "—";
    return Number(value).toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function money(value, digits = 2) {
    if (value == null || Number.isNaN(value)) return "—";
    if (Math.abs(value) >= 10000) return (value / 10000).toFixed(digits) + "万亿";
    return num(value, Math.abs(value) >= 1000 ? 0 : 1) + "亿";
  }
  function pct(value, digits = 2) {
    return value == null ? "—" : Number(value).toFixed(digits) + "%";
  }
  function shortProvince(name) {
    return (name || "")
      .replace("维吾尔自治区", "").replace("壮族自治区", "").replace("回族自治区", "")
      .replace("自治区", "").replace("省", "").replace("市", "");
  }
  function monthKey(date) { return (date || "").slice(0, 7); }
  function dayOf(date) { return (date || "").slice(8, 10) || "—"; }
  function ymOf(date) { return (date || "").slice(0, 7).replace("-", ".") || "—"; }
  function ymd(date) { return (date || "").replace(/-/g, "."); }
  function daysAgo(date, asOf) {
    const a = Date.parse(date + "T00:00:00");
    const b = Date.parse(asOf + "T00:00:00");
    return Math.round((b - a) / 86400000);
  }
  function debounce(fn, wait) {
    let t;
    return function () {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, arguments), wait);
    };
  }
  function chartOf(id) {
    if (!state.charts[id]) {
      const el = document.getElementById(id);
      if (!el) return null;
      state.charts[id] = echarts.init(el, null, { renderer: "canvas" });
    }
    return state.charts[id];
  }
  function resizeCharts() {
    Object.values(state.charts).forEach(c => { try { c.resize(); } catch (e) {} });
  }

  const baseTooltip = {
    backgroundColor: "#191a1c",
    borderWidth: 0,
    padding: [9, 12],
    textStyle: { color: "#faf7f0", fontFamily: FONT, fontSize: 11 },
    extraCssText: "box-shadow:none;"
  };

  function getJSON(url, tries = 2, timeout = 20000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    return fetch(url, { signal: ctrl.signal }).then(r => {
      if (!r.ok) throw new Error(url + " " + r.status);
      return r.json();
    }).then(data => {
      clearTimeout(timer);
      return data;
    }).catch(err => {
      clearTimeout(timer);
      if (tries <= 1) throw err;
      return new Promise(resolve => setTimeout(resolve, 700)).then(() => getJSON(url, tries - 1, timeout));
    });
  }

  function loadData() {
    const early = window.__CITY_BANK_DATA__ || {};
    const request = (key, url) =>
      (early[key] || Promise.reject(new Error("no prefetch"))).catch(() => getJSON(url, 3));
    return Promise.allSettled([
      request("meta", "data/meta.json"),
      request("banks", "data/banks.json"),
      request("intel", "data/intel.json")
    ]).then(([meta, banks, intel]) => {
      if (meta.status !== "fulfilled" || banks.status !== "fulfilled") {
        throw new Error("core data failed");
      }
      state.meta = meta.value;
      state.banks = banks.value;
      state.intel = intel.status === "fulfilled" ? intel.value : [];
      state.banks.forEach(b => {
        state.bankById[b.id] = b;
        state.bankByName[b.short_name] = b;
        state.bankByName[b.name] = b;
      });
      state.meta.regions.forEach(r => { state.regionByName[r.name] = r; });
      state.meta.provinces.forEach(p => { state.provinceByName[p.name] = p; });
      if (intel.status !== "fulfilled") showLoadNotice("情报数据加载失败，其余内容仍可浏览。", false);
    });
  }

  function loadGeo() {
    return getJSON("data/china.json", 2, 45000).then(geo => {
      state.geo = geo;
      echarts.registerMap("china", geo);
    });
  }

  function showLoadNotice(message, retry) {
    if (document.getElementById("loadNotice")) return;
    const el = document.createElement("div");
    el.id = "loadNotice";
    el.setAttribute("role", "status");
    el.style.cssText = "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:80;max-width:calc(100vw - 32px);padding:10px 12px;border:1px solid #d5cdbf;background:#faf7f0;color:#3b3a36;font-size:12px;line-height:1.5;box-shadow:0 8px 30px rgba(25,26,28,.12);display:flex;gap:14px;align-items:center";
    el.innerHTML = `<span>${esc(message)}</span>${retry ? `<button type="button" style="border:0;background:#191a1c;color:#faf7f0;padding:6px 12px;cursor:pointer;font-size:11px;white-space:nowrap">重试</button>` : ""}`;
    el.querySelector("button")?.addEventListener("click", () => location.reload());
    document.body.appendChild(el);
    if (retry) return;
    setTimeout(() => el.remove(), 12000);
  }

  /* ================= navigation ================= */

  function switchView(view, options) {
    options = options || {};
    if (!state.meta) return;
    if (!["overview", "regions", "banks", "intel"].includes(view)) view = "overview";
    state.view = view;
    $$(".view").forEach(el => el.classList.toggle("is-active", el.id === "view-" + view));
    $$(".nav-btn").forEach(btn => btn.classList.toggle("is-active", btn.dataset.view === view));
    if (location.hash !== "#" + view) history.replaceState(null, "", "#" + view);
    state.rendered[view] = true;
    if (view === "regions") renderRegions();
    if (view === "banks") renderBankTable();
    if (view === "intel") renderIntel();
    if (options.scroll !== false) window.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(resizeCharts, 80);
  }

  function bindNav() {
    $$(".nav-btn").forEach(btn => btn.addEventListener("click", () => switchView(btn.dataset.view)));
    $$("[data-jump]").forEach(btn => btn.addEventListener("click", () => switchView(btn.dataset.jump)));
    window.addEventListener("hashchange", () => {
      const v = location.hash.replace("#", "");
      if (v && v !== state.view) switchView(v, { scroll: false });
    });
    window.addEventListener("resize", debounce(resizeCharts, 150));
  }

  /* ================= overview ================= */

  function renderOverview() {
    const o = state.meta.overall;
    const topIntel = state.intel.slice(0, 3);

    $("#asOfDate").textContent = state.meta.as_of;
    $("#heroIntelCount").textContent = o.intel_total;
    $("#heroIntelDate").textContent = (o.intel_latest_date || "").slice(5).replace("-", ".");
    $("#briefDate").textContent = "2026.11";

    $("#heroIntel").innerHTML = topIntel.map(i => `
      <li data-intel="${esc(i.id)}">
        <time>${esc(i.date.slice(5).replace("-", "."))}</time>
        <div>
          <b>${esc(i.title)}</b>
          <span>${esc(CATEGORY[i.category].label)} · ${esc(i.source)}</span>
        </div>
      </li>`).join("");

    $("#heroIntel").addEventListener("click", e => {
      const li = e.target.closest("[data-intel]");
      if (!li) return;
      switchView("intel", { scroll: false });
      setTimeout(() => {
        const target = document.getElementById("intel-" + li.dataset.intel);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
          target.classList.add("is-target");
          setTimeout(() => target.classList.remove("is-target"), 1800);
        }
      }, 100);
    });

    const kpis = [
      { label: "总资产", value: (o.asset_total / 10000).toFixed(2), unit: "万亿", note: "121 家有财报数据", accent: true },
      { label: "营业收入", value: (o.revenue_total / 10000).toFixed(2), unit: "万亿", note: "最近可得年度口径" },
      { label: "净利润", value: num(o.profit_total, 0), unit: "亿", note: "加权不良率 " + pct(o.npl_weighted) },
      { label: "加权不良率", value: Number(o.npl_weighted).toFixed(2), unit: "%", note: "按贷款余额加权" },
      { label: "2026 罚单", value: num(o.penalty_2026_count, 0), unit: "笔", note: "已匹配至法人" },
      { label: "公开情报", value: num(o.intel_total, 0), unit: "条", note: "7 类 · 最新 " + ymd(o.intel_latest_date).slice(5) }
    ];
    $("#kpiStrip").innerHTML = kpis.map(k => `
      <div class="kpi${k.accent ? " is-accent" : ""}">
        <div class="kpi-label">${esc(k.label)}</div>
        <div class="kpi-value">${esc(k.value)}<small>${esc(k.unit)}</small></div>
        <div class="kpi-note">${esc(k.note)}</div>
      </div>`).join("");

    state.selectedProvince = state.selectedProvince || (state.meta.provinces[0] && state.meta.provinces[0].name);
    renderMap();
    renderRegionRank();
    renderProvinceFocus();
    renderRegionLegend();
    renderQualityScatter();
    renderProvinceBar();
    renderLeaderTable();
    renderCoverage();
    renderTierDonut();

    $$("#mapMetric button").forEach(btn => btn.addEventListener("click", () => {
      state.mapMetric = btn.dataset.metric;
      $$("#mapMetric button").forEach(b => b.classList.toggle("is-active", b === btn));
      renderMap();
    }));
  }

  function metricValue(p) {
    switch (state.mapMetric) {
      case "profit": return p.profit_total;
      case "count": return p.bank_count;
      case "intel": return p.intel_count;
      case "penalty": return p.penalty_2026_count;
      default: return p.asset_total / 10000;
    }
  }
  function metricText(p) {
    switch (state.mapMetric) {
      case "profit": return money(p.profit_total);
      case "count": return p.bank_count + " 家";
      case "intel": return p.intel_count + " 条";
      case "penalty": return p.penalty_2026_count + " 笔";
      default: return (p.asset_total / 10000).toFixed(2) + " 万亿";
    }
  }
  function metricLabel() {
    return { asset: "总资产（万亿）", profit: "净利润（亿元）", count: "机构数", intel: "情报条数", penalty: "2026 罚单" }[state.mapMetric];
  }

  function renderMap() {
    if (!state.geo) return;
    const chart = chartOf("chinaMap");
    if (!chart) return;
    const data = state.meta.provinces.map(p => ({ name: p.name, value: metricValue(p) }));
    const values = data.map(d => d.value).filter(v => v != null);
    const max = Math.max.apply(null, values.concat([1]));
    const min = 0;
    const fmt = m => state.mapMetric === "asset" ? m.toFixed(1) + "万亿"
      : state.mapMetric === "profit" ? num(m, 0) + "亿"
      : state.mapMetric === "count" ? m + "家"
      : state.mapMetric === "intel" ? m + "条" : m + "笔";

    chart.setOption({
      animationDuration: 700,
      tooltip: Object.assign({}, baseTooltip, {
        trigger: "item",
        formatter: params => {
          const p = state.provinceByName[params.name];
          if (!p) return `<b>${esc(shortProvince(params.name))}</b><br><span style="opacity:.65">暂无城商行数据</span>`;
          return `<div style="font-family:${FONT};min-width:180px">
            <div style="font-size:13px;margin-bottom:6px"><b>${esc(shortProvince(p.name))}</b>
              <span style="opacity:.55;margin-left:6px">${esc(p.region)}</span></div>
            <div style="display:grid;grid-template-columns:auto auto;gap:4px 18px;font-family:${MONO};font-size:10px">
              <span style="opacity:.55">总资产</span><span style="text-align:right">${(p.asset_total / 10000).toFixed(2)}万亿</span>
              <span style="opacity:.55">净利润</span><span style="text-align:right">${money(p.profit_total)}</span>
              <span style="opacity:.55">机构数</span><span style="text-align:right">${p.bank_count}家</span>
              <span style="opacity:.55">加权不良</span><span style="text-align:right">${pct(p.npl_weighted)}</span>
              <span style="opacity:.55">情报</span><span style="text-align:right">${p.intel_count}条</span>
            </div>
            <div style="margin-top:6px;font-size:10px;opacity:.6">最大机构：${esc(p.top_bank || "—")}</div>
          </div>`;
        }
      }),
      visualMap: {
        min: min,
        max: max,
        left: 16,
        bottom: 18,
        itemWidth: 9,
        itemHeight: 84,
        text: [fmt(max), fmt(min)],
        textStyle: { color: "#6f695d", fontFamily: MONO, fontSize: 9 },
        inRange: { color: ["#ece4d2", "#ddc3a8", "#c98f70", "#a94f39", "#6f2015"] },
        calculable: false
      },
      series: [{
        name: metricLabel(),
        type: "map",
        map: "china",
        roam: false,
        zoom: 1.18,
        center: [104.2, 36.2],
        top: 8,
        bottom: 8,
        label: { show: false },
        itemStyle: { areaColor: "#ece4d2", borderColor: "#faf7f0", borderWidth: 1.2 },
        emphasis: {
          label: { show: true, color: "#191a1c", fontFamily: FONT, fontSize: 10, fontWeight: "bold" },
          itemStyle: { areaColor: "#cf9a7d", borderColor: "#191a1c", borderWidth: 1 }
        },
        select: { label: { show: true, color: "#191a1c", fontSize: 10 }, itemStyle: { areaColor: "#c3472e" } },
        data: data
      }]
    }, true);

    if (!chart.__bound) {
      chart.__bound = true;
      chart.on("click", params => {
        if (state.provinceByName[params.name]) {
          state.selectedProvince = params.name;
          renderProvinceFocus();
          renderRegionRank();
        }
      });
    }
    $("#mapCaption").textContent = "颜色越深，" + metricLabel() + "越大";
  }

  function renderRegionRank() {
    const rows = state.meta.regions.slice().sort((a, b) => b.asset_total - a.asset_total);
    const max = Math.max.apply(null, rows.map(r => r.asset_total));
    $("#regionRank").innerHTML = rows.map((r, i) => `
      <div class="rank-row" data-region="${esc(r.name)}">
        <span class="rank-idx">${String(i + 1).padStart(2, "0")}</span>
        <span class="rank-name">${esc(r.name)} <span style="color:var(--muted-2);font-size:9.5px">${r.bank_count}家</span></span>
        <span class="rank-val">${(r.asset_total / 10000).toFixed(2)}万亿</span>
        <span class="rank-bar"><i style="width:${(r.asset_total / max * 100).toFixed(1)}%"></i></span>
      </div>`).join("");
    $$("#regionRank .rank-row").forEach(row => row.addEventListener("click", () => {
      state.selectedRegion = row.dataset.region;
      switchView("regions");
    }));
  }

  function renderProvinceFocus() {
    const p = state.provinceByName[state.selectedProvince];
    const box = $("#provinceFocus");
    if (!p) {
      box.innerHTML = `<div class="focus-empty">选择地图上的省份，查看机构、资产与情报分布。</div>`;
      return;
    }
    box.innerHTML = `
      <div class="focus-top">
        <h3>${esc(shortProvince(p.name))}</h3>
        <span>${esc(p.region)} · ${p.bank_count} 家</span>
      </div>
      <dl class="focus-grid">
        <div><dt>总资产</dt><dd>${(p.asset_total / 10000).toFixed(2)}万亿</dd></div>
        <div><dt>净利润</dt><dd>${money(p.profit_total)}</dd></div>
        <div><dt>加权不良率</dt><dd>${pct(p.npl_weighted)}</dd></div>
        <div><dt>资本充足率</dt><dd>${pct(p.capital_weighted)}</dd></div>
        <div><dt>公开情报</dt><dd>${p.intel_count} 条</dd></div>
        <div><dt>2026 罚单</dt><dd>${p.penalty_2026_count} 笔</dd></div>
      </dl>
      <div style="font-size:10px;color:var(--muted);margin-top:10px">最大机构：${esc(p.top_bank || "—")}</div>
      <a class="focus-link" href="#banks" data-province="${esc(p.name)}">查看该省银行 →</a>`;
    $(".focus-link", box).addEventListener("click", e => {
      e.preventDefault();
      openBanksForProvince(p.name);
    });
  }

  function openBanksForProvince(province) {
    state.filters.province = province;
    state.filters.region = "";
    $("#bankRegion").value = "";
    syncProvinceOptions();
    $("#bankProvince").value = province;
    switchView("banks");
    renderBankTable();
  }

  function renderRegionLegend() {
    $$("[data-legend=region]").forEach(el => {
      el.innerHTML = Object.keys(REGION_COLOR).map(r => `<span><i style="background:${REGION_COLOR[r]}"></i>${esc(r)}</span>`).join("");
    });
  }

  function renderQualityScatter() {
    const chart = chartOf("qualityScatter");
    if (!chart) return;
    const rows = state.banks.filter(b => b.asset != null && b.npl_ratio != null);
    const maxProfit = Math.max.apply(null, rows.map(b => b.profit || 0).concat([1]));
    const data = rows.map(b => ({
      name: b.short_name,
      value: [b.asset, b.npl_ratio, b.profit || 0],
      symbolSize: 6 + Math.sqrt((b.profit || 0) / maxProfit) * 28,
      itemStyle: { color: REGION_COLOR[b.region] || "#6f695d", opacity: .78, borderColor: "#faf7f0", borderWidth: .6 },
      label: { show: b.npl_ratio >= 4, formatter: b.short_name, position: "top", distance: 4, fontSize: 9, color: "#8c3a28", fontFamily: FONT },
      bank: b
    }));
    const maxAsset = Math.max.apply(null, rows.map(b => b.asset));
    const maxNpl = Math.ceil(Math.max.apply(null, rows.map(b => b.npl_ratio)) + 0.5);
    chart.setOption({
      animationDuration: 700,
      grid: { left: 48, right: 22, top: 22, bottom: 34 },
      tooltip: Object.assign({}, baseTooltip, {
        trigger: "item",
        formatter: p => {
          const b = p.data.bank;
          return `<b>${esc(b.short_name)}</b><br><span style="font-family:${MONO};font-size:10px">${esc(b.province)} · 资产 ${money(b.asset)}<br>不良 ${pct(b.npl_ratio)} · 净利润 ${money(b.profit)}</span>`;
        }
      }),
      xAxis: {
        type: "log", logBase: 10, min: 100, max: Math.pow(10, Math.ceil(Math.log10(maxAsset))),
        axisLine: { lineStyle: { color: "#d5cdbf" } }, axisTick: { show: false },
        splitLine: { lineStyle: { color: "#e3dccf", type: "dashed" } },
        axisLabel: { color: "#928b7d", fontSize: 9, fontFamily: MONO, formatter: v => v >= 10000 ? (v / 10000) + "万亿" : v + "亿" }
      },
      yAxis: {
        type: "value", name: "不良率 %", min: 0, max: maxNpl,
        nameTextStyle: { color: "#928b7d", fontSize: 9, fontFamily: MONO },
        axisLine: { show: false }, axisTick: { show: false },
        splitLine: { lineStyle: { color: "#e3dccf", type: "dashed" } },
        axisLabel: { color: "#928b7d", fontSize: 9, fontFamily: MONO }
      },
      series: [{
        type: "scatter",
        data: data,
        labelLayout: { hideOverlap: true, moveOverlap: "shiftY" },
        emphasis: { focus: "self", itemStyle: { opacity: 1, borderColor: "#191a1c", borderWidth: 1 } },
        markLine: {
          silent: true, symbol: "none",
          lineStyle: { color: "#b0442f", type: "dashed", width: 1, opacity: .5 },
          label: { formatter: "不良率 2%", position: "insideEndTop", color: "#b0442f", fontSize: 9, fontFamily: MONO, padding: [0, 3] },
          data: [{ yAxis: 2 }]
        }
      }]
    }, true);
  }

  function renderProvinceBar() {
    const chart = chartOf("provinceBar");
    if (!chart) return;
    const rows = state.meta.provinces.slice(0, 15).slice().sort((a, b) => a.asset_total - b.asset_total);
    chart.setOption({
      animationDuration: 700,
      grid: { left: 58, right: 48, top: 8, bottom: 22 },
      tooltip: Object.assign({}, baseTooltip, {
        trigger: "item",
        formatter: p => {
          const d = state.provinceByName[p.name];
          return `<b>${esc(shortProvince(p.name))}</b><br><span style="font-family:${MONO};font-size:10px">资产 ${(d.asset_total / 10000).toFixed(2)}万亿 · ${d.bank_count}家<br>净利润 ${money(d.profit_total)} · 不良 ${pct(d.npl_weighted)}</span>`;
        }
      }),
      xAxis: { type: "value", show: false },
      yAxis: {
        type: "category",
        data: rows.map(r => shortProvince(r.name)),
        axisLine: { show: false }, axisTick: { show: false },
        axisLabel: { color: "#3b3a36", fontSize: 10, fontFamily: FONT }
      },
      series: [{
        type: "bar",
        barWidth: 11,
        data: rows.map(r => ({
          name: r.name,
          value: r.asset_total / 10000,
          itemStyle: { color: REGION_COLOR[r.region] || "#6f695d", opacity: .82 }
        })),
        label: { show: true, position: "right", color: "#3b3a36", fontSize: 9, fontFamily: MONO, formatter: p => p.value.toFixed(2) },
        emphasis: { itemStyle: { opacity: 1 } }
      }]
    }, true);
    if (!chart.__bound) {
      chart.__bound = true;
      chart.on("click", p => {
        if (state.provinceByName[p.name]) openBanksForProvince(p.name);
      });
    }
  }

  function renderLeaderTable() {
    const rows = state.banks.slice().sort((a, b) => (b.asset || 0) - (a.asset || 0)).slice(0, 12);
    const tbody = $("#leaderTable tbody");
    tbody.innerHTML = rows.map(b => `
      <tr class="clickable" data-bank="${esc(b.id)}">
        <td class="col-rank">${String(b.rank_asset).padStart(2, "0")}</td>
        <td class="bank-name-cell">${esc(b.short_name)}${b.listed ? ` <span class="pill">${esc(b.listed)}</span>` : ""}<small>${esc(b.city || "")}</small></td>
        <td>${esc(b.region)} / ${esc(shortProvince(b.province))}</td>
        <td class="num">${money(b.asset)}</td>
        <td class="num">${money(b.revenue, 1)}</td>
        <td class="num">${money(b.profit, 1)}</td>
        <td class="num${b.npl_ratio > 2 ? " hot" : ""}">${pct(b.npl_ratio)}</td>
        <td class="num">${pct(b.capital_adequacy)}</td>
        <td class="num">${b.tech_spend_2025 != null ? esc(b.tech_spend_2025) + "亿" : "—"}</td>
        <td class="num">${b.intel_count ? `<span class="pill hot">${b.intel_count}</span>` : "—"}</td>
      </tr>`).join("");
    bindRowOpen(tbody);
  }

  function renderCoverage() {
    const o = state.meta.overall;
    const penaltyCoverage = state.banks.filter(b => b.penalty_count > 0).length;
    const rows = [
      { label: "财报数据", value: o.with_financial, total: o.bank_count, note: "资产 + 营收" },
      { label: "风险指标", value: o.with_risk, total: o.bank_count, note: "不良率" },
      { label: "处罚匹配", value: penaltyCoverage, total: o.bank_count, note: "公开处罚记录" },
      { label: "IT 招投标", value: o.tender_signals, total: o.bank_count, note: `公开公告 ${o.tender_items} 条` },
      { label: "情报覆盖", value: o.bank_intel_coverage, total: o.bank_count, note: "有至少一条情报" },
      { label: "科技投入披露", value: o.tech_signals, total: o.bank_count, note: "2025 年报金额" }
    ];
    $("#coverageBars").innerHTML = rows.map(r => {
      const p = r.value / r.total * 100;
      return `<div class="progress-row">
        <div class="progress-top"><b>${esc(r.label)}</b><span>${r.value}/${r.total} · ${p.toFixed(1)}%</span></div>
        <div class="progress-track"><i style="width:${p.toFixed(1)}%"></i></div>
        <div style="font-size:9.5px;color:var(--muted-2);margin-top:4px">${esc(r.note)}</div>
      </div>`;
    }).join("") + `<p class="progress-note">缺失字段保持为空，不做推算。科技投入仅 9 家披露；处罚与情报覆盖取决于公开记录，未覆盖不等于零。</p>`;
  }

  function renderTierDonut() {
    const chart = chartOf("tierDonut");
    if (!chart) return;
    const order = ["万亿以上", "5000-10000", "1000-5000", "300-1000", "300以下", "未披露"];
    const colors = ["#6f2015", "#a94f39", "#c98f70", "#d8b99a", "#e8dac6", "#d5cdbf"];
    const counts = state.meta.overall.asset_tiers;
    const data = order.filter(k => counts[k]).map((k, i) => ({
      name: k, value: counts[k], itemStyle: { color: colors[order.indexOf(k)] }
    }));
    chart.setOption({
      tooltip: Object.assign({}, baseTooltip, { trigger: "item", formatter: p => `${esc(p.name)}<br>${p.value} 家 · ${p.percent}%` }),
      legend: {
        orient: "vertical", right: 6, top: "center", itemWidth: 8, itemHeight: 8,
        textStyle: { color: "#6f695d", fontSize: 10, fontFamily: FONT }
      },
      series: [{
        type: "pie",
        radius: ["52%", "76%"],
        center: ["34%", "50%"],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: "#faf7f0", borderWidth: 2 },
        label: { show: false },
        emphasis: { label: { show: true, formatter: "{c}家", fontSize: 13, fontFamily: MONO, color: "#191a1c" } },
        data: data
      }]
    }, true);
  }

  /* ================= regions ================= */

  function renderRegions() {
    const meta = state.meta;
    if (state.selectedRegion && state.regionByName[state.selectedRegion]) {
      // keep active
    } else {
      state.selectedRegion = meta.regions.slice().sort((a, b) => b.asset_total - a.asset_total)[0].name;
    }
    const maxAsset = Math.max.apply(null, meta.regions.map(r => r.asset_total));
    $("#regionCards").innerHTML = meta.regions.map(r => `
      <article class="region-card${r.name === state.selectedRegion ? " is-active" : ""}" data-region="${esc(r.name)}">
        <h3>${esc(r.name)}</h3>
        <div class="region-sub">${r.bank_count} 家城商行 · ${r.intel_count} 条情报</div>
        <div class="region-asset">${(r.asset_total / 10000).toFixed(2)}<small> 万亿元</small></div>
        <div class="region-meta">
          <span>净利 <b>${money(r.profit_total)}</b></span>
          <span>不良 <b>${pct(r.npl_weighted)}</b></span>
          <span>资本 <b>${pct(r.capital_weighted)}</b></span>
        </div>
        <div class="region-top">头部：${esc(r.top_banks.slice(0, 3).join("、"))}</div>
        <div class="rank-bar" style="margin-top:10px"><i style="width:${(r.asset_total / maxAsset * 100).toFixed(1)}%"></i></div>
      </article>`).join("");

    $$("#regionCards .region-card").forEach(card => card.addEventListener("click", () => {
      state.selectedRegion = card.dataset.region;
      renderRegions();
    }));

    renderRegionCompare();
    renderRegionQuality();
    populateProvinceRegionFilter();
    $("#provinceRegion").value = state.selectedRegion || "";
    renderProvinceTable();
  }

  function renderRegionCompare() {
    const chart = chartOf("regionCompare");
    if (!chart) return;
    const rows = state.meta.regions;
    chart.setOption({
      animationDuration: 700,
      grid: { left: 52, right: 58, top: 42, bottom: 28 },
      legend: {
        top: 2, left: 0, itemWidth: 10, itemHeight: 8,
        textStyle: { color: "#6f695d", fontSize: 10, fontFamily: FONT },
        data: ["总资产", "净利润", "营收"]
      },
      tooltip: Object.assign({}, baseTooltip, {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: params => {
          const r = state.regionByName[params[0].axisValue];
          return `<b>${esc(params[0].axisValue)}</b><br><span style="font-family:${MONO};font-size:10px">资产 ${(r.asset_total / 10000).toFixed(2)}万亿<br>营收 ${money(r.revenue_total)} · 净利 ${money(r.profit_total)}<br>不良 ${pct(r.npl_weighted)} · 资本 ${pct(r.capital_weighted)}</span>`;
        }
      }),
      xAxis: {
        type: "category", data: rows.map(r => r.name),
        axisLine: { lineStyle: { color: "#d5cdbf" } }, axisTick: { show: false },
        axisLabel: { color: "#3b3a36", fontSize: 10, fontFamily: FONT }
      },
      yAxis: [
        {
          type: "value", name: "万亿", nameTextStyle: { color: "#928b7d", fontSize: 9, fontFamily: MONO },
          axisLine: { show: false }, axisTick: { show: false },
          splitLine: { lineStyle: { color: "#e3dccf", type: "dashed" } },
          axisLabel: { color: "#928b7d", fontSize: 9, fontFamily: MONO }
        },
        {
          type: "value", name: "亿元", nameTextStyle: { color: "#928b7d", fontSize: 9, fontFamily: MONO },
          axisLine: { show: false }, axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { color: "#928b7d", fontSize: 9, fontFamily: MONO }
        }
      ],
      series: [
        {
          name: "总资产", type: "bar", barWidth: 16,
          itemStyle: { color: "#191a1c", opacity: .82 },
          data: rows.map(r => +(r.asset_total / 10000).toFixed(2))
        },
        {
          name: "净利润", type: "bar", yAxisIndex: 1, barWidth: 9,
          itemStyle: { color: "#c3472e", opacity: .82 },
          data: rows.map(r => Math.round(r.profit_total))
        },
        {
          name: "营收", type: "line", yAxisIndex: 1, symbol: "circle", symbolSize: 4,
          lineStyle: { color: "#1f6f63", width: 1.4, type: "dashed" },
          itemStyle: { color: "#1f6f63" },
          data: rows.map(r => Math.round(r.revenue_total))
        }
      ]
    }, true);
  }

  function renderRegionQuality() {
    const chart = chartOf("regionQuality");
    if (!chart) return;
    const rows = state.meta.regions;
    const maxAsset = Math.max.apply(null, rows.map(r => r.asset_total));
    chart.setOption({
      animationDuration: 700,
      grid: { left: 48, right: 24, top: 28, bottom: 36 },
      tooltip: Object.assign({}, baseTooltip, {
        trigger: "item",
        formatter: p => {
          const r = state.regionByName[p.name];
          return `<b>${esc(r.name)}</b><br><span style="font-family:${MONO};font-size:10px">不良 ${pct(r.npl_weighted)} · 资本 ${pct(r.capital_weighted)}<br>资产 ${(r.asset_total / 10000).toFixed(2)}万亿 · ${r.bank_count}家</span>`;
        }
      }),
      xAxis: {
        type: "value", name: "资本充足率 %", nameLocation: "middle", nameGap: 24,
        nameTextStyle: { color: "#928b7d", fontSize: 9, fontFamily: MONO },
        min: 11, max: 15,
        axisLine: { lineStyle: { color: "#d5cdbf" } }, axisTick: { show: false },
        splitLine: { lineStyle: { color: "#e3dccf", type: "dashed" } },
        axisLabel: { color: "#928b7d", fontSize: 9, fontFamily: MONO }
      },
      yAxis: {
        type: "value", name: "不良率 %", nameTextStyle: { color: "#928b7d", fontSize: 9, fontFamily: MONO },
        axisLine: { show: false }, axisTick: { show: false },
        splitLine: { lineStyle: { color: "#e3dccf", type: "dashed" } },
        axisLabel: { color: "#928b7d", fontSize: 9, fontFamily: MONO }
      },
      series: [{
        type: "scatter",
        data: rows.map(r => ({
          name: r.name,
          value: [r.capital_weighted, r.npl_weighted],
          symbolSize: 18 + Math.sqrt(r.asset_total / maxAsset) * 34,
          itemStyle: { color: REGION_COLOR[r.name], opacity: .8, borderColor: "#faf7f0", borderWidth: 1.4 },
          label: { show: true, formatter: r.name, position: "top", fontSize: 10, color: "#3b3a36", fontFamily: FONT }
        })),
        emphasis: { itemStyle: { opacity: 1, borderColor: "#191a1c", borderWidth: 1 } }
      }]
    }, true);
  }

  function populateProvinceRegionFilter() {
    const select = $("#provinceRegion");
    if (select.options.length > 1) return;
    state.meta.regions.forEach(r => {
      const opt = document.createElement("option");
      opt.value = r.name; opt.textContent = r.name;
      select.appendChild(opt);
    });
    select.addEventListener("change", () => {
      state.selectedRegion = select.value || state.selectedRegion;
      $$("#regionCards .region-card").forEach(c => c.classList.toggle("is-active", c.dataset.region === state.selectedRegion));
      renderProvinceTable();
    });
  }

  function renderProvinceTable() {
    const rows = state.meta.provinces
      .filter(p => !state.selectedRegion || p.region === state.selectedRegion)
      .slice()
      .sort((a, b) => b.asset_total - a.asset_total);
    const tbody = $("#provinceTable tbody");
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:var(--muted)">暂无数据</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map(p => `
      <tr class="clickable" data-province="${esc(p.name)}">
        <td class="bank-name-cell">${esc(shortProvince(p.name))}</td>
        <td>${esc(p.region)}</td>
        <td class="num">${p.bank_count}</td>
        <td class="num">${money(p.asset_total)}</td>
        <td class="num">${money(p.revenue_total)}</td>
        <td class="num">${money(p.profit_total)}</td>
        <td class="num${p.npl_weighted > 2 ? " hot" : ""}">${pct(p.npl_weighted)}</td>
        <td class="num">${pct(p.capital_weighted)}</td>
        <td class="num">${p.intel_count ? `<span class="pill hot">${p.intel_count}</span>` : "—"}</td>
        <td>${esc(p.top_bank || "—")}</td>
      </tr>`).join("");
    $$("#provinceTable tbody tr[data-province]").forEach(tr => tr.addEventListener("click", () => openBanksForProvince(tr.dataset.province)));
  }

  /* ================= banks ================= */

  function populateBankFilters() {
    const region = $("#bankRegion");
    const province = $("#bankProvince");
    state.meta.regions.forEach(r => {
      const opt = document.createElement("option");
      opt.value = r.name; opt.textContent = r.name; region.appendChild(opt);
    });
    state.meta.provinces.slice().sort((a, b) => a.name.localeCompare(b.name, "zh")).forEach(p => {
      const opt = document.createElement("option");
      opt.value = p.name; opt.textContent = shortProvince(p.name); province.appendChild(opt);
    });

    region.addEventListener("change", () => {
      state.filters.region = region.value;
      syncProvinceOptions();
      renderBankTable();
    });
    province.addEventListener("change", () => { state.filters.province = province.value; renderBankTable(); });
    $("#bankTier").addEventListener("change", e => { state.filters.tier = e.target.value; renderBankTable(); });
    $("#bankListed").addEventListener("change", e => { state.filters.listed = e.target.value; renderBankTable(); });
    $("#bankSearch").addEventListener("input", debounce(e => { state.filters.q = e.target.value.trim(); renderBankTable(); }, 120));
    $("#bankReset").addEventListener("click", resetBankFilters);
    $$("#bankTable th.sortable").forEach(th => th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (state.sort.key === key) state.sort.dir *= -1;
      else state.sort = { key, dir: key === "short_name" || key === "region" || key === "province" ? 1 : -1 };
      renderBankTable();
    }));
  }

  function syncProvinceOptions() {
    const select = $("#bankProvince");
    const current = select.value;
    Array.from(select.querySelectorAll("option[data-region]")).forEach(o => o.remove());
    const provinces = state.meta.provinces
      .filter(p => !state.filters.region || p.region === state.filters.region)
      .slice().sort((a, b) => a.name.localeCompare(b.name, "zh"));
    provinces.forEach(p => {
      const opt = document.createElement("option");
      opt.value = p.name; opt.textContent = shortProvince(p.name); opt.dataset.region = p.region;
      select.appendChild(opt);
    });
    if (!provinces.some(p => p.name === current)) {
      select.value = "";
      state.filters.province = "";
    }
  }

  function resetBankFilters() {
    state.filters = { q: "", region: "", province: "", tier: "", listed: "" };
    $("#bankSearch").value = "";
    $("#bankRegion").value = "";
    $("#bankProvince").value = "";
    $("#bankTier").value = "";
    $("#bankListed").value = "";
    syncProvinceOptions();
    renderBankTable();
  }

  function filteredBanks() {
    const f = state.filters;
    const q = f.q.toLowerCase();
    let rows = state.banks.filter(b => {
      if (f.region && b.region !== f.region) return false;
      if (f.province && b.province !== f.province) return false;
      if (f.tier && (b.asset_tier || "未披露") !== f.tier) return false;
      if (f.listed === "listed" && !b.listed) return false;
      if (f.listed === "unlisted" && b.listed) return false;
      if (q) {
        const hay = [b.short_name, b.name, b.city, b.province, b.region, (b.business_tags || []).join(" ")].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const { key, dir } = state.sort;
    rows.sort((a, b) => {
      const av = a[key], bv = b[key];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "string" || typeof bv === "string") return String(av).localeCompare(String(bv), "zh") * dir;
      return (av - bv) * dir;
    });
    return rows;
  }

  function renderBankTable() {
    const rows = filteredBanks();
    $("#bankCount").textContent = rows.length + " 家";
    $$("#bankTable th.sortable").forEach(th => {
      th.classList.toggle("is-sorted", th.dataset.sort === state.sort.key);
      th.classList.toggle("asc", th.dataset.sort === state.sort.key && state.sort.dir === 1);
    });
    const tbody = $("#bankTable tbody");
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="12" style="text-align:center;color:var(--muted);padding:36px">没有符合条件的银行</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map(b => `
      <tr class="clickable" data-bank="${esc(b.id)}">
        <td class="col-rank">${String(b.rank_asset).padStart(2, "0")}</td>
        <td class="bank-name-cell">${esc(b.short_name)}${b.listed ? ` <span class="pill">${esc(b.listed)}</span>` : ""}<small>${esc(b.city || "")}</small></td>
        <td>${esc(b.region)}</td>
        <td>${esc(shortProvince(b.province))}</td>
        <td class="num">${money(b.asset)}</td>
        <td class="num">${money(b.revenue, 1)}</td>
        <td class="num">${money(b.profit, 1)}</td>
        <td class="num${b.npl_ratio > 2 ? " hot" : ""}">${pct(b.npl_ratio)}</td>
        <td class="num">${pct(b.capital_adequacy)}</td>
        <td class="num">${b.tech_spend_2025 != null ? esc(b.tech_spend_2025) + "亿" : "—"}</td>
        <td class="num">${b.intel_count ? `<span class="pill hot">${b.intel_count}</span>` : "—"}</td>
        <td class="num${b.penalty_2026_count ? " hot" : " muted"}">${b.penalty_2026_count || 0}</td>
      </tr>`).join("");
    bindRowOpen(tbody);
  }

  function bindRowOpen(root) {
    $$("tr[data-bank]", root).forEach(tr => tr.addEventListener("click", () => {
      const b = state.bankById[tr.dataset.bank];
      if (b) openDrawer(b);
    }));
  }

  /* ================= intel ================= */

  function renderIntel() {
    if (!state.rendered.intelCharts) {
      state.rendered.intelCharts = true;
      renderIntelMonthChart();
      renderActiveBanks();
    }
    renderIntelSummary();
    renderCategoryChips();
    populateIntelRegions();
    renderIntelCoverage();
    renderIntelFeed();
  }

  function renderIntelSummary() {
    const counts = state.meta.overall.intel_category_counts;
    const total = state.meta.overall.intel_total;
    const latest = state.meta.overall.intel_latest_date;
    const reg = counts.policy + counts.compliance;
    const market = counts.it + counts.recruit + counts.tender;
    $("#intelSummary").innerHTML = `
      <div><dt>情报总数</dt><dd>${total}<small> 条</small></dd></div>
      <div><dt>最新更新</dt><dd>${ymd(latest).slice(5)}</dd></div>
      <div><dt>政策 · 合规</dt><dd>${reg}<small> 条</small></dd></div>
      <div><dt>IT · 招聘 · 标书</dt><dd>${market}<small> 条</small></dd></div>`;
  }

  function renderCategoryChips() {
    const counts = state.meta.overall.intel_category_counts;
    const total = state.meta.overall.intel_total;
    const chips = [{ key: "all", label: "全部", count: total }].concat(
      CATEGORY_ORDER.map(k => ({ key: k, label: CATEGORY[k].label, count: counts[k] }))
    );
    $("#categoryChips").innerHTML = chips.map(c => `
      <button class="cat-chip${state.intelFilters.category === c.key ? " is-active" : ""}" data-cat="${esc(c.key)}">${esc(c.label)}<b>${c.count}</b></button>`).join("");
    $$("#categoryChips .cat-chip").forEach(btn => btn.addEventListener("click", () => {
      state.intelFilters.category = btn.dataset.cat;
      $$("#categoryChips .cat-chip").forEach(b => b.classList.toggle("is-active", b === btn));
      renderIntelFeed();
    }));
  }

  function populateIntelRegions() {
    const select = $("#intelRegion");
    if (select.options.length > 1) return;
    state.meta.regions.forEach(r => {
      const opt = document.createElement("option");
      opt.value = r.name; opt.textContent = r.name;
      select.appendChild(opt);
    });
    select.addEventListener("change", () => { state.intelFilters.region = select.value; renderIntelFeed(); });
  }

  function renderIntelCoverage() {
    const o = state.meta.overall;
    const rows = [
      ["有情报的银行", `${o.bank_intel_coverage}/${o.bank_count}`],
      ["政策与合规", `${o.intel_category_counts.policy + o.intel_category_counts.compliance} 条`],
      ["采购与招聘", `${o.intel_category_counts.it + o.intel_category_counts.recruit + o.intel_category_counts.tender} 条`],
      ["IT 招投标覆盖", `${o.tender_signals}/${o.bank_count}`],
      ["落地案例", `${o.intel_category_counts.case} 条`],
      ["情报时间跨度", "2026.01—11"]
    ];
    $("#intelCoverage").innerHTML = rows.map(r => `<div class="cov-row"><span>${esc(r[0])}</span><b>${esc(r[1])}</b></div>`).join("");
  }

  function filteredIntel() {
    const f = state.intelFilters;
    const asOf = state.meta.as_of;
    const q = f.q.toLowerCase();
    return state.intel.filter(item => {
      if (f.category !== "all" && item.category !== f.category) return false;
      if (f.region && item.region !== f.region && item.region !== "全国") return false;
      if (f.range !== "all" && daysAgo(item.date, asOf) > Number(f.range)) return false;
      if (q) {
        const hay = [item.title, item.summary, item.bank_name, item.province, item.region, (item.tags || []).join(" "), item.source].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderIntelFeed() {
    const rows = filteredIntel();
    const feed = $("#intelFeed");
    if (!rows.length) {
      feed.innerHTML = `<div style="padding:50px 0;text-align:center;color:var(--muted);font-size:12px">没有符合条件的情报</div>`;
      return;
    }
    feed.innerHTML = rows.map(item => {
      const cat = CATEGORY[item.category];
      const bank = item.bank_id ? state.bankById[item.bank_id] : null;
      return `<article class="intel-item" id="intel-${esc(item.id)}">
        <div class="intel-date"><b>${esc(dayOf(item.date))}</b>${esc(ymOf(item.date))}</div>
        <div class="intel-body">
          <div class="intel-meta">
            <span class="cat-badge" data-cat="${esc(item.category)}">${esc(cat.label)}</span>
            ${bank ? `<span class="intel-bank" data-bank="${esc(bank.id)}">${esc(bank.short_name)}</span>` : `<span class="intel-bank" style="cursor:default">${esc(item.region)}</span>`}
            <span style="font-size:9.5px;color:var(--muted-2)">${esc(item.province || "全国")}</span>
          </div>
          <h3><a href="${safeUrl(item.url)}" target="_blank" rel="noopener">${esc(item.title)}</a></h3>
          <p>${esc(item.summary)}</p>
          <div class="intel-tags">${(item.tags || []).map(t => `<span>${esc(t)}</span>`).join("")}</div>
          <a class="intel-source" href="${safeUrl(item.url)}" target="_blank" rel="noopener">来源：${esc(item.source)} ↗</a>
        </div>
      </article>`;
    }).join("");
    $$("#intelFeed [data-bank]").forEach(el => el.addEventListener("click", e => {
      e.stopPropagation();
      const b = state.bankById[el.dataset.bank];
      if (b) openDrawer(b);
    }));
  }

  function renderIntelMonthChart() {
    const chart = chartOf("intelMonthChart");
    if (!chart) return;
    const months = [];
    const start = new Date("2026-01-01T00:00:00");
    for (let i = 0; i < 11; i++) {
      const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
      months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    const counts = {};
    months.forEach(m => { counts[m] = {}; CATEGORY_ORDER.forEach(c => counts[m][c] = 0); });
    state.intel.forEach(i => {
      const m = monthKey(i.date);
      if (counts[m]) counts[m][i.category] += 1;
    });
    chart.setOption({
      animationDuration: 700,
      grid: { left: 34, right: 10, top: 28, bottom: 24 },
      legend: {
        top: 0, left: 0, itemWidth: 8, itemHeight: 8, itemGap: 12,
        textStyle: { color: "#6f695d", fontSize: 9, fontFamily: FONT }
      },
      tooltip: Object.assign({}, baseTooltip, { trigger: "axis", axisPointer: { type: "shadow" } }),
      xAxis: {
        type: "category", data: months.map(m => m.slice(5) + "月"),
        axisLine: { lineStyle: { color: "#d5cdbf" } }, axisTick: { show: false },
        axisLabel: { color: "#928b7d", fontSize: 9, fontFamily: MONO }
      },
      yAxis: {
        type: "value", minInterval: 1,
        axisLine: { show: false }, axisTick: { show: false },
        splitLine: { lineStyle: { color: "#e3dccf", type: "dashed" } },
        axisLabel: { color: "#928b7d", fontSize: 9, fontFamily: MONO }
      },
      series: CATEGORY_ORDER.map(cat => ({
        name: CATEGORY[cat].label,
        type: "bar",
        stack: "total",
        barWidth: "42%",
        itemStyle: { color: CATEGORY[cat].color },
        emphasis: { focus: "series" },
        data: months.map(m => counts[m][cat])
      }))
    }, true);
  }

  function renderActiveBanks() {
    const rows = state.banks.filter(b => b.intel_count > 0)
      .slice().sort((a, b) => b.intel_count - a.intel_count || (b.asset || 0) - (a.asset || 0)).slice(0, 8);
    $("#activeBanks").innerHTML = rows.map(b => `
      <div class="active-row" data-bank="${esc(b.id)}">
        <div class="active-name">${esc(b.short_name)}<small>${esc(b.region)}</small></div>
        <span class="active-count">${b.intel_count} 条</span>
      </div>`).join("");
    $$("#activeBanks .active-row").forEach(row => row.addEventListener("click", () => {
      const b = state.bankById[row.dataset.bank];
      if (b) openDrawer(b);
    }));
  }

  /* ================= drawer ================= */

  function openDrawer(b) {
    const body = $("#drawerBody");
    const metrics = [
      ["总资产", money(b.asset)], ["营业收入", money(b.revenue, 1)], ["净利润", money(b.profit, 1)],
      ["不良率", pct(b.npl_ratio)], ["资本充足率", pct(b.capital_adequacy)], ["科技投入 2025", b.tech_spend_2025 != null ? b.tech_spend_2025 + "亿" : "—"],
      ["员工", b.employees != null ? num(b.employees) : "—"], ["网点", b.branches != null ? num(b.branches) : "—"],
      ["情报", b.intel_count + " 条"], ["IT 招标", (b.tender_count || 0) + " 条"]
    ];
    const intelHtml = b.intel_items && b.intel_items.length ? b.intel_items.map(i => `
      <a class="mini-intel" href="${safeUrl(i.url)}" target="_blank" rel="noopener">
        <b>${esc(i.title)}</b>
        <span>${esc(i.date)} · ${esc(CATEGORY[i.category].label)} · ${esc(i.source)}</span>
      </a>`).join("") : `<div class="drawer-empty">暂无匹配的公开情报。</div>`;

    const tenderHtml = b.recent_tenders && b.recent_tenders.length ? `<ul class="drawer-list">${b.recent_tenders.map(t => `
      <li><time>${esc(t.date || "—")} · ${esc(t.stage || "招投标")}${t.amount_wan != null ? ` · ${esc(num(t.amount_wan))}万元` : ""}</time>${t.url ? `<a href="${safeUrl(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a>` : esc(t.title)}</li>`).join("")}</ul>` : "";

    const penHtml = b.recent_penalties && b.recent_penalties.length ? `<ul class="drawer-list">${b.recent_penalties.map(p => `
      <li><time>${esc(p.date || "—")} · ${esc(p.agency || "")}</time>${esc(p.violation || p.penalty || "—")}${p.amount_wan ? ` · ${esc(p.amount_wan)}万元` : ""}${p.url ? ` · <a href="${safeUrl(p.url)}" target="_blank" rel="noopener">原文</a>` : ""}</li>`).join("")}</ul>` : `<div class="drawer-empty">公开记录中未匹配到处罚。</div>`;

    const newsHtml = b.news && b.news.length ? `<ul class="drawer-list">${b.news.map(n => `
      <li><time>${esc(n.published || "—")}</time>${n.url ? `<a href="${safeUrl(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>` : esc(n.title)}</li>`).join("")}</ul>` : "";

    const movesHtml = b.recent_moves && b.recent_moves.length ? `<ul class="drawer-list">${b.recent_moves.map(m => `<li>${esc(m)}</li>`).join("")}</ul>` : "";
    const tagsHtml = (b.business_tags || []).length ? `<div class="drawer-tags">${b.business_tags.map(t => `<span>${esc(t)}</span>`).join("")}</div>` : "";

    body.innerHTML = `
      <div class="drawer-title">
        <h2>${esc(b.short_name)}</h2>
        <div class="drawer-sub">
          <span>${esc(b.province)} · ${esc(b.city || "")}</span>
          <span>·</span>
          <span>${esc(b.region)}</span>
          <span>·</span>
          <span>资产排名 #${b.rank_asset}</span>
          ${b.listed ? `<span class="pill">${esc(b.listed)}</span>` : ""}
        </div>
        ${tagsHtml}
      </div>
      <dl class="drawer-metrics">
        ${metrics.map(m => `<div><dt>${esc(m[0])}</dt><dd>${esc(m[1])}</dd></div>`).join("")}
      </dl>
      ${b.tech_spend_2025 != null ? `<p class="drawer-note" style="margin-top:12px">科技投入来源：${esc(b.tech_spend_source || "公开披露")}。</p>` : `<p class="drawer-note" style="margin-top:12px">2025 年科技投入金额未披露；不代表没有投入。</p>`}
      ${b.site_summary ? `<div class="drawer-section"><h3>官网画像 <span>PUBLIC PROFILE</span></h3><p class="drawer-note">${esc(b.site_summary)}</p>${movesHtml}${b.website ? `<a class="drawer-link" href="${safeUrl(b.website)}" target="_blank" rel="noopener">访问官网 ↗</a>` : ""}</div>` : ""}
      <div class="drawer-section"><h3>最新情报 <span>${b.intel_count} 条</span></h3>${intelHtml}</div>
      ${tenderHtml ? `<div class="drawer-section"><h3>近期 IT 招投标 <span>${b.tender_count} 条${b.tender_amount_wan ? ` · 披露 ${num(b.tender_amount_wan)} 万元` : ""}</span></h3>${tenderHtml}</div>` : ""}
      <div class="drawer-section"><h3>合规记录 <span>${b.penalty_count} 条公开处罚</span></h3>${penHtml}</div>
      ${newsHtml ? `<div class="drawer-section"><h3>公开报道 <span>NEWS</span></h3>${newsHtml}</div>` : ""}
      ${(b.focus || []).length ? `<div class="drawer-section"><h3>业务证据 <span>WITH QUOTES</span></h3><ul class="drawer-list">${b.focus.map(f => `<li><time>${esc(f.tag)}</time>“${esc(f.quote)}”${f.url ? ` <a href="${safeUrl(f.url)}" target="_blank" rel="noopener">原文</a>` : ""}</li>`).join("")}</ul></div>` : ""}
      <p class="drawer-note" style="margin-top:22px;color:var(--muted-2)">数据来自公开披露与监管公告，缺失字段不做推算。处罚与情报可能未覆盖全部分支机构。</p>`;

    $("#drawer").classList.add("is-open");
    $("#drawer").setAttribute("aria-hidden", "false");
    $("#scrim").hidden = false;
    requestAnimationFrame(() => $("#scrim").classList.add("is-open"));
    document.body.classList.add("no-scroll");
    $("#drawerBody").scrollTop = 0;
  }

  function closeDrawer() {
    $("#drawer").classList.remove("is-open");
    $("#drawer").setAttribute("aria-hidden", "true");
    $("#scrim").classList.remove("is-open");
    setTimeout(() => { $("#scrim").hidden = true; }, 280);
    document.body.classList.remove("no-scroll");
  }

  function bindDrawer() {
    $("#drawerClose").addEventListener("click", closeDrawer);
    $("#scrim").addEventListener("click", closeDrawer);
    document.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        closeDrawer();
        closeAbout();
      }
    });
  }

  /* ================= about modal ================= */

  function openAbout() {
    $("#aboutModal").classList.add("is-open");
    $("#aboutModal").setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");
  }
  function closeAbout() {
    $("#aboutModal").classList.remove("is-open");
    $("#aboutModal").setAttribute("aria-hidden", "true");
    if (!$("#drawer").classList.contains("is-open")) document.body.classList.remove("no-scroll");
  }

  /* ================= init ================= */

  function init() {
    bindNav();
    bindDrawer();
    $("#aboutBtn").addEventListener("click", openAbout);
    $("#aboutClose").addEventListener("click", closeAbout);
    $("#aboutModal").addEventListener("click", e => { if (e.target === $("#aboutModal")) closeAbout(); });
    $("#intelSearch").addEventListener("input", debounce(e => { state.intelFilters.q = e.target.value.trim(); renderIntelFeed(); }, 120));
    $("#intelRange").addEventListener("change", e => { state.intelFilters.range = e.target.value; renderIntelFeed(); });

    loadData().then(() => {
      renderOverview();
      populateBankFilters();
      renderBankTable();
      const hash = location.hash.replace("#", "");
      switchView(["overview", "regions", "banks", "intel"].includes(hash) ? hash : "overview", { scroll: false });
      loadGeo().then(() => {
        if (state.view === "overview") renderMap();
        resizeCharts();
      }).catch(() => {
        const cap = document.getElementById("mapCaption");
        if (cap) cap.textContent = "地图底图加载失败，请刷新重试";
      });
    }).catch(err => {
      console.error(err);
      showLoadNotice("数据加载失败：网络较慢或连接中断，请重试。", true);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
