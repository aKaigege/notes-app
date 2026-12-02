import { InterviewReplay } from "../interview/InterviewReplay";
import { type useLiveInterview } from "../interview/LiveInterviewSettings";
import { SemanticIndexPanel } from "../search/SemanticIndexPanel";
import { AIModelSelect } from "./AIModelSelect";
import { useEffect, useRef, useState } from "react";
import { aiRepository } from "../../repositories/aiRepository";
import { liveInterviewRepository } from "../../repositories/liveInterviewRepository";
import type { Folder } from "../../types/notes";
import type { AIConfig, AIProvider, AISettings, CloudAIProvider } from "../../types/ai";
import { providerName, savedKey, modelField, selectedModel, hasCloudConsent } from "../../services/aiService";
import { useI18n } from "../../i18n";
import "../metadata/metadata.css";
import "./ai.css";
export function AISettingsDialog({ onClose, liveInterview, folders = [] }: { onClose: () => void; liveInterview?: ReturnType<typeof useLiveInterview>; folders?: Folder[] }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState<AISettings | null>(null);
  const [config, setConfig] = useState<AIConfig | null>(null);
  const [key, setKey] = useState("");
  const [projectId, setProjectId] = useState("");
  const [savedProjectId, setSavedProjectId] = useState<string | null>(null);
  const [projectDirty, setProjectDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current; element?.showModal();
    return () => { element?.close(); previous?.focus(); };
  }, []);
  useEffect(() => {
    let active = true; setLoading(true); setError("");
    Promise.all([
      aiRepository.getSettings(),
      liveInterviewRepository.getProjectId().catch(() => null),
    ]).then(([value, savedProject]) => {
      if (active) {
        setSettings(value);
        setConfig(value.config);
        setSavedProjectId(savedProject);
        setProjectId(savedProject ?? "");
        setProjectDirty(false);
      }
    }).catch((reason) => { if (active) setError(String(reason)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [retry]);
  const save = async (closeAfterSave = true) => {
    if (!config || busy) return;
    setBusy(true); setError("");
    try {
      if (projectDirty) {
        const trimmed = projectId.trim();
        if (trimmed) {
          const saved = await liveInterviewRepository.saveProjectId(trimmed);
          setSavedProjectId(saved);
          setProjectId(saved);
        } else if (savedProjectId) {
          await liveInterviewRepository.removeProjectId();
          setSavedProjectId(null);
          setProjectId("");
        }
        setProjectDirty(false);
      }
      const updated = await aiRepository.saveSettings(config, config.provider === "apple" ? undefined : key.trim() || undefined);
      setSettings(updated); setConfig(updated.config);
      setKey(""); dispatchEvent(new Event("ai:settings-changed")); if (closeAfterSave) onClose();
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const removeKey = async () => {
    if (!config || config.provider === "apple") return;
    setBusy(true); setError("");
    try {
      await aiRepository.removeKey(config.provider); setKey("");
      setSettings(await aiRepository.getSettings()); dispatchEvent(new Event("ai:settings-changed"));
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const removeProjectId = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await liveInterviewRepository.removeProjectId();
      setSavedProjectId(null);
      setProjectId("");
      setProjectDirty(false);
      dispatchEvent(new Event("ai:settings-changed"));
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const keySaved = config && settings ? savedKey(settings, config.provider) : false;
  return <dialog ref={dialog} className="metadata-dialog ai-settings-dialog" aria-labelledby="ai-settings-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <h2 id="ai-settings-title">{t("aiSettings")}</h2>
      <p className="metadata-hint">{t("aiSettingsHint")}</p>
      {loading && <p role="status">{t("loading")}</p>}
      {!loading && config && settings && <fieldset disabled={busy}>
        <label>{t("aiProvider")}<select value={config.provider} onChange={(event) => {
          setConfig({ ...config, provider: event.target.value as AIProvider }); setKey(""); setError("");
        }}>{(["apple", "google", "openai", "claude", "deepseek", "kimi"] as const).map((provider) => <option key={provider} value={provider}>{providerName(provider)}</option>)}</select></label>
        {config.provider === "apple" ? <p className="ai-provider-status" role="status">
          {settings.apple.available ? t("aiAppleReady") : `${t("aiAppleUnavailable")} ${settings.apple.reason}`}
        </p> : <>
          <p className="metadata-hint">{t("aiCloudSettingsHint")}</p>
          <label className="ai-consent"><input type="checkbox" checked={hasCloudConsent(config)} onChange={(event) => {
            const provider = config.provider as CloudAIProvider;
            const others = (config.cloudConsentProviders ?? []).filter((item) => item !== provider);
            setConfig({ ...config, cloudConsentProviders: event.target.checked ? [...others, provider] : others });
          }} />{t("aiConsent", { provider: providerName(config.provider) })}</label>
          <label>{t("aiKey")}<input type="password" autoComplete="off" maxLength={4096} value={key} onChange={(event) => setKey(event.target.value)} placeholder={keySaved ? t("aiKeySaved") : t("aiKeyNeeded")} /></label>
          <AIModelSelect key={config.provider} provider={config.provider} value={selectedModel(config, config.provider)}
            hasSavedKey={Boolean(keySaved)} apiKey={key} onChange={(value) => setConfig({ ...config, [modelField(config.provider as Exclude<AIProvider, "apple">)]: value })} />
          <small>{t("aiKeyHint")}</small>
          {keySaved && <button type="button" className="ai-remove-key" onClick={() => void removeKey()}>{t("aiRemoveKey")}</button>}
        </>}
        <label className="ai-consent"><input type="checkbox" checked={Boolean(config.googleEmbeddingConsent)} onChange={event => setConfig({ ...config, googleEmbeddingConsent: event.target.checked })}/>{t("semanticConsent")}</label>
        <SemanticIndexPanel allowed={Boolean(settings.config.googleEmbeddingConsent && config.googleEmbeddingConsent)} hasGoogleKey={settings.googleKeySaved} onSaveConsent={() => void save(false)} consentPending={Boolean(config.googleEmbeddingConsent && !settings.config.googleEmbeddingConsent)} />
        <section className="live-ai-panel" aria-label={t("liveCaption")}>
          <h3>{t("liveCaption")}</h3>
          <p className="metadata-hint">{t("liveVectorHint")}</p>
          <label>{t("liveSttProject")}
            <input
              maxLength={63}
              spellCheck={false}
              value={projectId}
              placeholder={savedProjectId ? t("liveSttProjectSaved") : "my-gcp-project"}
              onChange={(event) => { setProjectId(event.target.value); setProjectDirty(true); }}
            />
          </label>
          {savedProjectId && <>
            <small>{t("liveSttProjectSaved")}</small>
            <button type="button" className="ai-remove-key" onClick={() => void removeProjectId()}>{t("liveRemoveSttProject")}</button>
          </>}
          <label className="ai-consent">
            <input type="checkbox" checked={Boolean(config.liveSttConsent)} onChange={(event) => setConfig({ ...config, liveSttConsent: event.target.checked })} />
            {t("liveSttConsent")}
          </label>
          <label className="ai-consent">
            <input type="checkbox" checked={Boolean(config.liveGeminiConsent)} onChange={(event) => setConfig({ ...config, liveGeminiConsent: event.target.checked })} />
            {t("liveConsent")}
          </label>
          <fieldset className="career-sources">
            <legend>{t("careerSources")}</legend>
            <p className="metadata-hint">{t("careerSourcesHint")}</p>
            {folders.length ? <div className="career-folder-list">
              {folders.map((folder) => <label key={folder.id} className="ai-consent">
                <input type="checkbox" checked={(config.careerFolderIds ?? []).includes(folder.id)} onChange={(event) => {
                  const selected = (config.careerFolderIds ?? []).filter((id) => id !== folder.id);
                  setConfig({ ...config, careerFolderIds: event.target.checked ? [...selected, folder.id] : selected });
                }} />{folder.name}
              </label>)}
            </div> : <p className="metadata-hint">{t("careerSourcesEmpty")}</p>}
            <label className="ai-consent">
              <input type="checkbox" checked={Boolean(config.careerGeminiConsent)}
                onChange={(event) => setConfig({ ...config, careerGeminiConsent: event.target.checked })} />
              {t("careerGeminiConsent")}
            </label>
          </fieldset>
          {liveInterview && <details className="live-replay">
            <summary>{t("liveReplay")}</summary>
            <div className="live-replay-controls">
              <label>RecallFlow <code>events.jsonl</code>
                <input type="file" accept=".jsonl" disabled={liveInterview.capture !== "idle"} onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void liveInterview.loadReplay(file);
                  event.target.value = "";
                }} />
              </label>
              <div className="live-replay-actions">
                <button type="button" disabled={liveInterview.capture !== "idle" || liveInterview.next >= liveInterview.replay.length} onClick={liveInterview.replayNext}>
                  {t("liveReplayNext")} {liveInterview.replay.length > 0 && `(${liveInterview.next}/${liveInterview.replay.length})`}
                </button>
                {liveInterview.replaying && <button type="button" onClick={() => void liveInterview.stop()}>{t("liveStop")}</button>}
              </div>
              {liveInterview.replaying && liveInterview.status && <div role="status">{liveInterview.status}</div>}
              {liveInterview.error && <div role="alert" className="metadata-error">{liveInterview.error}</div>}
            </div>
          </details>}
        </section>
        <InterviewReplay hasGoogleKey={settings.googleKeySaved} embeddingAllowed={Boolean(settings.config.googleEmbeddingConsent && config.googleEmbeddingConsent)} defaultModel={config.googleModel} />
        <label>{t("aiPrompt")}<textarea className="ai-prompt-preview" rows={10} readOnly value={settings.activePrompt ?? ""} aria-describedby="ai-prompt-hint" /></label>
        <small id="ai-prompt-hint">{t("aiPromptHint")}</small>
      </fieldset>}
      {error && <div role="alert" className="metadata-error"><p>{error}</p>{!settings && <button type="button" onClick={() => setRetry((value) => value + 1)}>{t("aiRetry")}</button>}</div>}
      <footer><button type="button" disabled={busy} onClick={onClose}>{t("cancel")}</button><button className="primary" type="submit" disabled={loading || busy || !config}>{busy ? t("working") : t("save")}</button></footer>
    </form>
  </dialog>;
}
