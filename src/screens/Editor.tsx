import { useEffect, useState } from "react";
import { Eye, EyeOff, RefreshCw } from "lucide-react";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { CopyButton } from "../components/CopyButton";
import { FieldRow } from "../components/FieldRow";
import { MatchRuleEditor } from "../components/MatchRuleEditor";
import { GeneratorPanel } from "../containers/GeneratorPanel";
import { IconButton } from "../components/IconButton";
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
import { cardBrandIcon, detectCardBrand } from "../lib/cardBrand";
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
  const [readMode, setReadMode] = useState<boolean>(!isNew);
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
      setReadMode(false);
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
        setReadMode(true); // ALL existing items open in VIEW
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
  const showReadMode = !isNew && readMode;
  const noteReadMode = showReadMode && category === "note";

  useEffect(() => {
    const editingExisting = !isNew && !readMode && category === "note";
    if (!editingExisting) return;
    document.getElementById("title")?.focus();
  }, [isNew, readMode, category]);

  // AD-06: Escape key handler — gated on !confirmingDelete
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (confirmingDelete) return; // ConfirmDialog owns Escape
      if (!isNew && !readMode) {
        // Existing item in EDIT → revert to VIEW (no navigate)
        setValues(savedValues);
        setReadMode(true);
        return;
      }
      // VIEW mode (any category, existing) OR new unsaved → List
      navigate("List");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [readMode, confirmingDelete, isNew, savedValues, navigate]);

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
      if (existingNote) {
        setSavedValues(values);
        setReadMode(true);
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

  // AD-05: note fullscreen layout. Note read mode uses tighter padding so the
  // many small lines of a notes-file don't drown in vertical whitespace; the
  // edit mode keeps the roomy default because it hosts the form fields.
  const panelPadding = noteReadMode ? "p-4" : "p-6";
  const panelWidth = category === "note" ? "md:max-w-6xl md:px-8" : "md:max-w-2xl";

  return (
    <main className="scanlines relative flex min-h-screen flex-col bg-cyber-bg px-6 py-8 font-mono">
      <div
        data-testid="editor-panel"
        className={`panel relative z-10 mx-auto flex w-full max-w-full flex-col gap-5 ${panelPadding} ${panelWidth}`}
      >
        <h1 className="text-glow-cyan text-2xl font-bold tracking-widest">
          {isNew ? strings.editor.titleNew : showReadMode ? values.title : strings.editor.titleEdit}
        </h1>

        {isNew && (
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
        )}

        {noteReadMode ? (
          <div className="flex flex-col gap-2">
            <NoteViewer
              content={values.content ?? ""}
              onCopyLine={(line) => navigator.clipboard.writeText(line)}
            />
          </div>
        ) : showReadMode && category === "login" ? (
          <ReadFieldList category="login" values={values} editingId={editingId} />
        ) : showReadMode && category === "card" ? (
          <ReadFieldList category="card" values={values} editingId={editingId} />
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
                    <IconButton
                      icon={<RefreshCw className="h-4 w-4" />}
                      aria-label={strings.editor.generate}
                      title={strings.editor.generate}
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowGenerator((s) => !s)}
                    />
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

        {/* Match rules editor — only for Login items, only in edit mode */}
        {category === "login" && !showReadMode && (
          <MatchRuleEditor
            matchRules={values.match_rules ?? null}
            onChange={(json) => setValue("match_rules", json)}
          />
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
              if (!isNew && !readMode) {
                setValues(savedValues);
                setReadMode(true);
                return;
              }
              navigate("List");
            }}
            disabled={saving}
          >
            {showReadMode ? strings.editor.back : strings.editor.cancel}
          </NeonButton>
          <div className="flex gap-3">
            {!isNew && !readMode && (
              <NeonButton
                variant="danger"
                onClick={() => setConfirmingDelete(true)}
                disabled={saving}
              >
                {strings.editor.delete}
              </NeonButton>
            )}
            {showReadMode ? (
              <NeonButton
                variant="primary"
                onClick={() => setReadMode(false)}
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

// ----------------------------------------------------------------
// ReadFieldList — VIEW-mode read-only renderer for Login and Card.
// ----------------------------------------------------------------

const READ_FIELDS: Record<
  Category,
  Array<{ name: string; label: string; sensitive?: boolean; brand?: boolean }>
> = {
  login: [
    { name: "url", label: strings.editor.fields.url },
    { name: "username", label: strings.editor.fields.username },
    { name: "password", label: strings.editor.fields.password, sensitive: true },
    { name: "notes", label: strings.editor.fields.notes },
  ],
  card: [
    { name: "number", label: strings.editor.fields.number, sensitive: true, brand: true },
    { name: "cardholder", label: strings.editor.fields.cardholder },
    { name: "expiry", label: strings.editor.fields.expiry },
    { name: "cvv", label: strings.editor.fields.cvv, sensitive: true },
    { name: "notes", label: strings.editor.fields.notes },
  ],
  note: [],
};

function ReadFieldList({
  category,
  values,
  editingId,
}: {
  category: "login" | "card";
  values: Record<string, string>;
  editingId?: string;
}) {
  const defs = READ_FIELDS[category];
  return (
    <div className="flex flex-col gap-4">
      {defs.map((def) => (
        <ReadField
          key={def.name}
          label={def.label}
          value={values[def.name] ?? ""}
          sensitive={def.sensitive}
          brand={def.brand}
          fieldName={def.name}
          editingId={editingId}
        />
      ))}
    </div>
  );
}

function ReadField({
  label,
  value,
  sensitive = false,
  brand = false,
  fieldName,
  editingId,
}: {
  label: string;
  value: string;
  sensitive?: boolean;
  brand?: boolean;
  fieldName: string;
  editingId?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const displayValue = sensitive && !revealed ? "••••••••" : value;

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs uppercase tracking-widest text-cyber-neon/70">
        {label}
      </span>
      <div className="flex items-stretch gap-2">
        {brand ? (
          <span className="flex flex-1 items-center gap-2 rounded border border-cyber-neon/20 bg-cyber-panel/60 px-3 py-2 text-sm text-cyber-neon/90">
            <img
              src={cardBrandIcon(detectCardBrand(value))}
              alt="Card brand"
              className="h-6 w-10 shrink-0 rounded-sm border border-cyber-neon/20 object-contain"
            />
            <span>{displayValue}</span>
          </span>
        ) : (
          <span className="flex min-h-10 flex-1 items-center border border-cyber-neon/30 bg-cyber-panel/60 px-4 py-2 font-mono text-sm text-cyber-neon/90">
            {displayValue}
          </span>
        )}
        {sensitive && (
          <IconButton
            icon={revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            aria-label={revealed ? "Ocultar" : "Mostrar"}
            title={revealed ? "Ocultar" : "Mostrar"}
            variant="ghost"
            size="sm"
            onClick={() => setRevealed((r) => !r)}
          />
        )}
        {editingId && (
          <CopyButton
            onCopy={() => copyField(editingId, fieldName)}
            ariaLabel={strings.copy.aria}
          />
        )}
      </div>
    </div>
  );
}

export default Editor;
