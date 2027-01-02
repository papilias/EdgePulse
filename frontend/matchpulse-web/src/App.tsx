import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { fetchDailyBriefing, fetchSlate } from "./api";
import { CountryFlag } from "./components/CountryFlag";
import { FunBetsView } from "./components/FunBetsView";
import { MatchRow } from "./components/MatchRow";
import { TrendsView } from "./components/TrendsView";
import { localizeCountry, t } from "./i18n";
import type { Lang, MatchWithPredictionDto, ProviderDiagnosticDto, ProviderSettings, SlipItem, TabId } from "./types";

const MatchDetailDrawer = lazy(() => import("./components/MatchDetailDrawer").then((m) => ({ default: m.MatchDetailDrawer })));
const ProfitSimulator = lazy(() => import("./components/ProfitSimulator").then((m) => ({ default: m.ProfitSimulator })));
const SettingsModal = lazy(() => import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })));
const SlipDrawer = lazy(() => import("./components/SlipDrawer").then((m) => ({ default: m.SlipDrawer })));

function todayStr(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export default function App() {
  const [lang, setLang] = useState<Lang>("el");
  const [date, setDate] = useState<string>(todayStr());
  const [items, setItems] = useState<MatchWithPredictionDto[]>([]);
  const [mode, setMode] = useState<string>("DEMO");
  const [diagnostics, setDiagnostics] = useState<ProviderDiagnosticDto[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [tab, setTab] = useState<TabId>("all");
  const [search, setSearch] = useState("");
  const [country, setCountry] = useState("all");
  const [league, setLeague] = useState("all");
  const [status, setStatus] = useState("all");
  const [market, setMarket] = useState("all");
  const [sort, setSort] = useState("time");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [favOnly, setFavOnly] = useState(false);
  const [onlyWithStats, setOnlyWithStats] = useState(false);
  const [briefing, setBriefing] = useState<{ mode: string; headline: string; bullets: string[]; cached?: boolean } | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);

  async function loadBriefing(refresh = false) {
    setBriefingLoading(true);
    try {
      const res = await fetchDailyBriefing(date, lang, refresh);
      setBriefing(res);
    } finally {
      setBriefingLoading(false);
    }
  }
  const [favLeagues, setFavLeagues] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem("edgepulse_fav_leagues");
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  function toggleFavLeague(key: string) {
    setFavLeagues((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try { window.localStorage.setItem("edgepulse_fav_leagues", JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }

  const [activeId, setActiveId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<"predictions" | "stats" | "referee">("predictions");
  const [slipOpen, setSlipOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [slip, setSlip] = useState<SlipItem[]>([]);
  const [settings, setSettings] = useState<ProviderSettings>({
    apiFootballKey: "",
    footballDataKey: "",
    euroSeason: "E2026",
    useFallback: false
  });

  const loadData = useCallback(
    async (targetDate: string, live: boolean, nextLang: Lang, cfg: ProviderSettings) => {
      setSyncing(true);
      setErrorMsg(null);
      try {
        const res = await fetchSlate(targetDate, live, nextLang, cfg);
        setItems(res.items);
        setMode(res.mode);
        setDiagnostics(res.diagnostics);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Backend unavailable");
      } finally {
        setSyncing(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadData(date, true, lang, settings);
  }, [date, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-refresh every 60s ONLY when viewing the "Live Now" tab
  useEffect(() => {
    if (tab !== "live") return;
    const id = window.setInterval(() => {
      void loadData(date, true, lang, settings);
    }, 60000);
    return () => window.clearInterval(id);
  }, [tab, date, lang, settings, loadData]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveId(null);
        setSlipOpen(false);
        setSettingsOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>(".scroll-reveal"));
    if (els.length === 0) return;
    if (typeof IntersectionObserver === "undefined") {
      els.forEach((el) => el.classList.add("is-visible"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-visible");
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.06, rootMargin: "0px 0px -24px 0px" }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  });

  const countries = useMemo(
    () => [...new Set(items.map((x) => x.match.country))].sort((a, b) => localizeCountry(a, lang).localeCompare(localizeCountry(b, lang), lang === "el" ? "el" : "en")),
    [items, lang]
  );
  const leagues = useMemo(() => [...new Set(items.map((x) => x.match.league))].sort(), [items]);

  const isWomens = (m: MatchWithPredictionDto["match"]) =>
    /\b(women|woman|womens|w-league|wsl|nwsl|femenina|femenino|feminin|féminin|féminine|frauen|femminile|ladies|dames|γυνα|γυναικ)\b|\(w\)/i.test(
      `${m.league} ${m.home.name} ${m.away.name}`
    );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter(({ match: m, prediction: p, marketOdds }) => {
      const lKey = `${m.sport}|${m.country}|${m.league}`;
      if (favOnly && !favLeagues.includes(lKey)) return false;
      if (onlyWithStats && m.sport === "football" && (m.home.last5?.length ?? 0) === 0 && (m.away.last5?.length ?? 0) === 0 && !marketOdds) return false;
      const w = isWomens(m);
      if (tab === "value" && !(marketOdds && (marketOdds.bestValuePct ?? -999) > 0)) return false;
      if (tab === "dropping" && !(marketOdds && ((marketOdds.homeDropPct ?? 0) >= 5 || (marketOdds.awayDropPct ?? 0) >= 5))) return false;
      if (tab === "women" && !w) return false;
      if ((tab === "all" || tab === "football" || tab === "nba" || tab === "euroleague" || tab === "picks") && w) return false;
      if (tab === "live" && m.status !== "live") return false;
      if (tab === "finished" && m.status !== "finished") return false;
      if ((tab === "all" || tab === "football" || tab === "nba" || tab === "euroleague" || tab === "picks" || tab === "women" || tab === "value" || tab === "dropping") && status !== "finished" && m.status === "finished") return false;
      if (tab === "football" && m.sport !== "football") return false;
      if (tab === "nba" && m.sport !== "nba") return false;
      if (tab === "euroleague" && m.sport !== "euroleague") return false;
      if (country !== "all" && m.country !== country) return false;
      if (league !== "all" && m.league !== league) return false;
      if (status !== "all" && m.status !== status) return false;
      if (market !== "all" && p.bestPick.category !== market) return false;
      if (q) {
        // OddAlerts-style Smart Natural Language Search
        const hasSmart =
          q.includes("over 2.5") || q.includes("o2.5") || q === "gg" || q === "btts" ||
          q === "ev" || q === "value" || q === "drop" || q.includes("πτώσ") ||
          q === "arb" || q === "surebet" || q === "ref" || q.includes("διαιτ");
        if (hasSmart) {
          if ((q.includes("over 2.5") || q.includes("o2.5")) && p.over25 < 0.6) return false;
          if ((q === "gg" || q === "btts") && p.bttsYes < 0.55) return false;
          if ((q === "ev" || q === "value") && !(marketOdds && (marketOdds.bestValuePct ?? 0) > 0)) return false;
          if ((q === "drop" || q.includes("πτώσ")) && !(marketOdds && ((marketOdds.homeDropPct ?? 0) >= 5 || (marketOdds.awayDropPct ?? 0) >= 5))) return false;
          if (q === "arb" || q === "surebet") {
            const h = marketOdds?.homeOdd;
            const d = m.sport === "football" ? marketOdds?.drawOdd : undefined;
            const a = marketOdds?.awayOdd;
            if (!h || !a || (m.sport === "football" && !d)) return false;
            if (1 / h + (m.sport === "football" && d ? 1 / d : 0) + 1 / a >= 1) return false;
          }
          if ((q === "ref" || q.includes("διαιτ")) && (m.referee.isEstimated || /\btba\b/i.test(m.referee.name))) return false;
        } else if (!`${m.home.name} ${m.home.shortName} ${m.away.name} ${m.away.shortName} ${m.league} ${m.leagueSlug} ${m.country} ${m.tier} ${m.venue} ${m.referee.name}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (tab === "value") return (b.marketOdds?.bestValuePct ?? -999) - (a.marketOdds?.bestValuePct ?? -999);
      if (tab === "dropping") {
        const da = Math.max(a.marketOdds?.homeDropPct ?? 0, a.marketOdds?.awayDropPct ?? 0);
        const db = Math.max(b.marketOdds?.homeDropPct ?? 0, b.marketOdds?.awayDropPct ?? 0);
        return db - da;
      }
      if (sort === "confidence") return b.prediction.bestPick.confidence - a.prediction.bestPick.confidence;
      if (sort === "referee") return b.match.referee.strictness - a.match.referee.strictness;
      if (sort === "expected") return b.prediction.expectedTotal - a.prediction.expectedTotal;
      return a.match.time.localeCompare(b.match.time);
    });
  }, [items, tab, search, country, league, status, market, sort, favOnly, onlyWithStats, favLeagues]);

  const groups = useMemo(() => {
    const map = new Map<string, MatchWithPredictionDto[]>();
    filtered.forEach((x) => {
      const k = `${x.match.sport}|${x.match.country}|${x.match.league}`;
      const arr = map.get(k) ?? [];
      arr.push(x);
      map.set(k, arr);
    });

    const leagueRank = (itemsInLeague: MatchWithPredictionDto[]) => {
      const m = itemsInLeague[0].match;
      if (m.sport === "euroleague") return 900;
      if (m.sport === "nba") return 910;
      const n = `${m.league} ${m.country}`.toLowerCase();
      const hasAnyRealData = itemsInLeague.some((x) => (x.match.home.last5?.length ?? 0) > 0 || (x.match.away.last5?.length ?? 0) > 0 || Boolean(x.marketOdds));
      const dataBonus = hasAnyRealData ? 0 : 120;
      const tier = (m.tier ?? "").toLowerCase();
      const isDiv2 = tier === "div 2" || n.includes("division 2") || n.includes("championship");
      const isDiv3 = tier === "div 3" || tier === "div 4" || n.includes("division 3") || n.includes("league one") || n.includes("league two");
      const isFriendly = tier === "friendly" || n.includes("friendly") || n.includes("friendlies");
      const isYouth = tier === "youth";

      if (n.includes("champions league") && !n.includes("women")) return 1 + dataBonus * 0.1;
      if (n.includes("premier league") && n.includes("england")) return 2 + dataBonus * 0.1;
      if (n.includes("la liga") && !n.includes("la liga 2")) return 3 + dataBonus * 0.1;
      if (n.includes("serie a") && n.includes("italy")) return 4 + dataBonus * 0.1;
      if (n.includes("bundesliga") && n.includes("germany") && !n.includes("2.")) return 5 + dataBonus * 0.1;
      if (n.includes("ligue 1") && n.includes("france")) return 6 + dataBonus * 0.1;
      if (n.includes("super league") && n.includes("greece")) return 7 + dataBonus * 0.1;
      if (n.includes("europa league")) return 8 + dataBonus * 0.1;
      if (n.includes("conference league")) return 9 + dataBonus * 0.1;
      if (n.includes("eredivisie")) return 10 + dataBonus * 0.1;
      if (n.includes("primeira liga") || n.includes("taça de portugal") || n.includes("taca de portugal")) return 11 + dataBonus * 0.1;
      if (n.includes("süper lig") || n.includes("super lig")) return 12 + dataBonus * 0.1;
      if (n.includes("championship") && n.includes("england")) return 30 + dataBonus * 0.2;
      if (n.includes("premiership") && n.includes("scotland")) return 15 + dataBonus * 0.2;
      if (n.includes("pro league") && n.includes("belgium")) return 16 + dataBonus * 0.2;
      if (n.includes("pro league") && n.includes("saudi")) return 18 + dataBonus * 0.2;
      if (n.includes("mls") || n.includes("brasileirão") || n.includes("liga profesional")) return 20 + dataBonus * 0.2;
      if (isFriendly || isYouth) return 400 + dataBonus;
      if (isDiv3) return 300 + dataBonus;
      if (isDiv2) return 220 + dataBonus;
      if (tier === "cup") return 180 + dataBonus;
      return 100 + dataBonus;
    };

    return [...map.entries()].sort((a, b) => {
      const aFav = favLeagues.includes(a[0]) ? -1000 : 0;
      const bFav = favLeagues.includes(b[0]) ? -1000 : 0;
      const ra = aFav + leagueRank(a[1]);
      const rb = bFav + leagueRank(b[1]);
      if (ra !== rb) return ra - rb;
      return a[1][0].match.league.localeCompare(b[1][0].match.league);
    });
  }, [filtered, favLeagues]);

  const activeItem = useMemo(() => items.find((x) => x.match.id === activeId) ?? null, [items, activeId]);

  const fbCount = items.filter((x) => x.match.sport === "football").length;
  const nbaCount = items.filter((x) => x.match.sport === "nba").length;
  const elCount = items.filter((x) => x.match.sport === "euroleague").length;
  const picksCount = items.filter((x) => {
    const hasReal = x.match.sport !== "football" || (x.match.home.last5?.length ?? 0) > 0 || (x.match.away.last5?.length ?? 0) > 0 || Boolean(x.marketOdds);
    return hasReal && x.prediction.bestPick.confidence >= 70;
  }).length;

  function toggleSlip(entry: MatchWithPredictionDto) {
    setSlip((prev) =>
      prev.some((s) => s.id === entry.match.id)
        ? prev.filter((s) => s.id !== entry.match.id)
        : [
            ...prev,
            {
              id: entry.match.id,
              matchup: `${entry.match.home.name} vs ${entry.match.away.name}`,
              league: entry.match.league,
              pick: entry.prediction.bestPick.label,
              fairOdd: entry.prediction.bestPick.fairOdd,
              confidence: entry.prediction.bestPick.confidence,
              refNote: entry.match.referee.name
            }
          ]
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <img
              src="/favicon.png"
              alt="EdgePulse"
              className="brand-mark"
              style={{ objectFit: "contain", background: "transparent", padding: 0 }}
            />
            <div className="brand-text">
              <span className="brand-name">Edge<span className="brand-accent pulse-word">Pulse</span></span>
              <span className="brand-sub">{t(lang, "brandSub")}</span>
            </div>
          </div>
          <div className="date-controls">
            <label className="date-input" style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer", position: "relative" }}>
              <span>{date.split("-").reverse().join("/")}</span>
              <span aria-hidden="true" style={{ fontSize: 12 }}>📅</span>
              <input
                type="date"
                lang="el-GR"
                value={date}
                onChange={(e) => e.target.value && setDate(e.target.value)}
                style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer", width: "100%", height: "100%" }}
              />
            </label>
            <button className="ghost-btn btn-sm" onClick={() => setDate(todayStr())}>{t(lang, "today")}</button>
          </div>
        </div>

        <div className="topbar-center">
          <div className="search-box" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="text"
              placeholder={t(lang, "searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                style={{ width: 24, height: 24, fontSize: 12, padding: 0 }}
              >
                ✕
              </button>
            )}
          </div>
        </div>

        <div className="topbar-right">
          <button className={`sync-pill ${syncing ? "syncing" : ""}`} onClick={() => void loadData(date, true, lang, settings)}>
            <span className={`status-dot ${syncing ? "syncing" : mode === "LIVE" ? "live" : mode === "HYBRID" ? "cached" : ""}`} />
            <span>{syncing ? t(lang, "syncing") : t(lang, "syncBtn")}</span>
          </button>
          <button className="ghost-btn btn-sm" onClick={() => setSlipOpen(true)}>
            {t(lang, "slip")} <span className="count-badge">{slip.length}</span>
          </button>
          <div className="lang-switch">
            <button className={`lang-btn ${lang === "el" ? "active" : ""}`} onClick={() => setLang("el")}>ΕΛ</button>
            <button className={`lang-btn ${lang === "en" ? "active" : ""}`} onClick={() => setLang("en")}>EN</button>
          </div>
          <button className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Settings">⚙</button>
        </div>
      </header>

      <div className="source-banner">
        <div className="source-banner-left">
          <span className={`source-tag ${mode === "LIVE" ? "live" : mode === "HYBRID" ? "hybrid" : ""}`}>{mode}</span>
          <span>{errorMsg ? `Error: ${errorMsg}` : mode === "LIVE" ? t(lang, "bannerLive") : mode === "HYBRID" ? t(lang, "bannerHybrid") : t(lang, "bannerDemo")}</span>
        </div>
        <div className="source-banner-right">
          {diagnostics.map((d) => (
            <span key={d.name} className={`provider-pill ${d.status}`}>{d.name}: {d.count}</span>
          ))}
        </div>
      </div>

      <main className="main-content">
        <section className="kpi-grid">
          <div className="kpi-card"><div className="kpi-label">{t(lang, "kpiTotal")}</div><div className="kpi-value">{items.length}</div></div>
          <div className="kpi-card kpi-football"><div className="kpi-label">{t(lang, "kpiFootball")}</div><div className="kpi-value">{fbCount}</div></div>
          <div className="kpi-card kpi-nba"><div className="kpi-label">NBA</div><div className="kpi-value">{nbaCount}</div></div>
          <div className="kpi-card kpi-euro"><div className="kpi-label">EuroLeague</div><div className="kpi-value">{elCount}</div></div>
          <div className="kpi-card kpi-ref"><div className="kpi-label">{t(lang, "kpiRefs")}</div><div className="kpi-value">{items.length}</div></div>
          <div className="kpi-card kpi-picks"><div className="kpi-label">{t(lang, "kpiPicks")}</div><div className="kpi-value">{picksCount}</div></div>
        </section>

        <section className="nav-tabs">
          {(["all", "live", "value", "dropping", "trends", "fun", "football", "nba", "euroleague", "women", "picks", "referees", "simulator", "finished"] as TabId[]).map((id) => (
            <button key={id} className={`nav-tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>
              <span>
                {id === "all"
                  ? t(lang, "tabAll")
                  : id === "live"
                    ? (lang === "el" ? "Live Τώρα" : "Live Now")
                    : id === "value"
                      ? (lang === "el" ? "Value Bets (+EV)" : "Value Bets (+EV)")
                      : id === "dropping"
                        ? (lang === "el" ? "Dropping Odds" : "Dropping Odds")
                        : id === "trends"
                          ? (lang === "el" ? "Trends & Streaks" : "Trends & Streaks")
                          : id === "fun"
                            ? (lang === "el" ? "Fun Bets" : "Fun Bets")
                            : id === "women"
                            ? (lang === "el" ? "Γυναίκες" : "Women")
                            : id === "simulator"
                              ? (lang === "el" ? "Hit-Rate & CLV" : "Hit-Rate & CLV")
                              : id === "finished"
                                ? (lang === "el" ? "Ολοκληρωμένα" : "Finished")
                      : id === "football"
                        ? t(lang, "tabFootball")
                        : id === "nba"
                          ? "NBA"
                          : id === "euroleague"
                            ? "EuroLeague"
                            : id === "picks"
                              ? t(lang, "tabPicks")
                              : t(lang, "tabRefs")}
              </span>
            </button>
          ))}
        </section>

        <section className="filter-bar">
          <div className="filter-group">
            <label>{t(lang, "filterCountry")}</label>
            <select value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="all">{t(lang, "allCountries")}</option>
              {countries.map((c) => <option key={c} value={c}>{localizeCountry(c, lang)}</option>)}
            </select>
          </div>
          <div className="filter-group">
            <label>{t(lang, "filterLeague")}</label>
            <select value={league} onChange={(e) => setLeague(e.target.value)}>
              <option value="all">{t(lang, "allLeagues")}</option>
              {leagues.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>
          <div className="filter-group">
            <label>{t(lang, "filterStatus")}</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">{t(lang, "statusAll")}</option>
              <option value="live">{t(lang, "statusLive")}</option>
              <option value="upcoming">{t(lang, "statusUpcoming")}</option>
              <option value="finished">{t(lang, "statusFinished")}</option>
            </select>
          </div>
          <div className="filter-group">
            <label>{t(lang, "filterMarket")}</label>
            <select value={market} onChange={(e) => setMarket(e.target.value)}>
              <option value="all">{t(lang, "marketAll")}</option>
              <option value="winner">{t(lang, "marketWinner")}</option>
              <option value="totals">{t(lang, "marketTotals")}</option>
              <option value="btts">{t(lang, "marketBtts")}</option>
              <option value="cards">{t(lang, "marketCards")}</option>
              <option value="handicap">{t(lang, "marketHandicap")}</option>
            </select>
          </div>
          <div className="filter-group">
            <label>{t(lang, "filterSort")}</label>
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="time">{t(lang, "sortTime")}</option>
              <option value="confidence">{t(lang, "sortConfidence")}</option>
              <option value="referee">{t(lang, "sortReferee")}</option>
              <option value="expected">{t(lang, "sortExpected")}</option>
            </select>
          </div>
          <div className="filter-actions">
            <button
              className={`ghost-btn btn-sm ${favOnly ? "active" : ""}`}
              style={favOnly ? { borderColor: "#facc15", color: "#facc15" } : undefined}
              onClick={() => setFavOnly((v) => !v)}
              title={lang === "el" ? "Εμφάνιση μόνο αγαπημένων πρωταθλημάτων" : "Show favorite leagues only"}
            >
              ★ {lang === "el" ? "Αγαπημένες" : "Favorites"} ({favLeagues.length})
            </button>
            <button
              className={`ghost-btn btn-sm ${onlyWithStats ? "active" : ""}`}
              style={onlyWithStats ? { borderColor: "#34d399", color: "#34d399" } : undefined}
              onClick={() => setOnlyWithStats((v) => !v)}
              title={lang === "el" ? "Απόκρυψη αγώνων χωρίς στατιστικά" : "Hide matches without stats"}
            >
              {lang === "el" ? "Με στατιστικά" : "With stats"}
            </button>
            <button
              className="ghost-btn btn-sm"
              style={{ padding: "5px 9px", fontSize: 15, lineHeight: 1 }}
              onClick={() => setCollapsed(new Set())}
              title={lang === "el" ? "Ανάπτυξη όλων" : "Expand all"}
              aria-label="Expand all"
            >
              ⊞
            </button>
            <button
              className="ghost-btn btn-sm"
              style={{ padding: "5px 9px", fontSize: 15, lineHeight: 1 }}
              onClick={() => setCollapsed(new Set(groups.map(([k]) => k)))}
              title={lang === "el" ? "Σύμπτυξη όλων" : "Collapse all"}
              aria-label="Collapse all"
            >
              ⊟
            </button>
            <button className="ghost-btn btn-sm" onClick={() => { setCountry("all"); setLeague("all"); setStatus("all"); setMarket("all"); setSort("time"); setSearch(""); setFavOnly(false); setOnlyWithStats(false); }}>
              {t(lang, "resetFilters")}
            </button>
          </div>
        </section>

        {syncing && items.length === 0 ? (
          <div style={{ marginTop: 12 }}>
            <div className="skeleton-card" />
            <div className="skeleton-card" />
            <div className="skeleton-card" />
            <div className="skeleton-card" />
          </div>
        ) : tab === "simulator" ? (
          <Suspense fallback={<div className="skeleton-card" />}>
            <ProfitSimulator lang={lang} />
          </Suspense>
        ) : tab === "trends" ? (
          <TrendsView items={items} lang={lang} onOpen={(id) => { setActiveId(id); setDrawerTab("stats"); }} />
        ) : tab === "fun" ? (
          <FunBetsView items={items} lang={lang} onOpen={(id) => { setActiveId(id); setDrawerTab("predictions"); }} />
        ) : filtered.length === 0 ? (
          <div className="empty-state">{t(lang, "noMatches")}</div>
        ) : tab === "picks" ? (
          <>
          <div className="panel" style={{ marginBottom: 14, borderColor: "rgba(16,185,129,0.28)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h4 className="panel-title" style={{ margin: 0 }}>
                <span>{lang === "el" ? "AI Ημερήσιο Briefing (Gemini Flash)" : "AI Daily Briefing (Gemini Flash)"}</span>
              </h4>
              <button className="ghost-btn btn-sm" onClick={() => void loadBriefing(Boolean(briefing))} disabled={briefingLoading}>
                {briefingLoading ? (lang === "el" ? "Ανάλυση..." : "Loading...") : briefing ? (lang === "el" ? "Ανανέωση" : "Refresh") : (lang === "el" ? "Δημιουργία Briefing" : "Generate Briefing")}
              </button>
              <button
                className="primary-btn btn-sm"
                onClick={() => {
                  const usedLeagues = new Set<string>();
                  const best3: MatchWithPredictionDto[] = [];
                  const pool = [...items]
                    .filter((x) => x.match.status === "upcoming" && (x.match.sport !== "football" || (x.match.home.last5?.length ?? 0) > 0 || (x.match.away.last5?.length ?? 0) > 0 || Boolean(x.marketOdds)))
                    .sort((a, b) => ((b.marketOdds?.sharpEdgePct ?? 0) * 3 + (b.marketOdds?.bestValuePct ?? 0) * 2 + b.prediction.bestPick.confidence) - ((a.marketOdds?.sharpEdgePct ?? 0) * 3 + (a.marketOdds?.bestValuePct ?? 0) * 2 + a.prediction.bestPick.confidence));
                  for (const x of pool) {
                    const lk = `${x.match.sport}|${x.match.league}`;
                    if (usedLeagues.has(lk)) continue;
                    usedLeagues.add(lk);
                    best3.push(x);
                    if (best3.length >= 3) break;
                  }
                  if (best3.length > 0) {
                    setSlip(best3.map((entry) => ({
                      id: entry.match.id,
                      matchup: `${entry.match.home.name} vs ${entry.match.away.name}`,
                      league: entry.match.league,
                      pick: entry.prediction.bestPick.label,
                      fairOdd: entry.prediction.bestPick.fairOdd,
                      confidence: entry.prediction.bestPick.confidence,
                      refNote: entry.match.referee.name
                    })));
                    setSlipOpen(true);
                  }
                }}
              >
                {lang === "el" ? "⚡ Φτιάξε 3άδα Value" : "⚡ Build 3-Leg Value"}
              </button>
            </div>
            {briefing && (
              <div style={{ marginTop: 10, fontSize: 12.5 }}>
                <div style={{ fontWeight: 600, color: "var(--primary-glow)", marginBottom: 6 }}>{briefing.headline}</div>
                <ul style={{ margin: "0 0 4px 18px", padding: 0, display: "grid", gap: 4, color: "var(--text-secondary)" }}>
                  {briefing.bullets.map((b, i) => <li key={i}>{b}</li>)}
                </ul>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 6 }}>
                  {briefing.mode === "gemini" ? "Gemini Flash" : (lang === "el" ? "Ανάλυση κανόνων & αγοράς" : "Model & market rules")}{briefing.cached ? " • cached" : ""}
                </div>
              </div>
            )}
          </div>
          <div className="cards-grid">
            {[...filtered]
              .filter((x) => x.match.sport !== "football" || (x.match.home.last5?.length ?? 0) > 0 || (x.match.away.last5?.length ?? 0) > 0 || Boolean(x.marketOdds))
              .sort((a, b) => b.prediction.bestPick.confidence - a.prediction.bestPick.confidence)
              .map((entry) => (
                <div key={entry.match.id} className="pick-card scroll-reveal" onClick={() => { setActiveId(entry.match.id); setDrawerTab("predictions"); }}>
                  <div className="pick-card-top">
                    <span className={`sport-chip chip-${entry.match.sport}`}><CountryFlag country={entry.match.country} fallback={entry.match.flag} /> {entry.match.league}</span>
                    <span className="pick-conf">{entry.prediction.bestPick.confidence}% • @{entry.prediction.bestPick.fairOdd.toFixed(2)}</span>
                  </div>
                  <div className="pick-card-match">{entry.match.home.name} vs {entry.match.away.name}</div>
                  <div className={`pick-badge ${entry.prediction.bestPick.confidence >= 70 ? "high" : ""}`}>{entry.prediction.bestPick.label}</div>
                  <p className="pick-card-reason">{entry.prediction.bestPick.reason}</p>
                </div>
              ))}
          </div>
          </>
        ) : tab === "referees" ? (
          <div className="cards-grid">
            {[...filtered]
              .sort((a, b) => b.match.referee.strictness - a.match.referee.strictness)
              .map((entry) => (
                <div key={entry.match.id} className="ref-card scroll-reveal" onClick={() => { setActiveId(entry.match.id); setDrawerTab("referee"); }}>
                  <div className="pick-card-top">
                    <span className={`sport-chip chip-${entry.match.sport}`}>{entry.match.flag} {entry.match.league}</span>
                    <span className={entry.match.referee.strictness >= 72 ? "badge-strict-high" : entry.match.referee.strictness >= 52 ? "badge-strict-mid" : "badge-strict-low"}>
                      {entry.match.referee.strictness}
                    </span>
                  </div>
                  <div className="pick-card-match">{entry.match.referee.name}</div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 8 }}>{entry.match.home.name} vs {entry.match.away.name}</div>
                  <div className="strict-track"><div className="strict-fill" style={{ width: `${entry.match.referee.strictness}%` }} /></div>
                </div>
              ))}
          </div>
        ) : (
          groups.map(([key, list]) => {
            const m = list[0].match;
            const isCol = collapsed.has(key);
            return (
              <div key={key} className="league-group scroll-reveal">
                <div
                  className="league-header"
                  onClick={() =>
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);
                      return next;
                    })
                  }
                >
                  <div className="league-title-wrap">
                    <button
                      type="button"
                      className={`fav-league-btn ${favLeagues.includes(key) ? "active" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavLeague(key);
                      }}
                      title={lang === "el" ? "Καρφίτσωμα πρωταθλήματος" : "Pin favorite league"}
                    >
                      {favLeagues.includes(key) ? "★" : "☆"}
                    </button>
                    <span className={`sport-chip chip-${m.sport}`}>{m.sport}</span>
                    <span className="league-flag"><CountryFlag country={m.country} fallback={m.flag} /></span>
                    <span className="league-name">{m.league}</span>
                    <span className="league-country">• {localizeCountry(m.country, lang)}</span>
                    <span className="league-tier">{m.tier}</span>
                  </div>
                  <div className="league-meta">
                    <span>{list.length}</span>
                    <span>{isCol ? "▸" : "▾"}</span>
                  </div>
                </div>
                {!isCol && (
                  <div className="match-list">
                    {list.map((entry) => (
                      <MatchRow
                        key={entry.match.id}
                        item={entry}
                        lang={lang}
                        starred={slip.some((s) => s.id === entry.match.id)}
                        onOpen={(id, dt = "predictions") => {
                          setActiveId(id);
                          setDrawerTab(dt);
                        }}
                        onToggleSlip={toggleSlip}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </main>

      <footer
        style={{
          marginTop: 28,
          padding: "18px 20px",
          borderTop: "1px solid var(--border)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          fontSize: 12,
          color: "var(--text-muted)"
        }}
      >
        <span>
          © {new Date().getFullYear()} <strong style={{ color: "var(--text-secondary)" }}>EdgePulse</strong>.{" "}
          {lang === "el" ? "Με επιφύλαξη παντός δικαιώματος." : "All rights reserved."}
        </span>
        <span>
          {lang === "el" ? "Δημιουργία:" : "Built by"}{" "}
          <a
            href="https://ipapadodimas.eu"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "var(--primary-glow)", textDecoration: "none", fontWeight: 600 }}
          >
            ipapadodimas.eu
          </a>
        </span>
      </footer>

      {activeItem && (
        <Suspense fallback={null}>
          <MatchDetailDrawer
            item={activeItem}
            initialTab={drawerTab}
            lang={lang}
            starred={slip.some((s) => s.id === activeItem.match.id)}
            onClose={() => setActiveId(null)}
            onToggleSlip={toggleSlip}
          />
        </Suspense>
      )}

      {slipOpen && (
        <Suspense fallback={null}>
          <SlipDrawer
            items={slip}
            lang={lang}
            onRemove={(id) => setSlip((prev) => prev.filter((s) => s.id !== id))}
            onClear={() => setSlip([])}
            onClose={() => setSlipOpen(false)}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            settings={settings}
            diagnostics={diagnostics}
            lang={lang}
            onSaveAndSync={(next) => {
              setSettings(next);
              setSettingsOpen(false);
              void loadData(date, true, lang, next);
            }}
            onClose={() => setSettingsOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
