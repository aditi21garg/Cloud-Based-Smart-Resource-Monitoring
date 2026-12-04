/**
 * Lightweight HTML5 Canvas Charting Module for CloudPulse
 * Zero external dependencies — works both offline (file://) and over HTTP.
 */
(function (global) {
  "use strict";

  function getThemeColors() {
    const styles = getComputedStyle(document.documentElement);
    return {
      text: styles.getPropertyValue("--text-secondary").trim() || "#94a3b8",
      textStrong: styles.getPropertyValue("--text-primary").trim() || "#f1f5f9",
      border: styles.getPropertyValue("--border").trim() || "#243045",
      surface: styles.getPropertyValue("--bg-surface").trim() || "#111827",
      elevated: styles.getPropertyValue("--bg-elevated").trim() || "#172033",
      accent: styles.getPropertyValue("--accent").trim() || "#38bdf8",
      indigo: styles.getPropertyValue("--indigo").trim() || "#818cf8",
      warn: styles.getPropertyValue("--warn").trim() || "#f59e0b",
      crit: styles.getPropertyValue("--crit").trim() || "#ef4444",
      ok: styles.getPropertyValue("--ok").trim() || "#10b981"
    };
  }

  function prepCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(100, Math.floor(rect.width || canvas.clientWidth || 400));
    const height = Math.max(30, Math.floor(rect.height || canvas.clientHeight || 220));
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width, height };
  }

  function formatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  class InteractiveLineChart {
    constructor(canvas) {
      this.canvas = canvas;
      this.hoverIndex = null;
      this.lastConfig = null;
      this.bindEvents();
    }

    bindEvents() {
      this.canvas.addEventListener("mousemove", (e) => {
        if (!this.lastConfig || !this.lastConfig.timestamps.length) return;
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const padLeft = 44;
        const padRight = 14;
        const plotW = rect.width - padLeft - padRight;
        if (plotW <= 0) return;
        const rel = Math.max(0, Math.min(1, (x - padLeft) / plotW));
        const len = this.lastConfig.timestamps.length;
        this.hoverIndex = Math.round(rel * (len - 1));
        this.draw(this.lastConfig);
      });

      this.canvas.addEventListener("mouseleave", () => {
        if (this.hoverIndex !== null) {
          this.hoverIndex = null;
          if (this.lastConfig) this.draw(this.lastConfig);
        }
      });
    }

    draw(config) {
      this.lastConfig = config;
      const { ctx, width, height } = prepCanvas(this.canvas);
      const c = getThemeColors();

      ctx.clearRect(0, 0, width, height);

      const pad = { top: 14, right: 14, bottom: 26, left: 44 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;

      const timestamps = config.timestamps || [];
      const seriesList = config.series || [];
      const thresholds = config.thresholds || [];
      const unit = config.unit || "";

      let maxY = config.maxY || 100;
      if (config.autoScale) {
        let peak = 20;
        seriesList.forEach((s) => s.values.forEach((v) => { if (v > peak) peak = v; }));
        thresholds.forEach((t) => { if (t.value > peak) peak = t.value; });
        maxY = Math.ceil((peak * 1.15) / 10) * 10;
      }

      // Horizontal Grid & Y Labels
      ctx.font = "11px Inter, sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      const gridSteps = 4;
      for (let i = 0; i <= gridSteps; i++) {
        const ratio = i / gridSteps;
        const y = pad.top + plotH - ratio * plotH;
        const val = Math.round(ratio * maxY);
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();

        ctx.fillStyle = c.text;
        ctx.fillText(val + unit, pad.left - 7, y);
      }

      // Threshold Lines
      thresholds.forEach((t) => {
        if (t.value > maxY) return;
        const y = pad.top + plotH - (t.value / maxY) * plotH;
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = t.color || c.warn;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();

        ctx.fillStyle = t.color || c.warn;
        ctx.textAlign = "left";
        ctx.font = "600 10px Inter, sans-serif";
        ctx.fillText(t.label, pad.left + 6, Math.max(pad.top + 8, y - 8));
        ctx.restore();
      });

      if (timestamps.length < 2) return;

      const xFor = (idx) => pad.left + (idx / (timestamps.length - 1)) * plotW;
      const yFor = (val) => pad.top + plotH - (Math.min(maxY, Math.max(0, val)) / maxY) * plotH;

      // X-axis Labels (start, mid, end)
      ctx.fillStyle = c.text;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.font = "10px JetBrains Mono, monospace";
      const labelIndices = [0, Math.floor((timestamps.length - 1) / 2), timestamps.length - 1];
      labelIndices.forEach((idx, pos) => {
        const x = xFor(idx);
        ctx.textAlign = pos === 0 ? "left" : pos === 2 ? "right" : "center";
        ctx.fillText(formatTime(timestamps[idx]), x, pad.top + plotH + 7);
      });

      // Draw Series (Area + Line)
      seriesList.forEach((s) => {
        if (!s.values.length) return;
        const color = s.color || c.accent;

        // Area gradient
        const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
        grad.addColorStop(0, s.fillStart || "rgba(56, 189, 248, 0.28)");
        grad.addColorStop(1, "rgba(56, 189, 248, 0.0)");

        ctx.beginPath();
        s.values.forEach((v, idx) => {
          const x = xFor(idx);
          const y = yFor(v);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.lineTo(xFor(s.values.length - 1), pad.top + plotH);
        ctx.lineTo(xFor(0), pad.top + plotH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Stroke line
        ctx.beginPath();
        s.values.forEach((v, idx) => {
          const x = xFor(idx);
          const y = yFor(v);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.lineJoin = "round";
        ctx.stroke();
      });

      // Hover Crosshair + Tooltip
      if (this.hoverIndex !== null && this.hoverIndex >= 0 && this.hoverIndex < timestamps.length) {
        const idx = this.hoverIndex;
        const hx = xFor(idx);

        ctx.save();
        ctx.strokeStyle = c.text;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, pad.top);
        ctx.lineTo(hx, pad.top + plotH);
        ctx.stroke();
        ctx.restore();

        seriesList.forEach((s) => {
          const hy = yFor(s.values[idx]);
          ctx.beginPath();
          ctx.arc(hx, hy, 4, 0, Math.PI * 2);
          ctx.fillStyle = s.color || c.accent;
          ctx.fill();
          ctx.strokeStyle = c.surface;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        });

        // Tooltip box
        const lines = [formatTime(timestamps[idx])].concat(
          seriesList.map((s) => s.label + ": " + s.values[idx].toFixed(1) + unit)
        );
        ctx.font = "11px Inter, sans-serif";
        const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 18;
        const boxH = lines.length * 16 + 10;
        const bx = hx + 12 + boxW > width - 8 ? hx - boxW - 12 : hx + 12;
        const by = pad.top + 6;

        ctx.fillStyle = c.elevated;
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 6);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        lines.forEach((line, lIdx) => {
          ctx.fillStyle = lIdx === 0 ? c.text : c.textStrong;
          ctx.font = lIdx === 0 ? "10px JetBrains Mono, monospace" : "600 11px Inter, sans-serif";
          ctx.fillText(line, bx + 9, by + 6 + lIdx * 16);
        });
      }
    }
  }

  function renderSparkline(canvas, values, color) {
    if (!canvas || !values || values.length < 2) return;
    const { ctx, width, height } = prepCanvas(canvas);
    ctx.clearRect(0, 0, width, height);

    const min = Math.min(...values);
    const max = Math.max(...values, min + 5);
    const pad = 3;
    const w = width - pad * 2;
    const h = height - pad * 2;

    ctx.beginPath();
    values.forEach((v, idx) => {
      const x = pad + (idx / (values.length - 1)) * w;
      const y = pad + h - ((v - min) / (max - min)) * h;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color || getThemeColors().accent;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = "round";
    ctx.stroke();
  }

  function renderCostBarChart(canvas, items) {
    if (!canvas) return;
    const { ctx, width, height } = prepCanvas(canvas);
    const c = getThemeColors();
    ctx.clearRect(0, 0, width, height);

    if (!items.length) return;

    const pad = { top: 14, right: 20, bottom: 34, left: 48 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const maxCost = Math.max(20, ...items.map((i) => i.cost)) * 1.15;

    // Grid
    ctx.font = "11px Inter, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 4; i++) {
      const ratio = i / 4;
      const y = pad.top + plotH - ratio * plotH;
      ctx.strokeStyle = c.border;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = c.text;
      ctx.fillText("$" + Math.round(ratio * maxCost), pad.left - 8, y);
    }

    const slotW = plotW / items.length;
    const barW = Math.min(48, slotW * 0.58);

    items.forEach((item, idx) => {
      const barH = (item.cost / maxCost) * plotH;
      const x = pad.left + idx * slotW + (slotW - barW) / 2;
      const y = pad.top + plotH - barH;

      ctx.fillStyle = item.underutilized ? c.warn : item.stopped ? c.text : c.accent;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, Math.max(2, barH), [5, 5, 0, 0]);
      ctx.fill();

      // Value above bar
      ctx.fillStyle = c.textStrong;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.font = "600 10px Inter, sans-serif";
      ctx.fillText("$" + item.cost.toFixed(0), x + barW / 2, y - 4);

      // Name below
      ctx.fillStyle = c.text;
      ctx.textBaseline = "top";
      ctx.font = "10px Inter, sans-serif";
      const label = item.name.length > 13 ? item.name.slice(0, 11) + "…" : item.name;
      ctx.fillText(label, x + barW / 2, pad.top + plotH + 8);
    });
  }

  global.CloudPulse = global.CloudPulse || {};
  global.CloudPulse.Charts = {
    InteractiveLineChart,
    renderSparkline,
    renderCostBarChart,
    getThemeColors
  };
})(window);
