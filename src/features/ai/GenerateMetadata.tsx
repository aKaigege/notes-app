import { useEffect, useState } from "react";
import { Sparkles, LoaderCircle } from "lucide-react";
import type { AISettings, AISource } from "../../types/ai";
import type { GeneratedMetadata } from "../../types/metadata";
import { aiService, canGenerate, providerName, savedKey, hasCloudConsent, type AIService } from "../../services/aiService";
import { useI18n } from "../../i18n";
import "./ai.css";
export function GenerateMetadata({ noteId, getSource, onGenerated, onBusy, service = aiService }: {
  noteId: string; getSource: () => AISource; onGenerated: (fields: GeneratedMetadata) => void; onBusy: (busy: boolean) => void; service?: AIService;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<AISettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [applied, setApplied] = useState(false);
  useEffect(() => {
    const refresh = () => { setRetry((value) => value + 1); };
    addEventListener("ai:settings-changed", refresh);
    return () => removeEventListener("ai:settings-changed", refresh);
  }, []);
  useEffect(() => {
    if (!open) return;
    let active = true; setLoading(true); setSettings(null); setError("");
    service.getSettings().then((value) => { if (active) setSettings(value); })
      .catch((reason) => { if (active) setError(String(reason)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, retry, service]);
  const generate = async () => {
    if (!settings || busy) return;
    setBusy(true); onBusy(true); setError(""); setApplied(false);
    try { onGenerated(await service.generate(noteId, getSource(), settings)); setApplied(true); }
    catch (reason) { setError(String(reason)); }
    finally { setBusy(false); onBusy(false); }
  };
  const cloud = settings && settings.config.provider !== "apple";
  return <section className="ai-generate-panel">
    <button type="button" className="ai-generate-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)} disabled={busy}><Sparkles />{t("aiAutoMetadata")}</button>
    {open && <div>
      {loading && <p role="status">{t("loading")}</p>}
      {settings && <>
        <p>{t("aiProvider")}: <strong>{providerName(settings.config.provider)}</strong></p>
        {settings.config.provider === "apple" && !settings.apple.available && <p>{t("aiAppleUnavailable")} {settings.apple.reason}</p>}
        {cloud && !hasCloudConsent(settings.config) && <p>{t("aiConsentNeeded")}</p>}
        <p className="metadata-hint">{t("aiDraftHint")}</p>
        <div className="ai-generate-actions"><button type="button" className="ai-generate-button" aria-busy={busy} disabled={busy || !canGenerate(settings)} onClick={() => void generate()}>{busy && <LoaderCircle className="ai-generation-spinner" aria-hidden="true" />}{busy ? t("aiGenerating") : t("aiGenerate")}</button>
          <button type="button" disabled={busy} onClick={() => dispatchEvent(new Event("ai:open-settings"))}>{t("aiSettings")}</button></div>
        {cloud && !savedKey(settings, settings.config.provider) && <p>{t("aiKeyNeeded")}</p>}
      </>}
      {busy && <p className="ai-generation-status" role="status">{t("aiGenerating")}</p>}
      {applied && <p role="status">{t("aiDraftReady")}</p>}
      {error && <div role="alert" className="metadata-error"><p>{error}</p>{!settings && <button type="button" onClick={() => setRetry((value) => value + 1)}>{t("aiRetry")}</button>}</div>}
    </div>}
  </section>;
}
