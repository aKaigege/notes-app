import { useEffect, useRef, useState } from "react";
import type { AIModelOption, CloudAIProvider } from "../../types/ai";
import { loadModels } from "../../services/aiModels";
import { useI18n } from "../../i18n";
export function AIModelSelect({ provider, value, onChange, hasSavedKey, apiKey }: {
  provider: CloudAIProvider; value: string; onChange: (value: string) => void; hasSavedKey: boolean; apiKey: string;
}) {
  const { t } = useI18n();
  const [models, setModels] = useState<AIModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const revision = useRef(0);
  const hasKey = hasSavedKey || Boolean(apiKey.trim());
  const refresh = async () => {
    const current = ++revision.current;
    setLoading(true); setFailed(false); setModels([]);
    try {
      const result = await loadModels(provider, apiKey);
      if (current === revision.current) setModels(result);
    } catch {
      if (current === revision.current) setFailed(true);
    } finally { if (current === revision.current) setLoading(false); }
  };
  useEffect(() => {
    ++revision.current; setModels([]); setFailed(false); setLoading(false);
    // Saved credentials load immediately. Newly typed keys use an explicit refresh,
    // so partial keys are never sent while the user is typing.
    if (hasSavedKey && !apiKey.trim()) void refresh();
    return () => { ++revision.current; };
  }, [provider, hasSavedKey, apiKey]);
  if (!hasKey) return null;
  const selected = models.some((model) => model.id === value) ? value : "";
  return <div className="ai-model-select">
    <label>{t("aiModel")}<select value={selected} disabled={loading || !models.length} onChange={(event) => onChange(event.target.value)}>
      <option value="" disabled>{t("aiChooseModel")}</option>
      {models.map((model) => <option value={model.id} key={model.id}>{model.label}</option>)}
    </select></label>
    <div className="ai-model-status">
      <small role="status">{loading ? t("aiModelsLoading") : failed ? t("aiModelsFallback") : models.length ? t("aiModelsOnline") : t("aiModelsLocal")}</small>
      <button type="button" disabled={loading} onClick={() => void refresh()}>{t("aiModelsRefresh")}</button>
    </div>
    <small>{t("aiModelsHint")}</small>
  </div>;
}
