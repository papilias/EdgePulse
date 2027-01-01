using Microsoft.EntityFrameworkCore;

namespace MatchPulse.Api.Data;

public sealed class DailySlateEntity
{
    public string CacheKey { get; set; } = string.Empty;
    public string Date { get; set; } = string.Empty;
    public string Lang { get; set; } = "el";
    public string Mode { get; set; } = "LIVE";
    public string PayloadJson { get; set; } = string.Empty;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class OddsSnapshotEntity
{
    public long Id { get; set; }
    public string MatchId { get; set; } = string.Empty;
    public string Sport { get; set; } = string.Empty;
    public string HomeTeam { get; set; } = string.Empty;
    public string AwayTeam { get; set; } = string.Empty;
    public double? HomeOdd { get; set; }
    public double? DrawOdd { get; set; }
    public double? AwayOdd { get; set; }
    public double? TotalLine { get; set; }
    public double? OverOdd { get; set; }
    public double? UnderOdd { get; set; }
    public int BookmakerCount { get; set; }
    public DateTimeOffset CapturedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class TeamStatsCacheEntity
{
    public string Key { get; set; } = string.Empty;
    public string Sport { get; set; } = string.Empty;
    public string TeamName { get; set; } = string.Empty;
    public string Season { get; set; } = string.Empty;
    public string PayloadJson { get; set; } = string.Empty;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class AiAnalysisEntity
{
    public string MatchId { get; set; } = string.Empty;
    public string Lang { get; set; } = "el";
    public string Mode { get; set; } = "rules";
    public string PayloadJson { get; set; } = string.Empty;
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class RefereeStatsEntity
{
    public string RefereeName { get; set; } = string.Empty;
    public string Sport { get; set; } = "football";
    public int GamesCount { get; set; }
    public int TotalYellows { get; set; }
    public int TotalReds { get; set; }
    public int TotalFouls { get; set; }
    public int TotalPenalties { get; set; }
    public string RecordedMatchIdsJson { get; set; } = "[]";
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class MatchPulseDbContext(DbContextOptions<MatchPulseDbContext> options) : DbContext(options)
{
    public DbSet<DailySlateEntity> DailySlates => Set<DailySlateEntity>();
    public DbSet<OddsSnapshotEntity> OddsSnapshots => Set<OddsSnapshotEntity>();
    public DbSet<TeamStatsCacheEntity> TeamStatsCache => Set<TeamStatsCacheEntity>();
    public DbSet<AiAnalysisEntity> AiAnalyses => Set<AiAnalysisEntity>();
    public DbSet<RefereeStatsEntity> RefereeStats => Set<RefereeStatsEntity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<DailySlateEntity>(e =>
        {
            e.ToTable("daily_slates");
            e.HasKey(x => x.CacheKey);
            e.Property(x => x.CacheKey).HasMaxLength(128);
            e.Property(x => x.Date).HasMaxLength(16);
            e.Property(x => x.Lang).HasMaxLength(8);
            e.Property(x => x.Mode).HasMaxLength(16);
            e.HasIndex(x => x.Date);
        });

        modelBuilder.Entity<OddsSnapshotEntity>(e =>
        {
            e.ToTable("odds_snapshots");
            e.HasKey(x => x.Id);
            e.Property(x => x.MatchId).HasMaxLength(96);
            e.Property(x => x.Sport).HasMaxLength(24);
            e.Property(x => x.HomeTeam).HasMaxLength(128);
            e.Property(x => x.AwayTeam).HasMaxLength(128);
            e.HasIndex(x => new { x.MatchId, x.CapturedAt });
        });

        modelBuilder.Entity<TeamStatsCacheEntity>(e =>
        {
            e.ToTable("team_stats_cache");
            e.HasKey(x => x.Key);
            e.Property(x => x.Key).HasMaxLength(160);
            e.Property(x => x.Sport).HasMaxLength(24);
            e.Property(x => x.TeamName).HasMaxLength(128);
            e.Property(x => x.Season).HasMaxLength(16);
        });

        modelBuilder.Entity<AiAnalysisEntity>(e =>
        {
            e.ToTable("ai_analyses");
            e.HasKey(x => new { x.MatchId, x.Lang });
            e.Property(x => x.MatchId).HasMaxLength(96);
            e.Property(x => x.Lang).HasMaxLength(8);
            e.Property(x => x.Mode).HasMaxLength(16);
        });

        modelBuilder.Entity<RefereeStatsEntity>(e =>
        {
            e.ToTable("referee_stats");
            e.HasKey(x => x.RefereeName);
            e.Property(x => x.RefereeName).HasMaxLength(128);
            e.Property(x => x.Sport).HasMaxLength(24);
        });
    }
}
