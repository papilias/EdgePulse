import { useState } from "react";
import { t } from "../i18n";
import type { Lang, ProviderDiagnosticDto, ProviderSettings } from "../types";

interface Props {
  settings: ProviderSettings;
  diagnostics: ProviderDiagnosticDto[];
  lang: Lang;
  onSaveAndSync: (next: ProviderSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ settings, diagnostics, lang, onSaveAndSync, onClose }: Props) {
  const [draft, setDraft] = useState<ProviderSettings>(settings);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>{t(lang, "settingsTitle")}</h2>
            <p className="modal-subtitle">{t(lang, "settingsSub")}</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          <div className="settings-grid">
            <div className="form-field">
              <label>API-Football Key (optional)</label>
              <input
                type="password"
                autoComplete="off"
                placeholder="Sent via x-apisports-key header"
                value={draft.apiFootballKey}
                onChange={(e) => setDraft({ ...draft, apiFootballKey: e.target.value })}
              />
            </div>
            <div className="form-field">
              <label>Football-Data.org Key (optional)</label>
              <input
                type="password"
                autoComplete="off"
                placeholder="Sent via X-Auth-Token header"
                value={draft.footballDataKey}
                onChange={(e) => setDraft({ ...draft, footballDataKey: e.target.value })}
              />
            </div>
            <div className="form-field">
              <label>EuroLeague Season</label>
              <input
                type="text"
                value={draft.euroSeason}
                onChange={(e) => setDraft({ ...draft, euroSeason: e.target.value })}
              />
            </div>
          </div>

          <div className="form-check">
            <input
              type="checkbox"
              id="fbCheck"
              checked={draft.useFallback}
              onChange={(e) => setDraft({ ...draft, useFallback: e.target.checked })}
            />
            <label htmlFor="fbCheck">Use fallback model dataset when an upstream API is unreachable</label>
          </div>

          <div className="diagnostics-box">
            <div className="diag-title">Last Sync Diagnostics</div>
            {diagnostics.length === 0 ? (
              <div className="diag-empty">Click &quot;{t(lang, "saveAndSync")}&quot; to probe live sources.</div>
            ) : (
              diagnostics.map((d) => (
                <div key={d.name} className="diag-row">
                  <span>{d.name}</span>
                  <span style={{ color: d.status === "ok" ? "var(--football)" : d.status === "warn" ? "var(--amber)" : "var(--danger)" }}>
                    {d.detail} ({d.ms}ms)
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
        <div className="modal-footer">
          <button className="ghost-btn" onClick={onClose}>Cancel</button>
          <button className="primary-btn" onClick={() => onSaveAndSync(draft)}>{t(lang, "saveAndSync")}</button>
        </div>
      </div>
    </div>
  );
}
