"use client";

import * as React from "react";
import {
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  User,
} from "lucide-react";
import { getGroupedTimezones, getTimezoneLabel } from "@/lib/timezones";

interface UserProfileData {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  timezone: string;
  locale: string;
  roleSlug: string;
  roleName: string;
}

interface UserProfileTabProps {
  onProfileUpdated?: () => void;
}

export function UserProfileTab({ onProfileUpdated }: UserProfileTabProps) {
  const groupedTimezones = React.useMemo(() => getGroupedTimezones(), []);
  const [profile, setProfile] = React.useState<UserProfileData | null>(null);
  const [orgInfo, setOrgInfo] = React.useState<{
    name?: string;
    allowAgentPersonalSignatures?: boolean;
  } | null>(null);
  const [signatureHtml, setSignatureHtml] = React.useState("");
  const [permissions, setPermissions] = React.useState<any>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [saveSuccess, setSaveSuccess] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  // Form states
  const [name, setName] = React.useState("");
  const [timezone, setTimezone] = React.useState("UTC");
  const [locale, setLocale] = React.useState("en");
  const [imageUrl, setImageUrl] = React.useState("");
  const [isUploadingAvatar, setIsUploadingAvatar] = React.useState(false);
  const avatarInputRef = React.useRef<HTMLInputElement | null>(null);

  const handleAvatarFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    if (!["png", "jpg", "jpeg"].includes(ext)) {
      setErrorMessage("Only PNG, JPG, and JPEG images are supported.");
      return;
    }

    setIsUploadingAvatar(true);
    setErrorMessage(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/profile/avatar", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to upload avatar image");
      }
      setImageUrl(data.imageUrl);
      setProfile((prev) => (prev ? { ...prev, image: data.imageUrl } : prev));
      window.dispatchEvent(
        new CustomEvent("workspace:avatar-updated", {
          detail: { imageUrl: data.imageUrl },
        })
      );
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to upload avatar"
      );
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setIsUploadingAvatar(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/profile/avatar", { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to remove avatar");
      setImageUrl("");
      setProfile((prev) => (prev ? { ...prev, image: null } : prev));
      window.dispatchEvent(
        new CustomEvent("workspace:avatar-updated", {
          detail: { imageUrl: null },
        })
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to remove avatar"
      );
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const loadProfile = React.useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/profile");
      if (!res.ok) throw new Error("Failed to load user profile");
      const data = await res.json();
      setProfile(data.user);
      setName(data.user.name || "");
      setTimezone(data.user.timezone || "UTC");
      setLocale(data.user.locale || "en");
      setImageUrl(data.user.image || "");
      setSignatureHtml(data.signatureHtml || "");
      setPermissions(data.permissions);
      setOrgInfo(data.organization || null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Error loading profile"
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setErrorMessage(null);
    setSaveSuccess(false);

    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          timezone,
          locale,
          image: imageUrl || null,
          signatureHtml,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to update profile");
      }

      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3500);
      if (onProfileUpdated) onProfileUpdated();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Error saving profile"
      );
    } finally {
      setIsSaving(false);
    }
  };

  const insertVariable = (variable: string) => {
    setSignatureHtml((prev) => `${prev} ${variable}`);
  };

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        <span className="ml-2 text-sm text-slate-500">Loading your profile...</span>
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-6">
      {/* Top Banner / User Header */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="relative shrink-0">
            <div
              onClick={() => avatarInputRef.current?.click()}
              className="group relative flex h-16 w-16 cursor-pointer items-center justify-center rounded-full bg-blue-600 text-xl font-bold text-white shadow-sm ring-4 ring-blue-50 overflow-hidden"
              title="Click to upload profile photo (PNG, JPG, JPEG)"
            >
              {profile?.image ? (
                <img
                  src={profile.image}
                  alt={name}
                  className="h-16 w-16 rounded-full object-cover"
                />
              ) : (
                (profile?.name || "U")
                  .split(" ")
                  .map((n) => n[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()
              )}
              <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity">
                <Camera className="h-5 w-5 text-white" />
              </div>
            </div>
            <input
              ref={avatarInputRef}
              type="file"
              accept=".png,.jpg,.jpeg,image/png,image/jpeg"
              onChange={handleAvatarFileChange}
              className="hidden"
            />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">{profile?.name}</h1>
            <p className="text-sm text-slate-500">{profile?.email}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />
                {profile?.roleName || "Support Agent"}
              </span>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                <Clock className="h-3 w-3" />
                {getTimezoneLabel(profile?.timezone)}
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isUploadingAvatar}
                onClick={() => avatarInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                {isUploadingAvatar ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-blue-600" />
                )}
                <span>{profile?.image ? "Change Avatar" : "Upload Image"}</span>
              </button>
              {profile?.image && (
                <button
                  type="button"
                  disabled={isUploadingAvatar}
                  onClick={handleRemoveAvatar}
                  className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50/50 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Remove</span>
                </button>
              )}
              <span className="text-[11px] text-slate-400">
                PNG, JPG or JPEG (max 5 MB)
              </span>
            </div>
          </div>
        </div>

        {saveSuccess && (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 border border-emerald-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            Profile and signature updated!
          </div>
        )}
      </div>

      {errorMessage && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {errorMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Account Details Card */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Personal Information
            </h2>
            <p className="text-xs text-slate-500">
              Manage your display name, timezone, and regional preferences.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Full Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Email Address
              </label>
              <input
                type="email"
                value={profile?.email || ""}
                disabled
                className="mt-1 block w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500 cursor-not-allowed"
              />
              <span className="mt-1 block text-[11px] text-slate-400">
                Assigned by organization administrator.
              </span>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Timezone
              </label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                {groupedTimezones.map(([group, tzList]) => (
                  <optgroup key={group} label={group}>
                    {tzList.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Personal Agent HTML Signature Card */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Personal Email Signature
              </h2>
              <p className="text-xs text-slate-500">
                Leave empty to use the default Mailbox Signature. When configured, this overrides the Mailbox Signature for your replies.
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">
              HTML Supported
            </span>
          </div>

          {!permissions?.isAdmin && !orgInfo?.allowAgentPersonalSignatures ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-800">
              <strong>Managed by Organization Administrator:</strong> Personal email signatures are currently disabled for team members. All outbound replies automatically use the configured Mailbox Signature.
            </div>
          ) : (
            <>
              {/* Dynamic Variable helper pills */}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Insert Variable Tokens:
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    "{{agent_name}}",
                    "{{agent_email}}",
                    "{{organization_name}}",
                    "{{job_title}}",
                  ].map((token) => (
                    <button
                      key={token}
                      type="button"
                      onClick={() => insertVariable(token)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-mono text-slate-700 hover:bg-slate-100 hover:border-slate-300 transition-colors cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3 text-blue-500" />
                      {token}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Signature Code (HTML or Plain Text)
                  </label>
                  <textarea
                    rows={8}
                    value={signatureHtml}
                    onChange={(e) => setSignatureHtml(e.target.value)}
                    placeholder="<p>Best regards,<br/><strong>{{agent_name}}</strong><br/>Support Specialist</p>"
                    className="block w-full font-mono text-xs rounded-md border border-slate-300 px-3 py-2 text-slate-900 shadow-xs focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Live Preview
                  </label>
                  <div className="h-[152px] overflow-y-auto rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-800">
                    {signatureHtml ? (
                      <div
                        dangerouslySetInnerHTML={{
                          __html: signatureHtml
                            .replace(/{{agent_name}}/g, name || "Agent Name")
                            .replace(/{{agent_email}}/g, profile?.email || "agent@company.com")
                            .replace(/{{organization_name}}/g, orgInfo?.name || "Workspace")
                            .replace(/{{job_title}}/g, profile?.roleName || "Support Specialist"),
                        }}
                      />
                    ) : (
                      <p className="text-slate-400 italic">
                        Empty — outbound replies will use the default Mailbox Signature.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Roles, Permissions & Session Security */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-slate-600" />
              <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider">
                Access, Role & Session Security
              </h3>
            </div>
            <p className="text-xs text-slate-600">
              You are signed in as an active{" "}
              <strong className="text-slate-900">{profile?.roleName}</strong>.
              {permissions?.isAdmin ? (
                <span className="ml-1 text-blue-700 font-medium">
                  You have full Administrator privileges across all inboxes, team members, and settings.
                </span>
              ) : (
                <span className="ml-1 text-slate-500">
                  Administrative settings (such as Mailbox setup, Team Invitations, and Seat Limits) are restricted. Contact your Administrator to request additional permissions.
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await fetch("/api/auth/me?all=true", { method: "DELETE" }).catch(() => {});
              window.location.href = "/login";
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out All Devices</span>
          </button>
        </div>

        {/* Save Button */}
        <div className="flex justify-end gap-3 pt-2">
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50 cursor-pointer"
          >
            {isSaving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving Changes...
              </>
            ) : (
              <>
                <Check className="h-4 w-4" />
                Save Profile & Signature
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

