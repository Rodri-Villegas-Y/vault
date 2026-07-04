import { useEffect, useState } from "react";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { FieldRow } from "../components/FieldRow";
import { GeneratorPanel } from "../containers/GeneratorPanel";
import { NeonButton } from "../components/NeonButton";
import { NoteViewer } from "../components/NoteViewer";
import { strings } from "../strings";
import { useViewStore } from "../store/view";
import {
  copyField,
  createItem,
  deleteItem,
  getItem,
  updateItem,
} from "../lib/tauri";
import type { Category, ItemDetailDto } from "../types";

// Editor screen — create / edit / delete a vault item (item-management spec).
//
// Reads `editorContext` from the view store:
//   - `{ id }` → load the existing item via `get_item`, prefill its fields
//     (category is LOCKED for existing items — changing category would
//     orphan the old field set; the spec allows changing category "before
//     first save" only).
//   - `{ category }` (or nothing) → new item; category is selectable until
//     the first save.
//
// Renders a different field set per category (login/card/note). Sensitive
// fields (password, number, cvv) are masked by default with a show/hide
// toggle (delegated to <FieldRow>). The Login password row has an inline
// "Generar" trigger that opens the <GeneratorPanel>; "Usar" fills the
// password field and closes the panel.
//
// Save: validates title (required — it's the list/search key), then
// `create_item` (new) or `update_item` (existing) with the full field map.
// Delete (existing only): opens a <ConfirmDialog>, then `delete_item`.

type FieldName =
  | "title"
  | "url"
  | "username"
  | "password"
  | "notes"
  | "cardholder"
  | "number"
  | "expiry"
  | "cvv"
  | "content";

interface FieldDef {
  name: FieldName;
  label: string;
  required?: boolean;
  sensitive?: boolean;
  multiline?: boolean;
  /** Show the inline generator trigger (Login password only). */
  generator?: boolean;
}

const FIELDS: Record<Category, FieldDef[]> = {
  login: [
    { name: "title", label: strings.editor.fields.title, required: true },
    { name: "url", label: strings.editor.fields.url },
    { name: "username", label: strings.editor.fields.username },
    {
      name: "password",
      label: strings.editor.fields.password,
      sensitive: true,
      generator: true,
    },
    { name: "notes", label: strings.editor.fields.notes, multiline: true },
  ],
  card: [
    { name: "title", label: strings.editor.fields.title, required: true },
    { name: "cardholder", label: strings.editor.fields.cardholder },
    { name: "number", label: strings.editor.fields.number, sensitive: true },
    { name: "expiry", label: strings.editor.fields.expiry },
    { name: "cvv", label: strings.editor.fields.cvv, sensitive: true },
    { name: "notes", label: strings.editor.fields.notes, multiline: true },
  ],
  note: [
    { name: "title", label: strings.editor.fields.title, required: true },
    { name: "content", label: strings.editor.fields.content, multiline: true },
  ],
};

const CATEGORY_ORDER: ReadonlyArray<Category> = ["login", "card", "note"];

function categoryLabel(c: Category): string {
  if (c === "card") return strings.list.categoryCard;
  if (c === "note") return strings.list.categoryNote;
  return strings.list.categoryLogin;
}

export function Editor() {
  const navigate = useViewStore((s) => s.navigate);
  const ctx = useViewStore((s) => s.editorContext);
  const editingId = ctx?.id;
  const isNew = !editingId;

  const [category, setCategory] = useState<Category>(ctx?.category ?? "login");
  const [values, setValues] = useState<Record<string, string>>({});
  const [savedValues, setSavedValues] = useState<Record<string, string>>({});
  const [noteReadMode, setNoteReadMode] = useState<boolean>(!isNew);
  const [loading, setLoading] = useState<boolean>(!!editingId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showGenerator, setShowGenerator] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Load an existing item's decrypted fields on mount / id change. A new item
  // skips the round-trip entirely.
  useEffect(() => {
    if (!editingId) {
      setLoading(false);
      setNoteReadMode(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    getItem(editingId)
      .then((detail: ItemDetailDto) => {
        if (cancelled) return;
        setCategory(detail.category as Category);
        setValues(detail.fields);
        setSavedValues(detail.fields);
        setNoteReadMode(detail.category === "note");
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(strings.editor.errorLoad);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [editingId]);

  const existingNote = !isNew && category === "note";
  const editingExistingNote = existingNote && !noteReadMode;

  useEffect(() => {
    if (!editingExistingNote) return;
    document.getElementById("title")?.focus();
  }, [editingExistingNote]);

  function setValue(name: string, value: string) {
    setValues((prev) => ({ ...prev, [name]: value }));
  }

  async function handleSave() {
    // Title is required for every category — it's the list/search key.
    if (!(values.title ?? "").trim()) {
      setError(strings.editor.errorTitleRequired);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (isNew) {
        await createItem(category, values);
      } else {
        await updateItem(editingId!, values);
      }
      if (editingExistingNote) {
        setSavedValues(values);
        setNoteReadMode(true);
        return;
      }
      navigate("List");
    } catch {
      setError(strings.editor.errorSave);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!editingId) return;
    setError(null);
    try {
      await deleteItem(editingId);
      navigate("List");
    } catch {
      setError(strings.editor.errorDelete);
      setConfirmingDelete(false);
    }
  }

  if (loading) {
    return (
      <main className="scanlines relative flex min-h-screen items-center justify-center bg-cyber-bg font-mono">
        <p className="relative z-10 text-glow-cyan text-sm uppercase tracking-[0.4em]">
          {strings.app.loading}
        </p>
      </main>
    );
  }

  const defs = FIELDS[category];
  const showNoteReadMode = existingNote && noteReadMode;

  return (
    <main className="scanlines relative flex min-h-screen flex-col bg-cyber-bg px-6 py-8 font-mono">
      <div
        data-testid="editor-panel"
        className="panel relative z-10 mx-auto flex w-full max-w-full flex-col gap-5 p-6 md:max-w-2xl"
      >
        <h1 className="text-glow-cyan text-2xl font-bold tracking-widest">
          {isNew ? strings.editor.titleNew : strings.editor.titleEdit}
        </h1>

        <div className="flex flex-col gap-1">
          <span className="text-xs uppercase tracking-widest text-cyber-neon/70">
            {strings.editor.categoryLabel}
          </span>
          <div data-testid="editor-category-tabs" className="flex flex-wrap gap-2">
            {CATEGORY_ORDER.map((c) => {
              // Category is locked for existing items — changing it would
              // orphan the persisted field set. Selectable only for new items.
              const locked = !isNew;
              return (
                <button
                  key={c}
                  type="button"
                  disabled={locked}
                  onClick={() => setCategory(c)}
                  aria-pressed={category === c}
                  className={
                    "flex-1 border px-3 py-2 text-xs uppercase tracking-widest transition-all disabled:cursor-not-allowed disabled:opacity-50 " +
                    (category === c
                      ? "border-cyber-neon text-cyber-neon shadow-neon"
                      : "border-cyber-neon/20 text-cyber-neon/50 hover:border-cyber-neon/50")
                  }
                >
                  {categoryLabel(c)}
                </button>
              );
            })}
          </div>
        </div>

        {showNoteReadMode ? (
          <div className="flex flex-col gap-4">
            <div className="rounded border border-cyber-neon/20 bg-cyber-panel/40 px-4 py-3">
              <span className="text-xs uppercase tracking-widest text-cyber-neon/60">
                {strings.editor.fields.title}
              </span>
              <p className="mt-2 text-cyber-neon/90">{values.title}</p>
            </div>
            <NoteViewer
              content={values.content ?? ""}
              onCopyLine={(line) => navigator.clipboard.writeText(line)}
            />
          </div>
        ) : (
          defs.map((def) => (
            <div key={def.name}>
              <FieldRow
                label={def.label}
                fieldName={def.name}
                value={values[def.name] ?? ""}
                onChange={(v) => setValue(def.name, v)}
                sensitive={def.sensitive}
                multiline={def.multiline}
                required={def.required}
                invalid={
                  !!def.required && !(values[def.name] ?? "").trim() && !!error
                }
                placeholder={def.label}
                onCopy={
                  editingId
                    ? () => copyField(editingId, def.name)
                    : undefined
                }
                trailing={
                  def.generator ? (
                    <button
                      type="button"
                      onClick={() => setShowGenerator((s) => !s)}
                      className="shrink-0 border border-cyber-purple/40 bg-cyber-panel/70 px-3 text-xs uppercase tracking-widest text-cyber-purple hover:shadow-purple"
                      aria-label={strings.editor.generate}
                    >
                      {strings.editor.generate}
                    </button>
                  ) : undefined
                }
              />
              {def.generator && showGenerator && (
                <GeneratorPanel
                  onUse={(pw) => {
                    setValue("password", pw);
                    setShowGenerator(false);
                  }}
                  onCopy={(pw) => navigator.clipboard.writeText(pw)}
                />
              )}
            </div>
          ))
        )}

        {error && (
          <p role="alert" className="text-glow-magenta text-sm">
            {error}
          </p>
        )}

        <div className="flex justify-between gap-3">
          <NeonButton
            variant="ghost"
            onClick={() => {
              if (editingExistingNote) {
                setValues(savedValues);
                setNoteReadMode(true);
                return;
              }
              navigate("List");
            }}
            disabled={saving}
          >
            {strings.editor.cancel}
          </NeonButton>
          <div className="flex gap-3">
            {!isNew && (
              <NeonButton
                variant="danger"
                onClick={() => setConfirmingDelete(true)}
                disabled={saving}
              >
                {strings.editor.delete}
              </NeonButton>
            )}
            {showNoteReadMode ? (
              <NeonButton
                variant="primary"
                onClick={() => setNoteReadMode(false)}
                disabled={saving}
              >
                {strings.editor.edit}
              </NeonButton>
            ) : (
              <NeonButton
                variant="primary"
                onClick={handleSave}
                disabled={saving}
              >
                {saving ? strings.editor.saving : strings.editor.save}
              </NeonButton>
            )}
          </div>
        </div>
      </div>

      {confirmingDelete && (
        <ConfirmDialog
          title={strings.confirm.deleteTitle}
          message={strings.confirm.deleteMessage}
          confirmLabel={strings.confirm.confirm}
          cancelLabel={strings.confirm.cancel}
          onConfirm={handleDelete}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </main>
  );
}

export default Editor;
