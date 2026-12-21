import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow, currentMonitor } from "@tauri-apps/api/window";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { LogicalSize, LogicalPosition } from "@tauri-apps/api/dpi";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { EditorView, type Command } from "@codemirror/view";
import { syntaxHighlighting } from "@codemirror/language";
import {
  markdownExtension,
  noteTheme,
  noteHighlight,
  livePreview,
  tableView,
  codeBackground,
} from "./editor";
import { formatTools, formatKeymap } from "./format";
import "./App.css";

const editorExtensions = [
  markdownExtension,
  EditorView.lineWrapping,
  noteTheme,
  syntaxHighlighting(noteHighlight),
  livePreview,
  tableView,
  codeBackground,
  formatKeymap,
];

const toolbarBtn =
  "inline-flex h-6 w-[26px] cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-card-fg active:translate-y-[0.5px]";

// Markdown-toolbar button: sizes to its glyph (letters, `</>`, icons) rather
// than a fixed square, and never grabs focus off the editor (mousedown default
// is prevented at the call site) so the current selection stays put.
const fmtBtn =
  "inline-flex h-6 min-w-[26px] flex-none cursor-pointer items-center justify-center rounded-md px-1.5 text-[0.9em] leading-none text-muted transition-colors hover:bg-hover hover:text-card-fg active:translate-y-[0.5px]";

// ---- module-scope icons (constant JSX) ------------------------------------
const IconSearch = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
    <circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <line x1="10.4" y1="10.4" x2="13.5" y2="13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const IconPlus = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
    <line x1="8" y1="2.5" x2="8" y2="13.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <line x1="2.5" y1="8" x2="13.5" y2="8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

// Stacked lines = the "all actions" command menu.
const IconActions = (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <line x1="3" y1="4.5" x2="13" y2="4.5" />
    <line x1="3" y1="8" x2="13" y2="8" />
    <line x1="3" y1="11.5" x2="13" y2="11.5" />
  </svg>
);

// Eye = "you are reading"; pencil = "you are editing". The button shows the
// mode you're in, not the one you'd switch to.
const IconEye = (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4Z" />
    <circle cx="8" cy="8" r="1.75" />
  </svg>
);

const IconPencil = (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11.2 2.6a1.6 1.6 0 0 1 2.2 2.2L5.6 12.6l-3 .8.8-3 7.8-7.8Z" />
    <path d="M10.4 3.4 12.6 5.6" />
  </svg>
);

// Plug = the MCP server: clients "plug into" the notes. Outline while off,
// filled body while running — the state reads without color alone.
const IconPlug = (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 1.5v3" />
    <path d="M10 1.5v3" />
    <path d="M4.5 4.5h7V7a3.5 3.5 0 0 1-7 0V4.5Z" />
    <path d="M8 10.5v4" />
  </svg>
);

const IconPlugOn = (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 1.5v3" />
    <path d="M10 1.5v3" />
    <path d="M4.5 4.5h7V7a3.5 3.5 0 0 1-7 0V4.5Z" fill="currentColor" />
    <path d="M8 10.5v4" />
  </svg>
);

const IconTrash = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 4.5h10" />
    <path d="M6.5 4.5V3.2a0.7 0.7 0 0 1 0.7-0.7h1.6a0.7 0.7 0 0 1 0.7 0.7V4.5" />
    <path d="M4.3 4.5l0.6 8a0.9 0.9 0 0 0 0.9 0.8h4.4a0.9 0.9 0 0 0 0.9-0.8l0.6-8" />
    <line x1="6.6" y1="6.8" x2="6.8" y2="11" />
    <line x1="9.4" y1="6.8" x2="9.2" y2="11" />
  </svg>
);

type ResizeDir =
  | "North" | "South" | "East" | "West"
  | "NorthEast" | "NorthWest" | "SouthEast" | "SouthWest";

// Keep in sync with tauri.conf.json minWidth/minHeight.
const MIN_W = 240;
const MIN_H = 200;

type DragState = {
  dir: ResizeDir;
  sx: number; sy: number;              // pointer origin (screen, logical px)
  x: number; y: number; w: number; h: number; // window origin (logical px)
  lastX: number; lastY: number;
  raf: number | null;
};

// The window is a borderless NSPanel, and tao's startResizeDragging is a no-op
// on macOS — so we resize manually: track the pointer and drive setSize /
// setPosition ourselves. The strips sit in the transparent inset margin,
// behind the card, so they never cover the toolbar or editor.
function ResizeHandles() {
  const drag = useRef<DragState | null>(null);

  const apply = () => {
    const d = drag.current;
    if (!d) return;
    d.raf = null;
    const dx = d.lastX - d.sx;
    const dy = d.lastY - d.sy;
    const right = d.x + d.w;
    const bottom = d.y + d.h;
    let x = d.x, y = d.y, w = d.w, h = d.h;
    if (d.dir.includes("East")) w = Math.max(MIN_W, d.w + dx);
    if (d.dir.includes("West")) { w = Math.max(MIN_W, d.w - dx); x = right - w; }
    if (d.dir.includes("South")) h = Math.max(MIN_H, d.h + dy);
    if (d.dir.includes("North")) { h = Math.max(MIN_H, d.h - dy); y = bottom - h; }
    const win = getCurrentWindow();
    if (d.dir.includes("West") || d.dir.includes("North"))
      win.setPosition(new LogicalPosition(Math.round(x), Math.round(y)));
    win.setSize(new LogicalSize(Math.round(w), Math.round(h)));
  };

  const onDown = (dir: ResizeDir) => async (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const win = getCurrentWindow();
    const [scale, pos, size] = await Promise.all([
      win.scaleFactor(), win.outerPosition(), win.outerSize(),
    ]);
    drag.current = {
      dir,
      sx: e.screenX, sy: e.screenY,
      x: pos.x / scale, y: pos.y / scale,
      w: size.width / scale, h: size.height / scale,
      lastX: e.screenX, lastY: e.screenY, raf: null,
    };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.lastX = e.screenX;
    d.lastY = e.screenY;
    if (d.raf == null) d.raf = requestAnimationFrame(apply);
  };

  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d?.raf != null) cancelAnimationFrame(d.raf);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
    drag.current = null;
  };

  const strip = (dir: ResizeDir, cls: string) => (
    <div
      onPointerDown={onDown(dir)}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      className={`absolute z-0 ${cls}`}
    />
  );
  return (
    <>
      {strip("North", "-top-[9px] left-0 right-0 h-[14px] cursor-ns-resize")}
      {strip("South", "-bottom-[9px] left-0 right-0 h-[14px] cursor-ns-resize")}
      {strip("West", "-left-[9px] top-0 bottom-0 w-[14px] cursor-ew-resize")}
      {strip("East", "-right-[9px] top-0 bottom-0 w-[14px] cursor-ew-resize")}
      {strip("NorthWest", "-top-[9px] -left-[9px] h-[18px] w-[18px] cursor-nwse-resize")}
      {strip("NorthEast", "-top-[9px] -right-[9px] h-[18px] w-[18px] cursor-nesw-resize")}
      {strip("SouthWest", "-bottom-[9px] -left-[9px] h-[18px] w-[18px] cursor-nesw-resize")}
      {strip("SouthEast", "-bottom-[9px] -right-[9px] h-[18px] w-[18px] cursor-nwse-resize")}
    </>
  );
}

const editorSetup = {
  lineNumbers: false,
  foldGutter: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  bracketMatching: false,
  closeBrackets: false,
  autocompletion: false,
  searchKeymap: false,
  indentOnInput: false,
  highlightSelectionMatches: false,
};

type NoteMeta = {
  id: string;
  title: string;
  preview: string;
  body: string;
  modified: number;
};

// null = the editor; "notes" = browse palette; "actions" = command panel.
type Overlay = null | "notes" | "actions";

type ActionItem = {
  id: string;
  label: string;
  hint: string;
  run: () => void;
};

// A create/delete request from an MCP client, waiting for Approve/Deny.
type McpApproval = { id: number; tool: string; summary: string };

function App() {
  const [notes, setNotes] = useState<NoteMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [overlay, setOverlay] = useState<Overlay>(null);
  // "read" makes the note render-only: the document goes read-only, which is
  // also what tells the live preview to stop revealing raw source (see
  // `overlaps` in editor.ts). Deliberately not persisted — it's a per-glance
  // state, not a setting.
  const [mode, setMode] = useState<"edit" | "read">("edit");
  const rootRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  // Note id awaiting a second click to confirm deletion (guards accidental taps).
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [opacity, setOpacity] = useState<number>(() => {
    const v = parseFloat(localStorage.getItem("opacity") ?? "1");
    return Number.isNaN(v) ? 1 : Math.min(1, Math.max(0.4, v));
  });
  // In-app updater. `update` holds a found-but-not-installed update (also what
  // lights the dot on the ⌘K button); `updateState` phases the single action
  // row through check → download → relaunch. Errors stay non-fatal: the app is
  // a notepad first, and the R2 endpoint may simply be unreachable offline.
  const [update, setUpdate] = useState<Update | null>(null);
  const [updateState, setUpdateState] = useState<
    "idle" | "checking" | "none" | "installing" | "error"
  >("idle");
  const [appVersion, setAppVersion] = useState("");
  // Local MCP server (Rust side, src-tauri/src/mcp.rs). The toggle is persisted
  // to localStorage so the server comes back on the next launch.
  const [mcpState, setMcpState] = useState<"off" | "starting" | "on" | "error">(
    "off",
  );
  const [mcpPort, setMcpPort] = useState<number | null>(null);
  // Queue of pending MCP approval requests; only the first renders as a card.
  const [mcpApprovals, setMcpApprovals] = useState<McpApproval[]>([]);

  const editorRef = useRef<ReactCodeMirrorRef>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<number | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const didInit = useRef(false);
  const didMcpInit = useRef(false);

  activeIdRef.current = activeId;

  // Focus whichever surface owns keystrokes right now. In read mode that is the
  // root div (`tabIndex={-1}`), not the editor: a non-editable CodeMirror has
  // `contenteditable="false"` and no tabindex, so `view.focus()` is a no-op that
  // would leave focus on <body> — *outside* the React root, where `handleKeyDown`
  // never sees it. That makes read mode a one-way trip: no ⌘E back, no ⌘K, no esc.
  const focusSurface = useCallback(() => {
    if (overlay) searchRef.current?.focus();
    else if (mode === "read") rootRef.current?.focus();
    else editorRef.current?.view?.focus();
  }, [overlay, mode]);

  // ---- persistence helpers ---------------------------------------------
  function clearPendingSave() {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  }

  function flushSave(text: string) {
    clearPendingSave();
    if (activeIdRef.current)
      invoke("write_note", { id: activeIdRef.current, content: text });
  }

  async function refreshNotes(): Promise<NoteMeta[]> {
    const metas = await invoke<NoteMeta[]>("list_notes");
    setNotes(metas);
    return metas;
  }

  async function openNote(id: string, { save = true } = {}) {
    if (save) flushSave(content);
    else clearPendingSave();
    const text = await invoke<string>("read_note", { id });
    setActiveId(id);
    activeIdRef.current = id;
    setContent(text);
    setOverlay(null);
  }

  async function newNote() {
    flushSave(content);
    const id = await invoke<string>("create_note");
    await refreshNotes();
    await openNote(id, { save: false });
  }

  async function deleteNote(id: string) {
    setConfirmId(null);
    const wasActive = id === activeIdRef.current;
    if (wasActive) clearPendingSave(); // don't let a pending save resurrect it
    await invoke("delete_note", { id });
    const metas = await refreshNotes();
    if (wasActive) {
      if (metas.length) {
        await openNote(metas[0].id, { save: false });
      } else {
        const nid = await invoke<string>("create_note");
        await refreshNotes();
        await openNote(nid, { save: false });
      }
    }
    setSelected(0);
  }

  // Flush the latest text to disk, then hand the note off to Rust to copy into
  // Downloads and reveal it in Finder.
  async function exportNote() {
    const id = activeIdRef.current;
    if (!id) return;
    clearPendingSave();
    try {
      await invoke("write_note", { id, content });
      await invoke("export_note", { id });
    } catch {
      /* export is best-effort; a failure just leaves the note where it is */
    }
  }

  // ---- init -------------------------------------------------------------
  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;
    (async () => {
      let metas = await refreshNotes();
      if (metas.length === 0) {
        await invoke<string>("create_note");
        metas = await refreshNotes();
      }
      await openNote(metas[0].id, { save: false });
    })();
  }, []);

  // Silent update check shortly after launch — a hit just lights the dot on
  // the ⌘K button; installing stays a deliberate action in the panel. Delayed
  // so first paint and note load never wait on the network.
  useEffect(() => {
    getVersion().then(setAppVersion, () => {});
    const t = window.setTimeout(() => {
      check().then((u) => u && setUpdate(u), () => {});
    }, 3000);
    return () => window.clearTimeout(t);
  }, []);

  // One action row drives the whole update flow; which step runs depends on
  // whether a found update is already in hand.
  async function runUpdate() {
    if (updateState === "checking" || updateState === "installing") return;
    try {
      if (update) {
        setUpdateState("installing");
        await update.downloadAndInstall();
        await relaunch();
        return;
      }
      setUpdateState("checking");
      const u = await check();
      setUpdate(u);
      setUpdateState(u ? "idle" : "none");
    } catch {
      setUpdateState("error");
    }
  }

  const updateLabel = update
    ? updateState === "installing"
      ? `Installing v${update.version}…`
      : `Install Update v${update.version}`
    : updateState === "checking"
      ? "Checking for Updates…"
      : updateState === "none"
        ? "You're Up to Date"
        : updateState === "error"
          ? "Update Check Failed — Retry"
          : "Check for Updates";

  // ---- MCP server -------------------------------------------------------
  const mcpUrl = mcpPort ? `http://127.0.0.1:${mcpPort}/mcp` : null;

  const mcpLabel =
    mcpState === "on"
      ? "Stop MCP Server"
      : mcpState === "starting"
        ? "Starting MCP Server…"
        : mcpState === "error"
          ? "MCP Failed to Start — Retry"
          : "Start MCP Server";

  async function toggleMcp() {
    if (mcpState === "starting") return;
    if (mcpState === "on") {
      try {
        await invoke("stop_mcp");
      } catch {
        /* worst case the server is already gone */
      }
      setMcpState("off");
      setMcpPort(null);
      localStorage.setItem("mcp", "0");
      return;
    }
    setMcpState("starting");
    try {
      const port = await invoke<number>("start_mcp");
      setMcpPort(port);
      setMcpState("on");
      localStorage.setItem("mcp", "1");
    } catch {
      setMcpState("error");
    }
  }

  // Resync with an already-running server (a dev HMR reload remounts React but
  // leaves the Rust side up), else honor the persisted toggle. Ref-guarded:
  // StrictMode double-invokes effects, and two racing start_mcp calls could
  // each bind a port. Runs after the notes init so first paint never waits.
  useEffect(() => {
    if (didMcpInit.current) return;
    didMcpInit.current = true;
    (async () => {
      try {
        const running = await invoke<number | null>("mcp_status");
        if (running) {
          setMcpPort(running);
          setMcpState("on");
          return;
        }
        if (localStorage.getItem("mcp") === "1") {
          setMcpState("starting");
          const port = await invoke<number>("start_mcp");
          setMcpPort(port);
          setMcpState("on");
        }
      } catch {
        setMcpState("error");
      }
    })();
  }, []);

  function respondApproval(id: number, approve: boolean, always = false) {
    invoke("respond_mcp_approval", { id, approve, always });
    setMcpApprovals((q) => q.filter((a) => a.id !== id));
  }

  // Approval requests arrive as Tauri events from the blocked tool call; the
  // "resolved" event dismisses a card the user never answered (timeout).
  useEffect(() => {
    const unReq = listen<McpApproval>("mcp-approval-request", (e) => {
      setMcpApprovals((q) => [...q, e.payload]);
    });
    const unRes = listen<{ id: number }>("mcp-approval-resolved", (e) => {
      setMcpApprovals((q) => q.filter((a) => a.id !== e.payload.id));
    });
    return () => {
      unReq.then((f) => f());
      unRes.then((f) => f());
    };
  }, []);

  // MCP mutations land on disk behind React's back — refresh the list and deal
  // with the open note. Concurrent human+MCP edits of the same note are
  // last-writer-wins by design. (Safe as a mount-only effect: everything used
  // in here reaches state through refs or stable setters.)
  useEffect(() => {
    const un = listen<{ id: string; kind: "write" | "create" | "delete" }>(
      "notes-changed",
      async (e) => {
        const metas = await refreshNotes();
        const { id, kind } = e.payload;
        if (id !== activeIdRef.current) return;
        if (kind === "delete") {
          // Same recovery as deleteNote's wasActive path — and clear the
          // debounce so a pending save can't resurrect the deleted file.
          clearPendingSave();
          if (metas.length) {
            await openNote(metas[0].id, { save: false });
          } else {
            const nid = await invoke<string>("create_note");
            await refreshNotes();
            await openNote(nid, { save: false });
          }
        } else if (kind === "write") {
          // Local unsaved edits win: with a save pending, skip the reload and
          // let the debounced write overwrite the MCP edit; otherwise show the
          // new text.
          if (!saveTimer.current) {
            const text = await invoke<string>("read_note", { id });
            setContent(text);
          }
        }
        // kind === "create" never matches the active id; the new note just
        // appears in the list without yanking the user to it.
      },
    );
    return () => {
      un.then((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-focus the active surface when the window regains focus (e.g. via ⌥. hotkey).
  useEffect(() => {
    const unlisten = getCurrentWindow().onFocusChanged(
      ({ payload: focused }) => {
        if (focused) focusSurface();
      },
    );
    return () => {
      unlisten.then((f) => f());
    };
  }, [focusSurface]);

  // Keep focus on whichever pane is showing so shortcuts always land. Closing a
  // palette lands here too — that unmounts its input, which would otherwise drop
  // focus to <body> all over again.
  useEffect(() => {
    focusSurface();
  }, [focusSurface]);

  // Apply + persist the note's translucency.
  useEffect(() => {
    document.documentElement.style.setProperty("--opacity", String(opacity));
    localStorage.setItem("opacity", String(opacity));
  }, [opacity]);

  const clampOpacity = (v: number) =>
    Math.min(1, Math.max(0.4, Math.round(v * 100) / 100));

  // ⌘1/2/3 snap the note to a slot on its current screen's work area (menu bar
  // and Dock excluded): a full-height column at the left or right edge, or a
  // comfortable centered window. Sizes scale with the screen, clamped to sane
  // bounds so they look right on both a laptop and a large external display.
  async function snapTo(slot: "left" | "center" | "right") {
    const win = getCurrentWindow();
    const mon = await currentMonitor();
    if (!mon) return;
    const s = mon.scaleFactor;
    const ax = mon.workArea.position.x / s;
    const ay = mon.workArea.position.y / s;
    const aw = mon.workArea.size.width / s;
    const ah = mon.workArea.size.height / s;
    let x: number, y: number, w: number, h: number;
    if (slot === "center") {
      w = Math.min(aw, Math.max(MIN_W, Math.min(760, aw * 0.55)));
      h = Math.min(ah, Math.max(MIN_H, Math.min(860, ah * 0.8)));
      x = ax + (aw - w) / 2;
      y = ay + (ah - h) / 2;
    } else {
      w = Math.min(aw, Math.max(MIN_W, Math.min(560, Math.max(380, aw / 3))));
      h = ah;
      x = slot === "left" ? ax : ax + aw - w;
      y = ay;
    }
    await win.setSize(new LogicalSize(Math.round(w), Math.round(h)));
    await win.setPosition(new LogicalPosition(Math.round(x), Math.round(y)));
  }

  // Live title for the toolbar — first non-empty line, heading marks stripped.
  // Mirrors the Rust `derive()` so the bar matches the palette list.
  const activeTitle = useMemo(() => {
    const first = content
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean);
    const t = first?.replace(/^#+\s*/, "").trim();
    return t || "Untitled note";
  }, [content]);

  // ---- overlays ---------------------------------------------------------
  function openNotes() {
    refreshNotes();
    setQuery("");
    setSelected(0);
    setConfirmId(null);
    setOverlay("notes");
  }

  function toggleMode() {
    setMode((m) => (m === "edit" ? "read" : "edit"));
    hideTip();
  }

  function openActions() {
    setQuery("");
    setSelected(0);
    setOverlay("actions");
  }

  function closeOverlay() {
    setOverlay(null);
  }

  // Every command the app can run, surfaced (searchable) in the ⌘K action panel
  // and driven directly by the shortcuts in handleKeyDown. One source of truth
  // for "what can I do here" — add a row and it shows up in the panel.
  const actions: ActionItem[] = [
    { id: "new", label: "New Note", hint: "⌘N", run: () => newNote() },
    { id: "browse", label: "Browse Notes", hint: "⌘P", run: () => openNotes() },
    { id: "mode", label: mode === "edit" ? "Read Mode" : "Edit Mode", hint: "⌘E", run: () => { closeOverlay(); toggleMode(); } },
    { id: "export", label: "Export Note to Downloads", hint: "⌘⇧E", run: () => { closeOverlay(); exportNote(); } },
    { id: "size1", label: "Snap Left (Full Height)", hint: "⌘1", run: () => { closeOverlay(); snapTo("left"); } },
    { id: "size2", label: "Snap Center", hint: "⌘2", run: () => { closeOverlay(); snapTo("center"); } },
    { id: "size3", label: "Snap Right (Full Height)", hint: "⌘3", run: () => { closeOverlay(); snapTo("right"); } },
    { id: "opac-up", label: "Increase Opacity", hint: "⌘+", run: () => setOpacity((o) => clampOpacity(o + 0.1)) },
    { id: "opac-down", label: "Decrease Opacity", hint: "⌘−", run: () => setOpacity((o) => clampOpacity(o - 0.1)) },
    // Runs in place — the panel stays open so the label can walk through
    // checking/installing states where other rows would close it.
    { id: "update", label: updateLabel, hint: appVersion && `v${appVersion}`, run: () => { runUpdate(); } },
    // Also runs in place, so the label can walk off/starting/on without closing.
    { id: "mcp", label: mcpLabel, hint: mcpPort ? `:${mcpPort}` : "", run: () => { toggleMcp(); } },
    ...(mcpUrl
      ? [{ id: "mcp-copy", label: "Copy MCP URL", hint: mcpUrl, run: () => { navigator.clipboard.writeText(mcpUrl); closeOverlay(); } }]
      : []),
    { id: "hide", label: "Hide Window", hint: "esc", run: () => { getCurrentWindow().hide(); } },
  ];

  const visibleActions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => a.label.toLowerCase().includes(q));
    // `actions` is rebuilt each render; `query` is the real filter input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, content, notes, opacity, mode, update, updateState, appVersion, mcpState, mcpPort]);

  // ---- markdown formatting (bottom toolbar) -----------------------------
  // The toolbar and the ⌘B/⌘I keymap share one set of commands (src/format.tsx);
  // this is just the click path handing them the live view.
  function runFormat(cmd: Command) {
    const view = editorRef.current?.view;
    if (!view) return;
    cmd(view);
    view.focus();
  }

  // ---- toolbar tooltips -------------------------------------------------
  // Hand-rolled rather than the native `title`: the OS tooltip is slow, ignores
  // the panel's styling, and paints outside the translucent card.
  const [tip, setTip] = useState<{ label: string; hint: string; x: number } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const tipTimer = useRef<number | undefined>(undefined);
  // Sweeping across ten small buttons would strobe, so the first tooltip waits
  // — after that the bar stays "warm" and the rest appear instantly.
  const tipWarm = useRef(false);

  function showTip(e: React.MouseEvent<HTMLElement>, label: string, hint: string) {
    const btn = e.currentTarget;
    window.clearTimeout(tipTimer.current);
    const show = () => {
      const bar = barRef.current;
      if (!bar) return;
      const b = btn.getBoundingClientRect();
      tipWarm.current = true;
      setTip({ label, hint, x: b.left + b.width / 2 - bar.getBoundingClientRect().left });
    };
    if (tipWarm.current) show();
    else tipTimer.current = window.setTimeout(show, 350);
  }

  function hideTip() {
    window.clearTimeout(tipTimer.current);
    setTip(null);
    tipTimer.current = window.setTimeout(() => (tipWarm.current = false), 250);
  }

  useEffect(() => () => window.clearTimeout(tipTimer.current), []);

  // Centre on the button, but keep the whole bubble inside the card — the first
  // and last tools would otherwise hang off the edge in a narrow window. Runs
  // before paint, so the pre-clamp position is never visible.
  useLayoutEffect(() => {
    const el = tipRef.current;
    const bar = barRef.current;
    if (!tip || !el || !bar) return;
    const w = el.offsetWidth;
    el.style.transform = "none";
    el.style.left = `${Math.max(4, Math.min(tip.x - w / 2, bar.clientWidth - w - 4))}px`;
  }, [tip]);

  // ---- search -----------------------------------------------------------
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(
      (n) => n.title.toLowerCase().includes(q) || n.body.includes(q),
    );
  }, [notes, query]);

  // ---- editing ----------------------------------------------------------
  function handleChange(next: string) {
    setContent(next);
    const id = activeIdRef.current;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      if (id) invoke("write_note", { id, content: next });
    }, 400);
  }

  async function handleKeyDown(e: React.KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();

    // An MCP approval card is showing — Escape denies it. Approve stays
    // click-only so Enter keeps inserting newlines in the editor underneath.
    if (mcpApprovals.length > 0 && e.key === "Escape") {
      e.preventDefault();
      respondApproval(mcpApprovals[0].id, false);
      return;
    }

    // Opacity: ⌘+ / ⌘- (work in any view).
    if (mod && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      setOpacity((o) => clampOpacity(o + 0.1));
      return;
    }
    if (mod && e.key === "-") {
      e.preventDefault();
      setOpacity((o) => clampOpacity(o - 0.1));
      return;
    }
    // Snap: ⌘1 left column · ⌘2 centered · ⌘3 right column.
    if (mod && (e.key === "1" || e.key === "2" || e.key === "3")) {
      e.preventDefault();
      snapTo(e.key === "1" ? "left" : e.key === "2" ? "center" : "right");
      return;
    }

    // Global command shortcuts.
    if (mod && key === "k") {
      e.preventDefault();
      overlay === "actions" ? closeOverlay() : openActions();
      return;
    }
    if (mod && key === "p") {
      e.preventDefault();
      overlay === "notes" ? closeOverlay() : openNotes();
      return;
    }
    if (mod && key === "n") {
      e.preventDefault();
      newNote();
      return;
    }
    // ⌘E toggles read/edit; ⌘⇧E exports. `key` is already lowercased, so the
    // shift check is what keeps these two apart.
    if (mod && key === "e") {
      e.preventDefault();
      if (e.shiftKey) exportNote();
      else toggleMode();
      return;
    }

    if (overlay === "notes") {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelected((s) => Math.min(s + 1, filtered.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelected((s) => Math.max(s - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const n = filtered[selected];
        if (n) openNote(n.id);
      } else if (mod && e.key === "Backspace") {
        e.preventDefault();
        const n = filtered[selected];
        if (n) deleteNote(n.id);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeOverlay();
      }
      return;
    }

    if (overlay === "actions") {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelected((s) => Math.min(s + 1, visibleActions.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelected((s) => Math.max(s - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        visibleActions[selected]?.run();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeOverlay();
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      await getCurrentWindow().hide();
    }
  }

  // ---- render -----------------------------------------------------------
  const headerTitle =
    overlay === "notes" ? "Notes" : overlay === "actions" ? "Actions" : activeTitle;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="relative h-full outline-none [opacity:var(--opacity,1)] transition-opacity duration-[120ms]"
      onKeyDown={handleKeyDown}
    >
      <ResizeHandles />
      <div className="relative z-10 flex h-full flex-col overflow-hidden rounded-[13px] bg-card text-card-fg antialiased backdrop-blur-[30px] backdrop-saturate-[1.8] shadow-[0_1px_2px_rgba(0,0,0,0.06),0_3px_6px_-2px_rgba(0,0,0,0.10),0_8px_16px_-6px_rgba(0,0,0,0.16),inset_0_0_0_0.5px_var(--ring),inset_0_1px_0_0_var(--hi)]">
        <header
          className="grid h-8 flex-none select-none grid-cols-[auto_1fr_auto] items-center gap-2 border-b border-rule bg-bar px-2"
          data-tauri-drag-region
        >
          {/* left — macOS-style close button (hides the panel) */}
          <div className="flex items-center pl-1">
            <button
              type="button"
              title="Hide window (esc)"
              aria-label="Hide window"
              onClick={() => getCurrentWindow().hide()}
              className="group flex h-[13px] w-[13px] items-center justify-center rounded-full bg-[#ff5f57] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.2)] transition-[filter] hover:brightness-95 active:brightness-90"
            >
              <svg
                viewBox="0 0 10 10"
                width="7"
                height="7"
                aria-hidden="true"
                className="opacity-0 transition-opacity group-hover:opacity-100"
              >
                <path
                  d="M2.6 2.6 7.4 7.4 M7.4 2.6 2.6 7.4"
                  stroke="rgba(0,0,0,0.55)"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>

          {/* center — active note / overlay name */}
          <span
            className="min-w-0 cursor-default truncate text-center text-[0.8em] font-[590] tracking-[0.01em] text-muted"
            data-tauri-drag-region
          >
            {headerTitle}
          </span>

          {/* right — quick actions */}
          <div className="flex items-center gap-px">
            <button
              type="button"
              title={
                mcpState === "on" && mcpUrl
                  ? `MCP server on — ${mcpUrl} (click to stop)`
                  : mcpState === "starting"
                    ? "Starting MCP server…"
                    : mcpState === "error"
                      ? "MCP server failed to start — click to retry"
                      : "Start MCP server"
              }
              aria-label={mcpState === "on" ? "Stop MCP server" : "Start MCP server"}
              aria-pressed={mcpState === "on"}
              className={`inline-flex h-6 min-w-[26px] cursor-pointer items-center justify-center gap-1 rounded-md px-1 transition-colors hover:bg-hover active:translate-y-[0.5px] ${
                mcpState === "on"
                  ? "text-accent"
                  : mcpState === "starting"
                    ? "animate-pulse text-muted"
                    : mcpState === "error"
                      ? "text-[#ff5f57]"
                      : "text-muted hover:text-card-fg"
              }`}
              onClick={toggleMcp}
            >
              {mcpState === "on" ? IconPlugOn : IconPlug}
              {mcpState === "on" && mcpPort && (
                <span className="text-[0.7em] font-[550] tabular-nums leading-none">
                  {mcpPort}
                </span>
              )}
            </button>
            <button
              type="button"
              title="Browse notes (⌘P)"
              className={`${toolbarBtn}${overlay === "notes" ? " text-accent" : ""}`}
              onClick={() => (overlay === "notes" ? closeOverlay() : openNotes())}
            >
              {IconSearch}
            </button>
            <button
              type="button"
              title="New note (⌘N)"
              className={toolbarBtn}
              onClick={newNote}
            >
              {IconPlus}
            </button>
            <button
              type="button"
              title={update ? `Update v${update.version} available (⌘K)` : "Actions (⌘K)"}
              className={`relative ${toolbarBtn}${overlay === "actions" ? " text-accent" : ""}`}
              onClick={() => (overlay === "actions" ? closeOverlay() : openActions())}
            >
              {IconActions}
              {update && (
                <span className="absolute right-[3px] top-[3px] h-1.5 w-1.5 rounded-full bg-accent" />
              )}
            </button>
          </div>
        </header>

        {/* MCP approval card — deliberately NOT an Overlay variant: it's
            triggered externally (a blocked MCP tool call), must show over any
            view, and never takes focus (focusSurface stays untouched; esc is
            handled at the top of handleKeyDown). */}
        {mcpApprovals.length > 0 && (
          <div className="absolute inset-x-2 top-10 z-30 select-none rounded-lg border border-rule bg-card p-3 shadow-[0_4px_12px_rgba(0,0,0,0.18)] backdrop-blur-[20px]">
            <div className="text-[0.7em] font-[650] uppercase tracking-wide text-muted">
              MCP request
            </div>
            <div className="mt-1 text-[0.9em] font-[550] text-card-fg">
              {mcpApprovals[0].summary}
            </div>
            <div className="mt-2 flex items-center justify-end gap-1">
              <button
                type="button"
                className="cursor-pointer rounded-md bg-[#ff5f57] px-2 py-1 text-[0.75em] font-[550] text-white transition-opacity hover:opacity-90 active:translate-y-[0.5px]"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => respondApproval(mcpApprovals[0].id, false)}
              >
                Deny
              </button>
              <button
                type="button"
                className="cursor-pointer rounded-md px-2 py-1 text-[0.75em] font-[550] text-muted transition-colors hover:bg-hover hover:text-card-fg active:translate-y-[0.5px]"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => respondApproval(mcpApprovals[0].id, true, true)}
              >
                Always Allow
              </button>
              <button
                type="button"
                className="cursor-pointer rounded-md bg-accent px-2 py-1 text-[0.75em] font-[550] text-white transition-opacity hover:opacity-90 active:translate-y-[0.5px]"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => respondApproval(mcpApprovals[0].id, true)}
              >
                Approve
              </button>
            </div>
            {mcpApprovals.length > 1 && (
              <div className="mt-1 text-right text-[0.7em] text-muted">
                +{mcpApprovals.length - 1} more waiting
              </div>
            )}
          </div>
        )}

        <div className="relative flex min-h-0 flex-1">
          {/* Read/edit switch — floats at the top-right of the note, just under
              the title, so it sits with the content it governs. */}
          {overlay === null && (
            <button
              type="button"
              title={mode === "edit" ? "Edit mode — ⌘E to read" : "Read mode — ⌘E to edit"}
              aria-label={mode === "edit" ? "Switch to read mode (⌘E)" : "Switch to edit mode (⌘E)"}
              aria-pressed={mode === "read"}
              className={`absolute right-2 top-2 z-20 inline-flex h-6 w-[26px] cursor-pointer items-center justify-center rounded-md border border-rule bg-card backdrop-blur-[20px] transition-colors hover:bg-hover active:translate-y-[0.5px] ${
                mode === "read" ? "text-accent" : "text-muted hover:text-card-fg"
              }`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleMode}
            >
              {mode === "read" ? IconEye : IconPencil}
            </button>
          )}
          {overlay === "notes" ? (
            <div className="flex h-full w-full flex-col overflow-hidden text-card-fg">
              <input
                ref={searchRef}
                className="border-b border-rule bg-transparent px-[18px] py-3 text-[1.05em] text-card-fg outline-none placeholder:text-muted"
                value={query}
                placeholder="Search notes…"
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelected(0);
                  setConfirmId(null);
                }}
              />
              <ul className="flex-1 list-none overflow-y-auto p-1.5">
                {filtered.length === 0 && (
                  <li className="cursor-default px-3 py-2 text-muted">
                    No notes match
                  </li>
                )}
                {filtered.map((n, i) => (
                  <li
                    key={n.id}
                    className={`group flex items-center gap-2 rounded-lg px-3 py-2${
                      i === selected
                        ? " bg-[color-mix(in_srgb,var(--accent)_16%,transparent)]"
                        : ""
                    }`}
                    onMouseEnter={() => setSelected(i)}
                  >
                    <div
                      className="min-w-0 flex-1 cursor-pointer"
                      onClick={() => openNote(n.id)}
                    >
                      <div className="truncate font-[550]">{n.title}</div>
                      {n.preview && (
                        <div className="mt-0.5 truncate text-[0.85em] text-muted">
                          {n.preview}
                        </div>
                      )}
                    </div>
                    {confirmId === n.id ? (
                      <div className="flex flex-none items-center gap-1">
                        <button
                          type="button"
                          className="cursor-pointer rounded-md bg-[#ff5f57] px-2 py-1 text-[0.75em] font-[550] text-white transition-[filter] hover:brightness-95 active:translate-y-[0.5px]"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteNote(n.id);
                          }}
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          className="cursor-pointer rounded-md px-2 py-1 text-[0.75em] font-[550] text-muted transition-colors hover:bg-hover hover:text-card-fg active:translate-y-[0.5px]"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmId(null);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        title="Delete note"
                        aria-label="Delete note"
                        className={`flex-none cursor-pointer rounded-md p-1 text-muted transition-colors hover:bg-hover hover:text-[#ff5f57] active:translate-y-[0.5px] group-hover:opacity-100${
                          i === selected ? " opacity-100" : " opacity-0"
                        }`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(i);
                          setConfirmId(n.id);
                        }}
                      >
                        {IconTrash}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="border-t border-rule px-3.5 py-2 text-center text-[0.75em] text-muted">
                ↵ open · ⌘N new · ⌘⌫ delete · esc close
              </div>
            </div>
          ) : overlay === "actions" ? (
            <div className="flex h-full w-full flex-col overflow-hidden text-card-fg">
              <input
                ref={searchRef}
                className="border-b border-rule bg-transparent px-[18px] py-3 text-[1.05em] text-card-fg outline-none placeholder:text-muted"
                value={query}
                placeholder="Search actions…"
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelected(0);
                }}
              />
              <ul className="flex-1 list-none overflow-y-auto p-1.5">
                {visibleActions.length === 0 && (
                  <li className="cursor-default px-3 py-2 text-muted">
                    No actions match
                  </li>
                )}
                {visibleActions.map((a, i) => (
                  <li
                    key={a.id}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2${
                      i === selected
                        ? " bg-[color-mix(in_srgb,var(--accent)_16%,transparent)]"
                        : ""
                    }`}
                    onMouseEnter={() => setSelected(i)}
                    onClick={() => a.run()}
                  >
                    <span className="truncate font-[550]">{a.label}</span>
                    <kbd className="flex-none font-sans text-[0.75em] text-muted">
                      {a.hint}
                    </kbd>
                  </li>
                ))}
              </ul>
              <div className="border-t border-rule px-3.5 py-2 text-center text-[0.75em] text-muted">
                ↵ run · esc close
              </div>
            </div>
          ) : (
            <CodeMirror
              ref={editorRef}
              className="h-full w-full"
              value={content}
              onChange={handleChange}
              extensions={editorExtensions}
              basicSetup={editorSetup}
              theme="none"
              height="100%"
              editable={mode === "edit"}
              readOnly={mode === "read"}
              placeholder={
                mode === "read"
                  ? "Nothing to read yet.\n\n⌘E to edit"
                  : "Write anything here…\n\n⌘K actions · ⌘P notes · ⌘N new · esc hide"
              }
              autoFocus
            />
          )}
        </div>

        {/* bottom — markdown formatting toolbar (editor view only) */}
        {overlay === null && (
          <footer
            ref={barRef}
            className="relative flex h-9 flex-none items-center justify-between gap-2 border-t border-rule bg-bar pl-1.5 pr-2"
            onMouseLeave={hideTip}
          >
            {/* Lives outside the scrolling row below, which would clip it. */}
            {tip && (
              <div
                ref={tipRef}
                style={{ left: tip.x, transform: "translateX(-50%)" }}
                className="pointer-events-none absolute bottom-full z-20 mb-1.5 flex items-center gap-1.5 whitespace-nowrap rounded-md border border-rule bg-card px-2 py-1 text-[0.7em] leading-none text-card-fg shadow-[0_2px_10px_rgba(0,0,0,0.16)] backdrop-blur-[20px]"
              >
                {tip.label}
                <kbd className="font-sans text-muted">{tip.hint}</kbd>
              </div>
            )}
            {mode === "read" ? (
              <div className="flex min-w-0 items-center gap-1.5 pl-1 text-[0.75em] text-muted">
                <span className="flex-none">{IconEye}</span>
                <span className="truncate">Read mode ·</span>
                <kbd className="flex-none font-sans">⌘E</kbd>
                <span className="truncate">to edit</span>
              </div>
            ) : (
            <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
              {formatTools.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-label={`${f.title} (${f.hint})`}
                  className={fmtBtn}
                  onMouseEnter={(e) => showTip(e, f.title, f.hint)}
                  onMouseLeave={hideTip}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runFormat(f.run)}
                >
                  {f.node}
                </button>
              ))}
            </div>
            )}
            <button
              type="button"
              aria-label="Actions (⌘K)"
              className="flex flex-none cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[0.75em] text-muted transition-colors hover:bg-hover hover:text-card-fg active:translate-y-[0.5px]"
              onMouseDown={(e) => e.preventDefault()}
              onClick={openActions}
            >
              Actions
              <kbd className="font-sans text-[0.95em]">⌘K</kbd>
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}

export default App;
