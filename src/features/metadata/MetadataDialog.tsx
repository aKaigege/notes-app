import { GenerateMetadata } from "../ai/GenerateMetadata";
import type { AISource } from "../../types/ai";
import { useEffect, useRef, useState } from "react";
import type { NoteMetadata } from "../../types/metadata";
import { NoteMetadataService } from "../../services/noteMetadataService";
import { tauriNoteRepository } from "../../repositories/noteRepository";
import { useI18n } from "../../i18n";
import "./metadata.css";

const defaultService = new NoteMetadataService(tauriNoteRepository);
export function MetadataDialog({ noteId, title, readOnly = false, onClose, service = defaultService, getSource }: {
  noteId: string; title: string; readOnly?: boolean; onClose: () => void; service?: NoteMetadataService; getSource?: () => AISource;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const [stored, setStored] = useState<NoteMetadata | null>(null);
  const [keywords, setKeywords] = useState("");
  const [questions, setQuestions] = useState("");
  const [tags, setTags] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => { element?.close(); previousFocus?.focus(); };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    service.get(noteId).then((data) => {
      if (!active) return;
      setStored(data);
      setKeywords(data.fields.keywords.join("\n"));
      setQuestions(data.fields.triggerQuestions.join("\n"));
      setTags(data.fields.tags.join("\n"));
      setEnabled(data.fields.searchEnabled);
    }).catch((reason) => { if (active) setError(String(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [noteId, service, reload]);
  const submit = async () => {
    if (!stored || saving || generating || readOnly) return;
    setSaving(true);
    setError("");
    try {
      await service.save(stored, {
        keywords: keywords.split(/[,，、\n]/), triggerQuestions: questions.split(/\r?\n/),
        tags: tags.split(/[,，、\n]/), searchEnabled: enabled,
      });
      onClose();
    } catch (reason) { setError(String(reason)); }
    finally { setSaving(false); }
  };
  return <dialog ref={dialog} className="metadata-dialog" aria-labelledby="metadata-title"
    onCancel={(event) => { event.preventDefault(); if (!saving && !generating) onClose(); }}>
    <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <h2 id="metadata-title">{t("metadata")}</h2>
      <p className="metadata-note-title" title={title}>{title}</p>
      <p className="metadata-hint">{t("metadataHint")}</p>
      {loading ? <p role="status">{t("loading")}</p> : stored && <fieldset disabled={saving || generating || readOnly}>
        <label>{t("metadataKeywords")}<textarea value={keywords} onChange={(event) => setKeywords(event.target.value)} rows={2} maxLength={12000} placeholder={t("metadataKeywordsExample")} /></label>
        <small>{t("metadataListHint")}</small>
        <label>{t("metadataQuestions")}<textarea value={questions} onChange={(event) => setQuestions(event.target.value)} rows={4} maxLength={26000} placeholder={t("metadataQuestionsExample")} /></label>
        <small>{t("metadataQuestionHint")}</small>
        <label>{t("metadataTags")}<textarea value={tags} onChange={(event) => setTags(event.target.value)} rows={2} maxLength={3000} placeholder={t("metadataTagsExample")} /></label>
        <label className="metadata-checkbox"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />{t("metadataEnabled")}</label>
      </fieldset>}
      {!readOnly && stored && !loading && getSource && <GenerateMetadata noteId={noteId} getSource={getSource} onBusy={setGenerating} onGenerated={(fields) => {
        setKeywords(fields.keywords.join("\n")); setQuestions(fields.triggerQuestions.join("\n"));
        setTags(fields.tags.join("\n"));
      }} />}
      {readOnly && <p>{t("metadataReadOnly")}</p>}
      {error && <div role="alert" className="metadata-error"><p>{error}</p><button type="button" disabled={loading || saving || generating} onClick={() => setReload((value) => value + 1)}>{t("metadataReload")}</button><small>{t("metadataReloadHint")}</small></div>}
      <footer><button type="button" disabled={saving || generating} onClick={onClose}>{t("cancel")}</button>
        {!readOnly && <button type="submit" className="primary" disabled={loading || saving || generating || !stored}>{saving ? t("working") : t("save")}</button>}
      </footer>
    </form>
  </dialog>;
}
