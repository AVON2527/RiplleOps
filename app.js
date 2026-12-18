(() => {
  "use strict";

  const STORAGE_KEY = "rippleops_twin_state_v1";
  const HORIZON_HOURS = [0, 24, 48, 72];
  const HORIZON_LABELS = ["NOW (T+0h)", "+24 HOURS", "+48 HOURS", "+72 HOURS"];
  const HORIZON_HINTS = [
    "Real-time operational snapshot",
    "Short-term buffer burn & morning shift impact",
    "Mid-window replenishment gap & SLA exposure",
    "Full 3-day cascading domino projection"
  ];

  const BASELINE_STATE = {
    viewMode: "graph",
    horizonStep: 0,
    selectedNode: null,
    supplyDelayHours: 0,
    highwayCleared: true,
    branchBSpare: 40,
    stockUnits: 42,
    safetyThreshold: 20,
    burnRatePerHr: 0.5,
    totalStaff: 10,
    absentStaff: [],
    vipOrdersCount: 4,
    vipUnitsCommitted: 18,
    urgentVipClient: null,
    urgentVipUnits: 0,
    fixApplied: false,
    whatsappDraft: "",
    logs: []
  };

  let state = loadState();
  let animatedRevenue = 0;
  let revenueAnimFrame = null;
  let recognition = null;
  let isListening = false;

  // DOM References
  const el = {
    btnViewGraph: document.getElementById("btn-view-graph"),
    btnViewLegacy: document.getElementById("btn-view-legacy"),
    btnBackToTwin: document.getElementById("btn-back-to-twin"),
    rippleopsView: document.getElementById("rippleops-view"),
    legacyView: document.getElementById("legacy-view"),
    btnResetDemo: document.getElementById("btn-reset-demo"),

    kpiRevenuePill: document.getElementById("kpi-revenue-pill"),
    kpiRevenue: document.getElementById("kpi-revenue"),
    kpiVipPill: document.getElementById("kpi-vip-pill"),
    kpiVip: document.getElementById("kpi-vip"),
    kpiStockoutPill: document.getElementById("kpi-stockout-pill"),
    kpiStockout: document.getElementById("kpi-stockout"),

    chaosInput: document.getElementById("chaos-input"),
    btnVoice: document.getElementById("btn-voice"),
    voiceStatus: document.getElementById("voice-status"),
    btnSyncChaos: document.getElementById("btn-sync-chaos"),
    sampleChips: document.querySelectorAll(".sample-chip"),
    entityLogList: document.getElementById("entity-log-list"),
    logCount: document.getElementById("log-count"),

    graphStage: document.getElementById("graph-stage"),
    graphConnectors: document.getElementById("graph-connectors"),
    nodes: {
      supply: document.getElementById("node-supply"),
      inventory: document.getElementById("node-inventory"),
      workforce: document.getElementById("node-workforce"),
      crm: document.getElementById("node-crm"),
      revenue: document.getElementById("node-revenue")
    },
    badges: {
      supply: document.getElementById("badge-supply"),
      inventory: document.getElementById("badge-inventory"),
      workforce: document.getElementById("badge-workforce"),
      crm: document.getElementById("badge-crm"),
      revenue: document.getElementById("badge-revenue")
    },
    metrics: {
      supply: document.getElementById("metric-supply"),
      inventory: document.getElementById("metric-inventory"),
      workforce: document.getElementById("metric-workforce"),
      crm: document.getElementById("metric-crm"),
      revenue: document.getElementById("metric-revenue")
    },
    subs: {
      supply: document.getElementById("sub-supply"),
      inventory: document.getElementById("sub-inventory"),
      workforce: document.getElementById("sub-workforce"),
      crm: document.getElementById("sub-crm"),
      revenue: document.getElementById("sub-revenue")
    },

    nodeDrawer: document.getElementById("node-drawer"),
    drawerEyebrow: document.getElementById("drawer-eyebrow"),
    drawerTitle: document.getElementById("drawer-title"),
    drawerDesc: document.getElementById("drawer-desc"),
    drawerActions: document.getElementById("drawer-actions"),
    btnCloseDrawer: document.getElementById("btn-close-drawer"),

    timeSlider: document.getElementById("time-slider"),
    horizonBadge: document.getElementById("horizon-badge"),
    horizonImpactHint: document.getElementById("horizon-impact-hint"),
    tickBtns: document.querySelectorAll(".tick-btn"),

    fixCard: document.getElementById("fix-card"),
    fixTag: document.getElementById("fix-tag"),
    fixHeadline: document.getElementById("fix-headline"),
    fixDetail: document.getElementById("fix-detail"),
    fixSavings: document.getElementById("fix-savings"),
    fixEta: document.getElementById("fix-eta"),
    btnApplyFix: document.getElementById("btn-apply-fix"),
    whatsappDraftBox: document.getElementById("whatsapp-draft-box"),
    waDraftText: document.getElementById("wa-draft-text"),
    btnCopyWa: document.getElementById("btn-copy-wa"),

    radarCards: document.querySelectorAll(".radar-card")
  };

  function cloneBaseline() {
    return JSON.parse(JSON.stringify(BASELINE_STATE));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return cloneBaseline();
      const parsed = JSON.parse(raw);
      return { ...cloneBaseline(), ...parsed };
    } catch {
      return cloneBaseline();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }

  function formatINR(amount) {
    return "₹" + Math.max(0, Math.round(amount)).toLocaleString("en-IN");
  }

  function severityRank(sev) {
    if (sev === "critical") return 2;
    if (sev === "warning") return 1;
    return 0;
  }

  function maxSeverity(a, b) {
    return severityRank(a) >= severityRank(b) ? a : b;
  }

  function severityLabel(sev) {
    if (sev === "critical") return "Critical";
    if (sev === "warning") return "Warning";
    return "Healthy";
  }

  // ==========================================================
  // Core Domino-Effect Projection Engine
  // ==========================================================
  function computeProjection(s) {
    const H = HORIZON_HOURS[s.horizonStep] ?? 0;
    const etaHours = 12 + s.supplyDelayHours;
    const totalVipDemand = s.vipUnitsCommitted + s.urgentVipUnits;
    const effectiveBurn = s.burnRatePerHr + totalVipDemand / 48;

    // Hours until stockout from current moment
    const rawHoursToEmpty = effectiveBurn > 0 ? s.stockUnits / effectiveBurn : 999;
    const willReplenishBeforeEmpty = etaHours <= rawHoursToEmpty;
    const hoursUntilStockout = willReplenishBeforeEmpty ? 999 : Math.max(0, Math.round(rawHoursToEmpty));

    // Projected stock at horizon H
    let projectedStock = s.stockUnits - H * effectiveBurn;
    if (H >= etaHours && s.supplyDelayHours === 0) {
      projectedStock += 60;
    } else if (H >= etaHours && s.supplyDelayHours > 0) {
      // Late replenishment arrives, but damage before ETA still occurred
      projectedStock += 60;
    }
    projectedStock = Math.max(0, Math.round(projectedStock));

    const stockoutDuringWindow = !willReplenishBeforeEmpty && H >= rawHoursToEmpty;
    const stockShortfall = Math.max(0, totalVipDemand - s.stockUnits);

    // 1. Supply Chain Node
    let supplySeverity = "healthy";
    if (s.supplyDelayHours >= 36) supplySeverity = "critical";
    else if (s.supplyDelayHours > 0) supplySeverity = "warning";

    const supplyMetric =
      s.supplyDelayHours > 0
        ? `Supplier A · +${s.supplyDelayHours}h Delay`
        : "Supplier A · On-Time";
    const supplySub =
      s.supplyDelayHours > 0
        ? `ETA ${etaHours}h · Branch B: ${s.branchBSpare} spare`
        : `ETA ${etaHours}h · Branch B: ${s.branchBSpare} spare`;

    // 2. Inventory Node
    let inventorySeverity = "healthy";
    if (
      projectedStock <= 10 ||
      hoursUntilStockout <= 18 ||
      stockoutDuringWindow ||
      stockShortfall >= 10
    ) {
      inventorySeverity = "critical";
    } else if (
      projectedStock < s.safetyThreshold ||
      hoursUntilStockout <= 42 ||
      stockShortfall > 0
    ) {
      inventorySeverity = "warning";
    }
    // Upstream severe delay compounds inventory outlook at +24h/+48h/+72h
    if (s.supplyDelayHours >= 24 && H >= 24 && s.stockUnits < 35) {
      inventorySeverity = maxSeverity(inventorySeverity, H >= 48 ? "critical" : "warning");
    }

    const displayStock = H === 0 ? s.stockUnits : projectedStock;
    const inventoryMetric =
      stockoutDuringWindow && projectedStock === 0
        ? "SKU-104: 0 units (STOCKOUT)"
        : `SKU-104: ${displayStock} units`;
    const inventorySub =
      hoursUntilStockout >= 72
        ? `Safety floor: ${s.safetyThreshold} · Burn: ${effectiveBurn.toFixed(1)}/hr`
        : `Stockout in ${hoursUntilStockout}h · Floor: ${s.safetyThreshold}`;

    // 3. Workforce / Attendance Node
    const absentCount = s.absentStaff.length;
    const activeStaff = Math.max(0, s.totalStaff - absentCount);
    const attendancePct = Math.round((activeStaff / s.totalStaff) * 100);
    let workforceSeverity = "healthy";
    if (absentCount >= 2 || (absentCount >= 1 && (H >= 24 || s.urgentVipUnits > 0))) {
      workforceSeverity = absentCount >= 2 || H >= 48 ? "critical" : "warning";
    } else if (absentCount === 1) {
      workforceSeverity = "warning";
    }

    const workforceMetric = `${activeStaff} / ${s.totalStaff} Active (${attendancePct}%)`;
    const workforceSub =
      absentCount > 0
        ? `Absent: ${s.absentStaff.slice(0, 2).join(", ")}${absentCount > 2 ? ` +${absentCount - 2}` : ""}`
        : "100% capacity · Dispatch ready";

    // 4. VIP Orders / CRM Node
    const totalOrders = s.vipOrdersCount + (s.urgentVipUnits > 0 ? 1 : 0);
    let vipImpacted = 0;

    if (stockShortfall > 0 || hoursUntilStockout < 48 || stockoutDuringWindow) {
      vipImpacted += s.urgentVipUnits > 0 ? 2 : 1;
    }
    if (s.supplyDelayHours >= 24 && H >= 24) {
      vipImpacted += 1;
    }
    if (absentCount >= 2 || (absentCount >= 1 && H >= 24)) {
      vipImpacted += 1;
    }
    if (H >= 48 && (stockShortfall > 0 || s.supplyDelayHours > 0 || absentCount >= 2)) {
      vipImpacted += 1;
    }
    vipImpacted = Math.min(Math.max(vipImpacted, 0), totalOrders);
    if (
      s.supplyDelayHours === 0 &&
      absentCount === 0 &&
      s.stockUnits >= s.safetyThreshold &&
      stockShortfall === 0
    ) {
      vipImpacted = 0;
    }

    let crmSeverity = "healthy";
    if (vipImpacted >= 2 || (vipImpacted >= 1 && H >= 24)) crmSeverity = "critical";
    else if (vipImpacted >= 1) crmSeverity = "warning";

    const crmMetric = `${vipImpacted} / ${totalOrders} Orders At Risk`;
    const crmSub = s.urgentVipClient
      ? `${s.urgentVipClient}: ${s.urgentVipUnits}u urgent · ${totalVipDemand}u total`
      : `${totalVipDemand} units committed · ${vipImpacted === 0 ? "SLA clear" : "SLA breach risk"}`;

    // 5. Revenue Impact Node
    let revenueAtRisk = 0;
    if (vipImpacted > 0 || inventorySeverity !== "healthy" || supplySeverity !== "healthy" || workforceSeverity !== "healthy") {
      const timeFactor = 1 + s.horizonStep * 0.55;
      const stockPenalty = stockShortfall * 5800 + (hoursUntilStockout < 48 ? (48 - hoursUntilStockout) * 1400 : 0);
      const slaPenalty = vipImpacted * 48000;
      const delayPenalty = s.supplyDelayHours * 950;
      const crewPenalty = absentCount * 16500;
      revenueAtRisk = Math.round(((stockPenalty + slaPenalty + delayPenalty + crewPenalty) * timeFactor) / 1000) * 1000;
    }

    let revenueSeverity = "healthy";
    if (revenueAtRisk >= 150000) revenueSeverity = "critical";
    else if (revenueAtRisk > 0) revenueSeverity = "warning";

    const revenueMetric = `${formatINR(revenueAtRisk)} at risk`;
    const revenueSub =
      revenueAtRisk > 0
        ? `Projected SLA + churn exposure (${HORIZON_LABELS[s.horizonStep]})`
        : "Zero SLA penalty exposure";

    // Build Dynamic Recommended Fix
    const recommendation = buildRecommendation(s, {
      revenueAtRisk,
      vipImpacted,
      hoursUntilStockout,
      stockShortfall,
      absentCount
    });

    return {
      horizonHours: H,
      hoursUntilStockout,
      projectedStock,
      vipImpacted,
      revenueAtRisk,
      nodes: {
        supply: { severity: supplySeverity, metric: supplyMetric, sub: supplySub },
        inventory: { severity: inventorySeverity, metric: inventoryMetric, sub: inventorySub },
        workforce: { severity: workforceSeverity, metric: workforceMetric, sub: workforceSub },
        crm: { severity: crmSeverity, metric: crmMetric, sub: crmSub },
        revenue: { severity: revenueSeverity, metric: revenueMetric, sub: revenueSub }
      },
      recommendation
    };
  }

  function buildRecommendation(s, metrics) {
    const hasRisk =
      metrics.revenueAtRisk > 0 ||
      s.supplyDelayHours > 0 ||
      s.stockUnits < s.safetyThreshold ||
      s.absentStaff.length > 0 ||
      s.urgentVipUnits > 0;

    if (!hasRisk) {
      return {
        actionable: false,
        headline: s.fixApplied
          ? "Mitigation applied — all 5 operational nodes healthy."
          : "Operations balanced — no cascade risk detected.",
        detail: s.fixApplied
          ? "Branch B transfer dispatched, shift coverage locked, and VIP SLAs secured."
          : "Trigger a Chaos Inbox message, click any node, or drag Time-Travel forward to simulate a domino failure.",
        protectedAmount: 0,
        whatsapp: s.whatsappDraft || ""
      };
    }

    const actions = [];
    const transferQty = Math.min(s.branchBSpare, Math.max(20, metrics.stockShortfall + 12));
    if (s.stockUnits < s.safetyThreshold || metrics.stockShortfall > 0 || s.supplyDelayHours > 0) {
      actions.push(`Reroute ${transferQty} units from Branch B`);
    }
    if (s.absentStaff.length > 0) {
      actions.push("Reassign Amit to Dispatch");
    }
    if (s.supplyDelayHours > 0) {
      actions.push("Switch Supplier A lane to Express Courier");
    }
    if (s.urgentVipClient) {
      actions.push(`Prioritize ${s.urgentVipClient} batch`);
    }

    const headline = actions.length > 0 ? actions.join(" + ") : "Rebalance safety stock & dispatch shift";
    const detail = `Prevents ${metrics.vipImpacted || 1} VIP SLA breach${metrics.vipImpacted === 1 ? "" : "es"} and neutralizes ${formatINR(metrics.revenueAtRisk)} cascade exposure.`;

    const clientName = s.urgentVipClient || "Sharma Traders";
    const waText = `Hi ${clientName} team — quick update from Operations: we've expedited ${transferQty} units of SKU-104 from our Branch B hub with dedicated dispatch assigned (${s.absentStaff.length > 0 ? "Amit leading today's run" : "priority bay"}). Your order remains locked for on-time delivery today. Tracking link coming shortly!`;

    return {
      actionable: true,
      headline,
      detail,
      protectedAmount: metrics.revenueAtRisk,
      whatsapp: waText
    };
  }

  // ==========================================================
  // Chaos Inbox Regex / Keyword Entity Parser
  // ==========================================================
  function parseChaosMessage(rawText) {
    const text = rawText.trim();
    if (!text) return null;

    const captured = [];
    let worstSeverity = "healthy";
    state.fixApplied = false;
    state.whatsappDraft = "";

    // 1. Highway / Weather Clear or Supply Recovery
    if (/rain cleared|highway cleared|route clear|back on track|arrived/i.test(text)) {
      state.highwayCleared = true;
      state.supplyDelayHours = 0;
      captured.push("Supply → Route Cleared (0h delay)");
    }

    // 2. Supply Delay Detection (e.g. "delayed 2 days", "delay 48h", "+48h")
    const delayMatch = text.match(/(?:delay(?:ed)?|late|stuck)[^0-9]{0,16}(\d+)\s*(day|days|d|hr|hrs|hour|hours|h)\b/i)
      || text.match(/\+(\d+)\s*(h|hr|hrs|hour|hours|day|days|d)\s*(?:delay)?/i);
    if (delayMatch) {
      const val = parseInt(delayMatch[1], 10);
      const unit = delayMatch[2].toLowerCase();
      const hours = unit.startsWith("d") ? val * 24 : val;
      state.supplyDelayHours = Math.max(state.supplyDelayHours, hours);
      const supplierMatch = text.match(/Supplier\s+[A-Z0-9]+/i);
      const supName = supplierMatch ? supplierMatch[0] : "Supplier A";
      captured.push(`Supply → ${supName}: +${hours}h delay`);
      worstSeverity = maxSeverity(worstSeverity, hours >= 36 ? "critical" : "warning");
    }

    // 3. Branch B Spare / Inbound Units
    const branchMatch = text.match(/Branch\s+[A-Z0-9]+[^0-9]{0,24}(\d+)\s*(?:spare\s*)?units?/i);
    if (branchMatch) {
      const spare = parseInt(branchMatch[1], 10);
      state.branchBSpare = spare;
      // Partially replenish or buffer availability
      captured.push(`Branch B → +${spare} spare SKU-104`);
    }

    // 4. Inventory Stock Level (e.g. "SKU-104 down to 8 units")
    const skuMatch = text.match(/SKU-\d+/i);
    const sku = skuMatch ? skuMatch[0].toUpperCase() : "SKU-104";
    const stockDropMatch = text.match(/(?:down to|only|left with|stock(?:\s+at)?|inventory(?:\s+at)?)\s*(\d+)\s*(?:units?|pcs)?/i);
    if (stockDropMatch && !branchMatch) {
      const qty = parseInt(stockDropMatch[1], 10);
      state.stockUnits = qty;
      captured.push(`Inventory → ${sku}: ${qty} units`);
      worstSeverity = maxSeverity(worstSeverity, qty <= 12 ? "critical" : "warning");
    } else if (!stockDropMatch && /low stock|stockout/i.test(text)) {
      state.stockUnits = Math.min(state.stockUnits, 8);
      captured.push(`Inventory → ${sku}: ${state.stockUnits} units`);
      worstSeverity = maxSeverity(worstSeverity, "critical");
    }

    // 5. VIP / Urgent Order Detection (e.g. "Sharma Traders urgent order for 25 units")
    const vipClientMatch = text.match(/([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?)\s+(?:urgent|priority|vip)\s+order/i);
    const orderUnitsMatch = text.match(/order(?:\s+for)?\s+(\d+)\s*units?/i);
    if (vipClientMatch || /urgent order|vip order/i.test(text)) {
      const client = vipClientMatch ? vipClientMatch[1].trim() : "VIP Client";
      const units = orderUnitsMatch ? parseInt(orderUnitsMatch[1], 10) : 25;
      state.urgentVipClient = client;
      state.urgentVipUnits = units;
      captured.push(`CRM → ${client}: ${units}u urgent`);
      worstSeverity = maxSeverity(worstSeverity, "warning");
    }

    // 6. Workforce / Attendance Detection
    // Pattern A: "<Name> absent" / "<Name> on leave"
    const namedAbsentMatches = [...text.matchAll(/\b([A-Z][a-z]{2,15})\s+(?:is\s+)?(?:absent|on leave|sick|unavailable)\b/g)];
    for (const m of namedAbsentMatches) {
      const person = m[1];
      if (!["Today", "Branch", "Supplier", "Sharma", "Traders", "Orders"].includes(person)) {
        if (!state.absentStaff.includes(person)) {
          state.absentStaff.push(person);
        }
        captured.push(`HR → ${person}: Absent`);
        worstSeverity = maxSeverity(worstSeverity, "warning");
      }
    }

    // Pattern B: "2 delivery staff on leave" / "2 staff absent"
    const countLeaveMatch = text.match(/(\d+)\s+(?:delivery\s+|warehouse\s+|dispatch\s+)?(?:staff|drivers?|workers?|employees?)\s+(?:on leave|absent|out)/i);
    if (countLeaveMatch) {
      const count = parseInt(countLeaveMatch[1], 10);
      for (let i = 1; i <= count; i++) {
        const label = `Delivery #${state.absentStaff.length + 1}`;
        state.absentStaff.push(label);
      }
      captured.push(`HR → -${count} delivery staff`);
      worstSeverity = maxSeverity(worstSeverity, count >= 2 ? "critical" : "warning");
    }

    if (captured.length === 0) {
      captured.push("Ops Note → Logged to Twin context");
    }

    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    state.logs.unshift({
      id: Date.now(),
      time: timeStr,
      summary: captured.join(" | "),
      source: text,
      severity: worstSeverity
    });
    state.logs = state.logs.slice(0, 18);

    return captured;
  }

  // ==========================================================
  // Rendering & Smooth Animations
  // ==========================================================
  function animateRevenueKPI(targetValue) {
    if (revenueAnimFrame) cancelAnimationFrame(revenueAnimFrame);
    const startVal = animatedRevenue;
    const diff = targetValue - startVal;
    if (Math.abs(diff) < 10) {
      animatedRevenue = targetValue;
      el.kpiRevenue.textContent = formatINR(targetValue);
      return;
    }

    const duration = 380;
    const startTime = performance.now();

    function step(now) {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      animatedRevenue = startVal + diff * eased;
      el.kpiRevenue.textContent = formatINR(animatedRevenue);
      if (t < 1) {
        revenueAnimFrame = requestAnimationFrame(step);
      } else {
        animatedRevenue = targetValue;
        el.kpiRevenue.textContent = formatINR(targetValue);
      }
    }
    revenueAnimFrame = requestAnimationFrame(step);
  }

  function renderViewMode() {
    const isGraph = state.viewMode === "graph";
    el.rippleopsView.classList.toggle("hidden", !isGraph);
    el.legacyView.classList.toggle("hidden", isGraph);
    el.btnViewGraph.classList.toggle("active", isGraph);
    el.btnViewLegacy.classList.toggle("active", !isGraph);
    el.btnViewGraph.setAttribute("aria-selected", String(isGraph));
    el.btnViewLegacy.setAttribute("aria-selected", String(!isGraph));
    if (isGraph) {
      requestAnimationFrame(drawConnectors);
    }
  }

  function renderLogs() {
    el.logCount.textContent = `${state.logs.length} event${state.logs.length === 1 ? "" : "s"}`;
    if (state.logs.length === 0) {
      el.entityLogList.innerHTML =
        '<div class="empty-log">Waiting for operational updates. Paste a message or click a sample chip above.</div>';
      return;
    }

    el.entityLogList.innerHTML = state.logs
      .map(
        (item) => `
        <div class="log-card severity-${item.severity}">
          <div class="log-card-top">
            <span>PARSED ENTITIES</span>
            <span>${escapeHtml(item.time)}</span>
          </div>
          <div class="log-entities">${escapeHtml(item.summary)}</div>
          <div class="log-source" title="${escapeHtml(item.source)}">“${escapeHtml(item.source)}”</div>
        </div>`
      )
      .join("");
  }

  function renderNodeDrawer() {
    const nodeKey = state.selectedNode;
    Object.entries(el.nodes).forEach(([k, nodeEl]) => {
      nodeEl.classList.toggle("selected", k === nodeKey);
    });

    if (!nodeKey) {
      el.nodeDrawer.classList.add("hidden");
      return;
    }

    const configs = {
      supply: {
        eyebrow: "NODE 01 · UPSTREAM SUPPLY",
        title: "Supply Chain Simulator",
        desc: "Inject supplier transit delays or restore highway flow.",
        buttons: [
          { label: "Delay Supplier +48h", cls: "danger", act: () => { state.supplyDelayHours = 48; state.highwayCleared = false; } },
          { label: "Minor Delay +24h", cls: "warn", act: () => { state.supplyDelayHours = 24; } },
          { label: "Clear Delay (On-Time)", cls: "safe", act: () => { state.supplyDelayHours = 0; state.highwayCleared = true; } }
        ]
      },
      inventory: {
        eyebrow: "NODE 02 · WAREHOUSE STOCK",
        title: "Inventory Simulator (SKU-104)",
        desc: `Current stock: ${state.stockUnits} units (Safety floor: ${state.safetyThreshold}).`,
        buttons: [
          { label: "Drop Stock to 8", cls: "danger", act: () => { state.stockUnits = 8; } },
          { label: "Drop Stock to 16", cls: "warn", act: () => { state.stockUnits = 16; } },
          { label: "Restock to 45 units", cls: "safe", act: () => { state.stockUnits = 45; } }
        ]
      },
      workforce: {
        eyebrow: "NODE 03 · OPS ATTENDANCE",
        title: "Workforce / Attendance Simulator",
        desc: `Active crew: ${Math.max(0, state.totalStaff - state.absentStaff.length)}/${state.totalStaff}.`,
        buttons: [
          { label: "Mark 2 Staff Absent", cls: "danger", act: () => { state.absentStaff = ["Ramesh", "Suresh"]; } },
          { label: "Mark Ramesh Absent", cls: "warn", act: () => { if (!state.absentStaff.includes("Ramesh")) state.absentStaff.push("Ramesh"); } },
          { label: "Full Attendance (10/10)", cls: "safe", act: () => { state.absentStaff = []; } }
        ]
      },
      crm: {
        eyebrow: "NODE 04 · VIP DEMAND",
        title: "VIP Orders / CRM Simulator",
        desc: "Simulate sudden VIP demand spikes or clear urgent backlog.",
        buttons: [
          { label: "Add Urgent VIP Order (+25u)", cls: "danger", act: () => { state.urgentVipClient = "Sharma Traders"; state.urgentVipUnits = 25; } },
          { label: "Add Medium VIP Order (+12u)", cls: "warn", act: () => { state.urgentVipClient = "Apex Infra"; state.urgentVipUnits = 12; } },
          { label: "Clear Urgent Backlog", cls: "safe", act: () => { state.urgentVipClient = null; state.urgentVipUnits = 0; } }
        ]
      },
      revenue: {
        eyebrow: "NODE 05 · BLAST RADIUS",
        title: "Revenue Impact Inspector",
        desc: "Revenue exposure aggregates upstream stockouts, SLA penalties, and crew bottlenecks.",
        buttons: [
          { label: "Simulate Full Cascade", cls: "danger", act: () => { state.supplyDelayHours = 48; state.stockUnits = 8; state.absentStaff = ["Ramesh", "Suresh"]; state.urgentVipClient = "Sharma Traders"; state.urgentVipUnits = 25; } },
          { label: "Jump to +72h Horizon", cls: "warn", act: () => { state.horizonStep = 3; } },
          { label: "Restore Baseline", cls: "safe", act: () => { resetToBaseline(false); } }
        ]
      }
    };

    const cfg = configs[nodeKey];
    el.drawerEyebrow.textContent = cfg.eyebrow;
    el.drawerTitle.textContent = cfg.title;
    el.drawerDesc.textContent = cfg.desc;
    el.drawerActions.innerHTML = "";

    cfg.buttons.forEach((btnCfg) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `sim-btn ${btnCfg.cls}`;
      b.textContent = btnCfg.label;
      b.addEventListener("click", () => {
        state.fixApplied = false;
        state.whatsappDraft = "";
        btnCfg.act();
        logManualSim(cfg.title, btnCfg.label, btnCfg.cls);
        saveState();
        renderAll();
      });
      el.drawerActions.appendChild(b);
    });

    el.nodeDrawer.classList.remove("hidden");
  }

  function logManualSim(nodeTitle, actionLabel, cls) {
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const sev = cls === "danger" ? "critical" : cls === "warn" ? "warning" : "healthy";
    state.logs.unshift({
      id: Date.now(),
      time: now,
      summary: `Manual Sim → ${nodeTitle.replace(" Simulator", "")}: ${actionLabel}`,
      source: `Interactive node control (${actionLabel})`,
      severity: sev
    });
    state.logs = state.logs.slice(0, 18);
  }

  function drawConnectors() {
    if (state.viewMode !== "graph") return;
    const svg = el.graphConnectors;
    const stageRect = el.graphStage.getBoundingClientRect();
    if (stageRect.width < 50 || stageRect.height < 50) return;

    const proj = computeProjection(state);
    const pairs = [
      ["supply", "inventory"],
      ["inventory", "workforce"],
      ["workforce", "crm"],
      ["crm", "revenue"]
    ];

    const defs = `
      <defs>
        <marker id="arrow-healthy" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981"></path>
        </marker>
        <marker id="arrow-warning" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b"></path>
        </marker>
        <marker id="arrow-critical" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444"></path>
        </marker>
      </defs>
    `;

    let pathsHtml = "";
    pairs.forEach(([fromKey, toKey], idx) => {
      const fromEl = el.nodes[fromKey];
      const toEl = el.nodes[toKey];
      if (!fromEl || !toEl) return;

      const r1 = fromEl.getBoundingClientRect();
      const r2 = toEl.getBoundingClientRect();

      let x1, y1, x2, y2, d;
      if (idx === 2) {
        // Workforce (top-right) -> CRM (bottom-left) diagonal S-curve
        x1 = r1.left - stageRect.left + r1.width * 0.35;
        y1 = r1.bottom - stageRect.top;
        x2 = r2.left - stageRect.left + r2.width * 0.5;
        y2 = r2.top - stageRect.top;
        const midY = (y1 + y2) / 2;
        d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
      } else {
        // Horizontal left-to-right connection
        x1 = r1.right - stageRect.left;
        y1 = r1.top - stageRect.top + r1.height / 2;
        x2 = r2.left - stageRect.left;
        y2 = r2.top - stageRect.top + r2.height / 2;
        const dx = Math.max(24, (x2 - x1) * 0.5);
        d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      }

      const edgeSev = maxSeverity(proj.nodes[fromKey].severity, proj.nodes[toKey].severity);
      pathsHtml += `
        <path class="connector-base" d="${d}"></path>
        <path class="connector-flow ${edgeSev}" d="${d}" marker-end="url(#arrow-${edgeSev})"></path>
      `;
    });

    svg.setAttribute("viewBox", `0 0 ${stageRect.width} ${stageRect.height}`);
    svg.innerHTML = defs + pathsHtml;
  }

  function renderAll() {
    const proj = computeProjection(state);

    // 1. Header KPI Pills
    animateRevenueKPI(proj.revenueAtRisk);
    el.kpiRevenuePill.dataset.severity = proj.nodes.revenue.severity;

    el.kpiVip.textContent = String(proj.vipImpacted);
    el.kpiVipPill.dataset.severity = proj.nodes.crm.severity;

    el.kpiStockout.textContent = proj.hoursUntilStockout >= 72 ? "72h+" : `${proj.hoursUntilStockout}h`;
    el.kpiStockoutPill.dataset.severity =
      proj.hoursUntilStockout <= 18
        ? "critical"
        : proj.hoursUntilStockout <= 42
        ? "warning"
        : "healthy";

    // 2. 5 Twin Nodes
    Object.entries(proj.nodes).forEach(([key, data]) => {
      el.nodes[key].dataset.severity = data.severity;
      el.badges[key].textContent = severityLabel(data.severity);
      el.metrics[key].textContent = data.metric;
      el.subs[key].textContent = data.sub;
    });

    // 3. Time-Travel Slider & Ticks
    el.timeSlider.value = String(state.horizonStep);
    el.horizonBadge.textContent = HORIZON_LABELS[state.horizonStep];
    el.horizonImpactHint.textContent = HORIZON_HINTS[state.horizonStep];
    el.tickBtns.forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.step) === state.horizonStep);
    });

    // 4. Recommended Fix & WhatsApp Draft
    const rec = proj.recommendation;
    el.fixHeadline.textContent = rec.headline;
    el.fixDetail.textContent = rec.detail;
    el.fixSavings.textContent = `Protected: ${formatINR(rec.protectedAmount)}`;
    el.btnApplyFix.disabled = !rec.actionable;

    if (rec.actionable) {
      el.fixCard.dataset.state = "actionable";
      el.fixTag.textContent = "ACTION READY";
    } else if (state.fixApplied) {
      el.fixCard.dataset.state = "resolved";
      el.fixTag.textContent = "RESOLVED";
    } else {
      el.fixCard.dataset.state = "nominal";
      el.fixTag.textContent = "NOMINAL";
    }

    if (state.fixApplied && state.whatsappDraft) {
      el.whatsappDraftBox.classList.remove("hidden");
      el.waDraftText.textContent = state.whatsappDraft;
    } else {
      el.whatsappDraftBox.classList.add("hidden");
    }

    renderLogs();
    renderNodeDrawer();
    renderViewMode();
  }

  function applyRecommendedFix() {
    const proj = computeProjection(state);
    if (!proj.recommendation.actionable) return;

    const waDraft = proj.recommendation.whatsapp;
    const savedAmount = proj.revenueAtRisk;

    // Resolve cascade across all 4 operational layers
    state.supplyDelayHours = 0;
    state.highwayCleared = true;
    state.stockUnits = Math.max(state.stockUnits + Math.min(20, state.branchBSpare), 44);
    state.branchBSpare = Math.max(0, state.branchBSpare - 20);
    state.absentStaff = [];
    state.urgentVipUnits = 0;
    state.urgentVipClient = null;
    state.fixApplied = true;
    state.whatsappDraft = waDraft;

    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    state.logs.unshift({
      id: Date.now(),
      time: now,
      summary: `Mitigation Applied → All nodes restored (${formatINR(savedAmount)} protected)`,
      source: proj.recommendation.headline,
      severity: "healthy"
    });
    state.logs = state.logs.slice(0, 18);

    saveState();
    renderAll();
  }

  function resetToBaseline(clearLogs = true) {
    const currentView = state.viewMode;
    const preservedLogs = clearLogs ? [] : state.logs;
    state = cloneBaseline();
    state.viewMode = currentView;
    state.logs = preservedLogs;
    el.chaosInput.value = "";
    saveState();
    renderAll();
  }

  // ==========================================================
  // Web Speech API Voice Input
  // ==========================================================
  function showVoiceStatus(msg, isError = false) {
    el.voiceStatus.textContent = msg;
    el.voiceStatus.style.color = isError ? "#fca5a5" : "#38bdf8";
    el.voiceStatus.classList.toggle("visible", Boolean(msg));
  }

  function initVoiceInput() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

    el.btnVoice.addEventListener("click", () => {
      if (!SpeechRec) {
        showVoiceStatus(
          "Voice recognition is not supported in this browser — type your update or click a sample chip.",
          true
        );
        return;
      }

      if (isListening && recognition) {
        recognition.stop();
        return;
      }

      recognition = new SpeechRec();
      recognition.lang = "en-IN";
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        isListening = true;
        el.btnVoice.classList.add("listening");
        showVoiceStatus("Listening... speak your operational update now.");
      };

      recognition.onresult = (event) => {
        let transcript = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        el.chaosInput.value = transcript.trim();
      };

      recognition.onerror = (event) => {
        isListening = false;
        el.btnVoice.classList.remove("listening");
        const reason =
          event.error === "not-allowed"
            ? "Microphone permission denied — allow mic access or paste text."
            : `Voice input error (${event.error}) — paste text or use sample chips.`;
        showVoiceStatus(reason, true);
      };

      recognition.onend = () => {
        isListening = false;
        el.btnVoice.classList.remove("listening");
        if (el.chaosInput.value.trim()) {
          showVoiceStatus("Voice captured — click 'Sync Chaos' to parse.");
        } else {
          showVoiceStatus("");
        }
      };

      try {
        recognition.start();
      } catch {
        showVoiceStatus("Unable to start microphone — try typing or clicking a sample chip.", true);
      }
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ==========================================================
  // Event Bindings
  // ==========================================================
  function bindEvents() {
    // View Mode Toggle
    el.btnViewGraph.addEventListener("click", () => {
      state.viewMode = "graph";
      saveState();
      renderViewMode();
    });

    el.btnViewLegacy.addEventListener("click", () => {
      state.viewMode = "legacy";
      saveState();
      renderViewMode();
    });

    el.btnBackToTwin.addEventListener("click", () => {
      state.viewMode = "graph";
      saveState();
      renderViewMode();
    });

    // Reset Demo
    el.btnResetDemo.addEventListener("click", () => {
      resetToBaseline(true);
    });

    // Sample Chips
    el.sampleChips.forEach((chip) => {
      chip.addEventListener("click", () => {
        el.chaosInput.value = chip.dataset.sample || "";
        el.chaosInput.focus();
      });
    });

    // Sync Chaos
    el.btnSyncChaos.addEventListener("click", () => {
      const text = el.chaosInput.value.trim();
      if (!text) {
        el.chaosInput.focus();
        showVoiceStatus("Paste a message or click a sample chip first.", true);
        return;
      }
      showVoiceStatus("");
      parseChaosMessage(text);
      el.chaosInput.value = "";
      saveState();
      renderAll();
    });

    // Allow Cmd/Ctrl+Enter inside textarea
    el.chaosInput.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        el.btnSyncChaos.click();
      }
    });

    // Interactive Node Selection
    Object.entries(el.nodes).forEach(([key, nodeEl]) => {
      const toggleNode = () => {
        state.selectedNode = state.selectedNode === key ? null : key;
        saveState();
        renderNodeDrawer();
      };
      nodeEl.addEventListener("click", toggleNode);
      nodeEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleNode();
        }
      });
    });

    el.btnCloseDrawer.addEventListener("click", () => {
      state.selectedNode = null;
      saveState();
      renderNodeDrawer();
    });

    // Time-Travel Slider & Snap Ticks
    el.timeSlider.addEventListener("input", (e) => {
      state.horizonStep = Number(e.target.value);
      saveState();
      renderAll();
    });

    el.tickBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.horizonStep = Number(btn.dataset.step);
        saveState();
        renderAll();
      });
    });

    // Apply Recommended Fix
    el.btnApplyFix.addEventListener("click", applyRecommendedFix);

    // Copy WhatsApp Message
    el.btnCopyWa.addEventListener("click", async () => {
      const text = el.waDraftText.textContent || "";
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const tmp = document.createElement("textarea");
        tmp.value = text;
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand("copy");
        document.body.removeChild(tmp);
      }
      el.btnCopyWa.textContent = "Copied!";
      setTimeout(() => {
        el.btnCopyWa.textContent = "Copy Message";
      }, 1600);
    });

    // Blindspot Radar cards focus their corresponding node
    el.radarCards.forEach((card) => {
      card.addEventListener("click", () => {
        const target = card.dataset.focusNode;
        if (target && el.nodes[target]) {
          state.selectedNode = target;
          saveState();
          renderNodeDrawer();
        }
      });
    });

    window.addEventListener("resize", () => {
      requestAnimationFrame(drawConnectors);
    });
  }

  // Initialize
  initVoiceInput();
  bindEvents();
  renderAll();
})();
