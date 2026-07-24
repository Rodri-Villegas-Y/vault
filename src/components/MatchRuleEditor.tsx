import { useState, useCallback } from "react";
import { ChevronDown, ChevronUp, Plus, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { strings } from "../strings";
import type { MatchRules, FieldSelectors, SelectorRule, SelectorKind } from "../types";
import { NeonButton } from "./NeonButton";
import { IconButton } from "./IconButton";

type Props = {
  matchRules: string | null;
  onChange: (json: string) => void;
};

const SELECTOR_KINDS: Array<{ value: SelectorKind; label: string }> = [
  { value: "name", label: "name" },
  { value: "id", label: "id" },
  { value: "class", label: strings.matchRules.kindClass },
  { value: "autocomplete", label: "autocomplete" },
  { value: "placeholder", label: "placeholder" },
  { value: "type", label: "type" },
];

const FIELD_KEYS = ["username", "password"] as const;

function parseMatchRules(raw: string | null): MatchRules {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const result: MatchRules = {};
    for (const key of FIELD_KEYS) {
      const field = (parsed as Record<string, unknown>)[key];
      if (field && typeof field === "object" && field !== null) {
        const selectors = (field as Record<string, unknown>).selectors;
        if (Array.isArray(selectors)) {
          const valid: SelectorRule[] = [];
          for (const sel of selectors) {
            if (
              sel &&
              typeof sel === "object" &&
              typeof (sel as SelectorRule).kind === "string" &&
              typeof (sel as SelectorRule).value === "string"
            ) {
              valid.push({
                kind: (sel as SelectorRule).kind as SelectorKind,
                value: (sel as SelectorRule).value,
              });
            }
          }
          if (valid.length > 0) {
            result[key] = { selectors: valid };
          }
        }
      }
    }
    return result;
  } catch {
    return {};
  }
}

function serializeMatchRules(rules: MatchRules): string {
  const obj: Record<string, FieldSelectors> = {};
  for (const key of FIELD_KEYS) {
    const field = rules[key];
    if (field && field.selectors.length > 0) {
      obj[key] = field;
    }
  }
  return JSON.stringify(obj);
}

export function MatchRuleEditor({ matchRules, onChange }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [localRules, setLocalRules] = useState<MatchRules>(() =>
    parseMatchRules(matchRules),
  );
  const [addingFor, setAddingFor] = useState<"username" | "password" | null>(null);
  const [newKind, setNewKind] = useState<SelectorKind>("name");
  const [newValue, setNewValue] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const hasRules =
    (localRules.username?.selectors.length ?? 0) > 0 ||
    (localRules.password?.selectors.length ?? 0) > 0;

  const emitChange = useCallback(
    (rules: MatchRules) => {
      if (
        (rules.username?.selectors.length ?? 0) === 0 &&
        (rules.password?.selectors.length ?? 0) === 0
      ) {
        onChange("{}");
      } else {
        onChange(serializeMatchRules(rules));
      }
    },
    [onChange],
  );

  const handleAddSelector = useCallback(() => {
    setValidationError(null);
    if (!newValue.trim()) {
      setValidationError(strings.matchRules.validation.valueRequired);
      return;
    }
    if (!addingFor) return;

    const updated = { ...localRules };
    const existing = updated[addingFor] ?? { selectors: [] };
    const newSelector: SelectorRule = { kind: newKind, value: newValue.trim() };
    updated[addingFor] = {
      selectors: [...existing.selectors, newSelector],
    };
    setLocalRules(updated);
    emitChange(updated);
    setNewValue("");
    setNewKind("name");
    setAddingFor(null);
  }, [addingFor, newKind, newValue, localRules, emitChange]);

  const handleRemoveSelector = useCallback(
    (field: "username" | "password", index: number) => {
      const updated = { ...localRules };
      const existing = updated[field];
      if (!existing) return;
      const selectors = existing.selectors.filter((_, i) => i !== index);
      if (selectors.length === 0) {
        delete updated[field];
      } else {
        updated[field] = { selectors };
      }
      setLocalRules(updated);
      emitChange(updated);
    },
    [localRules, emitChange],
  );

  const handleMoveSelector = useCallback(
    (field: "username" | "password", index: number, direction: "up" | "down") => {
      const updated = { ...localRules };
      const existing = updated[field];
      if (!existing) return;
      const selectors = [...existing.selectors];
      const newIndex = direction === "up" ? index - 1 : index + 1;
      if (newIndex < 0 || newIndex >= selectors.length) return;
      [selectors[index], selectors[newIndex]] = [selectors[newIndex], selectors[index]];
      updated[field] = { selectors };
      setLocalRules(updated);
      emitChange(updated);
    },
    [localRules, emitChange],
  );

  const startAdd = useCallback((field: "username" | "password") => {
    setAddingFor(field);
    setNewKind("name");
    setNewValue("");
    setValidationError(null);
  }, []);

  const cancelAdd = useCallback(() => {
    setAddingFor(null);
    setNewValue("");
    setValidationError(null);
  }, []);

  return (
    <div className="flex flex-col gap-3 border border-cyber-neon/20 p-4">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex items-center justify-between text-left text-sm font-bold uppercase tracking-widest text-cyber-neon/80 hover:text-cyber-neon"
      >
        <span>{strings.matchRules.title}</span>
        {expanded ? (
          <ChevronUp className="h-4 w-4" />
        ) : (
          <ChevronDown className="h-4 w-4" />
        )}
      </button>

      {!expanded && hasRules && (
        <p className="text-xs text-cyber-neon/50">
          {strings.matchRules.description}
        </p>
      )}

      {expanded && (
        <div className="flex flex-col gap-5">
          <p className="text-xs text-cyber-neon/50">
            {strings.matchRules.description}
          </p>

          {FIELD_KEYS.map((field) => (
            <div key={field} className="flex flex-col gap-2">
              <span className="text-xs font-semibold uppercase tracking-widest text-cyber-neon/70">
                {field === "username"
                  ? strings.matchRules.fieldUsername
                  : strings.matchRules.fieldPassword}
              </span>

              {(!localRules[field] || localRules[field]!.selectors.length === 0) && (
                <p className="text-xs italic text-cyber-neon/40">
                  {strings.matchRules.empty}
                </p>
              )}

              {localRules[field]?.selectors.map((sel, idx) => (
                <div
                  key={`${field}-${idx}`}
                  className="flex items-center gap-2 rounded border border-cyber-neon/10 bg-cyber-panel/40 px-2 py-1"
                >
                  <span className="rounded bg-cyber-neon/10 px-2 py-0.5 text-xs font-mono text-cyber-neon/80">
                    {sel.kind}
                  </span>
                  <span className="flex-1 truncate font-mono text-sm text-cyber-neon/90">
                    {sel.value}
                  </span>
                  <IconButton
                    icon={<ArrowUp className="h-3 w-3" />}
                    aria-label={strings.matchRules.moveUp}
                    title={strings.matchRules.moveUp}
                    variant="ghost"
                    size="sm"
                    onClick={() => handleMoveSelector(field, idx, "up")}
                    disabled={idx === 0}
                  />
                  <IconButton
                    icon={<ArrowDown className="h-3 w-3" />}
                    aria-label={strings.matchRules.moveDown}
                    title={strings.matchRules.moveDown}
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      handleMoveSelector(field, idx, "down")
                    }
                    disabled={
                      idx === (localRules[field]?.selectors.length ?? 1) - 1
                    }
                  />
                  <IconButton
                    icon={<Trash2 className="h-3 w-3" />}
                    aria-label={strings.matchRules.removeSelector}
                    title={strings.matchRules.removeSelector}
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRemoveSelector(field, idx)}
                  />
                </div>
              ))}

              {addingFor === field ? (
                <div className="flex flex-col gap-2 rounded border border-cyber-neon/30 bg-cyber-panel/20 p-3">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-cyber-neon/60">
                      {strings.matchRules.kindLabel}
                    </label>
                    <select
                      value={newKind}
                      onChange={(e) =>
                        setNewKind(e.target.value as SelectorKind)
                      }
                      className="rounded border border-cyber-neon/30 bg-cyber-bg px-2 py-1 font-mono text-xs text-cyber-neon/90"
                      aria-label={strings.matchRules.kindLabel}
                    >
                      {SELECTOR_KINDS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                    <label className="text-xs text-cyber-neon/60">
                      {strings.matchRules.valueLabel}
                    </label>
                    <input
                      type="text"
                      value={newValue}
                      onChange={(e) => setNewValue(e.target.value)}
                      className="flex-1 rounded border border-cyber-neon/30 bg-cyber-bg px-2 py-1 font-mono text-sm text-cyber-neon/90"
                      placeholder="Ej: email"
                      aria-label={strings.matchRules.valueLabel}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleAddSelector();
                        if (e.key === "Escape") cancelAdd();
                      }}
                      // eslint-disable-next-line jsx-a11y/no-autofocus
                      autoFocus
                    />
                  </div>
                  {validationError && (
                    <p role="alert" className="text-xs text-glow-magenta">
                      {validationError}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <NeonButton
                      variant="ghost"
                      onClick={handleAddSelector}
                    >
                      {strings.matchRules.add}
                    </NeonButton>
                    <NeonButton
                      variant="ghost"
                      onClick={cancelAdd}
                    >
                      {strings.matchRules.cancelAdd}
                    </NeonButton>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => startAdd(field)}
                  className="flex items-center gap-1 self-start border border-dashed border-cyber-neon/20 px-2 py-1 text-xs text-cyber-neon/50 transition-colors hover:border-cyber-neon/50 hover:text-cyber-neon/70"
                >
                  <Plus className="h-3 w-3" />
                  {strings.matchRules.addSelector}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default MatchRuleEditor;
