using MatchPulse.Api.Models;

namespace MatchPulse.Api.Services;

public sealed class PredictionEngine
{
    private static double Clamp(double v, double min, double max) => Math.Max(min, Math.Min(max, v));
    private static double R1(double v) => Math.Round(v, 1);
    private static double R2(double v) => Math.Round(v, 2);

    private static double Factorial(int n)
    {
        double r = 1;
        for (var i = 2; i <= n; i++) r *= i;
        return r;
    }

    private static double Poisson(int k, double lambda) =>
        Math.Pow(lambda, k) * Math.Exp(-lambda) / Factorial(k);

    private static double NormCdf(double z)
    {
        var t = 1.0 / (1.0 + 0.2316419 * Math.Abs(z));
        var d = 0.39894228 * Math.Exp((-z * z) / 2.0);
        var p = d * t * (0.31938153 + t * (-0.35656378 + t * (1.78147794 + t * (-1.82125598 + t * 1.33027443))));
        return z > 0 ? 1.0 - p : p;
    }

    private static double FairOdd(double prob) =>
        prob <= 0.01 ? 25.0 : R2(Clamp(1.0 / prob, 1.05, 25.0));

    public PredictionDto Compute(MatchDto match, int formWeight = 65, double homeAdv = 1.12, int refWeight = 100, string lang = "el")
    {
        var fw = Math.Clamp(formWeight, 0, 100) / 100.0;
        var ha = Clamp(homeAdv, 1.0, 1.25);
        var rw = Math.Clamp(refWeight, 0, 150) / 100.0;
        var isEl = string.Equals(lang, "el", StringComparison.OrdinalIgnoreCase);

        return match.Sport == "football"
            ? ComputeFootball(match, fw, ha, rw, isEl)
            : ComputeBasketball(match, fw, ha, rw, isEl);
    }

    private static PredictionDto ComputeFootball(MatchDto m, double formW, double homeMult, double refW, bool isEl)
    {
        var h = m.Home;
        var a = m.Away;
        var r = m.Referee;

        var strDiff = (h.Strength - a.Strength) / 22.0;
        var baseHomeXg = Clamp(1.42 + strDiff * 0.55, 0.55, 3.1);
        var baseAwayXg = Clamp(1.18 - strDiff * 0.45, 0.45, 2.7);

        var refIsReal = !r.IsEstimated && !r.StatsEstimated;
        var hXgFor = h.XgForAvg > 0 ? h.XgForAvg : h.GoalsForAvg;
        var aXgFor = a.XgForAvg > 0 ? a.XgForAvg : a.GoalsForAvg;
        var hXgAg = h.XgAgainstAvg > 0 ? h.XgAgainstAvg : h.GoalsAgainstAvg;
        var aXgAg = a.XgAgainstAvg > 0 ? a.XgAgainstAvg : a.GoalsAgainstAvg;

        var rawHomeXg = (hXgFor * 0.58 + h.GoalsForAvg * 0.42) * 0.55 + (aXgAg * 0.58 + a.GoalsAgainstAvg * 0.42) * 0.45;
        var rawAwayXg = (aXgFor * 0.58 + a.GoalsForAvg * 0.42) * 0.55 + (hXgAg * 0.58 + h.GoalsAgainstAvg * 0.42) * 0.45;

        var lamH = (baseHomeXg * (1 - formW) + rawHomeXg * formW) * homeMult;
        var lamA = (baseAwayXg * (1 - formW) + rawAwayXg * formW) * Clamp(2 - homeMult + 0.02, 0.78, 1.02);

        var penDelta = refIsReal ? Math.Max(0, (r.PenaltiesPerGame - 0.28) * 0.42) * refW : 0;
        lamH = Clamp(lamH + penDelta * 0.55, 0.35, 3.8);
        lamA = Clamp(lamA + penDelta * 0.45, 0.25, 3.4);

        const int maxG = 6;
        var matrix = new double[maxG + 1][];
        var scores = new List<ScoreProbDto>((maxG + 1) * (maxG + 1));
        double totalP = 0;

        for (var i = 0; i <= maxG; i++)
        {
            matrix[i] = new double[maxG + 1];
            for (var j = 0; j <= maxG; j++)
            {
                var p = Poisson(i, lamH) * Poisson(j, lamA);
                if (i == 0 && j == 0) p *= 1.04;
                else if (i == 1 && j == 1) p *= 1.05;
                else if ((i == 1 && j == 0) || (i == 0 && j == 1)) p *= 0.97;
                matrix[i][j] = p;
                totalP += p;
            }
        }

        if (totalP <= 0) totalP = 1;
        double pHome = 0, pDraw = 0, pAway = 0, pO15 = 0, pO25 = 0, pO35 = 0, p23 = 0, pBtts = 0;

        for (var i = 0; i <= maxG; i++)
        {
            for (var j = 0; j <= maxG; j++)
            {
                var p = matrix[i][j] / totalP;
                matrix[i][j] = p;
                scores.Add(new ScoreProbDto($"{i}-{j}", i, j, p));
                if (i > j) pHome += p;
                else if (i == j) pDraw += p;
                else pAway += p;
                if (i + j >= 2) pO15 += p;
                if (i + j >= 3) pO25 += p;
                if (i + j >= 4) pO35 += p;
                if (i + j is 2 or 3) p23 += p;
                if (i > 0 && j > 0) pBtts += p;
            }
        }

        var topScores = scores.OrderByDescending(s => s.P).Take(5).ToList();

        var hasRealCorners = h.CornersForAvg > 0 && a.CornersForAvg > 0;
        var hasRealYellows = h.YellowAvg > 0 && a.YellowAvg > 0;

        var hYellow = h.YellowAvg > 0 ? h.YellowAvg : r.LeagueAvgYellow / 2.0;
        var aYellow = a.YellowAvg > 0 ? a.YellowAvg : r.LeagueAvgYellow / 2.0;
        var hFouls = h.FoulsAvg > 0 ? h.FoulsAvg : Math.Max(11.0, r.FoulsPerGame / 2.0);
        var aFouls = a.FoulsAvg > 0 ? a.FoulsAvg : Math.Max(11.0, r.FoulsPerGame / 2.0);
        var hCorners = h.CornersForAvg > 0 ? h.CornersForAvg : 4.9;
        var aCorners = a.CornersForAvg > 0 ? a.CornersForAvg : 4.6;
        var hRed = h.RedAvg > 0 ? h.RedAvg : 0.08;
        var aRed = a.RedAvg > 0 ? a.RedAvg : 0.08;

        var refCardFactor = refIsReal
            ? 1 + ((r.YellowPerGame - r.LeagueAvgYellow) / Math.Max(2.5, r.LeagueAvgYellow)) * 0.65 * refW
            : 1.0;
        var expYellows = R1(Clamp((hYellow + aYellow) * 0.45 * refCardFactor + r.YellowPerGame * 0.55, 2.5, 8.8));
        double pUnder5Cards = 0;
        for (var k = 0; k <= 4; k++) pUnder5Cards += Poisson(k, expYellows);
        var over45CardsProb = Clamp(1 - pUnder5Cards, 0.08, 0.94);

        var expFouls = R1(Clamp((hFouls + aFouls) * 0.45 + r.FoulsPerGame * 0.55, 18, 35));
        double pUnder24Fouls = 0;
        for (var k = 0; k <= 23; k++) pUnder24Fouls += Poisson(k, expFouls);
        var over235FoulsProb = Clamp(1 - pUnder24Fouls, 0.12, 0.90);

        var expCorners = R1(Clamp((hCorners + aCorners) * 0.92, 6.5, 11.8));
        double pUnder10Corners = 0;
        for (var k = 0; k <= 9; k++) pUnder10Corners += Poisson(k, expCorners);
        var over95CornersProb = Clamp(1 - pUnder10Corners, 0.1, 0.85);
        double pUnder9Corners = 0;
        for (var k = 0; k <= 8; k++) pUnder9Corners += Poisson(k, expCorners);
        var over85CornersProb = Clamp(1 - pUnder9Corners, 0.15, 0.86);

        var penProb = R1(Clamp(r.PenaltiesPerGame * 100 * (refIsReal ? 0.75 + 0.25 * refW : 1.0), 8, 58));
        var redProb = Clamp((r.RedPerGame + hRed + aRed) * 0.55 * (refIsReal ? refW : 1.0), 0.08, 0.48);

        var expDiff = lamH - lamA;
        var ahLine = expDiff >= 0.9 ? $"{h.ShortName} -1.5"
            : expDiff >= 0.35 ? $"{h.ShortName} -0.5"
            : expDiff <= -0.9 ? $"{a.ShortName} -1.5"
            : expDiff <= -0.35 ? $"{a.ShortName} -0.5"
            : $"{h.ShortName} +0.0 (DNB)";

        var candidates = new List<PickCandidateDto>
        {
            new("winner", $"1 ({h.Name})", $"1 • {h.ShortName}", pHome, pHome, isEl ? $"Υπεροχή έδρας & xG ({R2(lamH)} vs {R2(lamA)})" : $"Home edge & xG ({R2(lamH)} vs {R2(lamA)})"),
            new("winner", $"2 ({a.Name})", $"2 • {a.ShortName}", pAway, pAway, isEl ? $"Ισχυρό εκτός xG ({R2(lamA)} vs {R2(lamH)})" : $"Strong away xG ({R2(lamA)} vs {R2(lamH)})"),
            new("winner", isEl ? "1X (Διπλή Ευκαιρία)" : "1X (Double Chance)", "1X", pHome + pDraw, pHome + pDraw - 0.24, isEl ? "Χαμηλό ρίσκο βάσει φόρμας γηπεδούχου" : "Low risk based on home form"),
            new("winner", isEl ? "X2 (Διπλή Ευκαιρία)" : "X2 (Double Chance)", "X2", pAway + pDraw, pAway + pDraw - 0.24, isEl ? "Χαμηλό ρίσκο βάσει φόρμας φιλοξενούμενου" : "Low risk based on away form"),
            new("totals", "Over 1.5 Goals", "Over 1.5", pO15, pO15 - 0.22, isEl ? $"Υψηλή συχνότητα ≥2 γκολ (xG {R2(lamH + lamA)})" : $"High ≥2 goal frequency (xG {R2(lamH + lamA)})"),
            new("totals", "Over 2.5 Goals", "Over 2.5", pO25, pO25, isEl ? $"Συνολικό xG {R2(lamH + lamA)}" : $"Combined xG {R2(lamH + lamA)}"),
            new("totals", "Under 2.5 Goals", "Under 2.5", 1 - pO25, 1 - pO25, isEl ? $"Σφιχτές άμυνες (xG {R2(lamH + lamA)})" : $"Tight defenses (xG {R2(lamH + lamA)})"),
            new("totals", "Under 3.5 Goals", "U 3.5", 1 - pO35, (1 - pO35) - 0.22, isEl ? $"Ελεγχόμενο τέμπο (xG {R2(lamH + lamA)})" : $"Controlled tempo (xG {R2(lamH + lamA)})"),
            new("totals", isEl ? "Σύνολο Γκολ 2-3" : "Total Goals 2-3", "2-3 Γκολ", p23, p23 + 0.04, isEl ? $"Συνηθέστερο εύρος γκολ ({Math.Round(p23 * 100)}%)" : $"Most frequent goal band ({Math.Round(p23 * 100)}%)"),
            new("btts", isEl ? "BTTS: Ναι (GG)" : "BTTS: Yes", "GG", pBtts, pBtts - 0.03, isEl ? "Και οι δύο ομάδες σκοράρουν συχνά" : "Both teams create & concede"),
            new("corners", "Over 8.5 Corners", "O 8.5 Κόρνερ", over85CornersProb, over85CornersProb - (hasRealCorners ? 0.14 : 0.26), isEl ? $"Εκτιμώμενα κόρνερ: {expCorners}" : $"Expected corners: {expCorners}"),
            new("cards", "Over 4.5 Cards", "O 4.5 Κάρτες", over45CardsProb, over45CardsProb + (refIsReal && r.YellowPerGame >= 5.2 ? 0.04 : (refIsReal || hasRealYellows ? -0.06 : -0.16)), isEl ? $"Μ.Ο. καρτών: {expYellows} YC/ματς" : $"Expected cards: {expYellows} YC/game"),
            new("cards", "Over 23.5 Fouls", "O 23.5 Φάουλ", over235FoulsProb, over235FoulsProb - (refIsReal ? 0.14 : 0.24), isEl ? $"Εκτιμώμενα φάουλ: {expFouls}" : $"Expected fouls: {expFouls}"),
            new("handicap", ahLine, ahLine, Clamp(Math.Max(pHome, pAway) - (ahLine.Contains("-1.5", StringComparison.Ordinal) ? 0.18 : 0.02), 0.3, 0.85), Clamp(Math.Max(pHome, pAway) - 0.06, 0.25, 0.82), isEl ? $"Διαφορά xG {(expDiff >= 0 ? "+" : "")}{R2(expDiff)}" : $"xG margin {(expDiff >= 0 ? "+" : "")}{R2(expDiff)}")
        };

        if (refIsReal && penProb >= 35)
            candidates.Add(new("cards", isEl ? "Καταλογισμός Πέναλτι (Ναι)" : "Penalty Awarded (Yes)", "Πέναλτι", penProb / 100.0, penProb / 100.0 - 0.08, isEl ? $"Υψηλό ποσοστό πέναλτι: {penProb}%" : $"High penalty rate: {penProb}%"));
        if (refIsReal && redProb >= 0.25)
            candidates.Add(new("cards", isEl ? "Κόκκινη Κάρτα (Ναι)" : "Red Card (Yes)", "Κόκκινη", redProb, redProb - 0.10, isEl ? $"Υψηλή πιθανότητα αποβολής: {Math.Round(redProb * 100)}%" : $"Elevated red card risk: {Math.Round(redProb * 100)}%"));

        var best = candidates.OrderByDescending(c => c.Score).First();
        var refAlert = refIsReal ? (r.YellowPerGame >= 5.4 ? "cards" : r.PenaltiesPerGame >= 0.40 ? "pen" : null) : null;

        return new PredictionDto(
            Sport: "football",
            ExpectedHome: R2(lamH), ExpectedAway: R2(lamA), ExpectedTotal: R2(lamH + lamA),
            HomeProb: pHome, DrawProb: pDraw, AwayProb: pAway,
            FairOdds: new FairOddsDto(FairOdd(pHome), FairOdd(pDraw), FairOdd(pAway)),
            BestPick: new BestPickDto(best.Category, best.Label, best.ShortLabel, best.Prob, (int)Math.Round(Clamp(best.Prob * 100, 42, 92)), FairOdd(best.Prob), best.Reason),
            Candidates: candidates,
            RefAlert: refAlert,
            Over15: pO15, Over25: pO25, Over35: pO35, BttsYes: pBtts, BttsNo: 1 - pBtts,
            ExpCorners: expCorners, Over95CornersProb: over95CornersProb,
            ExpYellows: expYellows, Over45CardsProb: over45CardsProb,
            ExpFouls: expFouls, PenProb: penProb, AhLine: ahLine,
            TopScores: topScores, Matrix: matrix
        );
    }

    private static PredictionDto ComputeBasketball(MatchDto m, double formW, double homeMult, double refW, bool isEl)
    {
        var isNba = m.Sport == "nba";
        var h = m.Home;
        var a = m.Away;
        var r = m.Referee;

        var leaguePace = isNba ? 99.5 : 70.5;
        var estPace = ((h.Pace + a.Pace) / 2.0) * 0.8 + leaguePace * 0.2;

        var effHome = ((h.Ortg + a.Drtg) / 2.0 / 100.0) * estPace;
        var effAway = ((a.Ortg + h.Drtg) / 2.0 / 100.0) * estPace;
        var formHome = (h.Ppg + a.OppPpg) / 2.0;
        var formAway = (a.Ppg + h.OppPpg) / 2.0;

        var homeCourtPts = (homeMult - 1.0) * (isNba ? 24 : 26);
        var projHome = effHome * (1 - formW * 0.55) + formHome * (formW * 0.55) + homeCourtPts * 0.65;
        var projAway = effAway * (1 - formW * 0.55) + formAway * (formW * 0.55) - homeCourtPts * 0.35;

        if (h.IsB2B) projHome -= isNba ? 2.1 : 1.5;
        if (a.IsB2B) projAway -= isNba ? 2.1 : 1.5;

        var refIsReal = !r.IsEstimated && !r.StatsEstimated;
        var refDelta = refIsReal ? r.TotalPointsImpact * refW : 0;
        projHome += refDelta * 0.52;
        projAway += refDelta * 0.48;

        var margin = projHome - projAway;
        var total = projHome + projAway;
        var pHome = Clamp(NormCdf(margin / (isNba ? 11.8 : 9.4)), 0.08, 0.92);
        var pAway = 1 - pHome;

        var marketLine = Math.Round((total - refDelta * 0.55) * 2) / 2.0;
        var pOver = Clamp(NormCdf((total - marketLine) / (isNba ? 14.5 : 11.2)), 0.16, 0.84);
        var spreadLine = $"{(margin >= 0 ? h.ShortName : a.ShortName)} -{Math.Abs(R1(Math.Round(margin * 2) / 2.0))}";

        double[] shares = [0.255, 0.248, 0.242, 0.255];
        var quarters = shares.Select((s, i) => new QuarterProjDto($"Q{i + 1}", (int)Math.Round(projHome * s), (int)Math.Round(projAway * s))).ToList();

        var foulsLine = Math.Round(r.LeagueAvgFouls - 0.5) + 0.5;
        var pOverFouls = Clamp(NormCdf((r.FoulsPerGame - foulsLine) / 4.2), 0.2, 0.88);

        var candidates = new List<PickCandidateDto>
        {
            new("winner", $"ML {h.Name}", $"ML {h.ShortName}", pHome, pHome, isEl ? $"Προβάδισμα {(margin >= 0 ? "+" : "")}{R1(margin)} pts" : $"Edge {(margin >= 0 ? "+" : "")}{R1(margin)} pts"),
            new("winner", $"ML {a.Name}", $"ML {a.ShortName}", pAway, pAway, isEl ? $"Εκτός efficiency edge ({R1(-margin)} pts)" : $"Road efficiency edge ({R1(-margin)} pts)"),
            new("totals", $"Over {marketLine} pts", $"O {marketLine}", pOver, pOver + (refDelta >= 2.2 ? 0.07 : 0), refIsReal ? $"Ref {r.Name}: {(refDelta >= 0 ? "+" : "")}{R1(refDelta)} pts" : (isEl ? $"Μ.Ο. προβολή: {R1(total)} pts" : $"Projected total: {R1(total)} pts")),
            new("totals", $"Under {marketLine} pts", $"U {marketLine}", 1 - pOver, 1 - pOver + (refDelta <= -1.8 ? 0.06 : 0), isEl ? $"Χαμηλός ρυθμός ({R1(total)} proj)" : $"Slower pace ({R1(total)} proj)"),
            new("handicap", spreadLine, spreadLine, 0.56, 0.50, isEl ? $"Εκτιμώμενη διαφορά {R1(Math.Abs(margin))} pts" : $"Projected margin {R1(Math.Abs(margin))} pts"),
            new("cards", $"Over {foulsLine} Fouls", $"O {foulsLine} Φάουλ", pOverFouls, pOverFouls - (refIsReal ? 0.10 : 0.20), refIsReal ? (isEl ? $"Μ.Ο. crew: {r.FoulsPerGame} φάουλ" : $"Crew avg: {r.FoulsPerGame} fouls") : (isEl ? $"Μ.Ο. λίγκας: {r.LeagueAvgFouls} φάουλ" : $"League avg: {r.LeagueAvgFouls} fouls"))
        };

        var best = candidates.OrderByDescending(c => c.Score).First();
        var refAlert = refIsReal ? (r.TotalPointsImpact >= 2.8 ? "totals" : r.FoulsPerGame >= r.LeagueAvgFouls + 2.8 ? "fouls" : null) : null;

        return new PredictionDto(
            Sport: m.Sport,
            ExpectedHome: R1(projHome), ExpectedAway: R1(projAway), ExpectedTotal: R1(total),
            HomeProb: pHome, DrawProb: 0, AwayProb: pAway,
            FairOdds: new FairOddsDto(FairOdd(pHome), null, FairOdd(pAway)),
            BestPick: new BestPickDto(best.Category, best.Label, best.ShortLabel, best.Prob, (int)Math.Round(Clamp(best.Prob * 100, 44, 91)), FairOdd(best.Prob), best.Reason),
            Candidates: candidates,
            RefAlert: refAlert,
            ExpFouls: R1(r.FoulsPerGame),
            Margin: R1(margin), MarketLine: marketLine, SpreadLine: spreadLine,
            OverTotalProb: pOver, UnderTotalProb: 1 - pOver, ExpFts: R1(r.FtPerGame), Quarters: quarters
        );
    }
}
