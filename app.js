/**
 * CloudPulse Main Application Controller
 * Coordinates UI state, view routing, live polling, charts, alerts, and user interactions.
 */
(function (global) {
  "use strict";

  const { Api, Simulator, Charts } = global.CloudPulse;

  const VIEW_META = {
    overview: {
      title: "Cloud Infrastructure Overview",
      subtitle: "Real-time Amazon CloudWatch telemetry & threshold monitoring"
    },
    instances: {
      title: "AWS EC2 Instance Inventory",
      subtitle: "Live status, compute utilization, and lifecycle controls"
    },
    alerts: {
      title: "Alerts & Configurable Thresholds",
      subtitle: "Manage utilization thresholds and inspect threshold breach history"
    },
    capacity: {
      title: "Capacity & Cost Summary",
      subtitle: "Resource efficiency analysis and AWS EC2 cost awareness"
    },
    settings: {
      title: "Spring Boot API & Project Info",
      subtitle: "Backend REST integration settings & Group 104 project architecture"
    }
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatRelativeTime(ts) {
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 5) return "Just now";
    if (diffSec < 60) return diffSec + "s ago";
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return mins + "m ago";
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function meterClass(val, warn, crit) {
    if (val >= crit) return "meter-crit";
    if (val >= warn) return "meter-warn";
    return "meter-ok";
  }

  const state = {
    settings: Api.loadSettings(),
    thresholds: Api.loadThresholds(),
    theme: Api.loadTheme(),
    activeView: "overview",
    regionFilter: "all",
    timeWindow: "15m",
    chartTarget: "fleet",
    isStreaming: true,
    apiConnected: false,
    inspectedInstanceId: null,
    pollTimer: null
  };

  const sim = new Simulator(state.thresholds);

  let cpuChart = null;
  let netChart = null;
  let drawerChart = null;

  // --- Toast Notifications ---
  function showToast(message, variant = "info") {
    const container = document.getElementById("toastContainer");
    const toast = document.createElement("div");
    toast.className = "toast toast-" + variant;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 4200);
  }

  sim.onAlert((alert) => {
    const variant = alert.severity === "CRITICAL" ? "crit" : "warn";
    showToast(
      alert.severity + ": " + alert.instanceName + " " + alert.metric + " at " + alert.observed + alert.unit,
      variant
    );
  });

  // --- Theme Management ---
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    Api.saveTheme(theme);
    const sun = document.getElementById("themeIconSun");
    const moon = document.getElementById("themeIconMoon");
    if (theme === "light") {
      sun.classList.remove("hidden");
      moon.classList.add("hidden");
    } else {
      sun.classList.add("hidden");
      moon.classList.remove("hidden");
    }
    renderActiveCharts();
  }

  // --- Filtering Helpers ---
  function getRegionInstances() {
    if (state.regionFilter === "all") return sim.instances;
    return sim.instances.filter((i) => i.region === state.regionFilter);
  }

  function getWindowSampleCount() {
    switch (state.timeWindow) {
      case "15m": return 20;
      case "1h": return 30;
      case "6h": return 38;
      case "24h": return 45;
      default: return 24;
    }
  }

  // --- View Routing ---
  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
    const targetView = document.getElementById("view-" + viewName);
    if (targetView) targetView.classList.add("active");

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    const meta = VIEW_META[viewName] || VIEW_META.overview;
    document.getElementById("pageTitle").textContent = meta.title;
    document.getElementById("pageSubtitle").textContent = meta.subtitle;

    // Close mobile sidebar if open
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("sidebarBackdrop").classList.remove("open");

    renderAll();
  }

  // --- Connection Status Badge ---
  function renderConnectionBadge() {
    const badge = document.getElementById("connectionBadge");
    const label = document.getElementById("connectionLabel");
    if (state.settings.dataMode === "api" && state.apiConnected) {
      badge.className = "mode-badge mode-live";
      label.textContent = "Spring Boot Live";
    } else if (state.settings.dataMode === "api") {
      badge.className = "mode-badge mode-sim";
      label.textContent = "API Offline (Sim Fallback)";
    } else {
      badge.className = "mode-badge mode-sim";
      label.textContent = "Simulation Mode";
    }
  }

  // --- KPIs & Overview ---
  function renderOverviewKpis(instances) {
    const running = instances.filter((i) => i.powerState === "running");
    const stopped = instances.length - running.length;
    const avgCpu = running.length
      ? running.reduce((acc, i) => acc + i.cpu, 0) / running.length
      : 0;

    const totalNetInMbps = running.reduce((acc, i) => acc + i.netIn, 0);
    const totalNetOutMbps = running.reduce((acc, i) => acc + i.netOut, 0);
    const totalNetMBps = (totalNetInMbps + totalNetOutMbps) / 8;

    const activeAlerts = sim.alerts.filter((a) => a.state === "ACTIVE");
    const critCount = activeAlerts.filter((a) => a.severity === "CRITICAL").length;
    const warnCount = activeAlerts.filter((a) => a.severity === "WARNING").length;

    const monthlyCost = instances.reduce((acc, i) => acc + sim.getMonthlyCost(i), 0);

    document.getElementById("kpiTotalInstances").textContent = instances.length;
    document.getElementById("kpiInstanceBreakdown").textContent =
      running.length + " running \u2022 " + stopped + " stopped";

    document.getElementById("kpiAvgCpu").textContent = avgCpu.toFixed(1) + "%";
    const cpuChip = document.getElementById("kpiCpuStatus");
    if (avgCpu >= state.thresholds.cpuCrit) {
      cpuChip.className = "kpi-chip chip-crit";
      cpuChip.textContent = "Critical";
    } else if (avgCpu >= state.thresholds.cpuWarn) {
      cpuChip.className = "kpi-chip chip-warn";
      cpuChip.textContent = "Elevated";
    } else {
      cpuChip.className = "kpi-chip chip-ok";
      cpuChip.textContent = "Normal";
    }
    document.getElementById("kpiCpuThresholdNote").textContent =
      "Warn \u2265 " + state.thresholds.cpuWarn + "% \u2022 Crit \u2265 " + state.thresholds.cpuCrit + "%";

    document.getElementById("kpiNetworkTotal").textContent = totalNetMBps.toFixed(1) + " MB/s";
    document.getElementById("kpiNetworkSplit").textContent =
      "In: " + (totalNetInMbps / 8).toFixed(1) + " MB/s \u2022 Out: " + (totalNetOutMbps / 8).toFixed(1) + " MB/s";

    document.getElementById("kpiActiveAlerts").textContent = activeAlerts.length;
    document.getElementById("kpiAlertBreakdown").textContent =
      critCount + " critical \u2022 " + warnCount + " warning";
    const alertChip = document.getElementById("kpiAlertChip");
    if (critCount > 0) {
      alertChip.className = "kpi-chip chip-crit";
      alertChip.textContent = "Action Needed";
    } else if (warnCount > 0) {
      alertChip.className = "kpi-chip chip-warn";
      alertChip.textContent = "Warning";
    } else {
      alertChip.className = "kpi-chip chip-ok";
      alertChip.textContent = "Healthy";
    }

    document.getElementById("kpiMonthlyCost").textContent = "$" + monthlyCost.toFixed(2);
    document.getElementById("kpiCostNote").textContent = "Across " + instances.length + " monitored nodes";

    // Sidebar badges
    document.getElementById("navInstanceCount").textContent = sim.instances.length;
    const allActiveCount = sim.alerts.filter((a) => a.state === "ACTIVE").length;
    const navAlertBadge = document.getElementById("navAlertBadge");
    navAlertBadge.textContent = allActiveCount;
    navAlertBadge.classList.toggle("hidden", allActiveCount === 0);

    // Sparklines
    const colors = Charts.getThemeColors();
    if (running.length && running[0].history.length > 2) {
      const len = running[0].history.length;
      const cpuSeries = [];
      const netSeries = [];
      for (let idx = Math.max(0, len - 14); idx < len; idx++) {
        let sumCpu = 0;
        let sumNet = 0;
        let count = 0;
        running.forEach((inst) => {
          const pt = inst.history[idx];
          if (pt) {
            sumCpu += pt.cpu;
            sumNet += pt.netIn + pt.netOut;
            count++;
          }
        });
        if (count) {
          cpuSeries.push(sumCpu / count);
          netSeries.push(sumNet / 8);
        }
      }
      Charts.renderSparkline(document.getElementById("sparkAvgCpu"), cpuSeries, colors.accent);
      Charts.renderSparkline(document.getElementById("sparkNetwork"), netSeries, colors.indigo);
    }
  }

  function syncChartInstanceOptions(instances) {
    const select = document.getElementById("chartInstanceSelect");
    const prev = state.chartTarget;
    select.innerHTML = '<option value="fleet">Fleet Average (Active Nodes)</option>';
    instances.forEach((inst) => {
      const opt = document.createElement("option");
      opt.value = inst.id;
      opt.textContent = inst.name + " (" + inst.type + ")";
      select.appendChild(opt);
    });
    if (prev !== "fleet" && instances.some((i) => i.id === prev)) {
      select.value = prev;
    } else {
      state.chartTarget = "fleet";
      select.value = "fleet";
    }
  }

  function renderMainCharts(instances) {
    if (!cpuChart) cpuChart = new Charts.InteractiveLineChart(document.getElementById("cpuMainChart"));
    if (!netChart) netChart = new Charts.InteractiveLineChart(document.getElementById("networkMainChart"));

    const colors = Charts.getThemeColors();
    const sampleLimit = getWindowSampleCount();
    const activeNodes = instances.filter((i) => i.powerState === "running");

    let targetLabel = "Fleet Average";
    let timestamps = [];
    let cpuValues = [];
    let netInValues = [];
    let netOutValues = [];

    if (state.chartTarget !== "fleet") {
      const inst = instances.find((i) => i.id === state.chartTarget);
      if (inst) {
        targetLabel = inst.name + " (" + inst.id + ")";
        const slice = inst.history.slice(-sampleLimit);
        timestamps = slice.map((p) => p.ts);
        cpuValues = slice.map((p) => p.cpu);
        netInValues = slice.map((p) => p.netIn);
        netOutValues = slice.map((p) => p.netOut);
      }
    } else if (activeNodes.length) {
      const refHistory = activeNodes[0].history.slice(-sampleLimit);
      timestamps = refHistory.map((p) => p.ts);
      const offset = Math.max(0, activeNodes[0].history.length - sampleLimit);
      for (let i = 0; i < refHistory.length; i++) {
        let sumCpu = 0;
        let sumIn = 0;
        let sumOut = 0;
        let count = 0;
        activeNodes.forEach((inst) => {
          const pt = inst.history[offset + i];
          if (pt) {
            sumCpu += pt.cpu;
            sumIn += pt.netIn;
            sumOut += pt.netOut;
            count++;
          }
        });
        cpuValues.push(count ? sumCpu / count : 0);
        netInValues.push(count ? sumIn / count : 0);
        netOutValues.push(count ? sumOut / count : 0);
      }
    }

    document.getElementById("cpuChartTarget").textContent = targetLabel;

    cpuChart.draw({
      timestamps,
      maxY: 100,
      unit: "%",
      series: [
        {
          label: "CPU",
          values: cpuValues,
          color: colors.accent,
          fillStart: "rgba(56, 189, 248, 0.28)"
        }
      ],
      thresholds: [
        { value: state.thresholds.cpuWarn, label: "Warn " + state.thresholds.cpuWarn + "%", color: colors.warn },
        { value: state.thresholds.cpuCrit, label: "Crit " + state.thresholds.cpuCrit + "%", color: colors.crit }
      ]
    });

    const peakNet = Math.max(0, ...netInValues, ...netOutValues);
    document.getElementById("netPeakReadout").textContent = "Peak: " + peakNet.toFixed(1) + " Mbps";

    netChart.draw({
      timestamps,
      autoScale: true,
      unit: " Mbps",
      series: [
        {
          label: "Net In",
          values: netInValues,
          color: "#22d3ee",
          fillStart: "rgba(34, 211, 238, 0.22)"
        },
        {
          label: "Net Out",
          values: netOutValues,
          color: colors.indigo,
          fillStart: "rgba(129, 140, 248, 0.16)"
        }
      ],
      thresholds: [
        { value: state.thresholds.netWarn, label: "Warn " + state.thresholds.netWarn + " Mbps", color: colors.warn }
      ]
    });
  }

  function renderOverviewTables(instances) {
    const tbody = document.getElementById("overviewInstancesBody");
    if (!instances.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No EC2 instances match the selected region.</td></tr>';
    } else {
      tbody.innerHTML = instances
        .map((inst) => {
          const stopped = inst.powerState === "stopped";
          const mClass = meterClass(inst.cpu, state.thresholds.cpuWarn, state.thresholds.cpuCrit);
          return (
            "<tr>" +
            '<td><div class="inst-cell"><span class="inst-name" data-inspect="' + escapeHtml(inst.id) + '">' + escapeHtml(inst.name) + '</span><span class="inst-id">' + escapeHtml(inst.id) + "</span></div></td>" +
            "<td><div>" + escapeHtml(inst.type) + '</div><div class="inst-id">' + escapeHtml(inst.region) + "</div></td>" +
            '<td><span class="status-badge status-' + inst.status + '"><span class="status-dot"></span>' + inst.status + "</span></td>" +
            '<td><div class="meter-wrap"><div class="meter-track"><div class="meter-fill ' + mClass + '" style="width:' + inst.cpu + '%"></div></div><span>' + (stopped ? "--" : inst.cpu.toFixed(1) + "%") + "</span></div></td>" +
            '<td class="mono">' + (stopped ? "--" : (inst.netIn + inst.netOut).toFixed(0) + " Mbps") + "</td>" +
            '<td><button class="btn btn-secondary btn-sm" data-inspect="' + escapeHtml(inst.id) + '" type="button">Inspect</button></td>' +
            "</tr>"
          );
        })
        .join("");
    }

    const feed = document.getElementById("overviewAlertFeed");
    const recent = sim.alerts.slice(0, 6);
    if (!recent.length) {
      feed.innerHTML = '<div class="empty-state">No threshold breaches recorded yet. Use <strong>Simulate Spike</strong> to test alerting.</div>';
      return;
    }

    feed.innerHTML = recent
      .map((a) => {
        return (
          '<div class="feed-item sev-' + a.severity + " state-" + a.state + '">' +
          '<div class="feed-top">' +
          '<span class="feed-title">' + escapeHtml(a.severity) + " \u2022 " + escapeHtml(a.instanceName) + "</span>" +
          '<span class="feed-time">' + formatRelativeTime(a.timestamp) + " \u2022 " + a.state + "</span>" +
          "</div>" +
          '<div class="feed-desc">' + escapeHtml(a.metric) + " reached <strong>" + a.observed + escapeHtml(a.unit) + "</strong> (threshold: " + a.threshold + escapeHtml(a.unit) + ")</div>" +
          "</div>"
        );
      })
      .join("");
  }

  // --- Instances View ---
  function renderInstancesView(instances) {
    const query = document.getElementById("instanceSearch").value.trim().toLowerCase();
    const statusFilter = document.getElementById("instanceStatusFilter").value;

    const filtered = instances.filter((inst) => {
      if (statusFilter !== "all" && inst.status !== statusFilter) return false;
      if (!query) return true;
      return (
        inst.name.toLowerCase().includes(query) ||
        inst.id.toLowerCase().includes(query) ||
        inst.publicIp.includes(query) ||
        inst.type.toLowerCase().includes(query)
      );
    });

    const tbody = document.getElementById("allInstancesBody");
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="10" class="empty-state">No matching EC2 instances found.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((inst) => {
        const stopped = inst.powerState === "stopped";
        const cpuCls = meterClass(inst.cpu, state.thresholds.cpuWarn, state.thresholds.cpuCrit);
        const memCls = meterClass(inst.memory, state.thresholds.memWarn, 95);
        const cost = sim.getMonthlyCost(inst);
        return (
          "<tr>" +
          '<td><div class="inst-cell"><span class="inst-name" data-inspect="' + escapeHtml(inst.id) + '">' + escapeHtml(inst.name) + '</span><span class="inst-id">' + escapeHtml(inst.id) + "</span></div></td>" +
          "<td>" + escapeHtml(inst.type) + "</td>" +
          "<td>" + escapeHtml(inst.region) + "</td>" +
          '<td class="mono">' + escapeHtml(inst.publicIp) + "</td>" +
          '<td><span class="status-badge status-' + inst.status + '"><span class="status-dot"></span>' + inst.status + "</span></td>" +
          '<td><div class="meter-wrap"><div class="meter-track"><div class="meter-fill ' + cpuCls + '" style="width:' + inst.cpu + '%"></div></div><span>' + (stopped ? "--" : inst.cpu.toFixed(1) + "%") + "</span></div></td>" +
          '<td><div class="meter-wrap"><div class="meter-track"><div class="meter-fill ' + memCls + '" style="width:' + inst.memory + '%"></div></div><span>' + (stopped ? "--" : inst.memory.toFixed(1) + "%") + "</span></div></td>" +
          '<td class="mono">' + (stopped ? "--" : inst.netIn.toFixed(0) + " / " + inst.netOut.toFixed(0) + " Mbps") + "</td>" +
          '<td class="mono">$' + cost.toFixed(2) + "</td>" +
          '<td><div class="toolbar-row">' +
          '<button class="btn btn-secondary btn-sm" data-inspect="' + escapeHtml(inst.id) + '" type="button">Inspect</button>' +
          '<button class="btn btn-secondary btn-sm" data-toggle-power="' + escapeHtml(inst.id) + '" type="button">' + (stopped ? "Start" : "Stop") + "</button>" +
          (!stopped ? '<button class="btn btn-warning-outline btn-sm" data-spike="' + escapeHtml(inst.id) + '" type="button">Spike</button>' : "") +
          "</div></td>" +
          "</tr>"
        );
      })
      .join("");
  }

  // --- Alerts View ---
  function renderAlertsView() {
    const sevFilter = document.getElementById("alertSeverityFilter").value;
    const stateFilter = document.getElementById("alertStateFilter").value;

    const filtered = sim.alerts.filter((a) => {
      if (sevFilter !== "all" && a.severity !== sevFilter) return false;
      if (stateFilter !== "all" && a.state !== stateFilter) return false;
      return true;
    });

    const tbody = document.getElementById("alertHistoryBody");
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No alerts match your current filter.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((a) => {
        const badgeCls = a.severity === "CRITICAL" ? "status-critical" : "status-warning";
        const stateCls =
          a.state === "ACTIVE" ? "chip-crit" : a.state === "ACKNOWLEDGED" ? "chip-warn" : "chip-ok";
        return (
          "<tr>" +
          "<td><div>" + new Date(a.timestamp).toLocaleTimeString() + '</div><div class="inst-id">' + formatRelativeTime(a.timestamp) + "</div></td>" +
          '<td><span class="status-badge ' + badgeCls + '">' + a.severity + "</span></td>" +
          '<td><div class="inst-cell"><span class="inst-name" data-inspect="' + escapeHtml(a.instanceId) + '">' + escapeHtml(a.instanceName) + '</span><span class="inst-id">' + escapeHtml(a.instanceId) + "</span></div></td>" +
          "<td><code>" + escapeHtml(a.metric) + "</code></td>" +
          "<td><strong>" + a.observed + escapeHtml(a.unit) + "</strong> / &ge; " + a.threshold + escapeHtml(a.unit) + "</td>" +
          '<td><span class="kpi-chip ' + stateCls + '">' + a.state + "</span></td>" +
          '<td><div class="toolbar-row">' +
          (a.state === "ACTIVE"
            ? '<button class="btn btn-secondary btn-sm" data-ack-alert="' + escapeHtml(a.id) + '" type="button">Ack</button>'
            : "") +
          (a.state !== "RESOLVED"
            ? '<button class="btn btn-secondary btn-sm" data-resolve-alert="' + escapeHtml(a.id) + '" type="button">Resolve</button>'
            : '<span class="inst-id">Closed</span>') +
          "</div></td>" +
          "</tr>"
        );
      })
      .join("");
  }

  // --- Capacity & Cost View ---
  function renderCapacityView(instances) {
    const monthlySpend = instances.reduce((acc, i) => acc + sim.getMonthlyCost(i), 0);
    const underutilized = instances.filter((i) => i.powerState === "running" && i.cpu < 20);
    const overutilized = instances.filter((i) => i.powerState === "running" && i.cpu >= state.thresholds.cpuWarn);
    const potentialSavings = underutilized.reduce((acc, i) => acc + sim.getMonthlyCost(i) * 0.45, 0);

    const running = instances.filter((i) => i.powerState === "running");
    const optimalCount = running.filter((i) => i.cpu >= 20 && i.cpu < state.thresholds.cpuWarn).length;
    const efficiency = running.length ? Math.round((optimalCount / running.length) * 100) : 100;

    document.getElementById("capMonthlySpend").textContent = "$" + monthlySpend.toFixed(2);
    document.getElementById("capAnnualSpend").textContent = "$" + (monthlySpend * 12).toFixed(2) + " annualized estimate";
    document.getElementById("capPotentialSavings").textContent = "$" + potentialSavings.toFixed(2) + "/mo";
    document.getElementById("capIdleCount").textContent = underutilized.length + " underutilized (<20% CPU) instance(s)";
    document.getElementById("capEfficiencyScore").textContent = efficiency + "%";

    const chartItems = instances.map((i) => ({
      name: i.name,
      cost: sim.getMonthlyCost(i),
      underutilized: i.powerState === "running" && i.cpu < 20,
      stopped: i.powerState === "stopped"
    }));
    Charts.renderCostBarChart(document.getElementById("costBreakdownChart"), chartItems);

    const recList = document.getElementById("recommendationsList");
    const cards = [];

    underutilized.forEach((i) => {
      cards.push({
        badge: "Right-Size Candidate",
        chip: "chip-warn",
        title: i.name + " (" + i.type + ")",
        body: "Average CPU is only " + i.cpu.toFixed(1) + "%. Consider downsizing one instance tier or scheduling off-hours stop to save ~$" + (sim.getMonthlyCost(i) * 0.45).toFixed(2) + "/mo."
      });
    });

    overutilized.forEach((i) => {
      cards.push({
        badge: "Scale-Up / Load Balance",
        chip: "chip-crit",
        title: i.name + " (" + i.type + ")",
        body: "Sustained utilization at " + i.cpu.toFixed(1) + "% CPU. Review CloudWatch trend or enable Auto Scaling before reaching service degradation."
      });
    });

    if (!cards.length) {
      cards.push({
        badge: "Optimal Fleet",
        chip: "chip-ok",
        title: "All running EC2 instances are within balanced capacity",
        body: "Utilization sits comfortably inside target operating bounds with no immediate cost waste detected."
      });
    }

    recList.innerHTML = cards
      .map(
        (c) =>
          '<div class="rec-card">' +
          '<div class="rec-head"><span>' + escapeHtml(c.title) + '</span><span class="kpi-chip ' + c.chip + '">' + escapeHtml(c.badge) + "</span></div>" +
          '<div class="rec-body">' + escapeHtml(c.body) + "</div>" +
          "</div>"
      )
      .join("");
  }

  // --- Instance Inspector Drawer ---
  function openInspector(instanceId) {
    state.inspectedInstanceId = instanceId;
    document.getElementById("drawerBackdrop").classList.remove("hidden");
    document.getElementById("instanceDrawer").classList.remove("hidden");
    renderInspector();
  }

  function closeInspector() {
    state.inspectedInstanceId = null;
    drawerChart = null;
    document.getElementById("drawerBackdrop").classList.add("hidden");
    document.getElementById("instanceDrawer").classList.add("hidden");
  }

  function renderInspector() {
    if (!state.inspectedInstanceId) return;
    const inst = sim.instances.find((i) => i.id === state.inspectedInstanceId);
    if (!inst) {
      closeInspector();
      return;
    }

    document.getElementById("drawerTitle").textContent = inst.name;
    document.getElementById("drawerSubtitle").textContent = inst.id + " \u2022 " + inst.type + " \u2022 " + inst.region;

    const stopped = inst.powerState === "stopped";
    const body = document.getElementById("drawerBody");
    body.innerHTML =
      '<div class="drawer-kv-grid">' +
      '<div class="kv-box"><div class="kv-label">Status</div><div class="kv-val"><span class="status-badge status-' + inst.status + '">' + inst.status + "</span></div></div>" +
      '<div class="kv-box"><div class="kv-label">Public IP</div><div class="kv-val mono">' + escapeHtml(inst.publicIp) + "</div></div>" +
      '<div class="kv-box"><div class="kv-label">CPU Utilization</div><div class="kv-val">' + (stopped ? "Stopped" : inst.cpu.toFixed(1) + "%") + "</div></div>" +
      '<div class="kv-box"><div class="kv-label">Memory Utilization</div><div class="kv-val">' + (stopped ? "Stopped" : inst.memory.toFixed(1) + "%") + "</div></div>" +
      '<div class="kv-box"><div class="kv-label">Network In / Out</div><div class="kv-val">' + (stopped ? "--" : inst.netIn.toFixed(1) + " / " + inst.netOut.toFixed(1) + " Mbps") + "</div></div>" +
      '<div class="kv-box"><div class="kv-label">Est. Monthly Cost</div><div class="kv-val">$' + sim.getMonthlyCost(inst).toFixed(2) + "</div></div>" +
      "</div>" +
      '<div class="panel" style="padding:12px"><div class="panel-title" style="margin-bottom:8px">Recent CloudWatch CPU Trend</div><div style="height:170px"><canvas id="drawerCpuCanvas" class="telemetry-canvas"></canvas></div></div>' +
      '<div class="toolbar-row">' +
      '<button class="btn btn-secondary" data-toggle-power="' + escapeHtml(inst.id) + '" type="button">' + (stopped ? "Start Instance" : "Stop Instance") + "</button>" +
      (!stopped ? '<button class="btn btn-warning-outline" data-spike="' + escapeHtml(inst.id) + '" type="button">Inject CPU/Net Spike</button>' : "") +
      "</div>";

    const colors = Charts.getThemeColors();
    drawerChart = new Charts.InteractiveLineChart(document.getElementById("drawerCpuCanvas"));
    const slice = inst.history.slice(-22);
    drawerChart.draw({
      timestamps: slice.map((p) => p.ts),
      maxY: 100,
      unit: "%",
      series: [{ label: "CPU", values: slice.map((p) => p.cpu), color: colors.accent }],
      thresholds: [
        { value: state.thresholds.cpuWarn, label: "Warn", color: colors.warn },
        { value: state.thresholds.cpuCrit, label: "Crit", color: colors.crit }
      ]
    });
  }

  // --- Active View Render ---
  function renderActiveCharts() {
    const instances = getRegionInstances();
    if (state.activeView === "overview") {
      renderMainCharts(instances);
    } else if (state.activeView === "capacity") {
      renderCapacityView(instances);
    }
    if (state.inspectedInstanceId) {
      renderInspector();
    }
  }

  function renderAll() {
    renderConnectionBadge();
    const instances = getRegionInstances();

    // Keep sidebar counters updated on all views
    renderOverviewKpis(instances);

    if (state.activeView === "overview") {
      syncChartInstanceOptions(instances);
      renderMainCharts(instances);
      renderOverviewTables(instances);
    } else if (state.activeView === "instances") {
      renderInstancesView(instances);
    } else if (state.activeView === "alerts") {
      renderAlertsView();
    } else if (state.activeView === "capacity") {
      renderCapacityView(instances);
    }

    if (state.inspectedInstanceId) {
      renderInspector();
    }
  }

  // --- Polling Loop ---
  async function pollOnce() {
    if (state.settings.dataMode === "api") {
      const res = await Api.fetchBackendState(state.settings);
      state.apiConnected = res.connected;
      if (res.connected && Array.isArray(res.resources) && res.resources.length) {
        // Hydrate instances & alerts from Spring Boot response when available
        sim.instances = res.resources;
        if (Array.isArray(res.alerts)) sim.alerts = res.alerts;
        renderAll();
        return;
      }
    } else {
      state.apiConnected = false;
    }

    sim.stepMetrics(Date.now(), true);
    renderAll();
  }

  function restartPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    if (!state.isStreaming) return;
    state.pollTimer = setInterval(pollOnce, Number(state.settings.pollIntervalMs) || 2000);
  }

  // --- Form Hydration ---
  function hydrateForms() {
    const th = state.thresholds;
    document.getElementById("thCpuWarn").value = th.cpuWarn;
    document.getElementById("thCpuCrit").value = th.cpuCrit;
    document.getElementById("thNetWarn").value = th.netWarn;
    document.getElementById("thNetCrit").value = th.netCrit;
    document.getElementById("thMemWarn").value = th.memWarn;
    document.getElementById("thConsecutivePolls").value = th.consecutivePolls;
    document.getElementById("thAutoResolve").checked = Boolean(th.autoResolve);

    document.getElementById("settingDataMode").value = state.settings.dataMode;
    document.getElementById("settingApiBaseUrl").value = state.settings.apiBaseUrl;
    document.getElementById("settingPollInterval").value = String(state.settings.pollIntervalMs);
  }

  // --- CSV Export ---
  function exportAlertsCsv() {
    const headers = ["Alert ID", "Timestamp", "Severity", "Instance Name", "Instance ID", "Metric", "Observed", "Threshold", "State"];
    const rows = sim.alerts.map((a) => [
      a.id,
      new Date(a.timestamp).toISOString(),
      a.severity,
      a.instanceName,
      a.instanceId,
      a.metric,
      a.observed + a.unit,
      a.threshold + a.unit,
      a.state
    ]);
    const csv = [headers].concat(rows).map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "cloudpulse-alert-history.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("Exported " + sim.alerts.length + " alert records to CSV.", "ok");
  }

  // --- Event Binding ---
  function bindEvents() {
    // Sidebar navigation
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.goto));
    });

    document.getElementById("connectionBadge").addEventListener("click", () => switchView("settings"));

    // Mobile sidebar drawer
    document.getElementById("mobileMenuBtn").addEventListener("click", () => {
      document.getElementById("sidebar").classList.toggle("open");
      document.getElementById("sidebarBackdrop").classList.toggle("open");
    });
    document.getElementById("sidebarBackdrop").addEventListener("click", () => {
      document.getElementById("sidebar").classList.remove("open");
      document.getElementById("sidebarBackdrop").classList.remove("open");
    });

    // Topbar controls
    document.getElementById("regionFilter").addEventListener("change", (e) => {
      state.regionFilter = e.target.value;
      renderAll();
    });

    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.timeWindow = btn.dataset.window;
        renderActiveCharts();
      });
    });

    document.getElementById("chartInstanceSelect").addEventListener("change", (e) => {
      state.chartTarget = e.target.value;
      renderMainCharts(getRegionInstances());
    });

    document.getElementById("toggleStreamBtn").addEventListener("click", () => {
      state.isStreaming = !state.isStreaming;
      document.getElementById("streamBtnIcon").innerHTML = state.isStreaming ? "&#9646;&#9646;" : "&#9654;";
      document.getElementById("streamBtnText").textContent = state.isStreaming ? "Live" : "Paused";
      restartPolling();
      showToast(state.isStreaming ? "Live telemetry resumed." : "Telemetry polling paused.", "info");
    });

    document.getElementById("simulateSpikeBtn").addEventListener("click", () => {
      const target = sim.triggerSpike();
      if (target) {
        renderAll();
        showToast("Injected high load spike on " + target.name + " (" + target.cpu.toFixed(1) + "% CPU).", "warn");
      } else {
        showToast("No running instances available for spike simulation.", "warn");
      }
    });

    document.getElementById("themeToggleBtn").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    // Delegated clicks for tables, alert actions, inspector
    document.addEventListener("click", async (e) => {
      const inspectEl = e.target.closest("[data-inspect]");
      if (inspectEl) {
        openInspector(inspectEl.dataset.inspect);
        return;
      }

      const powerEl = e.target.closest("[data-toggle-power]");
      if (powerEl) {
        const inst = sim.togglePower(powerEl.dataset.togglePower);
        if (inst) {
          showToast(inst.name + " is now " + inst.powerState + ".", "info");
          renderAll();
        }
        return;
      }

      const spikeEl = e.target.closest("[data-spike]");
      if (spikeEl) {
        const inst = sim.triggerSpike(spikeEl.dataset.spike);
        if (inst) renderAll();
        return;
      }

      const ackEl = e.target.closest("[data-ack-alert]");
      if (ackEl) {
        const id = ackEl.dataset.ackAlert;
        sim.updateAlertState(id, "ACKNOWLEDGED");
        await Api.patchAlertState(state.settings, id, "ACKNOWLEDGED");
        renderAll();
        return;
      }

      const resEl = e.target.closest("[data-resolve-alert]");
      if (resEl) {
        const id = resEl.dataset.resolveAlert;
        sim.updateAlertState(id, "RESOLVED");
        await Api.patchAlertState(state.settings, id, "RESOLVED");
        renderAll();
      }
    });

    // Drawer close
    document.getElementById("closeDrawerBtn").addEventListener("click", closeInspector);
    document.getElementById("drawerBackdrop").addEventListener("click", closeInspector);

    // Instance filters
    document.getElementById("instanceSearch").addEventListener("input", () => renderInstancesView(getRegionInstances()));
    document.getElementById("instanceStatusFilter").addEventListener("change", () => renderInstancesView(getRegionInstances()));

    // Add Instance Modal
    const modal = document.getElementById("addInstanceModal");
    document.getElementById("openAddInstanceBtn").addEventListener("click", () => modal.classList.remove("hidden"));
    document.getElementById("closeModalBtn").addEventListener("click", () => modal.classList.add("hidden"));
    document.getElementById("cancelModalBtn").addEventListener("click", () => modal.classList.add("hidden"));

    document.getElementById("addInstanceForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("newInstName").value;
      const type = document.getElementById("newInstType").value;
      const region = document.getElementById("newInstRegion").value;
      const profile = document.getElementById("newInstProfile").value;
      const created = sim.addInstance({ name, type, region, profile });
      await Api.pushNewResource(state.settings, created);
      modal.classList.add("hidden");
      e.target.reset();
      renderAll();
      showToast("Registered EC2 resource " + created.name + " (" + created.id + ").", "ok");
    });

    // Thresholds Form
    document.getElementById("thresholdForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const cpuWarn = Number(document.getElementById("thCpuWarn").value);
      const cpuCrit = Number(document.getElementById("thCpuCrit").value);
      const netWarn = Number(document.getElementById("thNetWarn").value);
      const netCrit = Number(document.getElementById("thNetCrit").value);
      const memWarn = Number(document.getElementById("thMemWarn").value);
      const consecutivePolls = Number(document.getElementById("thConsecutivePolls").value);
      const autoResolve = document.getElementById("thAutoResolve").checked;

      if (cpuCrit <= cpuWarn || netCrit <= netWarn) {
        showToast("Critical threshold must be strictly higher than Warning threshold.", "warn");
        return;
      }

      state.thresholds = { cpuWarn, cpuCrit, netWarn, netCrit, memWarn, consecutivePolls, autoResolve };
      sim.setThresholds(state.thresholds);
      const res = await Api.pushThresholds(state.settings, state.thresholds);
      renderAll();
      showToast(
        res.synced ? "Thresholds saved and synced to Spring Boot backend." : "Threshold rules updated locally.",
        "ok"
      );
    });

    document.getElementById("resetThresholdsBtn").addEventListener("click", async () => {
      state.thresholds = Object.assign({}, Api.DEFAULT_THRESHOLDS);
      sim.setThresholds(state.thresholds);
      await Api.pushThresholds(state.settings, state.thresholds);
      hydrateForms();
      renderAll();
      showToast("Restored default threshold rules.", "info");
    });

    // Alert Filters & Bulk Actions
    document.getElementById("alertSeverityFilter").addEventListener("change", renderAlertsView);
    document.getElementById("alertStateFilter").addEventListener("change", renderAlertsView);
    document.getElementById("ackAllAlertsBtn").addEventListener("click", () => {
      sim.acknowledgeAllAlerts();
      renderAll();
      showToast("All active alerts acknowledged.", "ok");
    });
    document.getElementById("exportAlertsCsvBtn").addEventListener("click", exportAlertsCsv);

    // Settings Form
    document.getElementById("apiSettingsForm").addEventListener("submit", (e) => {
      e.preventDefault();
      state.settings = Api.saveSettings({
        dataMode: document.getElementById("settingDataMode").value,
        apiBaseUrl: document.getElementById("settingApiBaseUrl").value.trim(),
        pollIntervalMs: Number(document.getElementById("settingPollInterval").value)
      });
      restartPolling();
      pollOnce();
      showToast("Integration settings saved.", "ok");
    });

    document.getElementById("testApiBtn").addEventListener("click", async () => {
      const box = document.getElementById("apiTestResult");
      box.className = "api-test-result";
      box.textContent = "Testing Spring Boot endpoint...";
      box.classList.remove("hidden");

      const url = document.getElementById("settingApiBaseUrl").value.trim();
      const result = await Api.testConnection(url);
      box.className = "api-test-result " + (result.ok ? "ok" : "warn");
      box.textContent = result.message;
    });

    document.getElementById("resetDemoDataBtn").addEventListener("click", () => {
      sim.reset();
      renderAll();
      showToast("Demo EC2 inventory and telemetry history reset.", "info");
    });

    // Resize charts smoothly
    window.addEventListener("resize", () => renderActiveCharts());
  }

  // --- Boot ---
  function init() {
    applyTheme(state.theme);
    hydrateForms();
    bindEvents();
    renderAll();
    restartPolling();
  }

  document.addEventListener("DOMContentLoaded", init);
})(window);
