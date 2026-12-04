/**
 * API & Persistence Layer for CloudPulse
 * Supports live Java Spring Boot REST API integration with automatic fallback
 * to the built-in CloudWatch simulation engine when running standalone.
 */
(function (global) {
  "use strict";

  const STORAGE_KEYS = {
    settings: "cloudpulse_settings_v1",
    thresholds: "cloudpulse_thresholds_v1",
    theme: "cloudpulse_theme_v1"
  };

  const DEFAULT_SETTINGS = {
    dataMode: "simulation", // "simulation" | "api"
    apiBaseUrl: "http://localhost:8080/api",
    pollIntervalMs: 2000
  };

  const DEFAULT_THRESHOLDS = {
    cpuWarn: 75,
    cpuCrit: 90,
    netWarn: 120,
    netCrit: 180,
    memWarn: 80,
    consecutivePolls: 2,
    autoResolve: true
  };

  function safeJsonParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function loadSettings() {
    const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.settings), {});
    return Object.assign({}, DEFAULT_SETTINGS, saved);
  }

  function saveSettings(settings) {
    const merged = Object.assign({}, DEFAULT_SETTINGS, settings);
    localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(merged));
    return merged;
  }

  function loadThresholds() {
    const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.thresholds), {});
    return Object.assign({}, DEFAULT_THRESHOLDS, saved);
  }

  function saveThresholdsLocal(thresholds) {
    const merged = Object.assign({}, DEFAULT_THRESHOLDS, thresholds);
    localStorage.setItem(STORAGE_KEYS.thresholds, JSON.stringify(merged));
    return merged;
  }

  function loadTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    return saved === "light" ? "light" : "dark";
  }

  function saveTheme(theme) {
    localStorage.setItem(STORAGE_KEYS.theme, theme);
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 2500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
      if (!response.ok) {
        throw new Error("HTTP " + response.status);
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function testConnection(baseUrl) {
    const cleanUrl = baseUrl.replace(/\/+$/, "");
    try {
      const data = await fetchWithTimeout(cleanUrl + "/health", { method: "GET" }, 2500);
      return { ok: true, message: "Connected to Spring Boot API (" + (data.status || "UP") + ")." };
    } catch (err) {
      return {
        ok: false,
        message: "Spring Boot backend unreachable at " + cleanUrl + " (" + err.message + "). Falling back to Simulation Mode."
      };
    }
  }

  async function pushThresholds(settings, thresholds) {
    saveThresholdsLocal(thresholds);
    if (settings.dataMode !== "api") return { synced: false };
    try {
      const cleanUrl = settings.apiBaseUrl.replace(/\/+$/, "");
      await fetchWithTimeout(
        cleanUrl + "/thresholds",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(thresholds)
        },
        2500
      );
      return { synced: true };
    } catch {
      return { synced: false };
    }
  }

  async function fetchBackendState(settings) {
    if (settings.dataMode !== "api") {
      return { connected: false };
    }
    const cleanUrl = settings.apiBaseUrl.replace(/\/+$/, "");
    try {
      const [resources, alerts] = await Promise.all([
        fetchWithTimeout(cleanUrl + "/resources", { method: "GET" }, 2500),
        fetchWithTimeout(cleanUrl + "/alerts", { method: "GET" }, 2500)
      ]);
      return { connected: true, resources, alerts };
    } catch {
      return { connected: false };
    }
  }

  async function pushNewResource(settings, resource) {
    if (settings.dataMode !== "api") return { synced: false };
    try {
      const cleanUrl = settings.apiBaseUrl.replace(/\/+$/, "");
      await fetchWithTimeout(
        cleanUrl + "/resources",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(resource)
        },
        2500
      );
      return { synced: true };
    } catch {
      return { synced: false };
    }
  }

  async function patchAlertState(settings, alertId, state) {
    if (settings.dataMode !== "api") return { synced: false };
    try {
      const cleanUrl = settings.apiBaseUrl.replace(/\/+$/, "");
      await fetchWithTimeout(
        cleanUrl + "/alerts/" + encodeURIComponent(alertId),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state })
        },
        2500
      );
      return { synced: true };
    } catch {
      return { synced: false };
    }
  }

  global.CloudPulse = global.CloudPulse || {};
  global.CloudPulse.Api = {
    DEFAULT_SETTINGS,
    DEFAULT_THRESHOLDS,
    loadSettings,
    saveSettings,
    loadThresholds,
    saveThresholdsLocal,
    loadTheme,
    saveTheme,
    testConnection,
    pushThresholds,
    fetchBackendState,
    pushNewResource,
    patchAlertState
  };
})(window);
