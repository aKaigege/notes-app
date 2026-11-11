import { useCallback, useEffect, useRef, useState } from "react";
import type { JSONContent } from "@tiptap/react";
import type { Note, SaveState } from "../types/notes";
import { NoteService } from "../services/noteService";

export function useAutoSave(
  note: Note | null,
  service: NoteService,
  onSaved: (n: Note) => void,
  onError: (s: string) => void,
) {
  const [state, setState] = useState<SaveState>("saved");
  const timer = useRef<number | null>(null);
  const pending = useRef<{ json: JSONContent; text: string } | null>(null);
  const active = useRef(note);
  useEffect(() => {
    active.current = note;
    pending.current = null;
    setState("saved");
  }, [note?.id]);
  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const work = pending.current;
    const current = active.current;
    if (!work || !current) return;
    pending.current = null;
    setState("saving");
    try {
      const saved = await service.save(current, work.json, work.text);
      active.current = saved;
      onSaved(saved);
      setState("saved");
    } catch (e) {
      pending.current = work;
      setState("error");
      onError(String(e));
    }
  }, [service, onSaved, onError]);
  const schedule = useCallback(
    (json: JSONContent, text: string) => {
      pending.current = { json, text };
      setState("dirty");
      if (timer.current) clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 450);
    },
    [flush],
  );
  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );
  return { state, schedule, flush };
}
