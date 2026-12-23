(function () {
  "use strict";

  const STORAGE_KEY = "xiaotian_cup_2_tournament_v2";
  const THEME_KEY = "xiaotian_cup_2_theme_v1";
  const VALID_PAGES = ["scoreboard", "matches", "players", "prizes", "rules"];

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function loadInitialData() {
    const fileData = window.TOURNAMENT_DATA || window.SCOREBOARD_DATA;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.players) && parsed.meta) {
          // 如果文件 data.js 已通过一键同步更新到更新的时间戳，自动优先读取最新文件数据
          const fileTs = (fileData && fileData.meta && fileData.meta.syncedAt) || "";
          const savedTs = (parsed.meta && parsed.meta.syncedAt) || "";
          if (!fileTs || savedTs >= fileTs) {
            return parsed;
          }
          localStorage.removeItem(STORAGE_KEY);
        }
      }
    } catch (e) {
      // ignore storage errors
    }
    return deepClone(fileData);
  }

  const state = {
    data: loadInitialData(),
    page: getInitialPage(),
    // Page 1: Scoreboard
    view: "overview",
    filter: "all",
    search: "",
    sortKey: "rank",
    sortDir: "asc",
    showFutureDays: false,
    // Page 2: Matches
    selectedMatchDayIdx: 0,
    matchSubTab: "games", // games | summary
    // Page 3: Roster
    rosterFilter: "all", // all | active | inactive | sponsors
    rosterSort: "id",    // id | rank | kda | matches
    rosterSearch: ""
  };

  function getInitialPage() {
    const h = (window.location.hash || "").replace(/^#/, "").trim();
    return VALID_PAGES.includes(h) ? h : "scoreboard";
  }

  // Utilities
  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtMoney(val, showPlus) {
    const n = Number(val) || 0;
    if (Math.abs(n) < 0.005) return "¥0.00";
    const sign = n < 0 ? "-" : (showPlus && n > 0 ? "+" : "");
    return sign + "¥" + Math.abs(n).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtPct(val) {
    const n = Number(val) || 0;
    return (n * 100).toFixed(1).replace(/\.0$/, "") + "%";
  }

  function fmtNum(val, digits) {
    const n = Number(val) || 0;
    if (Math.abs(n) < 1e-9) return "0";
    return n.toFixed(digits != null ? digits : 2).replace(/\.?0+$/, "");
  }

  function fmtSigned(val) {
    const n = Number(val) || 0;
    if (n > 0) return "+" + fmtNum(n, 2);
    if (n < 0) return fmtNum(n, 2);
    return "0";
  }

  function avatarHtml(p, sizeClass) {
    const cls = sizeClass || "avatar-sm";
    const fbCls =
      cls === "podium-avatar" || cls === "roster-avatar"
        ? "avatar-fallback avatar-fallback-md"
        : cls === "detail-avatar"
        ? "avatar-fallback avatar-fallback-lg"
        : cls === "avatar-xs"
        ? "avatar-fallback avatar-fallback-xs"
        : "avatar-fallback";
    const name = p ? (p.shortName || p.wechatName || p.name || "?") : "?";
    const initial = esc(String(name).trim().slice(0, 1) || "?");
    if (p && p.avatar) {
      return `<img class="${cls}" src="${esc(p.avatar)}" alt="${esc(name)}" loading="lazy" onerror="this.outerHTML='<span class=\\'${fbCls}\\'>${initial}</span>'" />`;
    }
    return `<span class="${fbCls}">${initial}</span>`;
  }

  function computeEnrichedPlayers() {
    const raw = state.data.players || [];
    const sorted = raw.map((p, idx) => Object.assign({ _origIdx: idx }, p));
    sorted.sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      const aAct = a.matches > 0 ? 1 : 0;
      const bAct = b.matches > 0 ? 1 : 0;
      if (bAct !== aAct) return bAct - aAct;
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.kda !== a.kda) return b.kda - a.kda;
      return a.id - b.id;
    });

    let currentRank = 1;
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        const sameScore = curr.totalScore === prev.totalScore;
        const sameActiveZero = curr.totalScore === 0 && ((curr.matches > 0) === (prev.matches > 0));
        if (!(sameScore && (curr.totalScore !== 0 || sameActiveZero))) {
          currentRank = i + 1;
        }
      }
      sorted[i].rank = currentRank;
    }
    return sorted;
  }

  function buildPlayerLookup(players) {
    const byId = new Map();
    const byName = new Map();
    players.forEach((p) => {
      byId.set(p.id, p);
      if (p.shortName) byName.set(p.shortName.trim(), p);
      if (p.wechatName) byName.set(p.wechatName.trim(), p);
    });
    return { byId, byName };
  }

  function computeSummary(players) {
    const totalPrize = players.reduce((s, p) => s + (Number(p.prize) || 0), 0);
    const totalSponsor = players.reduce((s, p) => s + (Number(p.sponsor) || 0), 0);
    const totalProfit = players.reduce((s, p) => s + (Number(p.profit) || 0), 0);
    const totalNetScore = players.reduce((s, p) => s + (Number(p.totalScore) || 0), 0);
    const activePlayers = players.filter((p) => p.matches > 0);
    const positivePlayers = players.filter((p) => p.totalScore > 0);
    const negativePlayers = players.filter((p) => p.totalScore < 0);
    const sponsorPlayers = players.filter((p) => p.sponsor > 0);
    const totalMatchesSlots = players.reduce((s, p) => s + (Number(p.matches) || 0), 0);
    const totalKills = players.reduce((s, p) => s + (Number(p.kills) || 0), 0);
    const totalDoubles = players.reduce((s, p) => s + (Number(p.doubles) || 0), 0);
    const doubleWins = players.reduce((s, p) => s + Math.round((Number(p.doubles) || 0) * (Number(p.doubleSuccessRate) || 0)), 0);
    const pointValue = totalNetScore !== 0 ? totalSponsor / totalNetScore : 0;

    return {
      totalPrize, totalSponsor, totalProfit, totalNetScore,
      activeCount: activePlayers.length,
      inactiveCount: players.length - activePlayers.length,
      positiveCount: positivePlayers.length,
      negativeCount: negativePlayers.length,
      sponsorCount: sponsorPlayers.length,
      sponsorPlayers, totalMatchesSlots, totalKills, totalDoubles, doubleWins, pointValue
    };
  }

  function renderScorePill(val) {
    const n = Number(val) || 0;
    const cls = n > 0 ? "score-pos" : n < 0 ? "score-neg" : "score-zero";
    return `<span class="score-pill num ${cls}">${fmtSigned(n)}</span>`;
  }

  // ==================== HEADER & NAV ====================
  function renderHeaderAndNav(players, summary) {
    const meta = state.data.meta || {};
    const matchDays = state.data.matchDays || [];
    const totalGames = matchDays.reduce((s, d) => s + ((d.matches && d.matches.length) || 0), 0);
    const prizes = state.data.prizes || [];
    const ruleSecs = (state.data.rules && state.data.rules.sections) || [];

    document.getElementById("eventTitle").textContent = meta.title || "我爱小田杯 2.0";
    document.getElementById("metaDate").textContent = meta.latestDate || "2026-12-22";
    document.getElementById("metaSyncedAt").textContent = meta.syncedAt || "本地快照";
    document.getElementById("metaPointVal").textContent = fmtMoney(summary.pointValue);
    if (meta.sourceUrl) {
      document.getElementById("sourceDocLink").href = meta.sourceUrl;
    }

    document.getElementById("navCountScoreboard").textContent = players.length;
    document.getElementById("navCountMatches").textContent = totalGames;
    document.getElementById("navCountPlayers").textContent = players.length;
    document.getElementById("navCountPrizes").textContent = prizes.length;
    document.getElementById("navCountRules").textContent = ruleSecs.length;

    document.getElementById("modalSyncedAt").textContent = meta.syncedAt || "未知";
    document.getElementById("modalSyncStats").textContent =
      `${players.length} 选手 · ${matchDays.length} 赛日 (${totalGames} 场) · ${prizes.length} 奖品 · ${ruleSecs.length} 规则章`;
  }

  function switchPage(pageName, updateHash) {
    if (!VALID_PAGES.includes(pageName)) pageName = "scoreboard";
    state.page = pageName;
    if (updateHash) {
      if (window.location.hash !== "#" + pageName) {
        window.location.hash = pageName;
      }
    }
    document.querySelectorAll(".nav-tab").forEach((el) => {
      el.classList.toggle("active", el.dataset.page === pageName);
    });
    document.querySelectorAll(".page-view").forEach((el) => {
      el.classList.toggle("active", el.dataset.pageView === pageName);
    });
    hideTooltip();
    if (updateHash && window.innerWidth <= 720) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  // ==================== PAGE 1: 积分总看板 ====================
  function renderScoreboardKPI(players, summary) {
    const sponsorsText = summary.sponsorPlayers
      .slice()
      .sort((a, b) => b.sponsor - a.sponsor)
      .map((p) => `${p.shortName} ¥${p.sponsor}`)
      .join(" · ");
    const leader = players[0];
    const active = players.filter((p) => p.matches > 0);
    const bestKda = active.slice().sort((a, b) => b.kda - a.kda)[0];

    const kpis = [
      {
        label: "总奖金池 / 赞助总额",
        badge: `${summary.sponsorCount} 位金主`,
        value: fmtMoney(summary.totalSponsor),
        valueClass: "kpi-accent-amber",
        sub: sponsorsText || "暂无赞助记录"
      },
      {
        label: "当前单分价值",
        badge: `净积分 ${fmtNum(summary.totalNetScore, 2)}`,
        value: fmtMoney(summary.pointValue),
        valueClass: "kpi-accent-pos",
        sub: `奖金合计 ${fmtMoney(summary.totalPrize)} · 账面盈亏平衡 ${fmtMoney(summary.totalProfit)}`
      },
      {
        label: "出战活跃度",
        badge: `${fmtPct(summary.activeCount / Math.max(1, players.length))} 参赛`,
        value: `${summary.activeCount} / ${players.length}`,
        valueClass: "kpi-accent-info",
        sub: `累计 ${summary.totalMatchesSlots} 人次 · ${summary.totalKills} 击杀 · 双倍 ${summary.totalDoubles} 次（成 ${summary.doubleWins}）`
      },
      {
        label: "当前积分领跑",
        badge: bestKda ? `KDA 王 ${bestKda.shortName} ${fmtNum(bestKda.kda, 2)}` : "",
        value: leader ? `${leader.shortName} (${fmtSigned(leader.totalScore)})` : "-",
        valueClass: "",
        sub: leader ? `暂获预计奖金 ${fmtMoney(leader.prize)} · 胜率 ${fmtPct(leader.winRate)} · KDA ${fmtNum(leader.kda, 2)}` : ""
      }
    ];

    document.getElementById("kpiGrid").innerHTML = kpis
      .map(
        (k) => `
      <div class="kpi-card">
        <div class="kpi-label">
          <span>${esc(k.label)}</span>
          <span style="color:var(--text-muted); font-weight:600;">${esc(k.badge)}</span>
        </div>
        <div class="kpi-value num ${k.valueClass}">${esc(k.value)}</div>
        <div class="kpi-sub" title="${esc(k.sub)}">${esc(k.sub)}</div>
      </div>`
      )
      .join("");
  }

  function renderSpotlight(players) {
    const top4 = players.slice(0, 4);
    document.getElementById("podiumGrid").innerHTML = top4
      .map((p) => {
        const rankCls = p.rank === 1 ? "rank-1" : p.rank === 2 ? "rank-2" : "";
        const rankLabel = p.rank === 1 ? "NO.1" : `T-${p.rank}`;
        return `
        <div class="podium-card ${rankCls}" data-player-id="${p.id}">
          <span class="podium-rank-tag num">${rankLabel}</span>
          ${avatarHtml(p, "podium-avatar")}
          <div class="podium-name" title="${esc(p.shortName)}">${esc(p.shortName)}</div>
          <div class="podium-subname" title="${esc(p.wechatName)}">${esc(p.wechatName)}</div>
          <div class="podium-score-row">
            <span class="podium-score num">${fmtSigned(p.totalScore)}分</span>
            <span class="podium-prize num">${fmtMoney(p.prize)}</span>
          </div>
          <div class="podium-stats num">
            <div>胜率<strong>${fmtPct(p.winRate)}</strong></div>
            <div>战绩<strong>${p.wins}胜${p.losses}负</strong></div>
            <div>KDA<strong>${fmtNum(p.kda, 2)}</strong></div>
          </div>
        </div>`;
      })
      .join("");

    const active = players.filter((p) => p.matches > 0);
    const byKda = active.slice().sort((a, b) => b.kda - a.kda)[0];
    const byKills = active.slice().sort((a, b) => b.kills - a.kills)[0];
    const byAssists = active.slice().sort((a, b) => b.assists - a.assists)[0];
    const bySponsor = players.slice().sort((a, b) => b.sponsor - a.sponsor)[0];
    const byEff = active.slice().sort((a, b) => b.scoreEfficiency - a.scoreEfficiency);
    const effTopVal = byEff[0] ? byEff[0].scoreEfficiency : 0;
    const effWinners = byEff.filter((p) => Math.abs(p.scoreEfficiency - effTopVal) < 1e-6);
    const byDeaths = active.slice().sort((a, b) => b.deaths - a.deaths)[0];

    const honors = [
      { icon: "🎯", label: "KDA 之王", player: byKda ? byKda.shortName : "-", val: byKda ? fmtNum(byKda.kda, 2) : "-", id: byKda ? byKda.id : null },
      { icon: "⚔️", label: "最高击杀", player: byKills ? byKills.shortName : "-", val: byKills ? `${byKills.kills} 杀` : "-", id: byKills ? byKills.id : null },
      { icon: "🤝", label: "助攻之王", player: byAssists ? byAssists.shortName : "-", val: byAssists ? `${byAssists.assists} 助` : "-", id: byAssists ? byAssists.id : null },
      { icon: "💎", label: "最大金主", player: bySponsor && bySponsor.sponsor > 0 ? bySponsor.shortName : "-", val: bySponsor && bySponsor.sponsor > 0 ? fmtMoney(bySponsor.sponsor) : "-", id: bySponsor && bySponsor.sponsor > 0 ? bySponsor.id : null },
      { icon: "🔥", label: "得分效率王", player: effWinners.map((x) => x.shortName).join(" / ") || "-", val: effWinners.length ? `${fmtNum(effTopVal, 2)}/场` : "-", id: effWinners[0] ? effWinners[0].id : null },
      { icon: "💀", label: "阵亡最多", player: byDeaths ? byDeaths.shortName : "-", val: byDeaths ? `${byDeaths.deaths} 死` : "-", id: byDeaths ? byDeaths.id : null }
    ];

    document.getElementById("honorsGrid").innerHTML = honors
      .map(
        (h) => `
      <div class="honor-item" ${h.id != null ? `data-player-id="${h.id}"` : ""}>
        <div class="honor-icon" aria-hidden="true">${h.icon}</div>
        <div class="honor-body">
          <div class="honor-label">${esc(h.label)}</div>
          <div class="honor-player" title="${esc(h.player)}">${esc(h.player)}</div>
        </div>
        <div class="honor-val num">${esc(h.val)}</div>
      </div>`
      )
      .join("");
  }

  // Tooltip helpers
  const tooltipEl = document.getElementById("chartTooltip");
  function showTooltip(e, html) {
    tooltipEl.innerHTML = html;
    tooltipEl.style.display = "block";
    moveTooltip(e);
  }
  function moveTooltip(e) {
    const pad = 14;
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    const rect = tooltipEl.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 10) x = e.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 10) y = e.clientY - rect.height - pad;
    tooltipEl.style.left = x + "px";
    tooltipEl.style.top = y + "px";
  }
  function hideTooltip() {
    tooltipEl.style.display = "none";
  }

  function renderScoreChart(players) {
    const box = document.getElementById("scoreChartBox");
    const active = players.filter((p) => p.matches > 0);
    if (!active.length) {
      box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--text-muted);">暂无已出战选手数据</div>`;
      return;
    }

    const rowH = 23;
    const padTop = 10;
    const padBot = 24;
    const padLeft = 88;
    const padRight = 132;
    const W = 580;
    const H = padTop + active.length * rowH + padBot;
    const plotW = W - padLeft - padRight;

    const minVal = Math.min(-1, ...active.map((p) => p.totalScore));
    const maxVal = Math.max(3, ...active.map((p) => p.totalScore));
    const plotMin = minVal - 0.35;
    const plotMax = maxVal + 0.35;
    const span = plotMax - plotMin || 1;
    const zeroX = padLeft + ((0 - plotMin) / span) * plotW;

    const ticks = [];
    for (let v = Math.floor(minVal); v <= Math.ceil(maxVal); v++) ticks.push(v);

    const gridSvg = ticks
      .map((v) => {
        const x = padLeft + ((v - plotMin) / span) * plotW;
        const isZero = v === 0;
        return `
        <line x1="${x}" y1="${padTop - 4}" x2="${x}" y2="${H - padBot}"
          stroke="${isZero ? "rgba(148,163,184,0.5)" : "rgba(148,163,184,0.12)"}"
          stroke-width="${isZero ? 1.5 : 1}" ${isZero ? "" : 'stroke-dasharray="3,3"'} />
        <text x="${x}" y="${H - 7}" text-anchor="middle" fill="var(--text-muted)" font-size="11" class="num">${v > 0 ? "+" + v : v}</text>`;
      })
      .join("");

    const barsSvg = active
      .map((p, idx) => {
        const y = padTop + idx * rowH;
        const valX = padLeft + ((p.totalScore - plotMin) / span) * plotW;
        const barX = Math.min(zeroX, valX);
        const barW = Math.max(Math.abs(valX - zeroX), p.totalScore === 0 ? 4 : 6);
        const fill = p.totalScore > 0 ? (p.totalScore >= 3 ? "#f5c451" : "#34d399") : p.totalScore < 0 ? "#f87171" : "#64748b";
        const valColor = p.totalScore > 0 ? "var(--pos)" : p.totalScore < 0 ? "var(--neg)" : "var(--text-muted)";
        const labelText = p.totalScore === 0 ? "0分 · ¥0" : `${fmtSigned(p.totalScore)}分 · ${fmtMoney(p.prize)}`;

        return `
        <g class="bar-row" data-player-id="${p.id}" style="cursor:pointer;">
          <rect x="0" y="${y}" width="${W}" height="${rowH}" fill="${idx % 2 === 0 ? "rgba(148,163,184,0.03)" : "transparent"}" rx="4" />
          <text x="${padLeft - 10}" y="${y + 15}" text-anchor="end" fill="var(--text-primary)" font-size="11.5" font-weight="600">${esc(p.shortName.slice(0, 7))}</text>
          <rect x="${barX}" y="${y + 4}" width="${barW}" height="${rowH - 8}" rx="4" fill="${fill}" opacity="0.92" />
          <text x="${W - 6}" y="${y + 15}" text-anchor="end" fill="${valColor}" font-size="11" font-weight="600" class="num">${esc(labelText)}</text>
        </g>`;
      })
      .join("");

    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block; max-height:385px;">${gridSvg}${barsSvg}</svg>`;

    const playerMap = new Map(players.map((p) => [p.id, p]));
    box.querySelectorAll(".bar-row").forEach((el) => {
      const p = playerMap.get(Number(el.dataset.playerId));
      el.addEventListener("mouseenter", (e) => {
        showTooltip(
          e,
          `<div style="font-weight:700; margin-bottom:4px;">${esc(p.shortName)} <span style="color:#94a3b8; font-weight:400;">(${esc(p.wechatName)})</span></div>
           <div>总分：<strong style="color:${p.totalScore > 0 ? "#34d399" : p.totalScore < 0 ? "#f87171" : "#cbd5e1"}">${fmtSigned(p.totalScore)}</strong></div>
           <div>预计奖金：<strong style="color:#ffb561">${fmtMoney(p.prize)}</strong></div>
           <div>战绩：${p.wins}胜 ${p.losses}负（胜率 ${fmtPct(p.winRate)}）</div>
           <div>KDA：${fmtNum(p.kda, 2)}（${p.kills}/${p.deaths}/${p.assists}）</div>`
        );
      });
      el.addEventListener("mousemove", moveTooltip);
      el.addEventListener("mouseleave", hideTooltip);
      el.addEventListener("click", () => openPlayerModal(p.id));
    });
  }

  function renderKdaChart(players) {
    const box = document.getElementById("kdaChartBox");
    const active = players.filter((p) => p.matches > 0);
    if (!active.length) {
      box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--text-muted);">暂无已出战选手数据</div>`;
      return;
    }

    const W = 500;
    const H = 340;
    const padL = 46;
    const padR = 26;
    const padT = 22;
    const padB = 38;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxKda = Math.max(13, Math.ceil(Math.max(...active.map((p) => p.kda)) + 1.5));
    const avgKda = active.reduce((s, p) => s + p.kda, 0) / active.length;
    const xOf = (wr) => padL + wr * plotW;
    const yOf = (kda) => padT + plotH - (kda / maxKda) * plotH;

    let grid = "";
    [0, 0.25, 0.5, 0.75, 1].forEach((wr) => {
      const x = xOf(wr);
      grid += `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="rgba(148,163,184,${wr === 0.5 ? 0.35 : 0.12})" ${wr === 0.5 ? 'stroke-dasharray="4,4"' : ""} />`;
      grid += `<text x="${x}" y="${H - 18}" text-anchor="middle" fill="var(--text-muted)" font-size="11" class="num">${Math.round(wr * 100)}%</text>`;
    });
    const yStep = maxKda <= 14 ? 3 : 4;
    for (let k = 0; k <= maxKda; k += yStep) {
      const y = yOf(k);
      grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(148,163,184,0.12)" />`;
      grid += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="var(--text-muted)" font-size="11" class="num">${k}</text>`;
    }

    const avgY = yOf(avgKda);
    grid += `<line x1="${padL}" y1="${avgY}" x2="${W - padR}" y2="${avgY}" stroke="rgba(255,181,97,0.45)" stroke-dasharray="4,4" />`;
    grid += `<text x="${W - padR}" y="${avgY - 5}" text-anchor="end" fill="var(--brand-amber)" font-size="10">均 KDA ${fmtNum(avgKda, 2)}</text>`;
    grid += `<text x="${padL + plotW / 2}" y="${H - 3}" text-anchor="middle" fill="var(--text-secondary)" font-size="11">胜率</text>`;
    grid += `<text x="14" y="${padT + plotH / 2}" text-anchor="middle" fill="var(--text-secondary)" font-size="11" transform="rotate(-90 14 ${padT + plotH / 2})">KDA</text>`;

    const placed = [];
    const pointsSvg = active
      .map((p) => {
        let cx = xOf(p.winRate);
        let cy = yOf(p.kda);
        let dupCount = 0;
        for (const q of placed) {
          if (Math.hypot(q.cx - cx, q.cy - cy) < 13) dupCount++;
        }
        if (dupCount > 0) {
          cx += (dupCount % 2 === 1 ? -1 : 1) * 9;
          cy += dupCount * 7;
        }
        placed.push({ cx, cy });

        const r = 5 + Math.min(5, p.matches * 1.4);
        const fill = p.totalScore > 0 ? "#34d399" : p.totalScore < 0 ? "#f87171" : "#60a5fa";
        const anchor = p.winRate > 0.85 ? "end" : "start";
        const lx = anchor === "end" ? cx - r - 4 : cx + r + 4;
        const ly = cy + (dupCount % 2 === 1 ? -6 : 4);

        return `
        <g class="scatter-pt" data-player-id="${p.id}" style="cursor:pointer;">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" fill-opacity="0.86" stroke="#0b0e14" stroke-width="1.5" />
          <text x="${lx}" y="${ly}" text-anchor="${anchor}" fill="var(--text-primary)" font-size="10.5" font-weight="600">${esc(p.shortName.slice(0, 5))}</text>
        </g>`;
      })
      .join("");

    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block; max-height:385px;">${grid}${pointsSvg}</svg>`;

    const playerMap = new Map(players.map((p) => [p.id, p]));
    box.querySelectorAll(".scatter-pt").forEach((el) => {
      const p = playerMap.get(Number(el.dataset.playerId));
      el.addEventListener("mouseenter", (e) => {
        showTooltip(
          e,
          `<div style="font-weight:700; margin-bottom:4px;">${esc(p.shortName)} <span style="color:#94a3b8; font-weight:400;">(${esc(p.wechatName)})</span></div>
           <div>KDA：<strong style="color:#ffb561">${fmtNum(p.kda, 2)}</strong>（${p.kills}杀 / ${p.deaths}死 / ${p.assists}助）</div>
           <div>胜率：<strong>${fmtPct(p.winRate)}</strong>（${p.wins}胜 ${p.losses}负 · ${p.matches}场）</div>
           <div>总分：<strong>${fmtSigned(p.totalScore)}</strong> · 奖金 ${fmtMoney(p.prize)}</div>`
        );
      });
      el.addEventListener("mousemove", moveTooltip);
      el.addEventListener("mouseleave", hideTooltip);
      el.addEventListener("click", () => openPlayerModal(p.id));
    });
  }

  function renderFilterPills(players, summary) {
    const defs = [
      { key: "all", label: `全部选手 (${players.length})` },
      { key: "active", label: `已出战 (${summary.activeCount})` },
      { key: "positive", label: `正分榜 (${summary.positiveCount})` },
      { key: "negative", label: `负分榜 (${summary.negativeCount})` },
      { key: "inactive", label: `未出战 (${summary.inactiveCount})` },
      { key: "sponsors", label: `赞助金主 (${summary.sponsorCount})` }
    ];
    document.getElementById("filterPills").innerHTML = defs
      .map((d) => `<button class="pill ${state.filter === d.key ? "active" : ""}" data-filter="${d.key}" type="button">${esc(d.label)}</button>`)
      .join("");
  }

  function applyFilterAndSort(players) {
    let list = players.slice();
    if (state.filter === "active") list = list.filter((p) => p.matches > 0);
    else if (state.filter === "positive") list = list.filter((p) => p.totalScore > 0);
    else if (state.filter === "negative") list = list.filter((p) => p.totalScore < 0);
    else if (state.filter === "inactive") list = list.filter((p) => p.matches === 0);
    else if (state.filter === "sponsors") list = list.filter((p) => p.sponsor > 0);

    const q = state.search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (p) =>
          p.shortName.toLowerCase().includes(q) ||
          p.wechatName.toLowerCase().includes(q) ||
          String(p.id) === q
      );
    }

    const dir = state.sortDir === "asc" ? 1 : -1;
    const key = state.sortKey;
    list.sort((a, b) => {
      let va, vb;
      if (key.startsWith("day:")) {
        const dKey = key.slice(4);
        va = (a.dailyScores && a.dailyScores[dKey]) || 0;
        vb = (b.dailyScores && b.dailyScores[dKey]) || 0;
      } else {
        va = a[key];
        vb = b[key];
      }
      if (typeof va === "string" || typeof vb === "string") {
        return String(va || "").localeCompare(String(vb || ""), "zh-CN") * dir;
      }
      if (va !== vb) return ((Number(va) || 0) - (Number(vb) || 0)) * dir;
      return a.rank - b.rank;
    });
    return list;
  }

  function sortIndicator(key) {
    if (state.sortKey !== key) return `<span class="sort-ind">⇅</span>`;
    return `<span class="sort-ind">${state.sortDir === "asc" ? "▲" : "▼"}</span>`;
  }

  function th(label, key, extraClass) {
    const isSorted = state.sortKey === key ? "sorted" : "";
    return `<th class="sortable ${isSorted} ${extraClass || ""}" data-sort="${esc(key)}">${esc(label)}${sortIndicator(key)}</th>`;
  }

  function renderRankCell(p) {
    const cls = p.rank === 1 ? "top-1" : p.rank === 2 ? "top-2" : p.rank === 3 ? "top-3" : "";
    return `<td class="align-center sticky-rank"><span class="rank-badge num ${cls}">${p.rank}</span></td>`;
  }

  function renderPlayerCell(p) {
    const sponsorBadge = p.sponsor > 0 ? `<span class="sponsor-chip">金主</span>` : "";
    return `
    <td class="align-left sticky-player">
      <div class="player-cell">
        ${avatarHtml(p, "avatar-sm")}
        <div class="player-names">
          <div class="player-short">${esc(p.shortName)}${sponsorBadge}</div>
          <div class="player-wx">${esc(p.wechatName)} · #${p.id}</div>
        </div>
      </div>
    </td>`;
  }

  function renderWinRateCell(p) {
    if (p.matches === 0) return `<td class="val-muted num">-</td>`;
    const pct = Math.max(0, Math.min(100, p.winRate * 100));
    return `
    <td class="num">
      <div class="winrate-cell">
        <div class="winrate-track"><div class="winrate-fill" style="width:${pct.toFixed(1)}%"></div></div>
        <span>${fmtPct(p.winRate)}</span>
      </div>
    </td>`;
  }

  function renderKdaCell(p) {
    if (p.matches === 0) return `<td class="val-muted num">-</td>`;
    const cls = p.kda >= 6 ? "kda-god" : p.kda >= 3 ? "kda-good" : p.kda >= 1.5 ? "kda-mid" : "kda-low";
    return `<td class="num"><span class="kda-badge ${cls}">${fmtNum(p.kda, 2)}</span></td>`;
  }

  function renderMoneyCell(val) {
    const cls = val > 0.005 ? "val-pos" : val < -0.005 ? "val-neg" : "val-muted";
    return `<td class="${cls} num">${fmtMoney(val)}</td>`;
  }

  function renderTable(allPlayers, summary) {
    const list = applyFilterAndSort(allPlayers);
    const thead = document.getElementById("tableHead");
    const tbody = document.getElementById("tableBody");
    const tfoot = document.getElementById("tableFoot");

    document.getElementById("toggleFutureDaysWrap").style.display = state.view === "daily" ? "inline-flex" : "none";

    const activeDays = (state.data.meta && state.data.meta.activeMatchDays) || ["12.22"];
    const latestDay = activeDays[activeDays.length - 1] || "12.22";

    if (state.view === "overview") {
      thead.innerHTML = `
      <tr>
        ${th("排名", "rank", "align-center sticky-rank")}
        ${th("选手（简称 / 微信群名）", "shortName", "align-left sticky-player")}
        ${th("总分", "totalScore", "align-center")}
        ${th("胜率", "winRate")}
        ${th("预计奖金", "prize")}
        ${th("赞助", "sponsor")}
        ${th("盈利", "profit")}
        ${th("场次", "matches", "align-center")}
        ${th("双倍", "doubles", "align-center")}
        ${th("得分效率", "scoreEfficiency")}
        ${th("击杀/死亡/助攻", "kills", "align-center")}
        ${th("KDA", "kda")}
        ${th(latestDay + " 分日", "day:" + latestDay, "align-center")}
      </tr>`;

      tbody.innerHTML = !list.length
        ? `<tr><td colspan="13" class="align-center" style="padding:36px; color:var(--text-muted);">未找到匹配的选手</td></tr>`
        : list
            .map((p) => {
              const dayScore = (p.dailyScores && p.dailyScores[latestDay]) || 0;
              const dblText = p.doubles > 0 ? `${p.doubles}次 (${fmtPct(p.doubleSuccessRate)})` : "-";
              const kdaSplit = p.matches > 0 ? `${p.kills} / ${p.deaths} / ${p.assists}` : "-";
              return `
              <tr class="${p.matches === 0 ? "inactive-row" : ""}" data-player-id="${p.id}">
                ${renderRankCell(p)}
                ${renderPlayerCell(p)}
                <td class="align-center">${renderScorePill(p.totalScore)}</td>
                ${renderWinRateCell(p)}
                ${renderMoneyCell(p.prize)}
                <td class="${p.sponsor > 0 ? "val-amber" : "val-muted"} num">${p.sponsor > 0 ? fmtMoney(p.sponsor) : "-"}</td>
                ${renderMoneyCell(p.profit)}
                <td class="align-center num">${p.matches > 0 ? `${p.matches} <span class="val-muted">(${p.wins}W-${p.losses}L)</span>` : '<span class="val-muted">0</span>'}</td>
                <td class="align-center num ${p.doubles > 0 && p.doubleSuccessRate === 1 ? "val-pos" : "val-muted"}">${esc(dblText)}</td>
                <td class="num ${p.scoreEfficiency > 0 ? "val-pos" : p.scoreEfficiency < 0 ? "val-neg" : "val-muted"}">${p.matches > 0 ? fmtNum(p.scoreEfficiency, 2) : "-"}</td>
                <td class="align-center num ${p.matches === 0 ? "val-muted" : ""}">${kdaSplit}</td>
                ${renderKdaCell(p)}
                <td class="align-center">${renderScorePill(dayScore)}</td>
              </tr>`;
            })
            .join("");

      tfoot.innerHTML = `
      <tr>
        <td class="align-center sticky-rank">合计</td>
        <td class="align-left sticky-player">当前展示 ${list.length} / ${allPlayers.length} 人（总表汇总）</td>
        <td class="align-center num">${fmtSigned(summary.totalNetScore)}</td>
        <td class="val-muted">-</td>
        <td class="val-amber num">${fmtMoney(summary.totalPrize)}</td>
        <td class="val-amber num">${fmtMoney(summary.totalSponsor)}</td>
        <td class="num">${fmtMoney(summary.totalProfit)}</td>
        <td class="align-center num">${summary.totalMatchesSlots} 人次</td>
        <td class="align-center num">${summary.totalDoubles} 次</td>
        <td class="val-muted">-</td>
        <td class="align-center num">${summary.totalKills} 杀</td>
        <td class="val-muted">-</td>
        <td class="align-center num">${fmtSigned(summary.totalNetScore)}</td>
      </tr>`;
    } else if (state.view === "full") {
      thead.innerHTML = `
      <tr class="group-row">
        <th colspan="3">基础信息</th>
        <th colspan="5">核心战绩与资金</th>
        <th colspan="3">积分构成</th>
        <th colspan="7">场次与赛事机制</th>
        <th colspan="4">战斗数据</th>
      </tr>
      <tr>
        ${th("排名", "rank", "align-center sticky-rank")}
        ${th("选手", "shortName", "align-left sticky-player")}
        ${th("序号", "id", "align-center")}
        ${th("胜率", "winRate")}
        ${th("奖金", "prize")}
        ${th("赞助", "sponsor")}
        ${th("盈利", "profit")}
        ${th("总分", "totalScore", "align-center")}
        ${th("比赛分", "matchScore")}
        ${th("赢*4+1分", "win4Plus1")}
        ${th("负*4+1分", "lose4Plus1")}
        ${th("比赛场次", "matches")}
        ${th("胜场次", "wins")}
        ${th("负场次", "losses")}
        ${th("暴走次数", "rampages")}
        ${th("双倍次数", "doubles")}
        ${th("双倍成功率", "doubleSuccessRate")}
        ${th("得分效率", "scoreEfficiency")}
        ${th("击杀", "kills")}
        ${th("死亡", "deaths")}
        ${th("助攻", "assists")}
        ${th("KDA", "kda")}
      </tr>`;

      tbody.innerHTML = list
        .map(
          (p) => `
        <tr class="${p.matches === 0 ? "inactive-row" : ""}" data-player-id="${p.id}">
          ${renderRankCell(p)}
          ${renderPlayerCell(p)}
          <td class="align-center num val-muted">${p.id}</td>
          ${renderWinRateCell(p)}
          ${renderMoneyCell(p.prize)}
          <td class="${p.sponsor > 0 ? "val-amber" : "val-muted"} num">${p.sponsor > 0 ? fmtMoney(p.sponsor) : "-"}</td>
          ${renderMoneyCell(p.profit)}
          <td class="align-center">${renderScorePill(p.totalScore)}</td>
          <td class="num">${fmtNum(p.matchScore, 2)}</td>
          <td class="num val-muted">${fmtNum(p.win4Plus1, 2)}</td>
          <td class="num val-muted">${fmtNum(p.lose4Plus1, 2)}</td>
          <td class="num">${p.matches}</td>
          <td class="num ${p.wins > 0 ? "val-pos" : "val-muted"}">${p.wins}</td>
          <td class="num ${p.losses > 0 ? "val-neg" : "val-muted"}">${p.losses}</td>
          <td class="num ${p.rampages > 0 ? "val-amber" : "val-muted"}">${p.rampages}</td>
          <td class="num">${p.doubles}</td>
          <td class="num ${p.doubles > 0 && p.doubleSuccessRate > 0 ? "val-pos" : "val-muted"}">${p.doubles > 0 ? fmtPct(p.doubleSuccessRate) : "-"}</td>
          <td class="num ${p.scoreEfficiency > 0 ? "val-pos" : p.scoreEfficiency < 0 ? "val-neg" : "val-muted"}">${fmtNum(p.scoreEfficiency, 2)}</td>
          <td class="num">${p.kills}</td>
          <td class="num">${p.deaths}</td>
          <td class="num">${p.assists}</td>
          ${renderKdaCell(p)}
        </tr>`
        )
        .join("");

      tfoot.innerHTML = `
      <tr>
        <td class="align-center sticky-rank">合计</td>
        <td class="align-left sticky-player">总表校验行（原表第 36 行）</td>
        <td class="align-center val-muted">*</td>
        <td class="val-muted">*</td>
        <td class="val-amber num">${fmtMoney(summary.totalPrize)}</td>
        <td class="val-amber num">${fmtMoney(summary.totalSponsor)}</td>
        <td class="num">${fmtMoney(summary.totalProfit)}</td>
        <td class="align-center num">${fmtSigned(summary.totalNetScore)}</td>
        <td colspan="14" class="align-left val-muted" style="font-weight:500;">单分奖金 = 总赞助 ¥${summary.totalSponsor} ÷ 净总分 ${summary.totalNetScore} = ${fmtMoney(summary.pointValue)} / 分</td>
      </tr>`;
    } else {
      const days = state.showFutureDays ? (state.data.meta && state.data.meta.plannedMatchDays) || activeDays : activeDays;
      thead.innerHTML = `
      <tr>
        ${th("排名", "rank", "align-center sticky-rank")}
        ${th("选手", "shortName", "align-left sticky-player")}
        ${th("累计总分", "totalScore", "align-center")}
        ${th("预计奖金", "prize")}
        ${days.map((d) => th(d, "day:" + d, "align-center")).join("")}
      </tr>`;

      tbody.innerHTML = list
        .map(
          (p) => `
        <tr class="${p.matches === 0 ? "inactive-row" : ""}" data-player-id="${p.id}">
          ${renderRankCell(p)}
          ${renderPlayerCell(p)}
          <td class="align-center">${renderScorePill(p.totalScore)}</td>
          ${renderMoneyCell(p.prize)}
          ${days
            .map((d) => {
              const v = (p.dailyScores && p.dailyScores[d]) || 0;
              return `<td class="align-center">${v === 0 ? '<span class="val-muted num">0</span>' : renderScorePill(v)}</td>`;
            })
            .join("")}
        </tr>`
        )
        .join("");

      tfoot.innerHTML = `
      <tr>
        <td class="align-center sticky-rank">合计</td>
        <td class="align-left sticky-player">各比赛日净得分汇总</td>
        <td class="align-center num">${fmtSigned(summary.totalNetScore)}</td>
        <td class="val-amber num">${fmtMoney(summary.totalPrize)}</td>
        ${days
          .map((d) => {
            const sumD = allPlayers.reduce((s, p) => s + ((p.dailyScores && p.dailyScores[d]) || 0), 0);
            return `<td class="align-center num">${sumD === 0 ? '<span class="val-muted">0</span>' : fmtSigned(sumD)}</td>`;
          })
          .join("")}
      </tr>`;
    }
  }

  // ==================== PAGE 2: 比赛明细 ====================
  function renderMatchesPage(players) {
    const matchDays = state.data.matchDays || [];
    const pillsEl = document.getElementById("matchDayPills");
    const kpiEl = document.getElementById("matchDayKpiGrid");
    const gamesEl = document.getElementById("matchGamesContainer");
    const summaryEl = document.getElementById("matchSummaryContainer");

    if (!matchDays.length) {
      pillsEl.innerHTML = `<span class="val-muted">暂无比赛日数据</span>`;
      kpiEl.innerHTML = "";
      gamesEl.innerHTML = `<div class="panel" style="text-align:center; padding:40px; color:var(--text-muted);">暂未录入比赛明细，请运行一键同步脚本更新。</div>`;
      summaryEl.innerHTML = "";
      return;
    }

    if (state.selectedMatchDayIdx >= matchDays.length) state.selectedMatchDayIdx = 0;

    pillsEl.innerHTML = matchDays
      .map(
        (d, idx) => `
      <button class="pill ${idx === state.selectedMatchDayIdx ? "active" : ""}" data-day-idx="${idx}" type="button">
        📅 ${esc(d.dateLabel)}（${d.matchCount} 场）
      </button>`
      )
      .join("");

    const day = matchDays[state.selectedMatchDayIdx];
    const lookup = buildPlayerLookup(players);
    const games = day.matches || [];
    const daySummary = (day.summary || []).slice().sort((a, b) => b.totalScore - a.totalScore || b.wins - a.wins || b.kills - a.kills);

    const dayKills = games.reduce((s, g) => s + (g.teamA.kills || 0) + (g.teamB.kills || 0), 0);
    const dayDoubles = games.reduce((s, g) => s + [...g.teamA.players, ...g.teamB.players].filter((x) => x.isDouble).length, 0);
    const dayDoubleWins = games.reduce((s, g) => s + [...g.teamA.players, ...g.teamB.players].filter((x) => x.isDouble && x.result === "胜").length, 0);
    const mvp = daySummary[0];

    kpiEl.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>当日对局场次</span><span>${esc(day.dateLabel)}</span></div>
        <div class="kpi-value num kpi-accent-info">${games.length} 场</div>
        <div class="kpi-sub">共 ${daySummary.length} 位选手上场对决</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>当日总人头爆发</span><span>场均 ${fmtNum(dayKills / Math.max(1, games.length), 1)} 杀</span></div>
        <div class="kpi-value num kpi-accent-amber">${dayKills} 击杀</div>
        <div class="kpi-sub">血腥程度拉满的 5v5 内战</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>双倍翻倍战绩</span><span>${dayDoubles > 0 ? fmtPct(dayDoubleWins / dayDoubles) : "0%"} 成功率</span></div>
        <div class="kpi-value num kpi-accent-pos">${dayDoubleWins} 成 / ${dayDoubles - dayDoubleWins} 翻车</div>
        <div class="kpi-sub">当日累计拍下 ${dayDoubles} 次双倍</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>当日得分 MVP</span><span>${mvp ? `${mvp.wins}胜${mvp.losses}负` : ""}</span></div>
        <div class="kpi-value num">${mvp ? `${esc(mvp.name)} (${fmtSigned(mvp.totalScore)})` : "-"}</div>
        <div class="kpi-sub">${mvp ? `战绩 ${mvp.kills}/${mvp.deaths}/${mvp.assists} · 参赛 ${mvp.matches} 场` : ""}</div>
      </div>`;

    gamesEl.style.display = state.matchSubTab === "games" ? "block" : "none";
    summaryEl.style.display = state.matchSubTab === "summary" ? "block" : "none";

    function renderTeamTable(team) {
      return `
      <div class="match-team-col">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <strong style="font-size:13.5px;">${esc(team.name)}</strong>
          <span class="team-result-badge ${team.result === "胜" ? "win" : "loss"}">${esc(team.result)} · ${team.kills}/${team.deaths}/${team.assists}</span>
        </div>
        <table class="match-mini-table">
          <thead>
            <tr>
              <th>选手</th>
              <th>K / D / A</th>
              <th>KDA</th>
              <th>标签</th>
              <th>单场分</th>
            </tr>
          </thead>
          <tbody>
            ${team.players
              .map((mp) => {
                const pObj = lookup.byName.get(mp.name);
                const kda = mp.deaths > 0 ? (mp.kills + mp.assists) / mp.deaths : mp.kills + mp.assists;
                const badges = [];
                if (mp.isDouble) {
                  badges.push(mp.result === "胜" ? `<span class="tag-double-win">2× 成功</span>` : `<span class="tag-double-loss">2× 翻车</span>`);
                }
                if (mp.rampage > 0) badges.push(`<span class="tag-rampage">暴走×${mp.rampage}</span>`);
                return `
                <tr ${pObj ? `data-player-id="${pObj.id}"` : ""}>
                  <td>
                    <div class="player-cell" style="gap:8px;">
                      ${avatarHtml(pObj || { name: mp.name }, "avatar-xs")}
                      <span style="font-weight:700;">${esc(mp.name)}</span>
                    </div>
                  </td>
                  <td class="num">${mp.kills} / ${mp.deaths} / ${mp.assists}</td>
                  <td class="num ${kda >= 6 ? "val-amber" : ""}">${fmtNum(kda, 2)}</td>
                  <td>${badges.join(" ") || '<span class="val-muted">-</span>'}</td>
                  <td>${renderScorePill(mp.finalScore)}</td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>`;
    }

    gamesEl.innerHTML = games
      .map((g) => {
        const totK = Math.max(1, (g.teamA.kills || 0) + (g.teamB.kills || 0));
        const pctA = ((g.teamA.kills || 0) / totK) * 100;
        const aWin = g.teamA.result === "胜";
        return `
        <article class="match-card">
          <div class="match-banner">
            <div class="match-team-head">
              <span class="team-result-badge ${aWin ? "win" : "loss"}">${esc(g.teamA.result)}</span>
              <div>
                <div style="font-size:15px; font-weight:800;">${esc(g.teamA.name)}</div>
                <div style="font-size:12px; color:var(--text-muted);" class="num">助攻 ${g.teamA.assists} · 阵亡 ${g.teamA.deaths}</div>
              </div>
            </div>

            <div class="match-vs-center">
              <div class="match-title-tag">${esc(day.dateLabel)} · 第 ${g.matchNo} 场（${esc(g.label)}）</div>
              <div class="match-kill-score num">
                <span class="${aWin ? "val-pos" : "val-neg"}">${g.teamA.kills}</span>
                <span style="color:var(--text-muted); margin:0 6px; font-size:18px;">:</span>
                <span class="${!aWin ? "val-pos" : "val-neg"}">${g.teamB.kills}</span>
              </div>
              <div class="kill-bar">
                <div class="kill-bar-a" style="width:${pctA.toFixed(1)}%; background:${aWin ? "var(--pos)" : "var(--neg)"};"></div>
                <div class="kill-bar-b" style="width:${(100 - pctA).toFixed(1)}%; background:${!aWin ? "var(--pos)" : "var(--neg)"};"></div>
              </div>
            </div>

            <div class="match-team-head right">
              <div>
                <div style="font-size:15px; font-weight:800;">${esc(g.teamB.name)}</div>
                <div style="font-size:12px; color:var(--text-muted);" class="num">助攻 ${g.teamB.assists} · 阵亡 ${g.teamB.deaths}</div>
              </div>
              <span class="team-result-badge ${!aWin ? "win" : "loss"}">${esc(g.teamB.result)}</span>
            </div>
          </div>

          <div class="match-teams-grid">
            ${renderTeamTable(g.teamA)}
            ${renderTeamTable(g.teamB)}
          </div>
        </article>`;
      })
      .join("");

    summaryEl.innerHTML = `
      <div class="table-panel">
        <div class="table-toolbar">
          <h3 class="panel-title" style="margin:0;">📋 ${esc(day.dateLabel)} 当日选手战绩汇总（${daySummary.length} 人）</h3>
          <span class="panel-sub">同步自原表右侧当日汇总区</span>
        </div>
        <div class="table-wrap">
          <table class="board-table">
            <thead>
              <tr>
                <th class="align-left">选手</th>
                <th class="align-center">当日总分</th>
                <th>比赛分</th>
                <th>场次</th>
                <th>胜 / 负</th>
                <th>双倍(成/次)</th>
                <th>暴走</th>
                <th class="align-center">击杀 / 死亡 / 助攻</th>
                <th>当日 KDA</th>
              </tr>
            </thead>
            <tbody>
              ${daySummary
                .map((s) => {
                  const pObj = lookup.byName.get(s.name);
                  const kda = s.deaths > 0 ? (s.kills + s.assists) / s.deaths : s.kills + s.assists;
                  return `
                  <tr ${pObj ? `data-player-id="${pObj.id}"` : ""}>
                    <td class="align-left">
                      <div class="player-cell">
                        ${avatarHtml(pObj || { name: s.name }, "avatar-sm")}
                        <div class="player-names">
                          <div class="player-short">${esc(s.name)}</div>
                          <div class="player-wx">${pObj ? esc(pObj.wechatName) : ""}</div>
                        </div>
                      </div>
                    </td>
                    <td class="align-center">${renderScorePill(s.totalScore)}</td>
                    <td class="num">${fmtNum(s.matchScore, 2)}</td>
                    <td class="num">${s.matches}</td>
                    <td class="num"><span class="val-pos">${s.wins}W</span> - <span class="val-neg">${s.losses}L</span></td>
                    <td class="num">${s.doubles > 0 ? `${s.doubleWins} / ${s.doubles}` : '<span class="val-muted">-</span>'}</td>
                    <td class="num ${s.rampages > 0 ? "val-amber" : "val-muted"}">${s.rampages}</td>
                    <td class="align-center num">${s.kills} / ${s.deaths} / ${s.assists}</td>
                    <td class="num"><span class="kda-badge ${kda >= 6 ? "kda-god" : kda >= 3 ? "kda-good" : "kda-mid"}">${fmtNum(kda, 2)}</span></td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ==================== PAGE 3: 运动员介绍 ====================
  function renderRosterPage(players, summary) {
    const filterDefs = [
      { key: "all", label: `全部运动员 (${players.length})` },
      { key: "active", label: `已出战 (${summary.activeCount})` },
      { key: "inactive", label: `待首秀 (${summary.inactiveCount})` },
      { key: "sponsors", label: `赛事金主 (${summary.sponsorCount})` }
    ];

    document.getElementById("rosterFilterPills").innerHTML = filterDefs
      .map((f) => `<button class="pill ${state.rosterFilter === f.key ? "active" : ""}" data-roster-filter="${f.key}" type="button">${esc(f.label)}</button>`)
      .join("");

    let list = players.slice();
    if (state.rosterFilter === "active") list = list.filter((p) => p.matches > 0);
    else if (state.rosterFilter === "inactive") list = list.filter((p) => p.matches === 0);
    else if (state.rosterFilter === "sponsors") list = list.filter((p) => p.sponsor > 0);

    const q = state.rosterSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (p) =>
          p.shortName.toLowerCase().includes(q) ||
          p.wechatName.toLowerCase().includes(q) ||
          (p.bio || "").toLowerCase().includes(q) ||
          String(p.id) === q
      );
    }

    if (state.rosterSort === "id") list.sort((a, b) => a.id - b.id);
    else if (state.rosterSort === "rank") list.sort((a, b) => a.rank - b.rank || a.id - b.id);
    else if (state.rosterSort === "kda") list.sort((a, b) => b.kda - a.kda || b.matches - a.matches);
    else if (state.rosterSort === "matches") list.sort((a, b) => b.matches - a.matches || b.totalScore - a.totalScore);

    const grid = document.getElementById("rosterGrid");
    if (!list.length) {
      grid.innerHTML = `<div class="panel" style="grid-column:1/-1; text-align:center; padding:36px; color:var(--text-muted);">未找到匹配的运动员</div>`;
      return;
    }

    grid.innerHTML = list
      .map((p) => {
        const rankCls = p.rank === 1 ? "top-1" : p.rank === 2 ? "top-2" : p.rank === 3 ? "top-3" : "";
        return `
        <article class="roster-card" data-player-id="${p.id}">
          <div class="roster-head">
            ${avatarHtml(p, "roster-avatar")}
            <div style="min-width:0; flex:1;">
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <strong style="font-size:15.5px;">${esc(p.shortName)}</strong>
                <span class="rank-badge num ${rankCls}">#${p.id} · 第${p.rank}名</span>
                ${p.sponsor > 0 ? `<span class="sponsor-chip">金主 ¥${p.sponsor}</span>` : ""}
              </div>
              <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">微信群名：${esc(p.wechatName)}</div>
            </div>
          </div>

          <div class="roster-bio-box">
            <span class="roster-bio-tag">💬 小田的评价</span>
            ${esc(p.bio || "暂无评语")}
          </div>

          <div class="roster-stats-bar num">
            <div>总分<strong class="${p.totalScore > 0 ? "val-pos" : p.totalScore < 0 ? "val-neg" : ""}">${fmtSigned(p.totalScore)}</strong></div>
            <div>胜率<strong>${p.matches > 0 ? fmtPct(p.winRate) : "-"}</strong></div>
            <div>KDA<strong>${p.matches > 0 ? fmtNum(p.kda, 2) : "-"}</strong></div>
            <div>场次<strong>${p.matches} 场</strong></div>
          </div>
        </article>`;
      })
      .join("");
  }

  // ==================== PAGE 4: 奖品一览 ====================
  function renderPrizesPage(players, summary) {
    const prizes = state.data.prizes || [];
    const cashItems = prizes.filter((pr) => /元/.test(pr.name));
    const physicalItems = prizes.filter((pr) => !/元/.test(pr.name));

    document.getElementById("prizesKpiGrid").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>现金总奖池</span><span>${cashItems.length} 笔赞助</span></div>
        <div class="kpi-value num kpi-accent-amber">${fmtMoney(summary.totalSponsor)}</div>
        <div class="kpi-sub">活动结束后按最终积分权重结算</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>重磅实物大奖</span><span>小田赞助</span></div>
        <div class="kpi-value kpi-accent-pos">罗技 GPW4 × 10</div>
        <div class="kpi-sub">活跃度前10名（需 ≥20把且 ≥15天）</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>神秘加码奖品</span><span>lvlv 赞助</span></div>
        <div class="kpi-value kpi-accent-info">很多奖品</div>
        <div class="kpi-sub">赛程期间陆续揭晓，欢迎继续赞助</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>当前单分价值</span><span>净积分 ${fmtNum(summary.totalNetScore, 2)}</span></div>
        <div class="kpi-value num">${fmtMoney(summary.pointValue)}</div>
        <div class="kpi-sub">当前正分榜首可分得 ${fmtMoney(players[0] ? players[0].prize : 0)}</div>
      </div>`;

    document.getElementById("prizeCardsList").innerHTML = prizes
      .map((pr, idx) => {
        const isFeatured = idx === 0 || /1000/.test(pr.name);
        const icon = /鼠标|GPW/i.test(pr.name) ? "🖱️" : /元/.test(pr.name) ? "💵" : "🎁";
        return `
        <div class="prize-item-card ${isFeatured ? "featured" : ""}">
          <div>
            <div class="prize-title">
              <span>${icon} ${esc(pr.name)}</span>
              ${pr.quantity ? `<span class="prize-qty-badge">${esc(pr.quantity)}</span>` : ""}
            </div>
            <div class="prize-method">${esc(pr.method || "待赛事组公布发放细则")}</div>
          </div>
          <span class="prize-sponsor-tag">赞助人：${esc(pr.sponsor || "赛事组")}</span>
        </div>`;
      })
      .join("");

    // GPW4 活跃度追踪（取前12名活跃选手）
    const activeRanked = players
      .slice()
      .sort((a, b) => b.matches - a.matches || (b.activeDays || 0) - (a.activeDays || 0) || b.totalScore - a.totalScore)
      .slice(0, 12);

    document.getElementById("gpwProgressList").innerHTML = activeRanked
      .map((p, idx) => {
        const days = p.activeDays || Object.values(p.dailyScores || {}).filter((v) => v !== 0).length || (p.matches > 0 ? 1 : 0);
        const mPct = Math.min(100, (p.matches / 20) * 100);
        const dPct = Math.min(100, (days / 15) * 100);
        const inTop10 = idx < 10;
        return `
        <div class="gpw-row" data-player-id="${p.id}">
          <div class="player-cell" style="gap:8px;">
            <span class="rank-badge num ${inTop10 ? "top-2" : ""}">${idx + 1}</span>
            ${avatarHtml(p, "avatar-xs")}
            <span style="font-weight:700; overflow:hidden; text-overflow:ellipsis;">${esc(p.shortName)}</span>
          </div>
          <div class="prog-wrap">
            <div class="prog-label num"><span>场次进度</span><strong>${p.matches} / 20 把</strong></div>
            <div class="prog-track"><div class="prog-fill-m" style="width:${mPct.toFixed(1)}%"></div></div>
          </div>
          <div class="prog-wrap">
            <div class="prog-label num"><span>参赛日进度</span><strong>${days} / 15 天</strong></div>
            <div class="prog-track"><div class="prog-fill-d" style="width:${dPct.toFixed(1)}%"></div></div>
          </div>
        </div>`;
      })
      .join("");

    // 现金奖池赞助与实时分配
    const sponsors = players.filter((p) => p.sponsor > 0).sort((a, b) => b.sponsor - a.sponsor);
    const nonZeroPrize = players.filter((p) => Math.abs(p.prize) > 0.01);

    document.getElementById("cashPoolBreakdown").innerHTML = `
      <div class="cash-grid">
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div style="font-size:13px; font-weight:700; color:var(--text-secondary);">赞助商贡献明细（合计 ${fmtMoney(summary.totalSponsor)}）</div>
          ${sponsors
            .map((sp) => {
              const share = (sp.sponsor / Math.max(1, summary.totalSponsor)) * 100;
              return `
              <div class="honor-item" data-player-id="${sp.id}">
                ${avatarHtml(sp, "avatar-sm")}
                <div class="honor-body">
                  <div class="honor-player">${esc(sp.shortName)} <span style="color:var(--text-muted); font-weight:400;">(${esc(sp.wechatName)})</span></div>
                  <div class="prog-track" style="margin-top:6px;"><div class="prog-fill-d" style="width:${share.toFixed(1)}%"></div></div>
                </div>
                <div style="text-align:right;" class="num">
                  <div class="honor-val">${fmtMoney(sp.sponsor)}</div>
                  <div style="font-size:11px; color:var(--text-muted);">${share.toFixed(1)}%</div>
                </div>
              </div>`;
            })
            .join("")}
        </div>

        <div class="table-wrap">
          <table class="board-table">
            <thead>
              <tr>
                <th class="align-left">选手</th>
                <th class="align-center">当前总分</th>
                <th>预计奖金</th>
                <th>已赞助</th>
                <th>当前净盈利</th>
              </tr>
            </thead>
            <tbody>
              ${nonZeroPrize
                .map(
                  (p) => `
                <tr data-player-id="${p.id}">
                  <td class="align-left">
                    <div class="player-cell">
                      ${avatarHtml(p, "avatar-xs")}
                      <span style="font-weight:700;">${esc(p.shortName)}</span>
                    </div>
                  </td>
                  <td class="align-center">${renderScorePill(p.totalScore)}</td>
                  ${renderMoneyCell(p.prize)}
                  <td class="num ${p.sponsor > 0 ? "val-amber" : "val-muted"}">${p.sponsor > 0 ? fmtMoney(p.sponsor) : "-"}</td>
                  ${renderMoneyCell(p.profit)}
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ==================== PAGE 5: 赛事规则 ====================
  function renderRulesPage() {
    const rules = state.data.rules || {};
    const sections = rules.sections || [];

    const quickCards = [
      { val: "+1", cls: "val-pos", title: "普通胜场", desc: "获胜基础分" },
      { val: "0", cls: "val-muted", title: "普通负场", desc: "败方不扣分" },
      { val: "+1", cls: "val-pos", title: "当日4连胜/负", desc: "连胜连败均有奖" },
      { val: "+1", cls: "val-amber", title: "单场暴走", desc: "上限 +1 / 把" },
      { val: "+2 / -1", cls: "val-amber", title: "每日双倍", desc: "赛前房间内宣言" },
      { val: "+1", cls: "kpi-accent-info", title: "神级操作", desc: "≥5人同意认可" },
      { val: "-3", cls: "val-neg", title: "违规嘲讽", desc: "两次直接886" }
    ];

    document.getElementById("ruleQuickGrid").innerHTML = quickCards
      .map(
        (c) => `
      <div class="rule-quick-card">
        <div class="rule-quick-val num ${c.cls}">${esc(c.val)}</div>
        <div class="rule-quick-title">${esc(c.title)}</div>
        <div class="rule-quick-desc">${esc(c.desc)}</div>
      </div>`
      )
      .join("");

    document.getElementById("ruleJumpPills").innerHTML = sections
      .map((sec, idx) => `<button class="pill" data-rule-jump="rule-sec-${idx}" type="button">${esc(sec.title)}</button>`)
      .join("");

    document.getElementById("rulesSections").innerHTML = sections
      .map(
        (sec, idx) => `
      <article class="rule-section-card" id="rule-sec-${idx}">
        <h3 class="rule-section-title">${esc(sec.title)}</h3>
        <div class="rule-items-list">
          ${(sec.items || [])
            .map(
              (item) => `
            <div class="rule-row">
              <div class="rule-code num">${esc(item.code)}</div>
              <div class="rule-label">${esc(item.label)}</div>
              <div class="rule-lines">
                ${(item.lines || []).map((ln) => `<p>${esc(ln)}</p>`).join("")}
              </div>
            </div>`
            )
            .join("")}
        </div>
      </article>`
      )
      .join("");

    const discEl = document.getElementById("rulesDisclaimer");
    discEl.textContent = rules.disclaimer || "";
    discEl.style.display = rules.disclaimer ? "block" : "none";
  }

  // ==================== PLAYER DETAIL MODAL ====================
  function getPlayerMatchHistory(shortName) {
    const history = [];
    const days = state.data.matchDays || [];
    days.forEach((d) => {
      (d.matches || []).forEach((m) => {
        const inA = (m.teamA.players || []).find((x) => x.name === shortName);
        const inB = (m.teamB.players || []).find((x) => x.name === shortName);
        const found = inA || inB;
        if (found) {
          history.push({
            dateLabel: d.dateLabel,
            matchLabel: m.label,
            teamName: inA ? m.teamA.name : m.teamB.name,
            scoreStr: `${m.teamA.kills}:${m.teamB.kills}`,
            result: found.result,
            kills: found.kills,
            deaths: found.deaths,
            assists: found.assists,
            isDouble: found.isDouble,
            rampage: found.rampage,
            finalScore: found.finalScore
          });
        }
      });
    });
    return history;
  }

  function openPlayerModal(playerId) {
    const players = computeEnrichedPlayers();
    const p = players.find((x) => x.id === Number(playerId));
    if (!p) return;

    document.getElementById("playerModalHeader").innerHTML = `
      ${avatarHtml(p, "detail-avatar")}
      <div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <h2 id="playerModalTitle" style="margin:0; font-size:20px;">${esc(p.shortName)}</h2>
          <span class="rank-badge ${p.rank === 1 ? "top-1" : p.rank === 2 ? "top-2" : p.rank === 3 ? "top-3" : ""}">第 ${p.rank} 名</span>
          ${p.sponsor > 0 ? `<span class="sponsor-chip">赛事赞助商 ${fmtMoney(p.sponsor)}</span>` : ""}
        </div>
        <div style="color:var(--text-secondary); font-size:13px; margin-top:3px;">
          微信群名：${esc(p.wechatName)} · 选手序号 #${p.id}
        </div>
      </div>`;

    const history = getPlayerMatchHistory(p.shortName);
    const bioBlock = p.bio
      ? `<div class="roster-bio-box" style="margin-bottom:14px;"><span class="roster-bio-tag">💬 小田的评价</span>${esc(p.bio)}</div>`
      : "";

    const historyHtml = history.length
      ? `
      <div style="margin-top:14px; background:var(--bg-surface-2); border:1px solid var(--border); border-radius:12px; padding:12px 14px;">
        <div style="font-size:12.5px; font-weight:700; margin-bottom:8px; color:var(--text-secondary);">⚔️ 历史单场战绩（共 ${history.length} 场）</div>
        <table class="match-mini-table">
          <thead>
            <tr>
              <th>赛日 / 场次</th>
              <th>胜负</th>
              <th>K / D / A</th>
              <th>机制</th>
              <th>单场分</th>
            </tr>
          </thead>
          <tbody>
            ${history
              .map(
                (h) => `
              <tr style="cursor:default;">
                <td>${esc(h.dateLabel)} · ${esc(h.matchLabel)} <span class="val-muted">(${esc(h.teamName)})</span></td>
                <td><span class="team-result-badge ${h.result === "胜" ? "win" : "loss"}">${esc(h.result)}</span></td>
                <td class="num">${h.kills} / ${h.deaths} / ${h.assists}</td>
                <td>${h.isDouble ? (h.result === "胜" ? '<span class="tag-double-win">双倍✓</span>' : '<span class="tag-double-loss">双倍✗</span>') : '<span class="val-muted">-</span>'}</td>
                <td>${renderScorePill(h.finalScore)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>`
      : "";

    document.getElementById("playerModalBody").innerHTML = `
      ${bioBlock}
      <div class="detail-grid">
        <div class="detail-stat">
          <div class="detail-stat-label">累计总分</div>
          <div class="detail-stat-val num ${p.totalScore > 0 ? "val-pos" : p.totalScore < 0 ? "val-neg" : ""}">${fmtSigned(p.totalScore)} 分</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">预计奖金</div>
          <div class="detail-stat-val num val-amber">${fmtMoney(p.prize)}</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">净盈利（奖金-赞助）</div>
          <div class="detail-stat-val num ${p.profit > 0 ? "val-pos" : p.profit < 0 ? "val-neg" : ""}">${fmtMoney(p.profit, true)}</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">胜率 / 战绩</div>
          <div class="detail-stat-val num">${p.matches > 0 ? `${fmtPct(p.winRate)} (${p.wins}W-${p.losses}L)` : "未出战"}</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">KDA（击杀/死亡/助攻）</div>
          <div class="detail-stat-val num">${p.matches > 0 ? `${fmtNum(p.kda, 2)} <span style="font-size:12px; color:var(--text-muted); font-weight:600;">(${p.kills}/${p.deaths}/${p.assists})</span>` : "-"}</div>
        </div>
        <div class="detail-stat">
          <div class="detail-stat-label">得分效率 / 双倍</div>
          <div class="detail-stat-val num">${p.matches > 0 ? `${fmtNum(p.scoreEfficiency, 2)}/场` : "-"} <span style="font-size:12px; color:var(--text-muted); font-weight:600;">· 双倍${p.doubles}次(${fmtPct(p.doubleSuccessRate)})</span></div>
        </div>
      </div>
      ${historyHtml}`;

    document.getElementById("playerModal").classList.add("open");
  }

  // Export CSV
  function exportCsv() {
    const players = computeEnrichedPlayers();
    const headers = [
      "排名", "序号", "微信群名", "简称", "小田的评价", "胜率", "奖金", "赞助", "盈利", "总分",
      "比赛分", "赢*4+1分", "负*4+1分", "比赛场次", "胜场次", "负场次", "暴走次数",
      "双倍次数", "双倍成功率", "得分效率", "击杀", "死亡", "助攻", "KDA"
    ];
    const rows = players.map((p) => [
      p.rank, p.id, p.wechatName, p.shortName, p.bio || "", fmtPct(p.winRate),
      p.prize.toFixed(2), p.sponsor.toFixed(2), p.profit.toFixed(2), p.totalScore,
      p.matchScore, p.win4Plus1, p.lose4Plus1, p.matches, p.wins, p.losses, p.rampages,
      p.doubles, fmtPct(p.doubleSuccessRate), p.scoreEfficiency.toFixed(2),
      p.kills, p.deaths, p.assists, p.kda.toFixed(2)
    ]);
    const csv = "\uFEFF" + [headers, ...rows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `我爱小田杯2.0_积分总看板_${(state.data.meta && state.data.meta.latestDate) || "export"}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Render Everything
  function renderAll() {
    const players = computeEnrichedPlayers();
    const summary = computeSummary(players);
    renderHeaderAndNav(players, summary);
    renderScoreboardKPI(players, summary);
    renderSpotlight(players);
    renderScoreChart(players);
    renderKdaChart(players);
    renderFilterPills(players, summary);
    renderTable(players, summary);
    renderMatchesPage(players);
    renderRosterPage(players, summary);
    renderPrizesPage(players, summary);
    renderRulesPage();
    switchPage(state.page, false);
  }

  // Bind All Interactive Events
  function bindEvents() {
    // Primary nav tabs
    document.getElementById("mainNav").addEventListener("click", (e) => {
      const tab = e.target.closest(".nav-tab");
      if (!tab) return;
      e.preventDefault();
      switchPage(tab.dataset.page, true);
    });
    window.addEventListener("hashchange", () => {
      switchPage(getInitialPage(), false);
    });

    // Scoreboard view tabs
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.view = btn.dataset.view;
        document.querySelectorAll("[data-view]").forEach((b) => {
          const act = b === btn;
          b.classList.toggle("active", act);
          b.setAttribute("aria-selected", act ? "true" : "false");
        });
        const players = computeEnrichedPlayers();
        renderTable(players, computeSummary(players));
      });
    });

    document.getElementById("toggleFutureDays").addEventListener("change", (e) => {
      state.showFutureDays = e.target.checked;
      const players = computeEnrichedPlayers();
      renderTable(players, computeSummary(players));
    });

    document.getElementById("filterPills").addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      state.filter = btn.dataset.filter;
      const players = computeEnrichedPlayers();
      const summary = computeSummary(players);
      renderFilterPills(players, summary);
      renderTable(players, summary);
    });

    document.getElementById("searchInput").addEventListener("input", (e) => {
      state.search = e.target.value;
      const players = computeEnrichedPlayers();
      renderTable(players, computeSummary(players));
    });

    document.getElementById("tableHead").addEventListener("click", (e) => {
      const thEl = e.target.closest("th[data-sort]");
      if (!thEl) return;
      const key = thEl.dataset.sort;
      if (state.sortKey === key) {
        state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      } else {
        state.sortKey = key;
        state.sortDir = ["rank", "id", "shortName"].includes(key) ? "asc" : "desc";
      }
      const players = computeEnrichedPlayers();
      renderTable(players, computeSummary(players));
    });

    // Match day pills & sub-tabs
    document.getElementById("matchDayPills").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-day-idx]");
      if (!btn) return;
      state.selectedMatchDayIdx = Number(btn.dataset.dayIdx);
      renderMatchesPage(computeEnrichedPlayers());
    });

    document.getElementById("matchSubTabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-match-sub]");
      if (!btn) return;
      state.matchSubTab = btn.dataset.matchSub;
      document.querySelectorAll("[data-match-sub]").forEach((b) => b.classList.toggle("active", b === btn));
      renderMatchesPage(computeEnrichedPlayers());
    });

    // Roster filters / sort / search
    document.getElementById("rosterFilterPills").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-roster-filter]");
      if (!btn) return;
      state.rosterFilter = btn.dataset.rosterFilter;
      const players = computeEnrichedPlayers();
      renderRosterPage(players, computeSummary(players));
    });

    document.getElementById("rosterSortSelect").addEventListener("change", (e) => {
      state.rosterSort = e.target.value;
      const players = computeEnrichedPlayers();
      renderRosterPage(players, computeSummary(players));
    });

    document.getElementById("rosterSearchInput").addEventListener("input", (e) => {
      state.rosterSearch = e.target.value;
      const players = computeEnrichedPlayers();
      renderRosterPage(players, computeSummary(players));
    });

    // Rules jump pills
    document.getElementById("ruleJumpPills").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rule-jump]");
      if (!btn) return;
      const target = document.getElementById(btn.dataset.ruleJump);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    // Global player detail click delegation across all pages
    document.addEventListener("click", (e) => {
      const el = e.target.closest("[data-player-id]");
      if (el && !e.target.closest(".modal-card")) {
        openPlayerModal(el.dataset.playerId);
      }
    });

    // Modals close
    const playerModal = document.getElementById("playerModal");
    const syncModal = document.getElementById("syncModal");
    document.getElementById("closePlayerModal").addEventListener("click", () => playerModal.classList.remove("open"));
    document.getElementById("closeSyncModal").addEventListener("click", () => syncModal.classList.remove("open"));
    [playerModal, syncModal].forEach((m) => {
      m.addEventListener("click", (e) => { if (e.target === m) m.classList.remove("open"); });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        playerModal.classList.remove("open");
        syncModal.classList.remove("open");
      }
    });

    // Sync & Data Modal
    document.getElementById("btnSyncModal").addEventListener("click", () => {
      document.getElementById("jsonEditor").value = JSON.stringify(state.data, null, 2);
      document.getElementById("jsonError").textContent = "";
      syncModal.classList.add("open");
    });

    document.getElementById("syncModalTabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-sync-tab]");
      if (!btn) return;
      const tab = btn.dataset.syncTab;
      document.querySelectorAll("[data-sync-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("syncTabGuide").style.display = tab === "guide" ? "block" : "none";
      document.getElementById("syncTabJson").style.display = tab === "json" ? "block" : "none";
    });

    document.getElementById("btnCopySyncCmd").addEventListener("click", () => {
      const txt = document.getElementById("syncCmdText").textContent;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(txt).then(() => {
          const btn = document.getElementById("btnCopySyncCmd");
          btn.textContent = "已复制 ✓";
          setTimeout(() => { btn.textContent = "复制"; }, 1500);
        });
      }
    });

    document.getElementById("btnClearOverride").addEventListener("click", () => {
      localStorage.removeItem(STORAGE_KEY);
      window.location.reload();
    });

    document.getElementById("btnReloadPage").addEventListener("click", () => {
      window.location.reload();
    });

    document.getElementById("btnSaveJson").addEventListener("click", () => {
      try {
        const parsed = JSON.parse(document.getElementById("jsonEditor").value);
        if (!parsed || !Array.isArray(parsed.players)) throw new Error("JSON 必须包含 players 数组");
        state.data = parsed;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        syncModal.classList.remove("open");
        renderAll();
      } catch (err) {
        document.getElementById("jsonError").textContent = "JSON 格式错误：" + err.message;
      }
    });

    document.getElementById("btnResetData").addEventListener("click", () => {
      localStorage.removeItem(STORAGE_KEY);
      state.data = deepClone(window.TOURNAMENT_DATA || window.SCOREBOARD_DATA);
      document.getElementById("jsonEditor").value = JSON.stringify(state.data, null, 2);
      document.getElementById("jsonError").textContent = "已恢复 data.js 文件数据。";
      renderAll();
    });

    document.getElementById("btnDownloadJson").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: "application/json;charset=utf-8;" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "我爱小田杯2.0_全站数据.json";
      a.click();
      URL.revokeObjectURL(a.href);
    });

    document.getElementById("btnExportCsv").addEventListener("click", exportCsv);

    // Theme toggle
    const themeBtn = document.getElementById("btnTheme");
    function applyTheme(theme) {
      document.documentElement.setAttribute("data-theme", theme);
      themeBtn.textContent = theme === "dark" ? "☀ 浅色" : "🌙 深色";
      try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
    }
    try {
      const savedTheme = localStorage.getItem(THEME_KEY);
      if (savedTheme === "light" || savedTheme === "dark") applyTheme(savedTheme);
    } catch (e) {}

    themeBtn.addEventListener("click", () => {
      const curr = document.documentElement.getAttribute("data-theme") || "dark";
      applyTheme(curr === "dark" ? "light" : "dark");
    });
  }

  // 在线部署时自动绕过微信浏览器静态缓存，静默拉取最新 data.json
  function refreshRemoteJsonIfOnline() {
    if (window.location.protocol !== "http:" && window.location.protocol !== "https:") return;
    if (localStorage.getItem(STORAGE_KEY)) return;
    fetch("data.json?t=" + Date.now(), { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((remote) => {
        if (!remote || !Array.isArray(remote.players)) return;
        const currTs = (state.data && state.data.meta && state.data.meta.syncedAt) || "";
        const nextTs = (remote.meta && remote.meta.syncedAt) || "";
        if (nextTs && nextTs !== currTs) {
          state.data = remote;
          renderAll();
        }
      })
      .catch(() => {});
  }

  bindEvents();
  renderAll();
  refreshRemoteJsonIfOnline();
})();
