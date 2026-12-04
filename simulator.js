/**
 * CloudWatch & AWS EC2 Telemetry Simulation Engine
 * Generates realistic CPU, Memory, Network In/Out series, evaluates threshold rules,
 * tracks consecutive breaches, and triggers/auto-resolves alert records.
 */
(function (global) {
  "use strict";

  const INSTANCE_PRICING_MONTHLY = {
    "t3.micro": 7.59,
    "t3.small": 15.18,
    "t3.medium": 30.37,
    "t3.large": 60.74,
    "m5.large": 70.08,
    "c5.xlarge": 124.10
  };

  const MAX_HISTORY = 45;

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function randomIp() {
    return "13." + Math.floor(randomBetween(110, 240)) + "." + Math.floor(randomBetween(10, 250)) + "." + Math.floor(randomBetween(10, 250));
  }

  function randomInstanceId() {
    const hex = "0123456789abcdef";
    let out = "i-0";
    for (let i = 0; i < 12; i++) {
      out += hex[Math.floor(Math.random() * hex.length)];
    }
    return out;
  }

  function createSeedInstances() {
    return [
      {
        id: "i-0a91f4c2b81e",
        name: "prod-api-gateway-01",
        type: "t3.large",
        region: "ap-south-1",
        publicIp: "13.234.81.14",
        profile: "balanced",
        powerState: "running",
        cpu: 54.2,
        memory: 61.5,
        netIn: 68.4,
        netOut: 52.1,
        spikeTicksLeft: 0,
        breachCounter: 0,
        history: []
      },
      {
        id: "i-0b44e8a19c02",
        name: "auth-service-node",
        type: "t3.medium",
        region: "ap-south-1",
        publicIp: "13.127.45.209",
        profile: "balanced",
        powerState: "running",
        cpu: 38.6,
        memory: 48.0,
        netIn: 42.3,
        netOut: 36.8,
        spikeTicksLeft: 0,
        breachCounter: 0,
        history: []
      },
      {
        id: "i-0c72d1f904e5",
        name: "mysql-telemetry-primary",
        type: "m5.large",
        region: "us-east-1",
        publicIp: "54.162.19.88",
        profile: "compute",
        powerState: "running",
        cpu: 68.9,
        memory: 74.2,
        netIn: 84.5,
        netOut: 71.0,
        spikeTicksLeft: 0,
        breachCounter: 0,
        history: []
      },
      {
        id: "i-0d19a3e772b1",
        name: "ml-anomaly-worker",
        type: "c5.xlarge",
        region: "us-east-1",
        publicIp: "54.210.94.132",
        profile: "compute",
        powerState: "running",
        cpu: 79.4,
        memory: 69.8,
        netIn: 96.2,
        netOut: 64.5,
        spikeTicksLeft: 0,
        breachCounter: 0,
        history: []
      },
      {
        id: "i-0e83b6d410a9",
        name: "staging-dashboard-ui",
        type: "t3.small",
        region: "eu-west-1",
        publicIp: "34.241.77.50",
        profile: "idle",
        powerState: "running",
        cpu: 9.4,
        memory: 26.5,
        netIn: 8.1,
        netOut: 6.4,
        spikeTicksLeft: 0,
        breachCounter: 0,
        history: []
      },
      {
        id: "i-0f55c9e038d7",
        name: "batch-report-cron",
        type: "t3.medium",
        region: "eu-west-1",
        publicIp: "34.250.112.19",
        profile: "idle",
        powerState: "stopped",
        cpu: 0,
        memory: 0,
        netIn: 0,
        netOut: 0,
        spikeTicksLeft: 0,
        breachCounter: 0,
        history: []
      }
    ];
  }

  class Simulator {
    constructor(initialThresholds) {
      this.thresholds = initialThresholds;
      this.instances = [];
      this.alerts = [];
      this.listeners = [];
      this.reset();
    }

    reset() {
      this.instances = createSeedInstances();
      this.alerts = [];
      const now = Date.now();
      // Pre-fill 24 historical samples (spaced 15s apart) so charts render immediately
      for (let step = 24; step >= 1; step--) {
        const ts = now - step * 15000;
        this.stepMetrics(ts, false);
      }
      // Seed one warning alert for ml-anomaly-worker so the dashboard looks informative at first glance
      const worker = this.instances.find((i) => i.id === "i-0d19a3e772b1");
      if (worker) {
        this.alerts.push({
          id: "ALT-" + (1000 + Math.floor(Math.random() * 9000)),
          timestamp: now - 45000,
          severity: "WARNING",
          instanceId: worker.id,
          instanceName: worker.name,
          metric: "CPUUtilization",
          observed: Number(worker.cpu.toFixed(1)),
          threshold: this.thresholds.cpuWarn,
          unit: "%",
          state: "ACTIVE"
        });
      }
    }

    setThresholds(thresholds) {
      this.thresholds = Object.assign({}, thresholds);
      this.instances.forEach((inst) => this.evaluateInstanceStatus(inst, false));
    }

    getMonthlyCost(inst) {
      const base = INSTANCE_PRICING_MONTHLY[inst.type] || 30.37;
      return inst.powerState === "stopped" ? Number((base * 0.12).toFixed(2)) : base;
    }

    computeNextValues(inst) {
      if (inst.powerState === "stopped") {
        inst.cpu = 0;
        inst.memory = 0;
        inst.netIn = 0;
        inst.netOut = 0;
        return;
      }

      let baseCpu = 42;
      let baseMem = 52;
      let baseNet = 48;

      if (inst.profile === "compute") {
        baseCpu = 64;
        baseMem = 68;
        baseNet = 85;
      } else if (inst.profile === "idle") {
        baseCpu = 10;
        baseMem = 28;
        baseNet = 9;
      }

      if (inst.spikeTicksLeft > 0) {
        inst.spikeTicksLeft -= 1;
        inst.cpu = clamp(inst.cpu + randomBetween(6, 16), 84, 98.6);
        inst.memory = clamp(inst.memory + randomBetween(1.5, 4.5), 68, 94.5);
        inst.netIn = clamp(inst.netIn + randomBetween(18, 36), 135, 225);
        inst.netOut = clamp(inst.netOut + randomBetween(14, 28), 110, 195);
        return;
      }

      const cpuDrift = (baseCpu - inst.cpu) * 0.18 + randomBetween(-5.5, 5.8);
      const memDrift = (baseMem - inst.memory) * 0.12 + randomBetween(-1.8, 1.9);
      const netInDrift = (baseNet - inst.netIn) * 0.22 + randomBetween(-9, 9.5);
      const netOutDrift = (baseNet * 0.78 - inst.netOut) * 0.22 + randomBetween(-7.5, 8);

      inst.cpu = clamp(Number((inst.cpu + cpuDrift).toFixed(1)), 2, 99);
      inst.memory = clamp(Number((inst.memory + memDrift).toFixed(1)), 12, 97);
      inst.netIn = clamp(Number((inst.netIn + netInDrift).toFixed(1)), 1, 240);
      inst.netOut = clamp(Number((inst.netOut + netOutDrift).toFixed(1)), 1, 220);
    }

    evaluateInstanceStatus(inst, emitAlerts) {
      if (inst.powerState === "stopped") {
        inst.status = "stopped";
        inst.breachCounter = 0;
        return;
      }

      const th = this.thresholds;
      const totalNet = Number((inst.netIn + inst.netOut).toFixed(1));
      const isCrit = inst.cpu >= th.cpuCrit || totalNet >= th.netCrit;
      const isWarn = !isCrit && (inst.cpu >= th.cpuWarn || totalNet >= th.netWarn || inst.memory >= th.memWarn);

      if (isCrit) {
        inst.status = "critical";
        inst.breachCounter += 1;
      } else if (isWarn) {
        inst.status = "warning";
        inst.breachCounter += 1;
      } else {
        inst.status = "running";
        inst.breachCounter = 0;
        if (emitAlerts && th.autoResolve) {
          this.alerts.forEach((a) => {
            if (a.instanceId === inst.id && a.state !== "RESOLVED") {
              a.state = "RESOLVED";
              a.resolvedAt = Date.now();
            }
          });
        }
        return;
      }

      if (!emitAlerts || inst.breachCounter < th.consecutivePolls) {
        return;
      }

      const severity = isCrit ? "CRITICAL" : "WARNING";
      let metric = "CPUUtilization";
      let observed = inst.cpu;
      let rule = isCrit ? th.cpuCrit : th.cpuWarn;
      let unit = "%";

      if (totalNet >= (isCrit ? th.netCrit : th.netWarn) && inst.cpu < (isCrit ? th.cpuCrit : th.cpuWarn)) {
        metric = "NetworkThroughput";
        observed = totalNet;
        rule = isCrit ? th.netCrit : th.netWarn;
        unit = " Mbps";
      } else if (inst.memory >= th.memWarn && inst.cpu < th.cpuWarn && totalNet < th.netWarn) {
        metric = "MemoryUtilization";
        observed = inst.memory;
        rule = th.memWarn;
        unit = "%";
      }

      const existingActive = this.alerts.find(
        (a) => a.instanceId === inst.id && a.metric === metric && a.state === "ACTIVE"
      );

      if (existingActive) {
        existingActive.observed = Number(observed.toFixed(1));
        if (severity === "CRITICAL" && existingActive.severity !== "CRITICAL") {
          existingActive.severity = "CRITICAL";
          existingActive.threshold = rule;
          existingActive.timestamp = Date.now();
        }
      } else {
        const alert = {
          id: "ALT-" + (1000 + Math.floor(Math.random() * 9000)),
          timestamp: Date.now(),
          severity,
          instanceId: inst.id,
          instanceName: inst.name,
          metric,
          observed: Number(observed.toFixed(1)),
          threshold: rule,
          unit,
          state: "ACTIVE"
        };
        this.alerts.unshift(alert);
        if (this.alerts.length > 80) this.alerts.pop();
        this.listeners.forEach((fn) => fn(alert));
      }
    }

    stepMetrics(timestamp = Date.now(), emitAlerts = true) {
      this.instances.forEach((inst) => {
        this.computeNextValues(inst);
        inst.history.push({
          ts: timestamp,
          cpu: Number(inst.cpu.toFixed(1)),
          memory: Number(inst.memory.toFixed(1)),
          netIn: Number(inst.netIn.toFixed(1)),
          netOut: Number(inst.netOut.toFixed(1))
        });
        if (inst.history.length > MAX_HISTORY) {
          inst.history.shift();
        }
        this.evaluateInstanceStatus(inst, emitAlerts);
      });
    }

    onAlert(cb) {
      this.listeners.push(cb);
    }

    triggerSpike(instanceId) {
      const candidates = this.instances.filter((i) => i.powerState === "running");
      if (!candidates.length) return null;
      const target = instanceId
        ? candidates.find((i) => i.id === instanceId) || candidates[0]
        : candidates[Math.floor(Math.random() * candidates.length)];

      target.spikeTicksLeft = 4;
      target.cpu = Math.max(target.cpu, 91.4);
      target.netIn = Math.max(target.netIn, 148.5);
      target.netOut = Math.max(target.netOut, 112.0);
      target.breachCounter = this.thresholds.consecutivePolls;
      target.history.push({
        ts: Date.now(),
        cpu: Number(target.cpu.toFixed(1)),
        memory: Number(target.memory.toFixed(1)),
        netIn: Number(target.netIn.toFixed(1)),
        netOut: Number(target.netOut.toFixed(1))
      });
      if (target.history.length > MAX_HISTORY) target.history.shift();
      this.evaluateInstanceStatus(target, true);
      return target;
    }

    togglePower(instanceId) {
      const inst = this.instances.find((i) => i.id === instanceId);
      if (!inst) return null;
      if (inst.powerState === "stopped") {
        inst.powerState = "running";
        inst.cpu = inst.profile === "idle" ? 12 : 34;
        inst.memory = inst.profile === "idle" ? 26 : 45;
        inst.netIn = 22;
        inst.netOut = 18;
      } else {
        inst.powerState = "stopped";
        inst.spikeTicksLeft = 0;
        inst.cpu = 0;
        inst.memory = 0;
        inst.netIn = 0;
        inst.netOut = 0;
      }
      this.evaluateInstanceStatus(inst, true);
      return inst;
    }

    addInstance({ name, type, region, profile }) {
      const inst = {
        id: randomInstanceId(),
        name: name.trim(),
        type,
        region,
        publicIp: randomIp(),
        profile,
        powerState: "running",
        cpu: profile === "compute" ? 58 : profile === "idle" ? 11 : 35,
        memory: profile === "compute" ? 64 : profile === "idle" ? 24 : 46,
        netIn: profile === "compute" ? 72 : profile === "idle" ? 9 : 34,
        netOut: profile === "compute" ? 55 : profile === "idle" ? 7 : 26,
        spikeTicksLeft: 0,
        breachCounter: 0,
        history: []
      };
      const now = Date.now();
      for (let s = 12; s >= 0; s--) {
        inst.history.push({
          ts: now - s * 15000,
          cpu: clamp(Number((inst.cpu + randomBetween(-6, 6)).toFixed(1)), 2, 95),
          memory: inst.memory,
          netIn: clamp(Number((inst.netIn + randomBetween(-5, 5)).toFixed(1)), 1, 200),
          netOut: clamp(Number((inst.netOut + randomBetween(-4, 4)).toFixed(1)), 1, 180)
        });
      }
      this.evaluateInstanceStatus(inst, false);
      this.instances.unshift(inst);
      return inst;
    }

    updateAlertState(alertId, state) {
      const found = this.alerts.find((a) => a.id === alertId);
      if (found) {
        found.state = state;
        if (state === "RESOLVED") found.resolvedAt = Date.now();
      }
      return found;
    }

    acknowledgeAllAlerts() {
      this.alerts.forEach((a) => {
        if (a.state === "ACTIVE") a.state = "ACKNOWLEDGED";
      });
    }
  }

  global.CloudPulse = global.CloudPulse || {};
  global.CloudPulse.Simulator = Simulator;
  global.CloudPulse.INSTANCE_PRICING_MONTHLY = INSTANCE_PRICING_MONTHLY;
})(window);
