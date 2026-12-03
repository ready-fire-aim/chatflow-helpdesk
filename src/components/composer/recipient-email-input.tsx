"use client";

import * as React from "react";
import { Building2, User, X } from "lucide-react";
import { cn, getInitials } from "@/lib/utils";

export interface AutocompleteContact {
  email: string;
  name: string;
  companyName?: string | null;
  source: "customer" | "teammate";
}

interface RecipientEmailInputProps {
  value: string[];
  onChange: (emails: string[]) => void;
  placeholder?: string;
  multiple?: boolean;
  onSelectContact?: (contact: AutocompleteContact) => void;
  className?: string;
  inputClassName?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RecipientEmailInput({
  value,
  onChange,
  placeholder = "Type name or email...",
  multiple = true,
  onSelectContact,
  className,
  inputClassName,
}: RecipientEmailInputProps) {
  const [inputText, setInputText] = React.useState("");
  const [suggestions, setSuggestions] = React.useState<AutocompleteContact[]>([]);
  const [isOpen, setIsOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [contactNamesByEmail, setContactNamesByEmail] = React.useState<
    Record<string, string>
  >({});

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  // Close dropdown on outside click
  React.useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  // Debounced autocomplete fetch
  React.useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/customers/autocomplete?q=${encodeURIComponent(inputText.trim())}`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (Array.isArray(data?.contacts)) {
            const existingSet = new Set(value.map((e) => e.toLowerCase()));
            const filtered = (data.contacts as AutocompleteContact[]).filter(
              (c) => !existingSet.has(c.email.toLowerCase())
            );
            setSuggestions(filtered);
            setActiveIndex(0);
          }
        })
        .catch(() => {});
    }, 140);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [inputText, isOpen, value]);

  const addEmail = (rawEmail: string, contact?: AutocompleteContact) => {
    const cleaned = rawEmail.trim().replace(/^<|>$/g, "");
    if (!cleaned || !EMAIL_REGEX.test(cleaned)) return false;

    if (contact?.name) {
      setContactNamesByEmail((prev) => ({
        ...prev,
        [cleaned.toLowerCase()]: contact.name,
      }));
    }

    if (contact && onSelectContact) {
      onSelectContact(contact);
    }

    if (!multiple) {
      onChange([cleaned]);
    } else {
      const exists = value.some(
        (v) => v.toLowerCase() === cleaned.toLowerCase()
      );
      if (!exists) {
        onChange([...value, cleaned]);
      }
    }

    setInputText("");
    setActiveIndex(0);
    return true;
  };

  const removeEmail = (emailToRemove: string) => {
    onChange(
      value.filter((v) => v.toLowerCase() !== emailToRemove.toLowerCase())
    );
  };

  const handleSelectSuggestion = (contact: AutocompleteContact) => {
    addEmail(contact.email, contact);
    if (!multiple) {
      setIsOpen(false);
    } else {
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && isOpen && suggestions.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => Math.min(prev + 1, suggestions.length - 1));
      return;
    }

    if (e.key === "ArrowUp" && isOpen && suggestions.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => Math.max(prev - 1, 0));
      return;
    }

    if (e.key === "Escape") {
      setIsOpen(false);
      return;
    }

    if (e.key === "Enter" || e.key === "Tab" || e.key === ",") {
      if (isOpen && suggestions.length > 0 && e.key !== ",") {
        if (inputText.trim() || e.key === "Enter") {
          e.preventDefault();
          handleSelectSuggestion(suggestions[activeIndex]);
          return;
        }
      }

      if (inputText.trim()) {
        const committed = addEmail(inputText.replace(/,$/, ""));
        if (committed) {
          e.preventDefault();
          return;
        }
      }
      if (e.key === "Enter" || e.key === ",") {
        e.preventDefault();
      }
      return;
    }

    if (e.key === "Backspace" && !inputText && value.length > 0) {
      e.preventDefault();
      onChange(value.slice(0, -1));
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!pasted) return;
    if (pasted.includes(",") || pasted.includes(";") || pasted.includes("\n")) {
      e.preventDefault();
      const parts = pasted
        .split(/[,;\n]+/)
        .map((p) => p.trim())
        .filter((p) => EMAIL_REGEX.test(p));
      if (parts.length > 0) {
        if (!multiple) {
          onChange([parts[0]]);
        } else {
          const existing = new Set(value.map((v) => v.toLowerCase()));
          const next = [...value];
          for (const p of parts) {
            if (!existing.has(p.toLowerCase())) {
              existing.add(p.toLowerCase());
              next.push(p);
            }
          }
          onChange(next);
        }
      }
    }
  };

  return (
    <div ref={containerRef} className={cn("relative w-full", className)}>
      <div
        onClick={() => inputRef.current?.focus()}
        className="flex min-h-[28px] w-full flex-wrap items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 focus-within:border-blue-500 cursor-text"
      >
        {value.map((email) => {
          const knownName = contactNamesByEmail[email.toLowerCase()];
          return (
            <span
              key={email}
              className="inline-flex items-center gap-1 rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 border border-blue-200"
            >
              <span className="max-w-[210px] truncate">
                {knownName ? `${knownName} <${email}>` : email}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  removeEmail(email);
                }}
                className="rounded-full text-blue-500 hover:bg-blue-100 hover:text-blue-900 cursor-pointer"
                title="Remove recipient"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}

        {(multiple || value.length === 0) && (
          <input
            ref={inputRef}
            type="text"
            value={inputText}
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              setInputText(e.target.value);
              setIsOpen(true);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onBlur={() => {
              if (inputText.trim()) {
                addEmail(inputText);
              }
            }}
            placeholder={value.length === 0 ? placeholder : ""}
            className={cn(
              "min-w-[140px] flex-1 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none",
              inputClassName
            )}
          />
        )}
      </div>

      {/* Autocomplete Suggestions Dropdown */}
      {isOpen && suggestions.length > 0 && (
        <div className="absolute left-0 top-full z-50 mt-1 max-h-56 w-full min-w-[280px] overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-xl">
          {suggestions.map((contact, idx) => (
            <button
              key={contact.email}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                handleSelectSuggestion(contact);
              }}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer",
                idx === activeIndex
                  ? "bg-blue-50 text-blue-900"
                  : "text-slate-700 hover:bg-slate-50"
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
                    contact.source === "teammate"
                      ? "bg-purple-100 text-purple-700"
                      : "bg-blue-100 text-blue-700"
                  )}
                >
                  {getInitials(contact.name)}
                </div>
                <div className="min-w-0">
                  <div className="truncate font-semibold text-slate-900">
                    {contact.name}
                  </div>
                  <div className="truncate text-[11px] text-slate-500">
                    {contact.email}
                  </div>
                </div>
              </div>

              <div className="shrink-0 flex items-center gap-1">
                {contact.companyName && (
                  <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                    <Building2 className="h-2.5 w-2.5" />
                    {contact.companyName}
                  </span>
                )}
                {contact.source === "teammate" && (
                  <span className="inline-flex items-center gap-1 rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-700">
                    <User className="h-2.5 w-2.5" />
                    Team
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
