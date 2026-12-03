"use client";

import * as React from "react";
import {
  Building2,
  Calendar,
  ChevronDown,
  Globe,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  StickyNote,
  Trash2,
  User,
  X,
  ExternalLink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConversationStatusBadge } from "@/components/layout/status-badge";
import { getInitials } from "@/lib/utils";
import type { ConversationStatus } from "@/lib/constants";

interface CustomerData {
  id: string;
  fullName: string;
  primaryEmail: string;
  companyName?: string | null;
  jobTitle?: string | null;
  phones?: Array<{ value: string; type?: string }> | null;
  city?: string | null;
  country?: string | null;
  firstContactAt?: string | null;
  totalConversationsCount?: number;
  emails?: Array<{ id: string; email: string; isPrimary: boolean }>;
  notes?: Array<{
    id: string;
    body: string;
    authorName?: string | null;
    createdAt: string;
  }>;
  conversations?: Array<{
    id: string;
    number: number;
    subject: string;
    status: string;
    createdAt: string;
  }>;
}

interface CustomerContextSidebarProps {
  customerId?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  currentConversationId: string;
  customFields?: Array<{ fieldId?: string; externalId?: string; name: string; value: string; text?: string }>;
  onSelectConversation: (id: string) => void;
}

export function CustomerContextSidebar({
  customerId,
  customerEmail,
  customerName,
  currentConversationId,
  customFields,
  onSelectConversation,
}: CustomerContextSidebarProps) {
  const [customer, setCustomer] = React.useState<CustomerData | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);

  // Add Email state
  const [showAddEmail, setShowAddEmail] = React.useState(false);
  const [newEmail, setNewEmail] = React.useState("");
  const [isAddingEmail, setIsAddingEmail] = React.useState(false);

  // Add Note state
  const [showAddNote, setShowAddNote] = React.useState(false);
  const [newNoteText, setNewNoteText] = React.useState("");
  const [isAddingNote, setIsAddingNote] = React.useState(false);

  const loadCustomerDetails = React.useCallback(() => {
    if (!customerId) return;
    setIsLoading(true);
    fetch(`/api/customers/${customerId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.customer) {
          setCustomer(data.customer);
        }
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, [customerId]);

  React.useEffect(() => {
    loadCustomerDetails();
  }, [loadCustomerDetails]);

  // Handle Add Secondary Email
  const handleAddEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || !newEmail.trim()) return;

    setIsAddingEmail(true);
    try {
      const res = await fetch(`/api/customers/${customerId}/emails`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: newEmail.trim() }),
      });
      if (res.ok) {
        setNewEmail("");
        setShowAddEmail(false);
        loadCustomerDetails();
      } else {
        const data = await res.json();
        alert(data.error || "Failed to add email.");
      }
    } catch {
      alert("Error adding email.");
    } finally {
      setIsAddingEmail(false);
    }
  };

  // Handle Delete Secondary Email
  const handleDeleteEmail = async (email: string) => {
    if (!customerId || !confirm(`Remove linked email "${email}"?`)) return;

    try {
      const res = await fetch(
        `/api/customers/${customerId}/emails?email=${encodeURIComponent(email)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        loadCustomerDetails();
      } else {
        const data = await res.json();
        alert(data.error || "Failed to remove email.");
      }
    } catch {
      alert("Error removing email.");
    }
  };

  // Handle Add Customer Note
  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || !newNoteText.trim()) return;

    setIsAddingNote(true);
    try {
      const res = await fetch(`/api/customers/${customerId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: newNoteText.trim() }),
      });
      if (res.ok) {
        setNewNoteText("");
        setShowAddNote(false);
        loadCustomerDetails();
      } else {
        const data = await res.json();
        alert(data.error || "Failed to add customer note.");
      }
    } catch {
      alert("Error adding customer note.");
    } finally {
      setIsAddingNote(false);
    }
  };

  // Handle Delete Customer Note
  const handleDeleteNote = async (noteId: string) => {
    if (!customerId || !confirm("Delete this customer note?")) return;

    try {
      const res = await fetch(
        `/api/customers/${customerId}/notes?noteId=${encodeURIComponent(noteId)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        loadCustomerDetails();
      }
    } catch {}
  };

  const displayName = customer?.fullName || customerName || "Customer";
  const displayEmail = customer?.primaryEmail || customerEmail || "";
  const otherConversations = (customer?.conversations || []).filter(
    (c) => c.id !== currentConversationId
  );

  return (
    <aside className="hidden lg:flex h-full w-72 shrink-0 flex-col border-l border-slate-200 bg-white overflow-y-auto p-4 space-y-4 select-none">
      {/* 1. Customer Profile Card */}
      <div className="flex items-start gap-3 border-b border-slate-100 pb-3.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white shadow-2xs">
          {getInitials(displayName)}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-bold text-slate-900">
            {displayName}
          </h2>
          <p className="truncate text-xs text-slate-500">
            {customer?.jobTitle || "Customer"}
          </p>
          {customer?.companyName && (
            <div className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-blue-600">
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{customer.companyName}</span>
            </div>
          )}
        </div>
      </div>

      {/* 1.5 Ticket Custom Fields (if present) */}
      {customFields && customFields.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Custom Fields
          </div>
          <div className="space-y-1">
            {customFields.map((cf, idx) => (
              <div key={cf.fieldId || cf.externalId || idx} className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 truncate">{cf.name}</span>
                <span className="font-semibold text-slate-800 truncate">{cf.text || cf.value || "—"}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Linked Email Identities (Phase 7 Multi-Email) */}
      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <span className="flex items-center gap-1.5">
            <Mail className="h-3.5 w-3.5 text-slate-400" />
            Email Identities
          </span>
          <button
            type="button"
            onClick={() => setShowAddEmail(!showAddEmail)}
            className="text-blue-600 hover:text-blue-700 cursor-pointer font-semibold"
          >
            {showAddEmail ? "Cancel" : "+ Add"}
          </button>
        </div>

        {/* Add Email Form */}
        {showAddEmail && (
          <form onSubmit={handleAddEmail} className="pt-1.5 space-y-1.5">
            <input
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="e.g. personal@gmail.com"
              className="h-7 w-full rounded border border-slate-300 bg-white px-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              autoFocus
            />
            <Button
              type="submit"
              size="sm"
              disabled={isAddingEmail || !newEmail.trim()}
              className="h-6 w-full text-[11px] bg-blue-600 hover:bg-blue-700 text-white"
            >
              {isAddingEmail ? "Linking..." : "Link Email Identity"}
            </Button>
          </form>
        )}

        <div className="space-y-1 pt-0.5">
          {customer?.emails && customer.emails.length > 0 ? (
            customer.emails.map((e) => (
              <div
                key={e.id}
                className="flex items-center justify-between text-xs text-slate-700 py-0.5"
              >
                <span className="truncate max-w-[190px]" title={e.email}>
                  {e.email}
                </span>
                {e.isPrimary ? (
                  <span className="rounded bg-slate-200 px-1 py-0.2 text-[9px] font-bold text-slate-600">
                    PRIMARY
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleDeleteEmail(e.email)}
                    className="text-slate-400 hover:text-red-600"
                    title="Remove email identity"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))
          ) : (
            <div className="text-xs text-slate-600 truncate">{displayEmail}</div>
          )}
        </div>
      </div>

      {/* 3. Persistent Customer CRM Notes */}
      <div className="space-y-2 rounded-lg border border-amber-200/80 bg-amber-50/50 p-3">
        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-amber-800">
          <span className="flex items-center gap-1.5">
            <StickyNote className="h-3.5 w-3.5 text-amber-600" />
            Customer Notes (CRM)
          </span>
          <button
            type="button"
            onClick={() => setShowAddNote(!showAddNote)}
            className="text-amber-800 hover:text-amber-900 cursor-pointer font-semibold"
          >
            {showAddNote ? "Cancel" : "+ Note"}
          </button>
        </div>

        {/* Add Note Form */}
        {showAddNote && (
          <form onSubmit={handleAddNote} className="pt-1.5 space-y-1.5">
            <textarea
              rows={2}
              value={newNoteText}
              onChange={(e) => setNewNoteText(e.target.value)}
              placeholder="Add high-level client note (VIP status, billing terms...)"
              className="w-full rounded border border-amber-300 bg-white p-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none"
              autoFocus
            />
            <Button
              type="submit"
              size="sm"
              disabled={isAddingNote || !newNoteText.trim()}
              className="h-6 w-full text-[11px] bg-amber-600 hover:bg-amber-700 text-white"
            >
              {isAddingNote ? "Saving..." : "Save Customer Note"}
            </Button>
          </form>
        )}

        <div className="space-y-2 pt-0.5 max-h-40 overflow-y-auto">
          {customer?.notes && customer.notes.length > 0 ? (
            customer.notes.map((n) => (
              <div
                key={n.id}
                className="group relative rounded border border-amber-200/60 bg-white p-2 text-xs text-slate-700 shadow-2xs"
              >
                <p className="whitespace-pre-wrap">{n.body}</p>
                <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                  <span>{n.authorName || "Agent"}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteNote(n.id)}
                    className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-600 transition-opacity"
                    title="Delete note"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))
          ) : (
            <p className="text-[11px] italic text-amber-700/70">
              No persistent notes yet. Click + Note to add one.
            </p>
          )}
        </div>
      </div>

      {/* 4. Previous Conversations Timeline */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <span className="flex items-center gap-1.5">
            <MessageSquare className="h-3.5 w-3.5 text-slate-400" />
            Previous Tickets
          </span>
          <span className="rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] font-semibold text-slate-600">
            {customer?.totalConversationsCount ?? otherConversations.length} total
          </span>
        </div>

        <div className="space-y-1.5 max-h-56 overflow-y-auto">
          {otherConversations.length > 0 ? (
            otherConversations.map((c) => (
              <div
                key={c.id}
                onClick={() => onSelectConversation(c.id)}
                className="group rounded-lg border border-slate-200 bg-slate-50/50 p-2 text-xs transition-colors hover:border-blue-300 hover:bg-blue-50/40 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="font-bold text-slate-800">#{c.number}</span>
                  <ConversationStatusBadge status={c.status as ConversationStatus} />
                </div>
                <div className="truncate text-slate-700 font-medium group-hover:text-blue-600">
                  {c.subject}
                </div>
              </div>
            ))
          ) : (
            <div className="rounded border border-dashed border-slate-200 p-3 text-center text-[11px] text-slate-400">
              No other tickets from this customer
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

