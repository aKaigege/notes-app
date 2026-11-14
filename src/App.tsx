import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FileText,
  Folder as FolderIcon,
  Plus,
  Search,
  Trash2,
  Settings2,
  Pin,
  Moon,
  Sun,
  Monitor,
  ChevronDown,
  MoreHorizontal,
  Pencil,
  StickyNote,
  Check,
  Circle,
  FolderInput,
  RotateCcw,
} from "lucide-react";
import { tauriNoteRepository as repo } from "./repositories/noteRepository";
import { NoteService } from "./services/noteService";
import type { Folder, Note, NoteQuery } from "./types/notes";
import { readPrompterPreferences, readSavedStickyNoteColor, useUIStore } from "./stores/uiStore";
import { NoteEditor } from "./features/editor/NoteEditor";
import { AppearancePanel } from "./features/settings/AppearancePanel";
import {
  FolderDialog,
  type FolderDialogState,
} from "./components/FolderDialog";
import { NoteContextMenu } from "./components/NoteContextMenu";
import { DeleteNoteDialog } from "./components/DeleteNoteDialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";
import { useI18n } from "./i18n";

const service = new NoteService(repo);
const fmt = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const stickyDragIcon = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  canvas.style.position = "fixed";
  canvas.style.left = "-1000px";
  canvas.style.top = "-1000px";
  canvas.style.pointerEvents = "none";
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.shadowColor = "rgba(0,0,0,.22)";
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = "#f4d64f";
    ctx.beginPath();
    ctx.roundRect(4, 3, 40, 40, 5);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "#fff3a3";
    ctx.beginPath();
    ctx.moveTo(31, 3);
    ctx.lineTo(44, 16);
    ctx.lineTo(31, 16);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(80,62,12,.5)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(12, 24);
    ctx.lineTo(36, 24);
    ctx.moveTo(12, 31);
    ctx.lineTo(33, 31);
    ctx.stroke();
  }
  return canvas;
};

function App() {
  const { t, locale } = useI18n();
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const stickyPrepare = useRef<Promise<void> | null>(null);
  const stickyDragImage = useRef<HTMLCanvasElement | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]),
    [notes, setNotes] = useState<Note[]>([]),
    [selected, setSelected] = useState<string | null>(null),
    [folder, setFolder] = useState<string | undefined>(),
    [trash, setTrash] = useState(false),
    [search, setSearch] = useState(""),
    [sort, setSort] = useState<NoteQuery["sort"]>("updated"),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [folderDialog, setFolderDialog] = useState<FolderDialogState | null>(null),
    [folderMenu, setFolderMenu] = useState<string | null>(null),
    [folderBusy, setFolderBusy] = useState(false),
    [appearanceOpen, setAppearanceOpen] = useState(false),
    [noteMenu, setNoteMenu] = useState<{
      note: Note;
      x: number;
      y: number;
    } | null>(null),
    [deleteNote, setDeleteNote] = useState<Note | null>(null),
    [deleteBusy, setDeleteBusy] = useState(false),
    [bulkMode, setBulkMode] = useState(false),
    [bulkSelected, setBulkSelected] = useState<Set<string>>(new Set()),
    [bulkFolderId, setBulkFolderId] = useState(""),
    [bulkBusy, setBulkBusy] = useState(false),
    [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false),
    [, setStickyColorRevision] = useState(0);
  const {
    theme,
    sidebarWidth,
    listWidth,
    setSidebarWidth,
    setListWidth,
    motion,
    noteOpacity,
    protectMainCapture,
    protectStickyCapture,
    protectPrompterCapture,
  } = useUIStore();
  const current = notes.find((n) => n.id === selected) || null;
  const query = useMemo(
    () => ({ folderId: folder, search: search || undefined, trash, sort }),
    [folder, search, trash, sort],
  );
  const load = useCallback(
    async (q = query) => {
      try {
        setNotes(await repo.list(q));
        setError("");
      } catch (e) {
        setError(errorText(e));
      }
    },
    [query],
  );
  useEffect(() => {
    repo
      .bootstrap()
      .then((x) => {
        setFolders(x.folders);
        setNotes(x.notes);
        setSelected(x.notes[0]?.id ?? null);
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (!loading) {
      void load();
      setSelected(null);
      setBulkMode(false);
      setBulkSelected(new Set());
    }
  }, [query, load, loading]);
  useEffect(() => {
    let stop: (() => void) | undefined;
    void listen<{ folderId: string }>("notes:reordered", ({ payload }) => {
      if (payload.folderId === folder) {
        setSort("manual");
        void load({ ...query, sort: "manual" });
      }
    }).then((unlisten) => { stop = unlisten; });
    return () => stop?.();
  }, [folder, load, query]);
  useEffect(() => {
    let stop: (() => void) | undefined;
    void listen("sticky:color-changed", () => {
      setStickyColorRevision((value) => value + 1);
    }).then((unlisten) => { stop = unlisten; });
    return () => stop?.();
  }, []);
  useEffect(() => {
    void Promise.all([
      invoke("set_capture_protection", { target: "main", protected: protectMainCapture }),
      invoke("set_capture_protection", { target: "sticky", protected: protectStickyCapture }),
      invoke("set_capture_protection", { target: "prompter", protected: protectPrompterCapture }),
    ]).catch((reason) => setError(errorText(reason)));
  }, [protectMainCapture, protectStickyCapture, protectPrompterCapture]);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () =>
      root.classList.toggle(
        "dark",
        theme === "dark" || (theme === "system" && media.matches),
      );
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => document.documentElement.classList.toggle(
      "reduce-motion",
      motion === "reduce" || (motion === "system" && reduced.matches),
    );
    apply();
    reduced.addEventListener("change", apply);
    return () => reduced.removeEventListener("change", apply);
  }, [motion]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void createNote();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        document.querySelector<HTMLInputElement>("#note-search")?.focus();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [folder]);
  useEffect(() => {
    const close = () => setNoteMenu(null);
    addEventListener("click", close);
    addEventListener("blur", close);
    return () => {
      removeEventListener("click", close);
      removeEventListener("blur", close);
    };
  }, []);
  const createNote = async () => {
    try {
      const n = await repo.create(folder);
      setTrash(false);
      setNotes((v) => [n, ...v]);
      setSelected(n.id);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    let disposed = false;
    const stops: Array<() => void> = [];
    const retain = (stop: () => void) => disposed ? stop() : stops.push(stop);
    void listen("menu:new-note", () => { void createNote(); }).then(retain);
    void listen("menu:new-sticky", () => {
      void (async () => {
        try {
          const note = await repo.create(folder);
          setTrash(false);
          setNotes((current) => [note, ...current]);
          setSelected(note.id);
          await repo.openSticky(note.id);
        } catch (reason) {
          setError(errorText(reason));
        }
      })();
    }).then(retain);
    void listen("menu:new-folder", () => setFolderDialog({ kind: "create" })).then(retain);
    void listen("menu:find", () => {
      const input = document.querySelector<HTMLInputElement>("#note-search");
      input?.focus();
      input?.select();
    }).then(retain);
    void listen("menu:settings", () => setAppearanceOpen(true)).then(retain);
    void listen("menu:open-sticky", () => {
      if (!current || trash) return;
      void repo.openSticky(current.id).catch((reason) => setError(errorText(reason)));
    }).then(retain);
    void listen("menu:open-prompter", () => {
      if (!current || trash || current.plainText.split(/\r?\n/).length < 2) return;
      const settings = readPrompterPreferences();
      void repo.openTeleprompter(current.id, {
        fontSize: settings.fontSize,
        lineHeight: settings.lineHeight,
        windowScale: settings.windowScale,
        opacity: settings.opacity,
        alignment: settings.alignment,
        speed: settings.speed,
        voiceFollow: settings.scrollMode === "voice",
        speechLocale: settings.speechLanguage === "app" ? locale : settings.speechLanguage,
        hoverPause: settings.hoverPause,
        autoClose: settings.autoClose,
      }).catch((reason) => setError(errorText(reason)));
    }).then(retain);
    void listen("menu:pin-note", () => {
      if (!current || trash) return;
      void updateFromList(current, { isPinned: !current.isPinned });
    }).then(retain);
    void listen("menu:trash-note", () => {
      if (!current || trash) return;
      void mutate(() => repo.moveToTrash(current.id));
    }).then(retain);
    void listen<string>("menu:format", ({ payload }) => {
      dispatchEvent(new CustomEvent("editor:command", { detail: payload }));
    }).then(retain);
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [current, folder, locale, trash]);
  const submitFolder = async (name?: string) => {
    if (!folderDialog) return;
    setFolderBusy(true);
    try {
      if (folderDialog.kind === "create") {
        const created = await repo.createFolder(name!);
        setFolders((v) => [...v, created]);
        setFolder(created.id);
        setTrash(false);
      } else if (folderDialog.kind === "rename") {
        await repo.renameFolder(folderDialog.folder.id, name!);
        setFolders((v) =>
          v.map((x) =>
            x.id === folderDialog.folder.id ? { ...x, name: name! } : x,
          ),
        );
      } else {
        await repo.deleteFolder(folderDialog.folder.id);
        setFolders((v) => v.filter((x) => x.id !== folderDialog.folder.id));
        if (folder === folderDialog.folder.id) {
          setFolder(undefined);
          await load({ ...query, folderId: undefined });
        }
      }
      setFolderDialog(null);
      setFolderMenu(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setFolderBusy(false);
    }
  };
  const mutate = async (action: () => Promise<void>) => {
    try {
      await action();
      setSelected(null);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const updateFromList = async (
    n: Note,
    patch: Partial<Pick<Note, "folderId" | "isPinned">>,
  ) => {
    try {
      const updated = await repo.update(n.id, {
        title: n.title,
        contentJson: n.contentJson,
        plainText: n.plainText,
        folderId: patch.folderId === undefined ? n.folderId : patch.folderId,
        isPinned: patch.isPinned ?? n.isPinned,
        version: n.version,
      });
      setNotes((v) => v.map((x) => (x.id === updated.id ? updated : x)));
      setNoteMenu(null);
      if (folder && updated.folderId !== folder) await load();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const permanentlyDelete = async () => {
    if (!deleteNote) return;
    setDeleteBusy(true);
    try {
      await repo.deletePermanently(deleteNote.id);
      setDeleteNote(null);
      setNoteMenu(null);
      setSelected(null);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setDeleteBusy(false);
    }
  };
  const toggleBulkMode = () => {
    setBulkMode((enabled) => {
      if (!enabled) setSelected(null);
      else setBulkSelected(new Set());
      return !enabled;
    });
  };
  const toggleBulkNote = (id: string) => {
    setBulkSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const finishBulkAction = async () => {
    setBulkSelected(new Set());
    setBulkMode(false);
    setSelected(null);
    await load();
  };
  const runBulkAction = async (action: (note: Note) => Promise<unknown>) => {
    const targets = notes.filter((note) => bulkSelected.has(note.id));
    if (!targets.length) return;
    setBulkBusy(true);
    try {
      // Keep writes ordered so version checks and SQLite transactions remain predictable.
      for (const note of targets) await action(note);
      await finishBulkAction();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBulkBusy(false);
    }
  };
  const moveBulkNotes = () => void runBulkAction((note) => repo.update(note.id, {
    title: note.title,
    contentJson: note.contentJson,
    plainText: note.plainText,
    folderId: bulkFolderId || null,
    isPinned: note.isPinned,
    version: note.version,
  }));
  const permanentlyDeleteBulk = async () => {
    setBulkDeleteConfirm(false);
    await runBulkAction((note) => repo.deletePermanently(note.id));
  };
  const openFolderAsStickies = async (folderId: string) => {
    try {
      const folderNotes = await repo.list({ folderId, trash: false, sort: "updated" });
      await repo.openStickyGroup(folderId, folderNotes.map((note) => note.id));
      setFolderMenu(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const resize = (
    kind: "side" | "list",
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const start = e.clientX,
      initial = kind === "side" ? sidebarWidth : listWidth;
    const move = (x: number) => {
      const n = Math.max(
        kind === "side" ? 170 : 240,
        Math.min(kind === "side" ? 320 : 480, initial + x - start),
      );
      kind === "side" ? setSidebarWidth(n) : setListWidth(n);
    };
    el.onpointermove = (x: PointerEvent) => move(x.clientX);
    el.onpointerup = (x: PointerEvent) => {
      move(x.clientX);
      el.onpointermove = null;
    };
  };
  const startWindowDrag = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, select, textarea, a, [contenteditable='true']")) return;
    e.preventDefault();
    const appWindow = getCurrentWindow();
    void (
      e.detail === 2 ? appWindow.toggleMaximize() : appWindow.startDragging()
    ).catch((reason) => setError(errorText(reason)));
  };
  return (
    <main
      className="app-shell"
      onContextMenu={(e) => e.preventDefault()}
      style={
        {
          gridTemplateColumns: `${sidebarWidth}px 1px ${listWidth}px 1px minmax(400px,1fr)`,
          "--note-opacity-percent": `${Math.round(noteOpacity * 100)}%`,
        } as React.CSSProperties
      }
    >
      <aside className="sidebar" aria-label={t("folders")}>
        <div className="sidebar-title window-drag-region" onMouseDown={startWindowDrag}>
          <strong>{t("notes")}</strong>
          <button
            className="icon"
            onClick={() => setFolderDialog({ kind: "create" })}
            aria-label={t("newFolder")}
          >
            <Plus />
          </button>
        </div>
        <nav>
          <button
            className={!folder && !trash ? "nav active" : "nav"}
            onClick={() => {
              setFolder(undefined);
              setTrash(false);
            }}
          >
            <FileText />
            {t("allNotes")}
          </button>
          {folders.map((f) => (
            <div className="folder-row" key={f.id} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setFolderMenu(f.id); }}>
              <button
                className={folder === f.id && !trash ? "nav active" : "nav"}
                onDoubleClick={() =>
                  setFolderDialog({ kind: "rename", folder: f })
                }
                onClick={() => {
                  setFolder(f.id);
                  setTrash(false);
                  setFolderMenu(null);
                }}
              >
                <FolderIcon />
                {f.name}
              </button>
              <button
                className="row-menu"
                aria-label={t("folderOptions", { name: f.name })}
                aria-expanded={folderMenu === f.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setFolderMenu((v) => (v === f.id ? null : f.id));
                }}
              >
                <MoreHorizontal />
              </button>
              {folderMenu === f.id && (
                <div className="folder-menu" role="menu">
                  <button
                    role="menuitem"
                    onClick={() => void openFolderAsStickies(f.id)}
                  >
                    <StickyNote />
                    {t("openAsStickies")}
                  </button>
                  <button
                    role="menuitem"
                    onClick={() =>
                      setFolderDialog({ kind: "rename", folder: f })
                    }
                  >
                    <Pencil />
                    {t("rename")}
                  </button>
                  <button
                    className="danger"
                    role="menuitem"
                    onClick={() =>
                      setFolderDialog({ kind: "delete", folder: f })
                    }
                  >
                    <Trash2 />
                    {t("delete")}
                  </button>
                </div>
              )}
            </div>
          ))}
          <button
            className={trash ? "nav active" : "nav"}
            onClick={() => {
              setTrash(true);
              setFolder(undefined);
            }}
          >
            <Trash2 />
            {t("recentlyDeleted")}
          </button>
        </nav>
        <button className="theme" onClick={() => setAppearanceOpen(true)} aria-label={t("openAppearance")}>
          <Settings2 />
          <span>{t("appearance")}</span>
          {theme === "dark" ? (
            <Moon />
          ) : theme === "light" ? (
            <Sun />
          ) : (
            <Monitor />
          )}
        </button>
      </aside>
      <div className="resizer" onPointerDown={(e) => resize("side", e)} />
      <section className="note-list" aria-label={t("notes")}>
        <header className="window-drag-region" onMouseDown={startWindowDrag}>
          <div className="list-heading">
            <div>
              <h1>
                {trash
                  ? t("recentlyDeleted")
                  : folders.find((f) => f.id === folder)?.name || t("allNotes")}
              </h1>
              <span>{t("noteCount", { count: notes.length })}</span>
            </div>
            <div className="list-heading-actions">
              {!!notes.length && <button className="select-notes" onClick={toggleBulkMode} disabled={bulkBusy}>
                {bulkMode ? t("doneSelecting") : t("select")}
              </button>}
              {!bulkMode && !trash && <button
                className="primary-icon"
                onClick={createNote}
                aria-label={t("newNote")}
              >
                <Plus />
              </button>}
            </div>
          </div>
          <label className="search">
            <Search />
            <input
              id="note-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("search")}
            />
            <kbd>⌘F</kbd>
          </label>
          <label className="sort">
            {t("sortBy")}{" "}
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as NoteQuery["sort"])}
            >
              <option value="updated">{t("dateEdited")}</option>
              <option value="created">{t("dateCreated")}</option>
              <option value="title">{t("title")}</option>
              <option value="manual">{t("customOrder")}</option>
            </select>
            <ChevronDown />
          </label>
          {bulkMode && <div className="bulk-toolbar" aria-label={t("selectedCount", { count: bulkSelected.size })}>
            <button
              onClick={() => setBulkSelected(
                bulkSelected.size === notes.length ? new Set() : new Set(notes.map((note) => note.id)),
              )}
              disabled={bulkBusy}
            >
              {bulkSelected.size === notes.length ? t("deselectAll") : t("selectAll")}
            </button>
            <span>{t("selectedCount", { count: bulkSelected.size })}</span>
            {trash ? <>
              <button disabled={!bulkSelected.size || bulkBusy} onClick={() => void runBulkAction((note) => repo.restore(note.id))}>
                <RotateCcw />{t("restoreSelected")}
              </button>
              <button className="danger" disabled={!bulkSelected.size || bulkBusy} onClick={() => setBulkDeleteConfirm(true)}>
                <Trash2 />{t("deletePermanently")}
              </button>
            </> : <>
              <label>
                <FolderInput />
                <select value={bulkFolderId} onChange={(event) => setBulkFolderId(event.target.value)} disabled={bulkBusy} aria-label={t("moveNoteFolder")}>
                  <option value="">{t("allNotes")}</option>
                  {folders.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <button disabled={!bulkSelected.size || bulkBusy} onClick={moveBulkNotes}>{t("move")}</button>
              <button className="danger" disabled={!bulkSelected.size || bulkBusy} onClick={() => void runBulkAction((note) => repo.moveToTrash(note.id))}>
                <Trash2 />{t("deleteSelected")}
              </button>
            </>}
          </div>}
        </header>
        <div className="cards">
          {loading ? (
            <p className="empty">{t("loading")}</p>
          ) : notes.length === 0 ? (
            <div className="empty">
              <FileText />
              <strong>
                {search
                  ? t("noMatches")
                  : trash
                    ? t("trashEmpty")
                    : t("noNotes")}
              </strong>
              <span>
                {search
                  ? t("trySearch")
                  : trash
                    ? t("deletedAppear")
                    : t("createFirst")}
              </span>
            </div>
          ) : (
            notes.map((n) => (
              <button
                key={n.id}
                draggable={!trash && !bulkMode}
                className={`${n.id === selected && !bulkMode ? "note-card selected" : "note-card"}${bulkSelected.has(n.id) ? " bulk-selected" : ""}`}
                onDragStart={(e) => {
                  stickyDragImage.current?.remove();
                  const dragImage = stickyDragIcon();
                  stickyDragImage.current = dragImage;
                  document.body.appendChild(dragImage);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("application/x-notes-app-note", n.id);
                  e.dataTransfer.setDragImage(dragImage, 24, 24);
                  stickyPrepare.current = repo.prepareSticky(n.id);
                  void stickyPrepare.current.catch((reason) =>
                    setError(errorText(reason)),
                  );
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (bulkMode) return;
                  setSelected(n.id);
                  setNoteMenu({ note: n, x: e.clientX, y: e.clientY });
                }}
                onClick={() => bulkMode ? toggleBulkNote(n.id) : setSelected(n.id)}
                aria-pressed={bulkMode ? bulkSelected.has(n.id) : undefined}
                onDragEnd={async () => {
                  try {
                    const dropPosition = await repo.captureStickyDrop();
                    await stickyPrepare.current;
                    if (dropPosition) await repo.dropSticky(n.id, dropPosition);
                  } catch (reason) {
                    setError(errorText(reason));
                  }
                  stickyPrepare.current = null;
                  stickyDragImage.current?.remove();
                  stickyDragImage.current = null;
                }}
              >
                <div>
                  {bulkMode && <span className="bulk-check" aria-hidden="true">
                    {bulkSelected.has(n.id) ? <Check /> : <Circle />}
                  </span>}
                  <strong>{n.title || t("untitled")}</strong>
                  {readSavedStickyNoteColor(n.id) && <span className="note-sticky-color" data-color={readSavedStickyNoteColor(n.id)} title="Sticky color" />}
                  {n.isPinned && <Pin />}
                </div>
                <p>{n.plainText?.split("\n")[1] || t("noText")}</p>
                <time>{fmt(n.updatedAt, locale)}</time>
              </button>
            ))
          )}
        </div>
      </section>
      <div className="resizer" onPointerDown={(e) => resize("list", e)} />
      <section className="editor-pane">
        {error && (
          <div className="error" role="alert">
            {error}
            <button onClick={() => setError("")}>{t("dismiss")}</button>
          </div>
        )}
        {current ? (
          <NoteEditor
            key={current.id}
            note={current}
            service={service}
            folders={folders}
            trash={trash}
            onSaved={(n) =>
              setNotes((v) => v.map((x) => (x.id === n.id ? n : x)))
            }
            onError={setError}
            onTrash={() => mutate(() => repo.moveToTrash(current.id))}
            onRestore={() => mutate(() => repo.restore(current.id))}
            onDelete={() => setDeleteNote(current)}
            onTeleprompter={() => {
              const settings = readPrompterPreferences();
              void repo.openTeleprompter(current.id, {
                fontSize: settings.fontSize,
                lineHeight: settings.lineHeight,
                windowScale: settings.windowScale,
                opacity: settings.opacity,
                alignment: settings.alignment,
                speed: settings.speed,
                voiceFollow: settings.scrollMode === "voice",
                speechLocale: settings.speechLanguage === "app" ? locale : settings.speechLanguage,
                hoverPause: settings.hoverPause,
                autoClose: settings.autoClose,
              }).catch((reason) => setError(errorText(reason)));
            }}
            onWindowDrag={startWindowDrag}
          />
        ) : (
          <div className="editor-empty">
            <div className="editor-empty-drag window-drag-region" onMouseDown={startWindowDrag} />
            <FileText />
            <h2>{notes.length ? t("selectNote") : t("notesLive")}</h2>
            <p>
              {trash
                ? t("selectDeleted")
                : t("chooseNote")}
            </p>
            {!trash && (
              <button onClick={createNote}>
                <Plus />
                {t("newNoteButton")}
              </button>
            )}
          </div>
        )}
      </section>
      <FolderDialog
        state={folderDialog}
        busy={folderBusy}
        onClose={() => setFolderDialog(null)}
        onSubmit={(name) => void submitFolder(name)}
      />
      {noteMenu && (
        <NoteContextMenu
          {...noteMenu}
          folders={folders}
          trash={trash}
          onPin={() =>
            void updateFromList(noteMenu.note, {
              isPinned: !noteMenu.note.isPinned,
            })
          }
          onMove={(folderId) =>
            void updateFromList(noteMenu.note, { folderId })
          }
          onSticky={() => void repo.openSticky(noteMenu.note.id)}
          onTrash={() => void mutate(() => repo.moveToTrash(noteMenu.note.id))}
          onRestore={() => void mutate(() => repo.restore(noteMenu.note.id))}
          onDelete={() => {
            setDeleteNote(noteMenu.note);
          }}
          onAfterClick={() => setNoteMenu(null)}
        />
      )}
      <DeleteNoteDialog
        note={deleteNote}
        busy={deleteBusy}
        onClose={() => setDeleteNote(null)}
        onConfirm={() => void permanentlyDelete()}
      />
      <DeleteNoteDialog
        note={null}
        count={bulkDeleteConfirm ? bulkSelected.size : 0}
        busy={bulkBusy}
        onClose={() => setBulkDeleteConfirm(false)}
        onConfirm={() => void permanentlyDeleteBulk()}
      />
      {appearanceOpen && <AppearancePanel onClose={() => setAppearanceOpen(false)} />}
    </main>
  );
}
export default App;
