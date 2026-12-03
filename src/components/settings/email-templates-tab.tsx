"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  LayoutTemplate,
  Loader2,
  Palette,
  Plus,
  Save,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  renderEmailTemplate,
  STARTER_EMAIL_TEMPLATES,
  TEMPLATE_VARIABLE_DEFS,
  type EmailTemplateRecord,
} from "@/lib/templates/renderer";

export function EmailTemplatesTab() {
  const [templates, setTemplates] = React.useState<
    Array<EmailTemplateRecord & { id: string }>
  >([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [savedNotice, setSavedNotice] = React.useState<string | null>(null);

  // Active editor state
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [isEditorOpen, setIsEditorOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [brandColor, setBrandColor] = React.useState("#2563eb");
  const [logoUrl, setLogoUrl] = React.useState("");
  const [headerHtml, setHeaderHtml] = React.useState("");
  const [bodyWrapperHtml, setBodyWrapperHtml] = React.useState(
    STARTER_EMAIL_TEMPLATES[0].bodyWrapperHtml
  );
  const [footerHtml, setFooterHtml] = React.useState("");
  const [isDefault, setIsDefault] = React.useState(false);
  const [activeCodeField, setActiveCodeField] = React.useState<
    "header" | "wrapper" | "footer"
  >("header");

  const loadTemplates = React.useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/email-templates");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load templates.");
      setTemplates(data.templates || []);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load email templates."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const openPresetOrNew = (preset?: EmailTemplateRecord) => {
    const src = preset || STARTER_EMAIL_TEMPLATES[0];
    setEditingId(null);
    setName(preset ? `${src.name}` : "Custom Branded Template");
    setDescription(src.description || "");
    setBrandColor(src.brandColor || "#2563eb");
    setLogoUrl(src.logoUrl || "");
    setHeaderHtml(src.headerHtml || "");
    setBodyWrapperHtml(src.bodyWrapperHtml || "");
    setFooterHtml(src.footerHtml || "");
    setIsDefault(templates.length === 0);
    setIsEditorOpen(true);
  };

  const openEditTemplate = (tpl: EmailTemplateRecord & { id: string }) => {
    setEditingId(tpl.id);
    setName(tpl.name);
    setDescription(tpl.description || "");
    setBrandColor(tpl.brandColor || "#2563eb");
    setLogoUrl(tpl.logoUrl || "");
    setHeaderHtml(tpl.headerHtml || "");
    setBodyWrapperHtml(tpl.bodyWrapperHtml || "");
    setFooterHtml(tpl.footerHtml || "");
    setIsDefault(Boolean(tpl.isDefault));
    setIsEditorOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const url = editingId
        ? `/api/email-templates/${editingId}`
        : "/api/email-templates";
      const method = editingId ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || null,
          brandColor,
          logoUrl: logoUrl.trim() || null,
          headerHtml,
          bodyWrapperHtml,
          footerHtml,
          isDefault,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save template.");
      setIsEditorOpen(false);
      setSavedNotice("Email template saved.");
      setTimeout(() => setSavedNotice(null), 3000);
      loadTemplates();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this email template? Mailboxes using it will revert to default.")) {
      return;
    }
    try {
      const res = await fetch(`/api/email-templates/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        loadTemplates();
      }
    } catch {}
  };

  const insertVariableToken = (token: string) => {
    if (activeCodeField === "header") {
      setHeaderHtml((p) => `${p}${token}`);
    } else if (activeCodeField === "footer") {
      setFooterHtml((p) => `${p}${token}`);
    } else {
      setBodyWrapperHtml((p) => `${p}${token}`);
    }
  };

  const livePreviewHtml = React.useMemo(() => {
    return renderEmailTemplate({
      template: {
        name: name || "Preview",
        brandColor,
        logoUrl,
        headerHtml,
        bodyWrapperHtml,
        footerHtml,
      },
      bodyHtml:
        "<p>Hi {%customer.firstName%},</p><p>Thanks for reaching out about Ticket #{%conversation.number%}! Your workspace layout and branding are working smoothly.</p>",
      signatureHtml:
        "<p>Best regards,<br/><strong>{%agent.name%}</strong><br/>{%mailbox.name%}</p>",
      vars: {
        customerFirstName: "Alex",
        customerFullName: "Alex Morgan",
        customerEmail: "alex@acme.com",
        customerCompany: "Acme Inc.",
        agentName: "Waqar Haider",
        agentEmail: "support@wooninjas.com",
        mailboxName: "Support Mails",
        mailboxEmail: "support@wooninjas.com",
        organizationName: "WooNinjas",
        conversationNumber: 1874,
        conversationSubject: "Workspace Upgrade Inquiry",
      },
    });
  }, [name, brandColor, logoUrl, headerHtml, bodyWrapperHtml, footerHtml]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Email Templates &amp; Branded Layouts
          </h1>
          <p className="text-xs text-slate-500">
            Design reusable outer HTML wrappers, brand colors, logos, and dynamic variables for outbound support emails. Assign per mailbox in Mailbox Settings.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {savedNotice && (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 border border-emerald-200">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {savedNotice}
            </span>
          )}
          <Button size="sm" onClick={() => openPresetOrNew()}>
            <Plus className="h-3.5 w-3.5 mr-1" />
            New Email Template
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Editor + Live Preview Studio */}
      {isEditorOpen && (
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <LayoutTemplate className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-bold text-slate-900">
                {editingId ? "Edit Email Template" : "Create Email Template"}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsEditorOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isSaving}>
                <Save className="h-3.5 w-3.5 mr-1" />
                {isSaving ? "Saving..." : "Save Template"}
              </Button>
            </div>
          </div>

          {/* Metadata & Branding */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Template Name *
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g. WooNinjas Branded Card"
                className="h-8 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Brand Color
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={brandColor}
                  onChange={(e) => setBrandColor(e.target.value)}
                  className="h-8 w-10 rounded border border-slate-200 cursor-pointer"
                />
                <Input
                  value={brandColor}
                  onChange={(e) => setBrandColor(e.target.value)}
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Logo Image URL (Optional)
              </label>
              <Input
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://..."
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-center">
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short description of when to use this template..."
              className="h-8 text-xs"
            />
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>Set as Organization Default Email Layout</span>
            </label>
          </div>

          {/* One-Click Variable Inserter */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
              <span>Click to insert variable into active HTML box ({activeCodeField}):</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_VARIABLE_DEFS.map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() => insertVariableToken(v.token)}
                  title={v.label}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-mono text-slate-700 hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                >
                  <Sparkles className="h-2.5 w-2.5 text-blue-500" />
                  {v.token}
                </button>
              ))}
            </div>
          </div>

          {/* Split Screen: HTML Editors + Live Preview */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Header HTML
                </label>
                <textarea
                  rows={4}
                  value={headerHtml}
                  onFocus={() => setActiveCodeField("header")}
                  onChange={(e) => setHeaderHtml(e.target.value)}
                  className="w-full rounded-md border border-slate-300 p-2 font-mono text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Outer Layout Wrapper HTML (must include <code>{"{%email.body%}"}</code>)
                </label>
                <textarea
                  rows={6}
                  value={bodyWrapperHtml}
                  onFocus={() => setActiveCodeField("wrapper")}
                  onChange={(e) => setBodyWrapperHtml(e.target.value)}
                  className="w-full rounded-md border border-slate-300 p-2 font-mono text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Footer HTML
                </label>
                <textarea
                  rows={3}
                  value={footerHtml}
                  onFocus={() => setActiveCodeField("footer")}
                  onChange={(e) => setFooterHtml(e.target.value)}
                  className="w-full rounded-md border border-slate-300 p-2 font-mono text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-col">
              <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Eye className="h-3.5 w-3.5 text-blue-600" />
                <span>Live Rendered Email Preview</span>
              </div>
              <div
                className="flex-1 overflow-auto rounded-lg border border-slate-200 bg-slate-100 p-3 min-h-[340px]"
                dangerouslySetInnerHTML={{ __html: livePreviewHtml }}
              />
            </div>
          </div>
        </form>
      )}

      {/* Saved Templates List */}
      <div className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Workspace Templates ({templates.length})
        </h3>

        {isLoading ? (
          <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-10 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-600" />
            Loading email templates...
          </div>
        ) : templates.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-2">
            <Palette className="mx-auto h-7 w-7 text-slate-400" />
            <p className="text-sm font-semibold text-slate-800">
              No custom email templates created yet
            </p>
            <p className="text-xs text-slate-500">
              Outgoing emails currently send as clean unbranded HTML. Pick a starter preset below to add company branding.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-full shrink-0"
                      style={{ backgroundColor: tpl.brandColor || "#2563eb" }}
                    />
                    <span className="text-sm font-bold text-slate-900">
                      {tpl.name}
                    </span>
                    {tpl.isDefault && (
                      <Badge variant="default" className="text-[10px]">
                        <Star className="h-2.5 w-2.5 mr-1" />
                        Default
                      </Badge>
                    )}
                  </div>
                  {tpl.description && (
                    <p className="text-xs text-slate-500">{tpl.description}</p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openEditTemplate(tpl)}
                  >
                    Edit
                  </Button>
                  <button
                    type="button"
                    onClick={() => handleDelete(tpl.id)}
                    className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                    title="Delete template"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Starter Presets */}
      <div className="space-y-3 pt-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Starter Layout Presets (Click to Customize)
        </h3>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {STARTER_EMAIL_TEMPLATES.map((preset) => (
            <div
              key={preset.name}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: preset.brandColor }}
                  />
                  <span className="text-xs font-bold text-slate-900">
                    {preset.name}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  {preset.description}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openPresetOrNew(preset)}
              >
                Use This Preset
              </Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
