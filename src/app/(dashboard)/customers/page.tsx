"use client";

import * as React from "react";
import Link from "next/link";
import {
  Building2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitMerge,
  Mail,
  Plus,
  Search,
  StickyNote,
  User,
  Users,
  X,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { getInitials } from "@/lib/utils";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { getCached, invalidateCached, setCached } from "@/lib/client-cache";

interface LiveCustomer {
  id: string;
  fullName: string;
  firstName?: string | null;
  lastName?: string | null;
  primaryEmail: string;
  companyName?: string | null;
  jobTitle?: string | null;
  totalConversationsCount: number;
  openConversationsCount: number;
  closedConversationsCount: number;
  lastContactAt?: string | null;
  createdAt: string;
  emails: string[];
}

export default function CustomersPage() {
  const { currentUser } = useWorkspace();
  const isAdmin =
    currentUser?.role?.toLowerCase().includes("admin") ||
    currentUser?.roleSlug === "admin";
  const canManageCustomers =
    isAdmin || Boolean(currentUser?.permissions?.["customers.manage"]);

  const [activeCrmTab, setActiveCrmTab] = React.useState<"contacts" | "companies">("contacts");
  const [customers, setCustomers] = React.useState<LiveCustomer[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [totalCount, setTotalCount] = React.useState(0);

  // Companies state (Client Organizations)
  const [companies, setCompanies] = React.useState<any[]>([]);
  const [companiesTotalCount, setCompaniesTotalCount] = React.useState(0);
  const [isLoadingCompanies, setIsLoadingCompanies] = React.useState(false);
  const [companySearch, setCompanySearch] = React.useState("");
  const [companyPage, setCompanyPage] = React.useState(1);
  const [companyTotalPages, setCompanyTotalPages] = React.useState(1);

  // New Customer Modal
  const [showNewModal, setShowNewModal] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newEmail, setNewEmail] = React.useState("");
  const [newCompany, setNewCompany] = React.useState("");
  const [newTitle, setNewTitle] = React.useState("");
  const [isCreating, setIsCreating] = React.useState(false);

  // Merge Customers Modal
  const [showMergeModal, setShowMergeModal] = React.useState(false);
  const [targetCustomerId, setTargetCustomerId] = React.useState("");
  const [sourceCustomerId, setSourceCustomerId] = React.useState("");
  const [isMerging, setIsMerging] = React.useState(false);

  // Customer Detail Drawer Modal
  const [selectedCustomer, setSelectedCustomer] = React.useState<LiveCustomer | null>(null);
  const [customerDetail, setCustomerDetail] = React.useState<{
    emails: Array<{ id: string; email: string; isPrimary: boolean }>;
    notes: Array<{
      id: string;
      body: string;
      authorName: string | null;
      createdAt: string;
    }>;
    conversations: Array<{
      id: string;
      number: number;
      subject: string;
      status: string;
      createdAt: string;
    }>;
  } | null>(null);
  const [newSecondaryEmail, setNewSecondaryEmail] = React.useState("");
  const [newCrmNote, setNewCrmNote] = React.useState("");

  const loadSelectedCustomerDetail = React.useCallback(
    (customerId: string, options?: { force?: boolean }) => {
      const cacheKey = `customer_detail:${customerId}`;
      if (options?.force) {
        invalidateCached(cacheKey);
      } else {
        const cached = getCached<{
          emails: Array<{ id: string; email: string; isPrimary: boolean }>;
          notes: Array<{
            id: string;
            body: string;
            authorName: string | null;
            createdAt: string;
          }>;
          conversations: Array<{
            id: string;
            number: number;
            subject: string;
            status: string;
            createdAt: string;
          }>;
        }>(cacheKey, 15_000);
        if (cached) {
          setCustomerDetail(cached.data);
          if (cached.isFresh) return;
        }
      }
      fetch(`/api/customers/${customerId}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.customer) {
            const detail = {
              emails: data.customer.emails || [],
              notes: data.customer.notes || [],
              conversations: data.customer.conversations || [],
            };
            setCached(cacheKey, detail);
            setCustomerDetail(detail);
          }
        })
        .catch(() => {});
    },
    []
  );

  React.useEffect(() => {
    if (selectedCustomer?.id) {
      setCustomerDetail(null);
      setNewSecondaryEmail("");
      setNewCrmNote("");
      loadSelectedCustomerDetail(selectedCustomer.id);
    } else {
      setCustomerDetail(null);
    }
  }, [selectedCustomer?.id, loadSelectedCustomerDetail]);

  const handleAddCustomerEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || !newSecondaryEmail.trim()) return;
    const res = await fetch(`/api/customers/${selectedCustomer.id}/emails`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: newSecondaryEmail.trim().toLowerCase() }),
    });
    const data = await res.json();
    if (res.ok) {
      setNewSecondaryEmail("");
      loadSelectedCustomerDetail(selectedCustomer.id, { force: true });
      loadCustomers({ force: true });
    } else {
      alert(data.error || "Failed to link email.");
    }
  };

  const handleAddCustomerNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || !newCrmNote.trim()) return;
    const res = await fetch(`/api/customers/${selectedCustomer.id}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: newCrmNote.trim() }),
    });
    if (res.ok) {
      setNewCrmNote("");
      loadSelectedCustomerDetail(selectedCustomer.id, { force: true });
    }
  };

  const loadCustomers = React.useCallback((options?: { force?: boolean }) => {
    const params = new URLSearchParams({
      page: String(page),
      limit: "25",
    });
    if (search.trim()) params.set("q", search.trim());

    const cacheKey = `customers_list:${params.toString()}`;
    if (options?.force) {
      invalidateCached("customers_list:");
    }
    const cached = !options?.force
      ? getCached<{
          customers: LiveCustomer[];
          totalPages: number;
          total: number;
        }>(cacheKey, 15_000)
      : null;

    if (cached) {
      setCustomers(cached.data.customers);
      setTotalPages(cached.data.totalPages);
      setTotalCount(cached.data.total);
      setIsLoading(false);
      if (cached.isFresh) return;
    } else if (!options?.force) {
      setIsLoading(true);
    }

    fetch(`/api/customers?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.customers) {
          setCached(cacheKey, {
            customers: data.customers,
            totalPages: data.totalPages || 1,
            total: data.total || 0,
          });
          setCustomers(data.customers);
          setTotalPages(data.totalPages || 1);
          setTotalCount(data.total || 0);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cached) setIsLoading(false);
      });
  }, [page, search]);

  const loadCompanies = React.useCallback((options?: { force?: boolean }) => {
    const params = new URLSearchParams({
      page: String(companyPage),
      limit: "25",
    });
    if (companySearch.trim()) params.set("q", companySearch.trim());

    const cacheKey = `companies_list:${params.toString()}`;
    if (options?.force) {
      invalidateCached("companies_list:");
    }
    const cached = !options?.force
      ? getCached<{
          companies: any[];
          total: number;
          totalPages: number;
        }>(cacheKey, 15_000)
      : null;

    if (cached) {
      setCompanies(cached.data.companies);
      setCompaniesTotalCount(cached.data.total);
      setCompanyTotalPages(cached.data.totalPages);
      setIsLoadingCompanies(false);
      if (cached.isFresh) return;
    } else if (!options?.force) {
      setIsLoadingCompanies(true);
    }

    fetch(`/api/customers/companies?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setCached(cacheKey, {
            companies: data.companies || [],
            total: data.pagination?.total || 0,
            totalPages: data.pagination?.totalPages || 1,
          });
          setCompanies(data.companies || []);
          setCompaniesTotalCount(data.pagination?.total || 0);
          setCompanyTotalPages(data.pagination?.totalPages || 1);
        }
      })
      .catch((err) => console.error("Error loading companies:", err))
      .finally(() => {
        if (!cached) setIsLoadingCompanies(false);
      });
  }, [companyPage, companySearch]);

  React.useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  React.useEffect(() => {
    loadCompanies();
  }, [loadCompanies]);

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newEmail.trim()) return;

    setIsCreating(true);
    try {
      const res = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: newName.trim(),
          primaryEmail: newEmail.trim().toLowerCase(),
          companyName: newCompany.trim() || null,
          jobTitle: newTitle.trim() || null,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        setShowNewModal(false);
        setNewName("");
        setNewEmail("");
        setNewCompany("");
        setNewTitle("");
        loadCustomers({ force: true });
      } else {
        alert(data.error || "Failed to create customer.");
      }
    } catch {
      alert("Network error while creating customer.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleMergeCustomers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetCustomerId || !sourceCustomerId) return;
    if (targetCustomerId === sourceCustomerId) {
      alert("Please select two different customer records.");
      return;
    }

    setIsMerging(true);
    try {
      const res = await fetch("/api/customers/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetCustomerId, sourceCustomerId }),
      });

      const data = await res.json();
      if (res.ok) {
        setShowMergeModal(false);
        setTargetCustomerId("");
        setSourceCustomerId("");
        loadCustomers({ force: true });
        alert("Customers successfully merged!");
      } else {
        alert(data.error || "Failed to merge customers.");
      }
    } catch {
      alert("Network error while merging customers.");
    } finally {
      setIsMerging(false);
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-slate-50 p-6 select-none">
      <div className="mx-auto w-full max-w-6xl space-y-5">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              Customer Directory
            </h1>
            <p className="text-xs text-slate-500">
              Multi-tenant customer profiles, multiple email identities, company associations, and merge logs.
            </p>
          </div>
          {canManageCustomers && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowMergeModal(true)}
                className="text-xs font-semibold text-slate-700"
              >
                <GitMerge className="h-3.5 w-3.5 mr-1" />
                Merge Identities
              </Button>
              <Button
                size="sm"
                onClick={() => setShowNewModal(true)}
                className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                New Customer
              </Button>
            </div>
          )}
        </div>

        {/* Help Scout Dual-Tab Switcher: Contacts vs Companies */}
        <div className="flex items-center gap-1 border-b border-slate-200">
          <button
            type="button"
            onClick={() => setActiveCrmTab("contacts")}
            className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition-all ${
              activeCrmTab === "contacts"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <Users className="h-4 w-4" />
            Contacts ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveCrmTab("companies")}
            className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition-all ${
              activeCrmTab === "companies"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <Building2 className="h-4 w-4" />
            Companies ({companiesTotalCount})
          </button>
        </div>

        {activeCrmTab === "companies" ? (
          /* Companies Table (Client Organizations) */
          <div className="rounded-xl border border-slate-200 bg-white shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-3.5">
              <div className="relative w-80">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={companySearch}
                  onChange={(e) => {
                    setCompanySearch(e.target.value);
                    setCompanyPage(1);
                  }}
                  placeholder="Search companies by name or domain..."
                  className="h-8 w-full rounded border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
              <span className="text-xs text-slate-500 font-medium">
                Showing {companies.length} of {companiesTotalCount} client companies
              </span>
            </div>

            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">Domains</th>
                  <th className="px-4 py-3">Industry &amp; Location</th>
                  <th className="px-4 py-3">Website</th>
                  <th className="px-4 py-3">Notes / Description</th>
                  <th className="px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoadingCompanies ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-xs text-slate-400">
                      Loading client companies from PostgreSQL...
                    </td>
                  </tr>
                ) : companies.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-12 text-center space-y-2">
                      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                        <Building2 className="h-5 w-5" />
                      </div>
                      <div className="text-sm font-semibold text-slate-700">
                        No client companies found
                      </div>
                      <p className="text-xs text-slate-400 max-w-sm mx-auto">
                        Client companies will appear here once imported from Help Scout or when customer organizations are linked.
                      </p>
                    </td>
                  </tr>
                ) : (
                  companies.map((comp) => (
                    <tr key={comp.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-xs font-bold text-blue-700">
                            <Building2 className="h-4 w-4" />
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900">{comp.name}</div>
                            {comp.domain && (
                              <div className="text-[11px] text-slate-400">{comp.domain}</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600">
                        {Array.isArray(comp.domains) && comp.domains.length > 0
                          ? comp.domains.join(", ")
                          : comp.domain || "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {[comp.industry, comp.location].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td className="px-4 py-3">
                        {comp.website ? (
                          <a
                            href={
                              comp.website.startsWith("http")
                                ? comp.website
                                : `https://${comp.website}`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                          >
                            <span>{comp.website.replace(/^https?:\/\//, "")}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-500 max-w-xs truncate">
                        {comp.description || comp.notes || "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-400">
                        {new Date(comp.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            {companyTotalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs text-slate-500">
                <span>
                  Page {companyPage} of {companyTotalPages}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={companyPage <= 1}
                    onClick={() => setCompanyPage((p) => Math.max(1, p - 1))}
                    className="h-7 px-2"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={companyPage >= companyTotalPages}
                    onClick={() =>
                      setCompanyPage((p) => Math.min(companyTotalPages, p + 1))
                    }
                    className="h-7 px-2"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Search & Stats Bar */
          <div className="rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-3.5">
            <div className="relative w-80">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by name, email, or company..."
                className="h-8 w-full rounded border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
            <span className="text-xs text-slate-500 font-medium">
              Showing {customers.length} of {totalCount} customers
            </span>
          </div>

          {/* Customer Table */}
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Linked Email Identities</th>
                <th className="px-4 py-3">Company</th>
                <th className="px-4 py-3">Tickets</th>
                <th className="px-4 py-3">Last Contact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-xs text-slate-400">
                    Loading customer profiles from PostgreSQL...
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-12 text-center space-y-2">
                    <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                      <Users className="h-5 w-5" />
                    </div>
                    <div className="text-sm font-semibold text-slate-700">
                      No customers found
                    </div>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto">
                      Customers are automatically created when inbound emails or contact forms arrive, or you can add one manually.
                    </p>
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => setSelectedCustomer(c)}
                    className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white shadow-2xs">
                          {getInitials(c.fullName)}
                        </div>
                        <div>
                          <div className="font-semibold text-slate-900">
                            {c.fullName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {c.jobTitle || "Customer"}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-slate-700">
                        <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="font-medium">{c.primaryEmail}</span>
                        {c.emails.length > 1 && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] font-semibold text-slate-600">
                            +{c.emails.length - 1} more
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {c.companyName ? (
                        <div className="flex items-center gap-1.5 font-medium text-slate-700">
                          <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                          <span>{c.companyName}</span>
                        </div>
                      ) : (
                        <span className="text-slate-400 italic">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="secondary">
                          {c.totalConversationsCount} total
                        </Badge>
                        {c.openConversationsCount > 0 && (
                          <Badge variant="success">
                            {c.openConversationsCount} open
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {c.lastContactAt
                        ? new Date(c.lastContactAt).toLocaleDateString()
                        : "Never"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {/* Pagination Footer */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs text-slate-500">
              <span>
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-7 px-2"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-7 px-2"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>

      {/* New Customer Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-xl animate-in fade-in zoom-in-95 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Create New Customer
              </h3>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomer} className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Bruce Wayne"
                  className="mt-1 h-8 w-full rounded border border-slate-200 px-2.5 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700">
                  Primary Email *
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="e.g. bruce@waynecorp.com"
                  className="mt-1 h-8 w-full rounded border border-slate-200 px-2.5 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700">
                  Company Name
                </label>
                <input
                  type="text"
                  value={newCompany}
                  onChange={(e) => setNewCompany(e.target.value)}
                  placeholder="e.g. Wayne Enterprises"
                  className="mt-1 h-8 w-full rounded border border-slate-200 px-2.5 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700">
                  Job Title
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. CEO"
                  className="mt-1 h-8 w-full rounded border border-slate-200 px-2.5 text-xs focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowNewModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isCreating}
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                >
                  {isCreating ? "Saving..." : "Create Customer"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Merge Customers Modal */}
      {showMergeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-5 shadow-xl animate-in fade-in zoom-in-95 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <GitMerge className="h-4 w-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Merge Duplicate Customer Records
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Merging will reassign all conversations, linked emails, and CRM notes from the secondary customer into the primary customer. An audit snapshot is recorded in merge logs.
            </p>

            <form onSubmit={handleMergeCustomers} className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">
                  Primary Customer (Keep this profile) *
                </label>
                <select
                  required
                  value={targetCustomerId}
                  onChange={(e) => setTargetCustomerId(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs focus:border-blue-500 focus:outline-none"
                >
                  <option value="">Select primary customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.primaryEmail})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700">
                  Secondary Customer (To be merged and removed) *
                </label>
                <select
                  required
                  value={sourceCustomerId}
                  onChange={(e) => setSourceCustomerId(e.target.value)}
                  className="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs focus:border-blue-500 focus:outline-none"
                >
                  <option value="">Select secondary customer...</option>
                  {customers
                    .filter((c) => c.id !== targetCustomerId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} ({c.primaryEmail})
                      </option>
                    ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowMergeModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isMerging || !targetCustomerId || !sourceCustomerId}
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                >
                  {isMerging ? "Merging..." : "Merge Customer Profiles"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Quick-View Modal / Drawer */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 shadow-xl animate-in fade-in zoom-in-95 space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-sm font-bold text-white shadow-2xs">
                  {getInitials(selectedCustomer.fullName)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {selectedCustomer.fullName}
                  </h3>
                  <div className="text-xs text-slate-500">
                    {selectedCustomer.jobTitle || "Customer"} ·{" "}
                    {selectedCustomer.companyName || "No Company"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              {/* Linked Emails + Add Secondary Email */}
              <div className="space-y-2">
                <span className="font-semibold text-slate-600">
                  Linked Email Identities:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(customerDetail?.emails && customerDetail.emails.length > 0
                    ? customerDetail.emails.map((item) => item.email)
                    : selectedCustomer.emails
                  ).map((e) => (
                    <span
                      key={e}
                      className="rounded bg-slate-100 px-2 py-0.5 text-slate-700 font-medium"
                    >
                      {e}
                    </span>
                  ))}
                </div>
                <form
                  onSubmit={handleAddCustomerEmail}
                  className="flex items-center gap-2 pt-1"
                >
                  <Input
                    type="email"
                    value={newSecondaryEmail}
                    onChange={(e) => setNewSecondaryEmail(e.target.value)}
                    placeholder="Link secondary email address..."
                    className="h-7 text-xs"
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    disabled={!newSecondaryEmail.trim()}
                    className="h-7 text-xs"
                  >
                    <Plus className="h-3 w-3 mr-1" />
                    Add
                  </Button>
                </form>
              </div>

              {/* Phones, Chats & Address (from Help Scout CRM / Local Profile) */}
              {((customerDetail as any)?.phones?.length > 0 ||
                (customerDetail as any)?.chats?.length > 0 ||
                (customerDetail as any)?.addressLines?.length > 0 ||
                (customerDetail as any)?.city ||
                (customerDetail as any)?.country) && (
                <div className="space-y-1.5 rounded-lg border border-slate-100 bg-slate-50/70 p-3">
                  {(customerDetail as any)?.phones?.length > 0 && (
                    <div className="text-slate-700">
                      <span className="font-semibold text-slate-500">Phones: </span>
                      {(customerDetail as any).phones
                        .map((p: any) => `${p.value}${p.type ? ` (${p.type})` : ""}`)
                        .join(", ")}
                    </div>
                  )}
                  {(customerDetail as any)?.chats?.length > 0 && (
                    <div className="text-slate-700">
                      <span className="font-semibold text-slate-500">Chats: </span>
                      {(customerDetail as any).chats
                        .map((c: any) => `${c.type ? `${c.type}: ` : ""}${c.value}`)
                        .join(", ")}
                    </div>
                  )}
                  {((customerDetail as any)?.addressLines?.length > 0 ||
                    (customerDetail as any)?.city ||
                    (customerDetail as any)?.country) && (
                    <div className="text-slate-700">
                      <span className="font-semibold text-slate-500">Address: </span>
                      {[
                        ...((customerDetail as any)?.addressLines || []),
                        (customerDetail as any)?.city,
                        (customerDetail as any)?.state,
                        (customerDetail as any)?.postalCode,
                        (customerDetail as any)?.country,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </div>
                  )}
                </div>
              )}

              {/* Conversation Counts */}
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3">
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-400">
                    Total Conversations
                  </div>
                  <div className="text-base font-bold text-slate-800">
                    {selectedCustomer.totalConversationsCount}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-400">
                    Open Conversations
                  </div>
                  <div className="text-base font-bold text-emerald-600">
                    {selectedCustomer.openConversationsCount}
                  </div>
                </div>
              </div>

              {/* Persistent CRM Notes */}
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="flex items-center gap-1.5 font-semibold text-slate-600">
                  <StickyNote className="h-3.5 w-3.5 text-amber-500" />
                  <span>CRM Notes</span>
                </div>
                <form
                  onSubmit={handleAddCustomerNote}
                  className="flex items-center gap-2"
                >
                  <Input
                    value={newCrmNote}
                    onChange={(e) => setNewCrmNote(e.target.value)}
                    placeholder="Add persistent background note..."
                    className="h-7 text-xs"
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    disabled={!newCrmNote.trim()}
                    className="h-7 text-xs"
                  >
                    Save
                  </Button>
                </form>
                {customerDetail?.notes && customerDetail.notes.length > 0 && (
                  <div className="max-h-28 overflow-y-auto space-y-1.5">
                    {customerDetail.notes.map((n) => (
                      <div
                        key={n.id}
                        className="rounded border border-amber-200/80 bg-amber-50/60 px-2.5 py-1.5 text-[11px] text-slate-700"
                      >
                        <div>{n.body}</div>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          {n.authorName || "Agent"}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Conversations */}
              {customerDetail?.conversations &&
                customerDetail.conversations.length > 0 && (
                  <div className="space-y-1.5 border-t border-slate-100 pt-3">
                    <div className="font-semibold text-slate-600">
                      Recent Conversations
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 rounded-md border border-slate-200">
                      {customerDetail.conversations.map((conv) => (
                        <Link
                          key={conv.id}
                          href={`/inbox?conversationId=${conv.id}`}
                          className="flex items-center justify-between px-2.5 py-2 hover:bg-slate-50"
                        >
                          <div className="min-w-0 pr-2">
                            <span className="font-mono text-[11px] font-semibold text-slate-400 mr-1.5">
                              #{conv.number}
                            </span>
                            <span className="font-medium text-slate-800 truncate">
                              {conv.subject}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1 shrink-0 text-[10px] font-semibold uppercase text-blue-600">
                            <span>{conv.status}</span>
                            <ExternalLink className="h-3 w-3" />
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button
                type="button"
                size="sm"
                onClick={() => setSelectedCustomer(null)}
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
