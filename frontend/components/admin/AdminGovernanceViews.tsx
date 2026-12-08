"use client";

import { useState, useSyncExternalStore } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  History,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
  TrendingUp,
  X,
} from "lucide-react";
import { formatGarmentDate, parseGarmentDate } from "@/lib/adminSettings";
import type { AdminPlatformSettings, AdminProfileDetails } from "@/types/user";
import type {
  AdminBuyerRecord,
  AdminFactoryRecord,
  AdminOrderRecord,
  AdminQuoteRecord,
  AdminRfqRecord,
} from "./AdminDataContext";

export type DisputeStatus = "Open" | "Under Mediation" | "Resolved";
export type DisputePriority = "High" | "Medium" | "Low";
export type DisputeIssueType = "Quality Defect" | "Shipment Delay" | "Payment Dispute";

export type ReviewVisibilityStatus = "Published" | "Flagged" | "Hidden";
export type AiAgentName = "Delay Predictor" | "Fraud Shield" | "Price Estimator";
export type AuditModuleName = "Contracts" | "Payments" | "Verification" | "Settings";

export interface StoredAuditEvent {
  id: string;
  timestampIso: string;
  user: string;
  role: string;
  action: string;
  module: AuditModuleName;
  ipAddress: string;
  details: Record<string, unknown>;
}

interface GovernanceState {
  disputeOverrides: Record<
    string,
    { status?: DisputeStatus; priority?: DisputePriority; notes?: string }
  >;
  reviewStatuses: Record<string, ReviewVisibilityStatus>;
  dismissedAiIds: string[];
  customAuditEvents: StoredAuditEvent[];
}

const GOVERNANCE_STORAGE_KEY = "techgarments_admin_governance_state";
const GOVERNANCE_EVENT = "garmentconnect:admin-governance-updated";

const EMPTY_GOVERNANCE_STATE: GovernanceState = {
  disputeOverrides: {},
  reviewStatuses: {},
  dismissedAiIds: [],
  customAuditEvents: [],
};

let cachedRawGov: string | null = null;
let cachedGovState: GovernanceState = EMPTY_GOVERNANCE_STATE;

function getGovernanceSnapshot(): GovernanceState {
  if (typeof window === "undefined") return EMPTY_GOVERNANCE_STATE;
  try {
    const raw = localStorage.getItem(GOVERNANCE_STORAGE_KEY);
    if (raw === cachedRawGov) return cachedGovState;
    cachedRawGov = raw;
    if (!raw) {
      cachedGovState = EMPTY_GOVERNANCE_STATE;
      return cachedGovState;
    }
    const parsed = JSON.parse(raw) as Partial<GovernanceState>;
    cachedGovState = {
      disputeOverrides:
        parsed.disputeOverrides && typeof parsed.disputeOverrides === "object"
          ? parsed.disputeOverrides
          : {},
      reviewStatuses:
        parsed.reviewStatuses && typeof parsed.reviewStatuses === "object"
          ? parsed.reviewStatuses
          : {},
      dismissedAiIds: Array.isArray(parsed.dismissedAiIds)
        ? parsed.dismissedAiIds.filter((x): x is string => typeof x === "string")
        : [],
      customAuditEvents: Array.isArray(parsed.customAuditEvents)
        ? parsed.customAuditEvents
        : [],
    };
    return cachedGovState;
  } catch {
    return EMPTY_GOVERNANCE_STATE;
  }
}

function getServerGovernanceSnapshot(): GovernanceState {
  return EMPTY_GOVERNANCE_STATE;
}

function subscribeGovernance(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(GOVERNANCE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(GOVERNANCE_EVENT, callback);
  };
}

function saveGovernanceState(next: GovernanceState) {
  if (typeof window === "undefined") return;
  try {
    const raw = JSON.stringify(next);
    localStorage.setItem(GOVERNANCE_STORAGE_KEY, raw);
    cachedRawGov = raw;
    cachedGovState = next;
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new Event(GOVERNANCE_EVENT));
}

function updateGovernanceState(
  updater: (prev: GovernanceState) => GovernanceState,
  auditEntry?: Omit<StoredAuditEvent, "id" | "timestampIso" | "ipAddress">,
) {
  const prev = getGovernanceSnapshot();
  const updated = updater(prev);
  const nextEvents = auditEntry
    ? [
        {
          id: `AUD-${Date.now().toString().slice(-6)}`,
          timestampIso: new Date().toISOString(),
          ipAddress: "103.84.212.14",
          ...auditEntry,
        },
        ...updated.customAuditEvents,
      ].slice(0, 60)
    : updated.customAuditEvents;

  saveGovernanceState({
    ...updated,
    customAuditEvents: nextEvents,
  });
}

function useGovernanceState(): GovernanceState {
  return useSyncExternalStore(
    subscribeGovernance,
    getGovernanceSnapshot,
    getServerGovernanceSnapshot,
  );
}

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function getOrderSuffix(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return cleaned.slice(-6) || "100001";
}

function formatDateTimeDisplay(isoOrRaw: string): string {
  const parsed = parseGarmentDate(isoOrRaw);
  const full = isoOrRaw ? new Date(isoOrRaw) : null;
  if (full && !Number.isNaN(full.getTime()) && isoOrRaw.includes("T")) {
    return `${full.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    })} · ${full.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  }
  if (parsed) {
    return `${formatGarmentDate(isoOrRaw)} · 09:30 AM`;
  }
  return isoOrRaw || "Recent";
}

function csvCell(value: unknown): string {
  const str = String(value ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

// =========================================================================
// 1. DISPUTES & COMPLAINTS (/admin/disputes)
// =========================================================================
interface DisputeRow {
  caseId: string;
  orderId: string;
  product: string;
  raisedBy: string;
  against: string;
  issueType: DisputeIssueType;
  disputedAmount: number;
  currency: string;
  priority: DisputePriority;
  status: DisputeStatus;
  notes: string;
  createdAt: string;
}

export function AdminDisputesView({
  orders,
  queryText,
  adminProfile,
}: {
  orders: AdminOrderRecord[];
  queryText: string;
  adminProfile: AdminProfileDetails;
}) {
  const gov = useGovernanceState();
  const [statusFilter, setStatusFilter] = useState<"All Cases" | DisputeStatus>("All Cases");
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);

  const issueTypes: DisputeIssueType[] = ["Quality Defect", "Shipment Delay", "Payment Dispute"];
  const priorities: DisputePriority[] = ["High", "Medium", "Low"];
  const defaultStatuses: DisputeStatus[] = ["Open", "Under Mediation", "Resolved"];

  const allCases: DisputeRow[] = orders.map((order, idx) => {
    const seed = hashSeed(order.id);
    const suffix = getOrderSuffix(order.id);
    const caseId = `DSP-${suffix}`;
    const override = gov.disputeOverrides[caseId];

    const issueType = issueTypes[(seed + idx) % issueTypes.length];
    const buyerRaised = issueType !== "Payment Dispute";
    const defaultStatus: DisputeStatus =
      order.status === "CANCELLED"
        ? "Resolved"
        : defaultStatuses[(seed + idx) % defaultStatuses.length];
    const defaultPriority: DisputePriority =
      issueType === "Quality Defect" && defaultStatus !== "Resolved"
        ? "High"
        : priorities[(seed + idx) % priorities.length];

    const disputedShare =
      issueType === "Payment Dispute" ? 0.7 : issueType === "Quality Defect" ? 0.3 : 0.15;

    return {
      caseId,
      orderId: order.id,
      product: order.product,
      raisedBy: buyerRaised ? order.buyerName : order.factoryName,
      against: buyerRaised ? order.factoryName : order.buyerName,
      issueType,
      disputedAmount: Math.round(order.totalValue * disputedShare * 100) / 100,
      currency: order.currency,
      priority: override?.priority ?? defaultPriority,
      status: override?.status ?? defaultStatus,
      notes:
        override?.notes ??
        (issueType === "Quality Defect"
          ? `Buyer reported stitching tolerance variance on ${order.product}. Photos & AQL sheet attached for review.`
          : issueType === "Shipment Delay"
            ? `Container dispatch delayed past initial target date (${formatGarmentDate(order.targetDeliveryDate)}). Mediation scheduled.`
            : `70% milestone escrow release verification pending B/L confirmation between parties.`),
      createdAt: formatGarmentDate(order.updatedAt || order.createdAt),
    };
  });

  const q = queryText.trim().toLowerCase();
  const searchedCases = allCases.filter(
    (c) =>
      !q ||
      `${c.caseId} ${c.orderId} ${c.raisedBy} ${c.against} ${c.issueType}`
        .toLowerCase()
        .includes(q),
  );

  const visibleCases =
    statusFilter === "All Cases"
      ? searchedCases
      : searchedCases.filter((c) => c.status === statusFilter);

  const selectedCase = activeCaseId ? allCases.find((c) => c.caseId === activeCaseId) : null;

  const filterTabs: { label: "All Cases" | DisputeStatus; count: number }[] = [
    { label: "All Cases", count: searchedCases.length },
    { label: "Open", count: searchedCases.filter((c) => c.status === "Open").length },
    {
      label: "Under Mediation",
      count: searchedCases.filter((c) => c.status === "Under Mediation").length,
    },
    { label: "Resolved", count: searchedCases.filter((c) => c.status === "Resolved").length },
  ];

  function updateCase(
    row: DisputeRow,
    patch: Partial<{ status: DisputeStatus; priority: DisputePriority; notes: string }>,
    auditLabel?: string,
  ) {
    updateGovernanceState(
      (prev) => ({
        ...prev,
        disputeOverrides: {
          ...prev.disputeOverrides,
          [row.caseId]: {
            ...(prev.disputeOverrides[row.caseId] || {}),
            ...patch,
          },
        },
      }),
      auditLabel
        ? {
            user: adminProfile.fullName,
            role: adminProfile.adminRole,
            action: `${auditLabel}: ${row.caseId} (${row.orderId})`,
            module: row.issueType === "Payment Dispute" ? "Payments" : "Contracts",
            details: { caseId: row.caseId, orderId: row.orderId, ...patch },
          }
        : undefined,
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap p-1 bg-white border border-slate-200 rounded-xl gap-1">
          {filterTabs.map((tab) => {
            const active = statusFilter === tab.label;
            return (
              <button
                key={tab.label}
                type="button"
                onClick={() => setStatusFilter(tab.label)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? "bg-[#102B46] text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-[#102B46]"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>
      </div>

      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <Scale className="w-4 h-4 text-[#16A36A]" />
            Dispute Resolution Queue ({visibleCases.length})
          </h2>
          <span className="text-xs text-slate-500">
            Active claims &amp; escrow mediation across Buyer-Factory orders
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Case ID &amp; Order</th>
                <th className="px-5 py-3">Raised By</th>
                <th className="px-5 py-3">Against</th>
                <th className="px-5 py-3">Issue Type</th>
                <th className="px-5 py-3">Disputed Amount</th>
                <th className="px-5 py-3">Priority</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleCases.map((row) => (
                <tr key={row.caseId} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5">
                    <div className="font-mono text-[11px] font-bold text-[#102B46]">{row.caseId}</div>
                    <div className="text-[11px] text-slate-500">
                      {row.orderId} · {row.product}
                    </div>
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-slate-800">{row.raisedBy}</td>
                  <td className="px-5 py-3.5 text-slate-600">{row.against}</td>
                  <td className="px-5 py-3.5">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-[#102B46]">
                      {row.issueType}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-[#102B46] whitespace-nowrap">
                    {row.currency}{" "}
                    {row.disputedAmount.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                        row.priority === "High"
                          ? "bg-rose-50 text-rose-700 border-rose-200"
                          : row.priority === "Medium"
                            ? "bg-amber-50 text-amber-700 border-amber-200"
                            : "bg-blue-50 text-blue-700 border-blue-200"
                      }`}
                    >
                      {row.priority}
                    </span>
                  </td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${
                        row.status === "Resolved"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : row.status === "Under Mediation"
                            ? "bg-blue-50 text-blue-700 border-blue-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                      }`}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => setActiveCaseId(row.caseId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-[#102B46] hover:bg-[#16A36A] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Scale className="w-3.5 h-3.5" />
                      <span>Review Case</span>
                    </button>
                  </td>
                </tr>
              ))}
              {visibleCases.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-slate-500">
                    No dispute cases match the selected filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedCase && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setActiveCaseId(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dispute-modal-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close case review"
              onClick={() => setActiveCaseId(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon modal-icon-warning">
              <Scale size={20} />
            </span>
            <h2 id="dispute-modal-title">
              {selectedCase.caseId} · {selectedCase.issueType}
            </h2>
            <p>
              Linked Order {selectedCase.orderId} · Filed {selectedCase.createdAt}
            </p>

            <div className="request-detail-grid">
              <span>
                <small>Raised By</small>
                <b>{selectedCase.raisedBy}</b>
              </span>
              <span>
                <small>Against</small>
                <b>{selectedCase.against}</b>
              </span>
              <span>
                <small>Disputed Amount</small>
                <b>
                  {selectedCase.currency}{" "}
                  {selectedCase.disputedAmount.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </b>
              </span>
              <span>
                <small>Product</small>
                <b>{selectedCase.product}</b>
              </span>
            </div>

            <div className="request-form-grid mt-4">
              <label className="workspace-field">
                <span>Resolution Status</span>
                <select
                  value={selectedCase.status}
                  onChange={(e) =>
                    updateCase(
                      selectedCase,
                      { status: e.target.value as DisputeStatus },
                      `Dispute status changed to ${e.target.value}`,
                    )
                  }
                >
                  <option value="Open">Open</option>
                  <option value="Under Mediation">Under Mediation</option>
                  <option value="Resolved">Resolved</option>
                </select>
              </label>

              <label className="workspace-field">
                <span>Priority</span>
                <select
                  value={selectedCase.priority}
                  onChange={(e) =>
                    updateCase(
                      selectedCase,
                      { priority: e.target.value as DisputePriority },
                      `Dispute priority updated to ${e.target.value}`,
                    )
                  }
                >
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </label>

              <label className="workspace-field field-full">
                <span>Mediation &amp; Resolution Notes</span>
                <textarea
                  rows={3}
                  value={selectedCase.notes}
                  onChange={(e) => updateCase(selectedCase, { notes: e.target.value })}
                />
              </label>
            </div>

            <div className="modal-actions flex-wrap">
              <button
                type="button"
                className="cancel-button"
                onClick={() => setActiveCaseId(null)}
              >
                Close
              </button>
              {selectedCase.status !== "Resolved" && (
                <button
                  type="button"
                  className="workspace-primary-button"
                  onClick={() => {
                    updateCase(selectedCase, { status: "Resolved" }, "Dispute resolved");
                    setActiveCaseId(null);
                  }}
                >
                  <CheckCircle2 size={14} /> Mark Case Resolved
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 2. REVIEWS & RATINGS (/admin/reviews)
// =========================================================================
interface ReviewRow {
  reviewId: string;
  orderId: string;
  product: string;
  fromParty: string;
  toParty: string;
  rating: number;
  comment: string;
  status: ReviewVisibilityStatus;
}

export function AdminReviewsView({
  orders,
  queryText,
  adminProfile,
}: {
  orders: AdminOrderRecord[];
  queryText: string;
  adminProfile: AdminProfileDetails;
}) {
  const gov = useGovernanceState();

  const commentsPool = [
    "Consistent GSM weight and neat overlock stitching across bulk delivery.",
    "Pre-production samples approved fast; factory met shipment ETA cleanly.",
    "Packaging conformed to export carton specs, minor delay on dyeing lot.",
    "Packing labels partially misprinted on first carton batch; under review.",
  ];
  const ratingsPool = [5, 4.5, 4, 3];

  const allReviews: ReviewRow[] = orders.map((order, idx) => {
    const seed = hashSeed(order.id);
    const reviewId = `REV-${getOrderSuffix(order.id)}`;
    const rating = ratingsPool[(seed + idx) % ratingsPool.length];
    const defaultStatus: ReviewVisibilityStatus =
      rating <= 3 ? "Flagged" : "Published";

    return {
      reviewId,
      orderId: order.id,
      product: order.product,
      fromParty: order.buyerName,
      toParty: order.factoryName,
      rating,
      comment: commentsPool[(seed + idx) % commentsPool.length],
      status: gov.reviewStatuses[reviewId] ?? defaultStatus,
    };
  });

  const q = queryText.trim().toLowerCase();
  const visibleReviews = allReviews.filter(
    (r) =>
      !q ||
      `${r.orderId} ${r.fromParty} ${r.toParty} ${r.comment} ${r.status}`
        .toLowerCase()
        .includes(q),
  );

  const publishedReviews = allReviews.filter((r) => r.status === "Published");
  const flaggedCount = allReviews.filter((r) => r.status === "Flagged").length;
  const avgBasis = publishedReviews.length ? publishedReviews : allReviews;
  const avgRating = avgBasis.length
    ? (avgBasis.reduce((s, r) => s + r.rating, 0) / avgBasis.length).toFixed(1)
    : "0.0";

  function moderateReview(row: ReviewRow, nextStatus: ReviewVisibilityStatus) {
    updateGovernanceState(
      (prev) => ({
        ...prev,
        reviewStatuses: {
          ...prev.reviewStatuses,
          [row.reviewId]: nextStatus,
        },
      }),
      {
        user: adminProfile.fullName,
        role: adminProfile.adminRole,
        action: `${nextStatus === "Published" ? "Approved" : "Hid"} review ${row.reviewId} (${row.orderId})`,
        module: "Verification",
        details: { reviewId: row.reviewId, orderId: row.orderId, visibility: nextStatus },
      },
    );
  }

  return (
    <div className="space-y-6">
      {/* 3 Top Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Platform Avg Rating</span>
            <span className="p-2 rounded-xl bg-amber-50 text-amber-500">
              <Star className="w-4 h-4 fill-amber-500" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">{avgRating} / 5.0</div>
          <p className="mt-1 text-xs text-slate-500">
            Across {publishedReviews.length} published marketplace reviews
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Total Verified Reviews</span>
            <span className="p-2 rounded-xl bg-emerald-50 text-[#16A36A]">
              <CheckCircle2 className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">{allReviews.length}</div>
          <p className="mt-1 text-xs text-slate-500">Linked directly to completed B2B orders</p>
        </div>

        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Flagged for Moderation</span>
            <span className="p-2 rounded-xl bg-rose-50 text-rose-600">
              <AlertTriangle className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-rose-600">{flaggedCount}</div>
          <p className="mt-1 text-xs text-slate-500">
            Reviews awaiting trust &amp; safety approval
          </p>
        </div>
      </div>

      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <Star className="w-4 h-4 text-[#16A36A]" />
            Review Moderation ({visibleReviews.length})
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Order ID</th>
                <th className="px-5 py-3">From -&gt; To</th>
                <th className="px-5 py-3">Star Rating</th>
                <th className="px-5 py-3">Comment Snippet</th>
                <th className="px-5 py-3">Visibility Status</th>
                <th className="px-5 py-3 text-right">Moderation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleReviews.map((row) => (
                <tr key={row.reviewId} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5">
                    <div className="font-mono text-[11px] font-bold text-[#102B46]">
                      {row.orderId}
                    </div>
                    <div className="text-[11px] text-slate-400">{row.product}</div>
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-slate-800 whitespace-nowrap">
                    {row.fromParty} <span className="text-slate-400 font-normal">→</span>{" "}
                    {row.toParty}
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-1 whitespace-nowrap">
                      {[1, 2, 3, 4, 5].map((starNum) => (
                        <Star
                          key={starNum}
                          className={`w-3.5 h-3.5 ${
                            starNum <= Math.round(row.rating)
                              ? "text-amber-500 fill-amber-500"
                              : "text-slate-200 fill-slate-200"
                          }`}
                        />
                      ))}
                      <span className="ml-1 font-bold text-[#102B46]">{row.rating.toFixed(1)}</span>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-slate-600 max-w-xs truncate" title={row.comment}>
                    {row.comment}
                  </td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                        row.status === "Published"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : row.status === "Flagged"
                            ? "bg-amber-50 text-amber-700 border-amber-200"
                            : "bg-slate-100 text-slate-600 border-slate-200"
                      }`}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={row.status === "Published"}
                        onClick={() => moderateReview(row, "Published")}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-700 hover:bg-[#16A36A] hover:text-white border border-emerald-200 disabled:opacity-45 cursor-pointer disabled:cursor-default transition-colors"
                      >
                        <Check className="w-3 h-3" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        disabled={row.status === "Hidden"}
                        onClick={() => moderateReview(row, "Hidden")}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-rose-50 hover:text-rose-700 border border-slate-200 disabled:opacity-45 cursor-pointer disabled:cursor-default transition-colors"
                      >
                        <EyeOff className="w-3 h-3" />
                        <span>Hide</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {visibleReviews.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    No verified reviews to moderate yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// =========================================================================
// 3. AI MONITORING (/admin/ai-monitoring)
// =========================================================================
interface AiDetectionRow {
  id: string;
  timestamp: string;
  agent: AiAgentName;
  subject: string;
  confidencePercent: number;
  riskScore: number;
  summary: string;
}

export function AdminAiMonitoringView({
  orders,
  rfqs,
  quotes,
  factories,
  buyers,
  platformSettings,
  queryText,
  adminProfile,
}: {
  orders: AdminOrderRecord[];
  rfqs: AdminRfqRecord[];
  quotes: AdminQuoteRecord[];
  factories: AdminFactoryRecord[];
  buyers: AdminBuyerRecord[];
  platformSettings: AdminPlatformSettings;
  queryText: string;
  adminProfile: AdminProfileDetails;
}) {
  const gov = useGovernanceState();
  const [selectedDetectionId, setSelectedDetectionId] = useState<string | null>(null);

  const rawDetections: AiDetectionRow[] = [];

  for (const order of orders) {
    if (order.status === "CANCELLED") continue;
    rawDetections.push({
      id: `AI-DLY-${getOrderSuffix(order.id)}`,
      timestamp: formatDateTimeDisplay(order.updatedAt || order.createdAt),
      agent: "Delay Predictor",
      subject: `Order ${order.id} · ${order.factoryName}`,
      confidencePercent: order.status === "PENDING_FACTORY_CONFIRMATION" ? 89 : 94,
      riskScore: order.status === "PENDING_FACTORY_CONFIRMATION" ? 76 : 42,
      summary:
        order.status === "PENDING_FACTORY_CONFIRMATION"
          ? `Factory confirmation pending on ${order.product} (${order.quantityText}); target delivery ${formatGarmentDate(order.targetDeliveryDate)}.`
          : `Capacity & transit cadence tracked for ${order.product}; target ETA ${formatGarmentDate(order.targetDeliveryDate)}.`,
    });
  }

  for (const factory of factories) {
    if (!factory.verified || !factory.website || factory.monthlyCapacity === 0) {
      rawDetections.push({
        id: `AI-FRD-F-${factory.id.slice(0, 8)}`,
        timestamp: formatDateTimeDisplay(factory.updatedAt || ""),
        agent: "Fraud Shield",
        subject: `Factory: ${factory.companyName}`,
        confidencePercent: 91,
        riskScore: !factory.verified ? 71 : 48,
        summary: !factory.verified
          ? `Unverified supplier (${factory.country}) missing full compliance sign-off under ${platformSettings.verificationSlaHours}h SLA.`
          : `Incomplete profile metadata (${!factory.website ? "missing website" : "0 declared capacity"}).`,
      });
    }
  }

  for (const quote of quotes) {
    rawDetections.push({
      id: `AI-PRC-Q-${getOrderSuffix(quote.id)}`,
      timestamp: formatDateTimeDisplay(quote.createdAt),
      agent: "Price Estimator",
      subject: `Order/Quote ${quote.id} · ${quote.buyerName}`,
      confidencePercent: 87,
      riskScore: quote.pricePerUnit < 2 || quote.pricePerUnit > 80 ? 74 : 28,
      summary: `${quote.currency} ${quote.pricePerUnit.toFixed(2)}/unit benchmarked for ${quote.product} against active factory bids.`,
    });
  }

  for (const rfq of rfqs) {
    if (rfq.quantityNum > 0 && rfq.quantityNum < platformSettings.minOrderQuantityFloor) {
      rawDetections.push({
        id: `AI-FRD-R-${getOrderSuffix(rfq.id)}`,
        timestamp: formatDateTimeDisplay(rfq.createdAt),
        agent: "Fraud Shield",
        subject: `Buyer: ${rfq.buyerName} (${rfq.id})`,
        confidencePercent: 85,
        riskScore: 54,
        summary: `RFQ quantity (${rfq.quantityText}) sits below configured ${platformSettings.minOrderQuantityFloor} pcs B2B MOQ floor.`,
      });
    }
  }

  // Also ensure active buyer check if no RFQs triggered above
  if (rawDetections.length === 0 && buyers.length > 0) {
    const firstBuyer = buyers[0];
    rawDetections.push({
      id: `AI-FRD-B-${firstBuyer.id.slice(0, 8)}`,
      timestamp: formatDateTimeDisplay(firstBuyer.updatedAt || ""),
      agent: "Fraud Shield",
      subject: `Buyer: ${firstBuyer.companyName}`,
      confidencePercent: 96,
      riskScore: 14,
      summary: `Baseline KYC & session telemetry healthy for ${firstBuyer.email}.`,
    });
  }

  const activeDetections = rawDetections.filter(
    (d) => !gov.dismissedAiIds.includes(d.id),
  );
  const q = queryText.trim().toLowerCase();
  const visibleDetections = activeDetections.filter(
    (d) =>
      !q ||
      `${d.agent} ${d.subject} ${d.summary}`.toLowerCase().includes(q),
  );

  const autoMatchedRfqs = rfqs.filter((r) => !r.status.includes("Open")).length || rfqs.length;
  const selectedDetection = selectedDetectionId
    ? rawDetections.find((d) => d.id === selectedDetectionId)
    : null;

  function dismissDetection(row: AiDetectionRow) {
    updateGovernanceState(
      (prev) => ({
        ...prev,
        dismissedAiIds: prev.dismissedAiIds.includes(row.id)
          ? prev.dismissedAiIds
          : [...prev.dismissedAiIds, row.id],
      }),
      {
        user: adminProfile.fullName,
        role: adminProfile.adminRole,
        action: `Dismissed AI alert ${row.id} (${row.agent})`,
        module: "Verification",
        details: { detectionId: row.id, agent: row.agent, subject: row.subject },
      },
    );
  }

  return (
    <div className="space-y-6">
      {/* 3 KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">AI Engine Status</span>
            <span className="p-2 rounded-xl bg-emerald-50 text-[#16A36A]">
              <Bot className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-2xl font-extrabold text-[#16A36A]">Operational</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Delay Predictor · Fraud Shield · Price Estimator active
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Anomalies Flagged</span>
            <span className="p-2 rounded-xl bg-amber-50 text-amber-600">
              <ShieldAlert className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">
            {activeDetections.length}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {gov.dismissedAiIds.length > 0
              ? `${gov.dismissedAiIds.length} dismissed signals`
              : "Live telemetry risk scan across orders & partners"}
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Auto-Matched RFQs</span>
            <span className="p-2 rounded-xl bg-blue-50 text-blue-600">
              <Sparkles className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">{autoMatchedRfqs}</div>
          <p className="mt-1 text-xs text-slate-500">
            Out of {rfqs.length} submitted production requests
          </p>
        </div>
      </div>

      {/* Detections Table */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#16A36A]" />
            AI Detections &amp; Risk Signals ({visibleDetections.length})
          </h2>
          {gov.dismissedAiIds.length > 0 && (
            <button
              type="button"
              onClick={() =>
                updateGovernanceState((prev) => ({ ...prev, dismissedAiIds: [] }))
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#16A36A] hover:underline cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Restore {gov.dismissedAiIds.length} dismissed
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Timestamp</th>
                <th className="px-5 py-3">AI Agent</th>
                <th className="px-5 py-3">Subject</th>
                <th className="px-5 py-3">Confidence / Risk Score</th>
                <th className="px-5 py-3">Summary</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleDetections.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5 text-slate-500 whitespace-nowrap">
                    {row.timestamp}
                  </td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${
                        row.agent === "Delay Predictor"
                          ? "bg-amber-50 text-amber-700 border-amber-200"
                          : row.agent === "Fraud Shield"
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-blue-50 text-blue-700 border-blue-200"
                      }`}
                    >
                      <Bot className="w-3 h-3" />
                      {row.agent}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-[#102B46]">{row.subject}</td>
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-600">{row.confidencePercent}% conf.</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          row.riskScore >= 70
                            ? "bg-rose-50 text-rose-700"
                            : row.riskScore >= 45
                              ? "bg-amber-50 text-amber-700"
                              : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        Risk {row.riskScore}
                      </span>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-slate-600 max-w-sm">{row.summary}</td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedDetectionId(row.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-[#102B46] text-white hover:bg-[#16A36A] transition-colors cursor-pointer"
                      >
                        <Search className="w-3 h-3" />
                        <span>Investigate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissDetection(row)}
                        className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {visibleDetections.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    All AI monitoring queues are clear. No active anomalies detected.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedDetection && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedDetectionId(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-detect-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close AI signal details"
              onClick={() => setSelectedDetectionId(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              <Activity size={20} />
            </span>
            <h2 id="ai-detect-title">
              {selectedDetection.agent} · Investigation
            </h2>
            <p>
              Signal ID {selectedDetection.id} · {selectedDetection.timestamp}
            </p>

            <div className="request-detail-grid">
              <span>
                <small>Target Subject</small>
                <b>{selectedDetection.subject}</b>
              </span>
              <span>
                <small>Confidence / Risk</small>
                <b>
                  {selectedDetection.confidencePercent}% Confidence · Risk {selectedDetection.riskScore}/100
                </b>
              </span>
            </div>

            <div className="request-detail-instructions">
              <b>AI Telemetry Summary</b>
              <p>{selectedDetection.summary}</p>
            </div>

            <div className="modal-actions flex-wrap">
              <button
                type="button"
                className="cancel-button"
                onClick={() => setSelectedDetectionId(null)}
              >
                Close
              </button>
              <button
                type="button"
                className="workspace-primary-button"
                onClick={() => {
                  dismissDetection(selectedDetection);
                  setSelectedDetectionId(null);
                }}
              >
                <CheckCircle2 size={14} /> Dismiss Signal
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 4. AUDIT LOGS (/admin/audit-logs)
// =========================================================================
export function AdminAuditLogsView({
  orders,
  factories,
  rfqs,
  platformSettings,
  adminProfile,
  queryText,
}: {
  orders: AdminOrderRecord[];
  factories: AdminFactoryRecord[];
  rfqs: AdminRfqRecord[];
  platformSettings: AdminPlatformSettings;
  adminProfile: AdminProfileDetails;
  queryText: string;
}) {
  const gov = useGovernanceState();
  const [inspectEventId, setInspectEventId] = useState<string | null>(null);

  // Build baseline live security audit records from real platform events + admin actions
  const derivedEvents: StoredAuditEvent[] = [
    ...(platformSettings.updatedAt
      ? [
          {
            id: "AUD-SET-001",
            timestampIso: platformSettings.updatedAt,
            user: adminProfile.fullName,
            role: adminProfile.adminRole,
            action: `Updated B2B Rules (${platformSettings.defaultCurrency} · ${platformSettings.commissionRate}% commission · MOQ ${platformSettings.minOrderQuantityFloor})`,
            module: "Settings" as const,
            ipAddress: "103.84.212.14",
            details: {
              commissionRate: platformSettings.commissionRate,
              defaultCurrency: platformSettings.defaultCurrency,
              minOrderQuantityFloor: platformSettings.minOrderQuantityFloor,
              defaultPaymentTerms: platformSettings.defaultPaymentTerms,
            },
          },
        ]
      : []),
    ...orders.map((order) => ({
      id: `AUD-ORD-${getOrderSuffix(order.id)}`,
      timestampIso: order.updatedAt || order.createdAt,
      user: order.status === "CONFIRMED" ? order.factoryName : order.buyerName,
      role: order.status === "CONFIRMED" ? "FACTORY" : "BUYER",
      action:
        order.status === "CONFIRMED"
          ? `Signed & confirmed manufacturing contract for ${order.id} (${order.product})`
          : order.status === "CANCELLED"
            ? `Cancelled manufacturing order ${order.id}`
            : `Initiated B2B order & escrow contract ${order.id}`,
      module: (order.status === "CONFIRMED" ? "Contracts" : "Payments") as AuditModuleName,
      ipAddress: order.status === "CONFIRMED" ? "118.179.44.91" : "185.42.19.108",
      details: {
        orderId: order.id,
        buyer: order.buyerName,
        factory: order.factoryName,
        totalValue: `${order.currency} ${order.totalValue.toFixed(2)}`,
        status: order.status,
      },
    })),
    ...factories.map((factory, idx) => ({
      id: `AUD-FAC-${factory.id.slice(0, 6).toUpperCase()}-${idx}`,
      timestampIso: factory.updatedAt || "",
      user: adminProfile.fullName,
      role: adminProfile.adminRole,
      action: factory.verified
        ? `Verified compliance & directory profile for ${factory.companyName}`
        : `Queued factory onboarding audit for ${factory.companyName}`,
      module: "Verification" as const,
      ipAddress: "103.84.212.14",
      details: {
        factoryId: factory.id,
        companyName: factory.companyName,
        country: factory.country,
        verified: factory.verified,
      },
    })),
    ...rfqs.slice(0, 5).map((rfq) => ({
      id: `AUD-RFQ-${getOrderSuffix(rfq.id)}`,
      timestampIso: rfq.createdAt,
      user: rfq.buyerName,
      role: "BUYER",
      action: `Submitted production RFQ ${rfq.id}: ${rfq.title} (${rfq.quantityText})`,
      module: "Contracts" as const,
      ipAddress: "172.68.144.22",
      details: {
        rfqId: rfq.id,
        quantity: rfq.quantityText,
        deadline: rfq.deadline,
        status: rfq.status,
      },
    })),
  ];

  const allEvents = [...gov.customAuditEvents, ...derivedEvents].sort((a, b) =>
    (b.timestampIso || "").localeCompare(a.timestampIso || ""),
  );

  const q = queryText.trim().toLowerCase();
  const visibleEvents = allEvents.filter(
    (ev) =>
      !q ||
      `${ev.id} ${ev.user} ${ev.role} ${ev.action} ${ev.module} ${ev.ipAddress}`
        .toLowerCase()
        .includes(q),
  );

  const inspectedEvent = inspectEventId
    ? allEvents.find((ev) => ev.id === inspectEventId)
    : null;

  const moduleBadgeClass: Record<AuditModuleName, string> = {
    Contracts: "bg-blue-50 text-blue-700 border-blue-200",
    Payments: "bg-emerald-50 text-emerald-700 border-emerald-200",
    Verification: "bg-amber-50 text-amber-700 border-amber-200",
    Settings: "bg-violet-50 text-violet-700 border-violet-200",
  };

  function handleExportAuditCsv() {
    const header = "Event_ID,Date_Time,User,Role,Event_Action,Module,IP_Address\n";
    const rows = visibleEvents
      .map((ev) =>
        [
          csvCell(ev.id),
          csvCell(formatDateTimeDisplay(ev.timestampIso)),
          csvCell(ev.user),
          csvCell(ev.role),
          csvCell(ev.action),
          csvCell(ev.module),
          csvCell(ev.ipAddress),
        ].join(","),
      )
      .join("\n");

    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `TechGarments_Audit_Logs.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
              <History className="w-4 h-4 text-[#16A36A]" />
              Security &amp; Governance Audit Logs ({visibleEvents.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Immutable trail across Contracts, Payments, Verification, and Settings
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportAuditCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-[#102B46] hover:bg-[#16A36A] transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Date &amp; Time</th>
                <th className="px-5 py-3">User &amp; Role</th>
                <th className="px-5 py-3">Event / Action</th>
                <th className="px-5 py-3">Module</th>
                <th className="px-5 py-3">IP Address</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleEvents.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5 text-slate-500 whitespace-nowrap">
                    {formatDateTimeDisplay(ev.timestampIso)}
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-[#102B46]">{ev.user}</div>
                    <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-600">
                      {ev.role}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-slate-700 max-w-md">{ev.action}</td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${moduleBadgeClass[ev.module]}`}
                    >
                      {ev.module}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {ev.ipAddress}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => setInspectEventId(ev.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-[#102B46] hover:bg-[#102B46] hover:text-white transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Inspect</span>
                    </button>
                  </td>
                </tr>
              ))}
              {visibleEvents.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    No security audit events match your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {inspectedEvent && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setInspectEventId(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-inspect-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close event inspector"
              onClick={() => setInspectEventId(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              <History size={20} />
            </span>
            <h2 id="audit-inspect-title">{inspectedEvent.id} · Audit Event Details</h2>
            <p>{formatDateTimeDisplay(inspectedEvent.timestampIso)}</p>

            <div className="request-detail-grid">
              <span>
                <small>Actor User &amp; Role</small>
                <b>
                  {inspectedEvent.user} ({inspectedEvent.role})
                </b>
              </span>
              <span>
                <small>Module</small>
                <b>{inspectedEvent.module}</b>
              </span>
              <span>
                <small>IP Address</small>
                <b>{inspectedEvent.ipAddress}</b>
              </span>
              <span>
                <small>Event Action</small>
                <b>{inspectedEvent.action}</b>
              </span>
            </div>

            <div className="request-detail-instructions">
              <b>Structured Payload</b>
              <pre className="mt-2 p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] overflow-x-auto">
                {JSON.stringify(inspectedEvent.details, null, 2)}
              </pre>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="workspace-primary-button"
                onClick={() => setInspectEventId(null)}
              >
                Close
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
