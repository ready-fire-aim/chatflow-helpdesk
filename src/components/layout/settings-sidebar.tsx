"use client";

import * as React from "react";
import {
  ArrowRightLeft,
  Building2,
  Database,
  LayoutTemplate,
  Mail,
  ShieldCheck,
  Sparkles,
  Timer,
  UserCircle,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const SETTINGS_TABS = [
  {
    id: "profile",
    label: "My Profile & Signatures",
    icon: UserCircle,
    section: "account",
    adminOnly: false,
  },
  {
    id: "saved-replies",
    label: "Tags & Saved Replies",
    icon: Sparkles,
    section: "account",
    adminOnly: false,
  },
  {
    id: "team",
    label: "Team Members & Invitations",
    icon: Users,
    section: "admin",
    adminOnly: true,
    permissionCode: "team.manage",
  },
  {
    id: "mailboxes",
    label: "Google Workspace Mailboxes",
    icon: Mail,
    section: "admin",
    adminOnly: true,
    permissionCode: "mailboxes.manage",
  },
  {
    id: "email-templates",
    label: "Email Templates & Branding",
    icon: LayoutTemplate,
    section: "admin",
    adminOnly: true,
    permissionCode: "mailboxes.manage",
  },
  {
    id: "tenants",
    label: "Organizations & Seat Limits",
    icon: Building2,
    section: "admin",
    adminOnly: true,
    permissionCode: "organization.manage",
  },
  {
    id: "roles",
    label: "Roles & RBAC (5 Roles)",
    icon: ShieldCheck,
    section: "admin",
    adminOnly: true,
    permissionCode: "roles.manage",
  },
  {
    id: "migration",
    label: "Help Scout & FreeScout Migration",
    icon: ArrowRightLeft,
    section: "admin",
    adminOnly: true,
    permissionCode: "migration.manage",
  },
  {
    id: "sla",
    label: "SLA Policies & Calendars",
    icon: Timer,
    section: "admin",
    adminOnly: true,
    permissionCode: "workflows.manage",
  },
  {
    id: "system",
    label: "Native Postgres & Audit Logs",
    icon: Database,
    section: "admin",
    adminOnly: true,
    permissionCode: "system.manage",
  },
] as const;

export type SettingsTabId = (typeof SETTINGS_TABS)[number]["id"];

interface SettingsSidebarProps {
  activeTab: string;
  onSelectTab: (tabId: string) => void;
  isAdmin?: boolean;
  userPermissions?: Record<string, boolean>;
}

export function SettingsSidebar({
  activeTab,
  onSelectTab,
  isAdmin = false,
  userPermissions = {},
}: SettingsSidebarProps) {
  const isTabVisible = (tab: (typeof SETTINGS_TABS)[number]) => {
    if (!tab.adminOnly) return true;
    if (isAdmin) return true;
    if (tab.permissionCode && userPermissions[tab.permissionCode]) return true;
    return false;
  };

  const accountTabs = SETTINGS_TABS.filter(
    (t) => t.section === "account" && isTabVisible(t)
  );
  const adminTabs = SETTINGS_TABS.filter(
    (t) => t.section === "admin" && isTabVisible(t)
  );

  return (
    <aside className="w-64 shrink-0 border-r border-slate-200 bg-white p-3 space-y-4 select-none">
      <div>
        <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Account & Preferences
        </div>
        <div className="space-y-0.5">
          {accountTabs.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer",
                  isSelected
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "text-slate-600 hover:bg-slate-100"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isSelected ? "text-blue-600" : "text-slate-400"
                  )}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {adminTabs.length > 0 && (
        <div>
          <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Platform Administration
          </div>
          <div className="space-y-0.5">
            {adminTabs.map((tab) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer",
                    isSelected
                      ? "bg-blue-50 text-blue-700 font-semibold"
                      : "text-slate-600 hover:bg-slate-100"
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      isSelected ? "text-blue-600" : "text-slate-400"
                    )}
                  />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
