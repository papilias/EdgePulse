/* eslint-disable @typescript-eslint/no-explicit-any */
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

function factorial(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function poisson(k: number, lambda: number): number {
  return (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);
}

function normCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.39894228 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.35656378 + t * (1.78147794 + t * (-1.82125598 + t * 1.33027443))));
  return z > 0 ? 1 - p : p;
}

const calibratedConf = (prob: number): number => {
  const raw = prob * 100;
  // Shrink overconfident >65% predictions toward empirical hit-rate (calibrated from live 286-match audit)
  const shrunk = raw > 65 ? 65 + (raw - 65) * 0.58 : raw;
  return Math.round(clamp(shrunk, 42, 86));
};

const fairOdd = (prob: number) => (prob <= 0.01 ? 25 : r2(clamp(1 / prob, 1.05, 25)));

export interface PredictPriors {
  o25Bias?: number;
  bttsBias?: number;
  leagueAvgGoals?: number;
  eloDiff?: number;
}

export function computePrediction(m: any, formWeight = 65, homeAdv = 1.12, refWeight = 100, lang = "el", priors?: PredictPriors) {
  const fw = clamp(formWeight, 0, 100) / 100;
  const ha = clamp(homeAdv, 1, 1.25);
  const rw = clamp(refWeight, 0, 150) / 100;
  const isEl = lang.toLowerCase() !== "en";
  return m.sport === "football"
    ? computeFootball(m, fw, ha, rw, isEl, priors)
    : computeBasketball(m, fw, ha, rw, isEl);
}

function computeFootball(m: any, formW: number, homeMult: number, refW: number, isEl: boolean, priors?: PredictPriors) {
  const h = m.home, a = m.away, r = m.referee;
  const eloAdj = priors?.eloDiff ? clamp(priors.eloDiff / 160, -1.2, 1.2) : 0;
  const strDiff = (h.strength - a.strength) / 22 + eloAdj;
  const leagueScale = priors?.leagueAvgGoals && priors.leagueAvgGoals > 1.2 ? clamp(priors.leagueAvgGoals / 2.6, 0.78, 1.28) : 1;
  const baseHomeXg = clamp((1.42 + strDiff * 0.55) * leagueScale, 0.55, 3.1);
  const baseAwayXg = clamp((1.18 - strDiff * 0.45) * leagueScale, 0.45, 2.7);
  const refIsReal = !r.isEstimated && !r.statsEstimated;
  const hHasReal = Array.isArray(h.last5) && h.last5.length > 0;
  const aHasReal = Array.isArray(a.last5) && a.last5.length > 0;
  const hasAnyReal = hHasReal || aHasReal;
  const hXgFor = hHasReal ? (h.xgForAvg > 0 ? h.xgForAvg : h.goalsForAvg) : 1.35;
  const aXgFor = aHasReal ? (a.xgForAvg > 0 ? a.xgForAvg : a.goalsForAvg) : 1.15;
  const hXgAg = hHasReal ? (h.xgAgainstAvg > 0 ? h.xgAgainstAvg : h.goalsAgainstAvg) : 1.25;
  const aXgAg = aHasReal ? (a.xgAgainstAvg > 0 ? a.xgAgainstAvg : a.goalsAgainstAvg) : 1.25;
  const rawHomeXg = (hXgFor * 0.58 + (hHasReal ? h.goalsForAvg : 1.35) * 0.42) * 0.55 + (aXgAg * 0.58 + (aHasReal ? a.goalsAgainstAvg : 1.25) * 0.42) * 0.45;
  const rawAwayXg = (aXgFor * 0.58 + (aHasReal ? a.goalsForAvg : 1.15) * 0.42) * 0.55 + (hXgAg * 0.58 + (hHasReal ? h.goalsAgainstAvg : 1.25) * 0.42) * 0.45;

  let lamH = (baseHomeXg * (1 - formW) + rawHomeXg * formW) * homeMult;
  let lamA = (baseAwayXg * (1 - formW) + rawAwayXg * formW) * clamp(2 - homeMult + 0.02, 0.78, 1.02);
  const penDelta = refIsReal ? Math.max(0, (r.penaltiesPerGame - 0.28) * 0.42) * refW : 0;
  lamH = clamp(lamH + penDelta * 0.55, 0.35, 3.8);
  lamA = clamp(lamA + penDelta * 0.45, 0.25, 3.4);

  const maxG = 6;
  const matrix: number[][] = [];
  const scores: { score: string; h: number; a: number; p: number }[] = [];
  let totalP = 0;

  for (let i = 0; i <= maxG; i++) {
    matrix[i] = [];
    for (let j = 0; j <= maxG; j++) {
      let p = poisson(i, lamH) * poisson(j, lamA);
      if (i === 0 && j === 0) p *= 1.04;
      else if (i === 1 && j === 1) p *= 1.05;
      else if ((i === 1 && j === 0) || (i === 0 && j === 1)) p *= 0.97;
      matrix[i][j] = p;
      totalP += p;
    }
  }
  if (totalP <= 0) totalP = 1;

  let pHome = 0, pDraw = 0, pAway = 0, pO15 = 0, pO25 = 0, pO35 = 0, p23 = 0, pBtts = 0;
  for (let i = 0; i <= maxG; i++) {
    for (let j = 0; j <= maxG; j++) {
      const p = matrix[i][j] / totalP;
      matrix[i][j] = p;
      scores.push({ score: `${i}-${j}`, h: i, a: j, p });
      if (i > j) pHome += p;
      else if (i === j) pDraw += p;
      else pAway += p;
      if (i + j >= 2) pO15 += p;
      if (i + j >= 3) pO25 += p;
      if (i + j >= 4) pO35 += p;
      if (i + j === 2 || i + j === 3) p23 += p;
      if (i > 0 && j > 0) pBtts += p;
    }
  }

  const o25Adj = priors?.o25Bias ?? 0;
  const bttsAdj = priors?.bttsBias ?? 0;
  pO25 = clamp(pO25 + o25Adj, 0.08, 0.92);
  pBtts = clamp(pBtts + bttsAdj, 0.08, 0.92);

  const topScores = scores.sort((x, y) => y.p - x.p).slice(0, 5);
  const hasRealCorners = h.cornersForAvg > 0 && a.cornersForAvg > 0;
  const hasRealYellows = h.yellowAvg > 0 && a.yellowAvg > 0;
  const hYellow = h.yellowAvg > 0 ? h.yellowAvg : r.leagueAvgYellow / 2;
  const aYellow = a.yellowAvg > 0 ? a.yellowAvg : r.leagueAvgYellow / 2;
  const hFouls = h.foulsAvg > 0 ? h.foulsAvg : Math.max(11, r.foulsPerGame / 2);
  const aFouls = a.foulsAvg > 0 ? a.foulsAvg : Math.max(11, r.foulsPerGame / 2);
  const hCorners = h.cornersForAvg > 0 ? h.cornersForAvg : 4.9;
  const aCorners = a.cornersForAvg > 0 ? a.cornersForAvg : 4.6;
  const hRed = h.redAvg > 0 ? h.redAvg : 0.08;
  const aRed = a.redAvg > 0 ? a.redAvg : 0.08;

  const refCardFactor = refIsReal ? 1 + ((r.yellowPerGame - r.leagueAvgYellow) / Math.max(2.5, r.leagueAvgYellow)) * 0.65 * refW : 1;
  const expYellows = r1(clamp((hYellow + aYellow) * 0.45 * refCardFactor + r.yellowPerGame * 0.55, 2.5, 8.8));
  let pUnder5 = 0;
  for (let k = 0; k <= 4; k++) pUnder5 += poisson(k, expYellows);
  const over45CardsProb = clamp(1 - pUnder5, 0.08, 0.94);

  const expFouls = r1(clamp((hFouls + aFouls) * 0.45 + r.foulsPerGame * 0.55, 18, 35));
  let pUnder24 = 0;
  for (let k = 0; k <= 23; k++) pUnder24 += poisson(k, expFouls);
  const over235FoulsProb = clamp(1 - pUnder24, 0.12, 0.9);
  const expCorners = r1(clamp((hCorners + aCorners) * 0.92, 6.5, 11.8));
  let pUnder10 = 0;
  for (let k = 0; k <= 9; k++) pUnder10 += poisson(k, expCorners);
  const over95CornersProb = clamp(1 - pUnder10, 0.1, 0.85);
  let pUnder9 = 0;
  for (let k = 0; k <= 8; k++) pUnder9 += poisson(k, expCorners);
  const over85CornersProb = clamp(1 - pUnder9, 0.15, 0.86);
  const penProb = r1(clamp(r.penaltiesPerGame * 100 * (refIsReal ? 0.75 + 0.25 * refW : 1), 8, 58));
  const redProb = clamp((r.redPerGame + hRed + aRed) * 0.55 * (refIsReal ? refW : 1), 0.08, 0.48);

  const expDiff = lamH - lamA;
  const ahLine = expDiff >= 0.9 ? `${h.shortName} -1.5`
    : expDiff >= 0.35 ? `${h.shortName} -0.5`
    : expDiff <= -0.9 ? `${a.shortName} -1.5`
    : expDiff <= -0.35 ? `${a.shortName} -0.5`
    : `${h.shortName} +0.0 (DNB)`;

  const candidates = [
    { category: "winner", label: `1 (${h.name})`, shortLabel: `1 • ${h.shortName}`, prob: pHome, score: pHome + 0.02, reason: isEl ? `Υπεροχή έδρας & xG (${r2(lamH)} vs ${r2(lamA)})` : `Home edge & xG (${r2(lamH)} vs ${r2(lamA)})` },
    { category: "winner", label: `2 (${a.name})`, shortLabel: `2 • ${a.shortName}`, prob: pAway, score: pAway + 0.02, reason: isEl ? `Ισχυρό εκτός xG (${r2(lamA)} vs ${r2(lamH)})` : `Strong away xG (${r2(lamA)} vs ${r2(lamH)})` },
    { category: "winner", label: isEl ? "1X (Διπλή Ευκαιρία)" : "1X (Double Chance)", shortLabel: "1X", prob: pHome + pDraw, score: pHome + pDraw - 0.28, reason: isEl ? "Χαμηλό ρίσκο βάσει φόρμας γηπεδούχου" : "Low risk based on home form" },
    { category: "winner", label: isEl ? "X2 (Διπλή Ευκαιρία)" : "X2 (Double Chance)", shortLabel: "X2", prob: pAway + pDraw, score: pAway + pDraw - 0.28, reason: isEl ? "Χαμηλό ρίσκο βάσει φόρμας φιλοξενούμενου" : "Low risk based on away form" },
    { category: "totals", label: "Over 1.5 Goals", shortLabel: "Over 1.5", prob: pO15, score: pO15 - 0.30, reason: isEl ? `Υψηλή συχνότητα ≥2 γκολ (xG ${r2(lamH + lamA)})` : `High ≥2 goal frequency (xG ${r2(lamH + lamA)})` },
    { category: "totals", label: "Over 2.5 Goals", shortLabel: "Over 2.5", prob: pO25, score: pO25 + 0.06, reason: isEl ? `Συνολικό xG ${r2(lamH + lamA)}` : `Combined xG ${r2(lamH + lamA)}` },
    { category: "totals", label: "Under 2.5 Goals", shortLabel: "Under 2.5", prob: 1 - pO25, score: (1 - pO25) + 0.05, reason: isEl ? `Σφιχτές άμυνες (xG ${r2(lamH + lamA)})` : `Tight defenses (xG ${r2(lamH + lamA)})` },
    { category: "totals", label: "Under 3.5 Goals", shortLabel: "U 3.5", prob: 1 - pO35, score: 1 - pO35 - 0.26, reason: isEl ? `Ελεγχόμενο τέμπο (xG ${r2(lamH + lamA)})` : `Controlled tempo (xG ${r2(lamH + lamA)})` },
    { category: "totals", label: isEl ? "Σύνολο Γκολ 2-3" : "Total Goals 2-3", shortLabel: "2-3 Γκολ", prob: p23, score: p23 + 0.09, reason: isEl ? `Συνηθέστερο εύρος γκολ (${Math.round(p23 * 100)}%)` : `Most frequent goal band (${Math.round(p23 * 100)}%)` },
    { category: "btts", label: isEl ? "BTTS: Ναι (GG)" : "BTTS: Yes", shortLabel: "GG", prob: pBtts, score: pBtts + 0.05, reason: isEl ? "Και οι δύο ομάδες σκοράρουν συχνά" : "Both teams create & concede" },
    { category: "corners", label: "Over 8.5 Corners", shortLabel: "O 8.5 Κόρνερ", prob: over85CornersProb, score: over85CornersProb - (hasRealCorners ? 0.04 : 0.26), reason: isEl ? `Εκτιμώμενα κόρνερ: ${expCorners}` : `Expected corners: ${expCorners}` },
    { category: "cards", label: "Over 4.5 Cards", shortLabel: "O 4.5 Κάρτες", prob: over45CardsProb, score: over45CardsProb + (refIsReal && r.yellowPerGame >= 5.0 ? 0.08 : (refIsReal || hasRealYellows ? -0.02 : -0.18)), reason: isEl ? `Μ.Ο. καρτών: ${expYellows} YC/ματς` : `Expected cards: ${expYellows} YC/game` },
    { category: "cards", label: "Over 23.5 Fouls", shortLabel: "O 23.5 Φάουλ", prob: over235FoulsProb, score: over235FoulsProb - (refIsReal ? 0.08 : 0.24), reason: isEl ? `Εκτιμώμενα φάουλ: ${expFouls}` : `Expected fouls: ${expFouls}` },
    { category: "handicap", label: ahLine, shortLabel: ahLine, prob: clamp(Math.max(pHome, pAway) - (ahLine.includes("-1.5") ? 0.18 : 0.02), 0.3, 0.85), score: clamp(Math.max(pHome, pAway) - 0.02, 0.25, 0.84), reason: isEl ? `Διαφορά xG ${expDiff >= 0 ? "+" : ""}${r2(expDiff)}` : `xG margin ${expDiff >= 0 ? "+" : ""}${r2(expDiff)}` }
  ];
  if (refIsReal && penProb >= 35) candidates.push({ category: "cards", label: isEl ? "Καταλογισμός Πέναλτι (Ναι)" : "Penalty Awarded (Yes)", shortLabel: "Πέναλτι", prob: penProb / 100, score: penProb / 100 - 0.08, reason: isEl ? `Υψηλό ποσοστό πέναλτι: ${penProb}%` : `High penalty rate: ${penProb}%` });
  if (refIsReal && redProb >= 0.25) candidates.push({ category: "cards", label: isEl ? "Κόκκινη Κάρτα (Ναι)" : "Red Card (Yes)", shortLabel: "Κόκκινη", prob: redProb, score: redProb - 0.1, reason: isEl ? `Υψηλή πιθανότητα αποβολής: ${Math.round(redProb * 100)}%` : `Elevated red card risk: ${Math.round(redProb * 100)}%` });

  const best = [...candidates].sort((x, y) => y.score - x.score)[0];
  const refAlert = refIsReal ? (r.yellowPerGame >= 5.4 ? "cards" : r.penaltiesPerGame >= 0.4 ? "pen" : null) : null;

  const bothReal = hHasReal && aHasReal;
  const confPenalty = bothReal ? 1 : hasAnyReal ? 0.88 : 0.72;
  const finalConf = Math.max(42, Math.round(calibratedConf(best.prob) * confPenalty));

  return {
    sport: "football",
    hasRealStats: bothReal,
    partialStats: hasAnyReal && !bothReal,
    expectedHome: r2(lamH), expectedAway: r2(lamA), expectedTotal: r2(lamH + lamA),
    homeProb: pHome, drawProb: pDraw, awayProb: pAway,
    fairOdds: { home: fairOdd(pHome), draw: fairOdd(pDraw), away: fairOdd(pAway) },
    bestPick: { category: best.category, label: best.label, shortLabel: best.shortLabel, prob: best.prob, confidence: finalConf, fairOdd: fairOdd(best.prob), reason: best.reason },
    candidates, refAlert,
    over15: pO15, over25: pO25, over35: pO35, bttsYes: pBtts, bttsNo: 1 - pBtts,
    expCorners: hasRealCorners ? expCorners : 0,
    over95CornersProb: hasRealCorners ? over95CornersProb : 0,
    expYellows: hasRealYellows || refIsReal ? expYellows : 0,
    over45CardsProb: hasRealYellows || refIsReal ? over45CardsProb : 0,
    expFouls: refIsReal ? expFouls : 0,
    penProb: refIsReal ? penProb : 0,
    ahLine,
    topScores, matrix
  };
}

function computeBasketball(m: any, formW: number, homeMult: number, refW: number, isEl: boolean) {
  const isNba = m.sport === "nba";
  const h = m.home, a = m.away, r = m.referee;
  const leaguePace = isNba ? 99.5 : 70.5;
  const estPace = ((h.pace + a.pace) / 2) * 0.8 + leaguePace * 0.2;
  const effHome = (((h.ortg + a.drtg) / 2) / 100) * estPace;
  const effAway = (((a.ortg + h.drtg) / 2) / 100) * estPace;
  const formHome = (h.ppg + a.oppPpg) / 2;
  const formAway = (a.ppg + h.oppPpg) / 2;
  const homeCourtPts = (homeMult - 1) * (isNba ? 24 : 26);

  let projHome = effHome * (1 - formW * 0.55) + formHome * (formW * 0.55) + homeCourtPts * 0.65;
  let projAway = effAway * (1 - formW * 0.55) + formAway * (formW * 0.55) - homeCourtPts * 0.35;
  if (h.isB2B) projHome -= isNba ? 2.1 : 1.5;
  if (a.isB2B) projAway -= isNba ? 2.1 : 1.5;

  const refIsReal = !r.isEstimated && !r.statsEstimated;
  const refDelta = refIsReal ? r.totalPointsImpact * refW : 0;
  projHome += refDelta * 0.52;
  projAway += refDelta * 0.48;

  const margin = projHome - projAway;
  const total = projHome + projAway;
  const pHome = clamp(normCdf(margin / (isNba ? 11.8 : 9.4)), 0.08, 0.92);
  const pAway = 1 - pHome;
  const marketLine = Math.round((total - refDelta * 0.55) * 2) / 2;
  const pOver = clamp(normCdf((total - marketLine) / (isNba ? 14.5 : 11.2)), 0.16, 0.84);
  const spreadLine = `${margin >= 0 ? h.shortName : a.shortName} -${Math.abs(r1(Math.round(margin * 2) / 2))}`;
  const quarters = [0.255, 0.248, 0.242, 0.255].map((s, i) => ({ q: `Q${i + 1}`, home: Math.round(projHome * s), away: Math.round(projAway * s) }));
  const foulsLine = Math.round(r.leagueAvgFouls - 0.5) + 0.5;
  const pOverFouls = clamp(normCdf((r.foulsPerGame - foulsLine) / 4.2), 0.2, 0.88);

  const candidates = [
    { category: "winner", label: `ML ${h.name}`, shortLabel: `ML ${h.shortName}`, prob: pHome, score: pHome, reason: isEl ? `Προβάδισμα ${margin >= 0 ? "+" : ""}${r1(margin)} pts` : `Edge ${margin >= 0 ? "+" : ""}${r1(margin)} pts` },
    { category: "winner", label: `ML ${a.name}`, shortLabel: `ML ${a.shortName}`, prob: pAway, score: pAway, reason: isEl ? `Εκτός efficiency edge (${r1(-margin)} pts)` : `Road efficiency edge (${r1(-margin)} pts)` },
    { category: "totals", label: `Over ${marketLine} pts`, shortLabel: `O ${marketLine}`, prob: pOver, score: pOver + (refDelta >= 2.2 ? 0.07 : 0), reason: refIsReal ? `Ref ${r.name}: ${refDelta >= 0 ? "+" : ""}${r1(refDelta)} pts` : (isEl ? `Μ.Ο. προβολή: ${r1(total)} pts` : `Projected total: ${r1(total)} pts`) },
    { category: "totals", label: `Under ${marketLine} pts`, shortLabel: `U ${marketLine}`, prob: 1 - pOver, score: 1 - pOver + (refDelta <= -1.8 ? 0.06 : 0), reason: isEl ? `Χαμηλός ρυθμός (${r1(total)} proj)` : `Slower pace (${r1(total)} proj)` },
    { category: "handicap", label: spreadLine, shortLabel: spreadLine, prob: 0.56, score: 0.5, reason: isEl ? `Εκτιμώμενη διαφορά ${r1(Math.abs(margin))} pts` : `Projected margin ${r1(Math.abs(margin))} pts` },
    { category: "cards", label: `Over ${foulsLine} Fouls`, shortLabel: `O ${foulsLine} Φάουλ`, prob: pOverFouls, score: pOverFouls - (refIsReal ? 0.1 : 0.2), reason: refIsReal ? (isEl ? `Μ.Ο. crew: ${r.foulsPerGame} φάουλ` : `Crew avg: ${r.foulsPerGame} fouls`) : (isEl ? `Μ.Ο. λίγκας: ${r.leagueAvgFouls} φάουλ` : `League avg: ${r.leagueAvgFouls} fouls`) }
  ];

  const best = [...candidates].sort((x, y) => y.score - x.score)[0];
  const refAlert = refIsReal ? (r.totalPointsImpact >= 2.8 ? "totals" : r.foulsPerGame >= r.leagueAvgFouls + 2.8 ? "fouls" : null) : null;

  return {
    sport: m.sport,
    expectedHome: r1(projHome), expectedAway: r1(projAway), expectedTotal: r1(total),
    homeProb: pHome, drawProb: 0, awayProb: pAway,
    fairOdds: { home: fairOdd(pHome), draw: null, away: fairOdd(pAway) },
    bestPick: { category: best.category, label: best.label, shortLabel: best.shortLabel, prob: best.prob, confidence: calibratedConf(best.prob), fairOdd: fairOdd(best.prob), reason: best.reason },
    candidates, refAlert,
    expFouls: r1(r.foulsPerGame),
    margin: r1(margin), marketLine, spreadLine,
    overTotalProb: pOver, underTotalProb: 1 - pOver, expFts: r1(r.ftPerGame), quarters
  };
}
