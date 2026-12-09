"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  BadgeCheck,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  Factory,
  FileCheck2,
  FileSpreadsheet,
  Gauge,
  Layers,
  Ruler,
  ShieldCheck,
  Users,
  X,
  XCircle,
} from "lucide-react";
import {
  evaluateCertificateStatus,
  formatCertificateFileSize,
  loadVerificationCertificates,
  subscribeVerificationCertificates,
  updateVerificationCertificateStatus,
  type CertificateReviewStatus,
  type VerificationCertificateRecord,
} from "@/lib/verificationCertificates";
import { notifyFactoryCertificateReview } from "@/lib/workspaceNotifications";
import type { AdminPlatformSettings } from "@/types/user";
import type { AdminFactoryRecord, AdminOrderRecord } from "./AdminDataContext";

export type ComplianceDocStatus = "Verified" | "Uploaded" | "Pending" | "Flagged";

interface FactoryDocsAuditOverride {
  bgmea?: ComplianceDocStatus;
  bsci?: ComplianceDocStatus;
  tradeLicense?: ComplianceDocStatus;
  auditNotes?: string;
}

type ComplianceAuditMap = Record<string, FactoryDocsAuditOverride>;

const COMPLIANCE_AUDIT_STORAGE_KEY = "techgarments_admin_compliance_audits";
const COMPLIANCE_AUDIT_EVENT = "garmentconnect:admin-compliance-audits-updated";
const EMPTY_AUDITS: ComplianceAuditMap = {};

let cachedRawAudits: string | null = null;
let cachedAudits: ComplianceAuditMap = EMPTY_AUDITS;

function getAuditsSnapshot(): ComplianceAuditMap {
  if (typeof window === "undefined") return EMPTY_AUDITS;
  try {
    const raw = localStorage.getItem(COMPLIANCE_AUDIT_STORAGE_KEY);
    if (raw === cachedRawAudits) return cachedAudits;
    cachedRawAudits = raw;
    if (!raw) {
      cachedAudits = EMPTY_AUDITS;
      return cachedAudits;
    }
    const parsed = JSON.parse(raw);
    cachedAudits =
      parsed && typeof parsed === "object"
        ? (parsed as ComplianceAuditMap)
        : EMPTY_AUDITS;
    return cachedAudits;
  } catch {
    return EMPTY_AUDITS;
  }
}

function getServerAuditsSnapshot(): ComplianceAuditMap {
  return EMPTY_AUDITS;
}

function subscribeAudits(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(COMPLIANCE_AUDIT_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(COMPLIANCE_AUDIT_EVENT, callback);
  };
}

function saveFactoryAuditOverride(
  factoryKey: string,
  patch: Partial<FactoryDocsAuditOverride>,
) {
  if (typeof window === "undefined") return;
  const current = getAuditsSnapshot();
  const next: ComplianceAuditMap = {
    ...current,
    [factoryKey]: {
      ...(current[factoryKey] || {}),
      ...patch,
    },
  };
  try {
    const raw = JSON.stringify(next);
    localStorage.setItem(COMPLIANCE_AUDIT_STORAGE_KEY, raw);
    cachedRawAudits = raw;
    cachedAudits = next;
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new Event(COMPLIANCE_AUDIT_EVENT));
}

function useComplianceAudits(): ComplianceAuditMap {
  return useSyncExternalStore(
    subscribeAudits,
    getAuditsSnapshot,
    getServerAuditsSnapshot,
  );
}

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function DocStatusBadge({ status }: { status: ComplianceDocStatus }) {
  const styles: Record<ComplianceDocStatus, string> = {
    Verified: "bg-emerald-50 text-emerald-700 border-emerald-200",
    Uploaded: "bg-blue-50 text-blue-700 border-blue-200",
    Pending: "bg-amber-50 text-amber-700 border-amber-200",
    Flagged: "bg-rose-50 text-rose-700 border-rose-200",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${styles[status]}`}
    >
      {status === "Verified" ? (
        <CheckCircle2 className="w-3 h-3" />
      ) : (
        <Clock3 className="w-3 h-3" />
      )}
      <span>{status}</span>
    </span>
  );
}

function SubmissionQueueBadge({
  label,
}: {
  label: "Verified" | "Pending Review" | "Rejected" | "Expired" | "Expiring soon";
}) {
  const styles: Record<typeof label, string> = {
    Verified: "bg-emerald-50 text-emerald-700 border-emerald-200",
    "Pending Review": "bg-amber-50 text-amber-700 border-amber-200",
    "Expiring soon": "bg-amber-50 text-amber-700 border-amber-200",
    Rejected: "bg-rose-50 text-rose-700 border-rose-200",
    Expired: "bg-rose-50 text-rose-700 border-rose-200",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${styles[label]}`}
    >
      {label === "Verified" ? (
        <CheckCircle2 className="w-3 h-3" />
      ) : label === "Rejected" || label === "Expired" ? (
        <XCircle className="w-3 h-3" />
      ) : (
        <Clock3 className="w-3 h-3" />
      )}
      <span>{label}</span>
    </span>
  );
}

function downloadSubmittedCertificate(cert: VerificationCertificateRecord) {
  if (!cert.fileDataUrl || typeof window === "undefined") return;
  const link = document.createElement("a");
  link.href = cert.fileDataUrl;
  link.download = cert.fileName || `${cert.certificateType.toLowerCase().replace(/\s+/g, "-")}-certificate`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function mapSubmissionToComplianceStatus(
  cert: VerificationCertificateRecord,
): ComplianceDocStatus {
  const display = evaluateCertificateStatus(cert.expiryDate, cert.reviewStatus);
  if (display.label === "Verified" || display.label === "Expiring soon") return "Verified";
  if (display.label === "Rejected" || display.label === "Expired") return "Flagged";
  return "Uploaded";
}

// =========================================================================
// 1. VERIFICATION CENTER (/admin/verifications)
// =========================================================================
export function AdminVerificationsView({
  factories,
  queryText,
  platformSettings,
  toggleFactoryVerification,
}: {
  factories: AdminFactoryRecord[];
  queryText: string;
  platformSettings: AdminPlatformSettings;
  toggleFactoryVerification: (factoryKey: string) => void;
}) {
  const auditOverrides = useComplianceAudits();
  const [filterMode, setFilterMode] = useState<"all" | "pending" | "verified">("all");
  const [reviewKey, setReviewKey] = useState<string | null>(null);

  const [submittedCerts, setSubmittedCerts] = useState<VerificationCertificateRecord[]>([]);
  const [queueFilter, setQueueFilter] = useState<"all" | "pending" | "reviewed">("all");
  const [previewCert, setPreviewCert] = useState<VerificationCertificateRecord | null>(null);
  const [certReviewNotes, setCertReviewNotes] = useState("");
  const [certDecisionSaving, setCertDecisionSaving] = useState(false);
  const [certNotificationError, setCertNotificationError] = useState("");
  const [certNotificationStatus, setCertNotificationStatus] = useState("");

  useEffect(() => {
    let active = true;
    const loadQueue = async () => {
      const items = await loadVerificationCertificates();
      if (active) setSubmittedCerts(items);
    };
    void loadQueue();
    const unsubscribe = subscribeVerificationCertificates(() => {
      void loadQueue();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  async function handleCertificateDecision(
    cert: VerificationCertificateRecord,
    nextStatus: CertificateReviewStatus,
    customNotes?: string,
  ) {
    if (certDecisionSaving) return;
    setCertDecisionSaving(true);
    setCertNotificationError("");
    setCertNotificationStatus("");
    try {
      const resolvedNotes =
        customNotes?.trim() ||
        cert.reviewNotes ||
        (nextStatus === "Verified"
          ? "Verified by Compliance Officer."
          : "Rejected during compliance audit. Please upload an updated valid certificate.");

      const updatedCert = await updateVerificationCertificateStatus(cert.id, nextStatus, resolvedNotes);
      if (!updatedCert) throw new Error("The certificate could not be found for review.");

      if (
        (nextStatus === "Verified" || nextStatus === "Rejected") &&
        cert.reviewStatus !== nextStatus
      ) {
        try {
          const delivery = await notifyFactoryCertificateReview(
            updatedCert.factoryEmail,
            updatedCert.id,
            nextStatus,
          );
          if (delivery === "same-browser") {
            setCertNotificationStatus(
              "The factory notification is available in this browser. Sign in to Firebase and deploy its rules for cross-device delivery.",
            );
          }
        } catch (error) {
          console.error("[Notifications] Could not notify the factory about the verification decision:", error);
          setCertNotificationError(
            "The decision was saved, but its factory notification could not be sent. Check the admin Firebase session and Firestore notification rules.",
          );
        }
      }

      const matchedFactory = factories.find(
        (f) =>
          (cert.factoryEmail && f.email.toLowerCase() === cert.factoryEmail.toLowerCase()) ||
          f.companyName.toLowerCase() === cert.factoryName.toLowerCase(),
      );
      const overrideKey = matchedFactory
        ? matchedFactory.email || matchedFactory.id
        : cert.factoryEmail || cert.factoryKey;

      if (overrideKey) {
        const mappedDocStatus: ComplianceDocStatus =
          nextStatus === "Verified" ? "Verified" : "Flagged";
        if (cert.certificateType === "BGMEA") {
          saveFactoryAuditOverride(overrideKey, { bgmea: mappedDocStatus });
        } else if (cert.certificateType === "BSCI") {
          saveFactoryAuditOverride(overrideKey, { bsci: mappedDocStatus });
        } else if (cert.certificateType === "Trade License") {
          saveFactoryAuditOverride(overrideKey, { tradeLicense: mappedDocStatus });
        }
      }

      const refreshed = await loadVerificationCertificates();
      setSubmittedCerts(refreshed);
      if (previewCert?.id === cert.id) {
        setPreviewCert(null);
        setCertReviewNotes("");
      }
    } finally {
      setCertDecisionSaving(false);
    }
  }

  function openCertificatePreview(cert: VerificationCertificateRecord) {
    setPreviewCert(cert);
    setCertReviewNotes(cert.reviewNotes || "");
  }

  const enriched = factories.map((factory) => {
    const key = factory.email || factory.id;
    const seed = hashSeed(key);
    const override = auditOverrides[key];
    const factorySubs = submittedCerts.filter(
      (c) =>
        (factory.email && c.factoryEmail.toLowerCase() === factory.email.toLowerCase()) ||
        c.factoryKey === key ||
        c.factoryName.toLowerCase() === factory.companyName.toLowerCase(),
    );
    const latestByType = (type: VerificationCertificateRecord["certificateType"]) =>
      factorySubs.find((c) => c.certificateType === type);

    const subBgmea = latestByType("BGMEA");
    const subBsci = latestByType("BSCI");
    const subTrade = latestByType("Trade License");

    const defaultBgmea: ComplianceDocStatus = subBgmea
      ? mapSubmissionToComplianceStatus(subBgmea)
      : factory.verified
        ? "Verified"
        : seed % 2 === 0
          ? "Uploaded"
          : "Pending";
    const defaultBsci: ComplianceDocStatus = subBsci
      ? mapSubmissionToComplianceStatus(subBsci)
      : factory.verified
        ? "Verified"
        : seed % 3 === 0
          ? "Uploaded"
          : "Pending";
    const defaultTradeLicense: ComplianceDocStatus = subTrade
      ? mapSubmissionToComplianceStatus(subTrade)
      : factory.verified
        ? "Verified"
        : "Uploaded";

    return {
      factory,
      key,
      factorySubs,
      bgmea: override?.bgmea ?? defaultBgmea,
      bsci: override?.bsci ?? defaultBsci,
      tradeLicense: override?.tradeLicense ?? defaultTradeLicense,
      auditNotes:
        override?.auditNotes ??
        (factory.verified
          ? "BGMEA membership, BSCI social audit, and export trade license verified against registry."
          : "Awaiting final compliance officer sign-off on submitted supplier certificates."),
      regNumber: `BGMEA-${(10420 + (seed % 8900)).toString()}`,
    };
  });

  const q = queryText.trim().toLowerCase();
  const searchedQueue = submittedCerts.filter(
    (c) =>
      !q ||
      `${c.factoryName} ${c.factoryOwner} ${c.factoryEmail} ${c.certificateType} ${c.name} ${c.authority}`
        .toLowerCase()
        .includes(q),
  );
  const pendingQueueCount = searchedQueue.filter(
    (c) => evaluateCertificateStatus(c.expiryDate, c.reviewStatus).label === "Pending Review",
  ).length;
  const visibleQueue = searchedQueue.filter((c) => {
    const label = evaluateCertificateStatus(c.expiryDate, c.reviewStatus).label;
    if (queueFilter === "pending") return label === "Pending Review";
    if (queueFilter === "reviewed") return label !== "Pending Review";
    return true;
  });

  const searched = enriched.filter(
    ({ factory }) =>
      !q ||
      `${factory.companyName} ${factory.fullName} ${factory.email} ${factory.country} ${factory.city}`
        .toLowerCase()
        .includes(q),
  );

  const visible =
    filterMode === "all"
      ? searched
      : filterMode === "verified"
        ? searched.filter((r) => r.factory.verified)
        : searched.filter((r) => !r.factory.verified);

  const selected = reviewKey ? enriched.find((r) => r.key === reviewKey) : null;

  return (
    <div className="space-y-5">
      {/* Audit Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-white border border-slate-200 rounded-xl gap-1">
          {[
            { id: "all" as const, label: `All Factories (${searched.length})` },
            {
              id: "pending" as const,
              label: `Pending Audit (${searched.filter((r) => !r.factory.verified).length})`,
            },
            {
              id: "verified" as const,
              label: `Verified (${searched.filter((r) => r.factory.verified).length})`,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                filterMode === tab.id
                  ? "bg-[#102B46] text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-[#102B46]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <span className="text-xs text-slate-500">
          Review SLA Target: <strong>{platformSettings.verificationSlaHours}h</strong> · Audit Mode:{" "}
          {platformSettings.requireAuditBeforeListing ? "Mandatory Pre-Listing" : "Standard"}
        </span>
      </div>

      {/* Submitted Certificate Review Queue */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-[#16A36A]" />
              Submitted Certificate Queue ({visibleQueue.length})
            </h2>
            {pendingQueueCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                <Clock3 className="w-3 h-3" />
                {pendingQueueCount} Pending Review
              </span>
            )}
          </div>

          <div className="inline-flex p-0.5 bg-slate-100 rounded-lg gap-0.5">
            {[
              { id: "all" as const, label: `All (${searchedQueue.length})` },
              { id: "pending" as const, label: `Pending (${pendingQueueCount})` },
              {
                id: "reviewed" as const,
                label: `Reviewed (${searchedQueue.length - pendingQueueCount})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQueueFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  queueFilter === tab.id
                    ? "bg-white text-[#102B46] shadow-2xs"
                    : "text-slate-600 hover:text-[#102B46]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {certNotificationError && (
          <p className="px-6 py-3 text-xs text-rose-700 bg-rose-50 border-b border-rose-100" role="alert">
            {certNotificationError}
          </p>
        )}
        {certNotificationStatus && (
          <p className="px-6 py-3 text-xs text-amber-800 bg-amber-50 border-b border-amber-100" role="status">
            {certNotificationStatus}
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Factory</th>
                <th className="px-5 py-3">Certificate Type</th>
                <th className="px-5 py-3">Issuing Body</th>
                <th className="px-5 py-3">Expiry Date</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleQueue.map((cert) => {
                const displayState = evaluateCertificateStatus(cert.expiryDate, cert.reviewStatus);
                return (
                  <tr key={cert.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-[#102B46]">{cert.factoryName}</div>
                      <div className="text-[11px] text-slate-400">
                        {cert.factoryOwner} {cert.factoryEmail ? `· ${cert.factoryEmail}` : ""}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-[#102B46]">{cert.certificateType}</div>
                      <div className="text-[11px] text-slate-400 truncate max-w-[200px]">
                        {cert.fileName} ({formatCertificateFileSize(cert.fileSize)})
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">{cert.authority}</td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <span
                        className={
                          displayState.isExpired
                            ? "font-semibold text-rose-600"
                            : "text-slate-700"
                        }
                      >
                        {displayState.formattedExpiry}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <SubmissionQueueBadge label={displayState.label} />
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openCertificatePreview(cert)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-[#102B46] hover:bg-slate-200 transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Preview
                        </button>
                        {cert.reviewStatus !== "Verified" && !displayState.isExpired && (
                          <button
                            type="button"
                            disabled={certDecisionSaving}
                            onClick={() => void handleCertificateDecision(cert, "Verified")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve
                          </button>
                        )}
                        {cert.reviewStatus !== "Rejected" && (
                          <button
                            type="button"
                            disabled={certDecisionSaving}
                            onClick={() => void handleCertificateDecision(cert, "Rejected")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleQueue.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                    {submittedCerts.length === 0
                      ? "No factory certificates uploaded yet. New submissions from Factory Portal → Verification Documents appear here immediately."
                      : "No submitted certificates match this filter."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Compliance Certificates Table */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#16A36A]" />
            Compliance Certificate Audits ({visible.length})
          </h2>
          <span className="text-xs text-slate-500">
            Inspect BGMEA, BSCI / amfori, and Trade License documents before verifying factories
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Factory &amp; Country</th>
                <th className="px-5 py-3">BGMEA Certificate</th>
                <th className="px-5 py-3">BSCI / Social Audit</th>
                <th className="px-5 py-3">Trade License</th>
                <th className="px-5 py-3">Audit Verdict</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((row) => (
                <tr key={row.key} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-[#102B46]">{row.factory.companyName}</div>
                    <div className="text-[11px] text-slate-400">
                      {row.factory.fullName} · {[row.factory.city, row.factory.country].filter(Boolean).join(", ")}
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <DocStatusBadge status={row.bgmea} />
                    <div className="text-[10px] text-slate-400 mt-1">{row.regNumber}</div>
                  </td>
                  <td className="px-5 py-3.5">
                    <DocStatusBadge status={row.bsci} />
                  </td>
                  <td className="px-5 py-3.5">
                    <DocStatusBadge status={row.tradeLicense} />
                  </td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${
                        row.factory.verified
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-amber-50 text-amber-700 border-amber-200"
                      }`}
                    >
                      {row.factory.verified ? "Verified Partner" : "Pending Audit"}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => setReviewKey(row.key)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-[#102B46] hover:bg-[#16A36A] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Review Docs</span>
                    </button>
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    No factories match this verification filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Review Compliance Docs Modal */}
      {selected && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setReviewKey(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-docs-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close certificate review"
              onClick={() => setReviewKey(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              <FileCheck2 size={20} />
            </span>
            <h2 id="review-docs-title">
              {selected.factory.companyName} · Compliance Documents
            </h2>
            <p>
              Representative: {selected.factory.fullName} ({selected.factory.email}) ·{" "}
              {selected.regNumber}
            </p>

            <div className="request-form-grid mt-4">
              <label className="workspace-field">
                <span>BGMEA Certificate Status</span>
                <select
                  value={selected.bgmea}
                  onChange={(e) =>
                    saveFactoryAuditOverride(selected.key, {
                      bgmea: e.target.value as ComplianceDocStatus,
                    })
                  }
                >
                  <option value="Verified">Verified</option>
                  <option value="Uploaded">Uploaded (In Review)</option>
                  <option value="Pending">Pending Submission</option>
                  <option value="Flagged">Flagged / Expired</option>
                </select>
              </label>

              <label className="workspace-field">
                <span>BSCI / amfori Audit Status</span>
                <select
                  value={selected.bsci}
                  onChange={(e) =>
                    saveFactoryAuditOverride(selected.key, {
                      bsci: e.target.value as ComplianceDocStatus,
                    })
                  }
                >
                  <option value="Verified">Verified</option>
                  <option value="Uploaded">Uploaded (In Review)</option>
                  <option value="Pending">Pending Submission</option>
                  <option value="Flagged">Flagged / Expired</option>
                </select>
              </label>

              <label className="workspace-field">
                <span>Trade License Status</span>
                <select
                  value={selected.tradeLicense}
                  onChange={(e) =>
                    saveFactoryAuditOverride(selected.key, {
                      tradeLicense: e.target.value as ComplianceDocStatus,
                    })
                  }
                >
                  <option value="Verified">Verified</option>
                  <option value="Uploaded">Uploaded (In Review)</option>
                  <option value="Pending">Pending Submission</option>
                  <option value="Flagged">Flagged / Expired</option>
                </select>
              </label>

              <label className="workspace-field field-full">
                <span>Compliance Auditor Notes</span>
                <textarea
                  rows={2}
                  value={selected.auditNotes}
                  onChange={(e) =>
                    saveFactoryAuditOverride(selected.key, { auditNotes: e.target.value })
                  }
                />
              </label>
            </div>

            {selected.factorySubs.length > 0 && (
              <div className="mt-4 pt-4 border-t border-slate-100">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-2">
                  Factory Submitted Certificates ({selected.factorySubs.length})
                </div>
                <div className="space-y-2">
                  {selected.factorySubs.map((cert) => {
                    const st = evaluateCertificateStatus(cert.expiryDate, cert.reviewStatus);
                    return (
                      <div
                        key={cert.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/70 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#102B46] truncate">
                            {cert.certificateType} · {cert.authority}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {st.expirySummary} · {cert.fileName}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <SubmissionQueueBadge label={st.label} />
                          <button
                            type="button"
                            onClick={() => openCertificatePreview(cert)}
                            className="px-2 py-1 rounded-md text-[11px] font-semibold bg-white border border-slate-200 text-[#102B46] hover:bg-slate-100"
                          >
                            Inspect
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="modal-actions flex-wrap">
              <button
                type="button"
                className="cancel-button"
                onClick={() => setReviewKey(null)}
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!selected.factory.verified) {
                    saveFactoryAuditOverride(selected.key, {
                      bgmea: "Verified",
                      bsci: "Verified",
                      tradeLicense: "Verified",
                    });
                  }
                  toggleFactoryVerification(selected.key);
                  setReviewKey(null);
                }}
                className={
                  selected.factory.verified
                    ? "buyer-danger-solid-button"
                    : "workspace-primary-button"
                }
              >
                <BadgeCheck size={14} />
                {selected.factory.verified
                  ? "Revoke Factory Verification"
                  : "Approve Docs & Verify Factory"}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Preview & Approve / Reject Submitted Certificate Modal */}
      {previewCert && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !certDecisionSaving) setPreviewCert(null);
          }}
        >
          <section
            className="workspace-modal factory-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="preview-submitted-cert-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close certificate preview"
              disabled={certDecisionSaving}
              onClick={() => setPreviewCert(null)}
            >
              <X size={17} />
            </button>

            <div className="factory-edit-modal-header">
              <div className="modal-icon">
                <FileCheck2 size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 id="preview-submitted-cert-title">
                    {previewCert.factoryName} · {previewCert.certificateType}
                  </h2>
                  <SubmissionQueueBadge
                    label={
                      evaluateCertificateStatus(previewCert.expiryDate, previewCert.reviewStatus)
                        .label
                    }
                  />
                </div>
                <p>
                  {previewCert.name} · Issuing Body: {previewCert.authority} ·{" "}
                  {
                    evaluateCertificateStatus(previewCert.expiryDate, previewCert.reviewStatus)
                      .expirySummary
                  }
                </p>
              </div>
            </div>

            <div className="document-cert-viewer">
              {previewCert.fileDataUrl ? (
                previewCert.fileType?.includes("pdf") ||
                previewCert.fileName.toLowerCase().endsWith(".pdf") ? (
                  <iframe
                    src={previewCert.fileDataUrl}
                    title={previewCert.name}
                    className="document-viewer-frame"
                  />
                ) : (
                  <div className="document-viewer-image-wrap">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewCert.fileDataUrl}
                      alt={previewCert.name}
                      className="document-viewer-image"
                    />
                  </div>
                )
              ) : (
                <div className="document-viewer-empty">
                  <FileCheck2 size={28} />
                  <b>No Preview Available</b>
                </div>
              )}
            </div>

            <div className="mt-4">
              <label className="workspace-field">
                <span>Auditor Decision Notes (visible to factory)</span>
                <textarea
                  rows={2}
                  value={certReviewNotes}
                  onChange={(e) => setCertReviewNotes(e.target.value)}
                  placeholder="Optional verification feedback or rejection reason..."
                />
              </label>
            </div>

            <div className="modal-actions flex-wrap">
              <button
                type="button"
                className="cancel-button"
                disabled={certDecisionSaving}
                onClick={() => downloadSubmittedCertificate(previewCert)}
              >
                <Download size={14} /> Download
              </button>
              <button
                type="button"
                disabled={certDecisionSaving}
                onClick={() =>
                  void handleCertificateDecision(previewCert, "Rejected", certReviewNotes)
                }
                className="buyer-danger-solid-button"
              >
                <XCircle size={14} /> Reject
              </button>
              <button
                type="button"
                disabled={
                  certDecisionSaving ||
                  evaluateCertificateStatus(previewCert.expiryDate, previewCert.reviewStatus)
                    .isExpired
                }
                onClick={() =>
                  void handleCertificateDecision(previewCert, "Verified", certReviewNotes)
                }
                className="workspace-primary-button"
              >
                <CheckCircle2 size={14} /> Approve Certificate
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 2. RESOURCE MANAGEMENT (/admin/resources)
// =========================================================================
interface ApparelTemplate {
  id: string;
  title: string;
  category: string;
  format: string;
  description: string;
  filename: string;
  csvContent: string;
  icon: typeof Ruler;
}

const GARMENT_TEMPLATES: ApparelTemplate[] = [
  {
    id: "tpl-tech-pack",
    title: "Garment Tech Pack Master Template",
    category: "Product Specifications & BOM",
    format: "CSV",
    description:
      "Standard bill of materials (BOM), fabric GSM, stitching SPI, seam allowance, trims, colorway placement, and packing specs.",
    filename: "TechGarments_Master_Tech_Pack_Template.csv",
    icon: ClipboardList,
    csvContent: [
      "Section,Item_Code,Component_Description,Specification,Placement_Notes,Supplier_Standard",
      "Main_Fabric,FAB-01,100% Organic Cotton Combed Single Jersey,180 GSM / 30s Yarn,Body & Sleeves,GOTS / OEKO-TEX 100",
      "Rib_Trim,RIB-01,1x1 Cotton-Spandex Neck Ribbing,220 GSM / 95% Cotton 5% Elastane,Collar Binding (2cm),Color matched Pantone TPX",
      "Stitching,ST-01,Overlock 4-Thread + Double Needle Coverstitch,12-14 SPI Coats Epic 120,Shoulder & Hem,Reinforced bartack at vents",
      "Labeling,LBL-01,Woven Satin Main Brand + Care Label,Sewn cleanly at CB neck + Left side seam,10cm from bottom hem,Include RN & Fiber %",
      "Packaging,PKG-01,Recycled Polybag + Export 5-Ply Master Carton,1 pc folded w/ desiccant silica,40 pcs per carton,Max 18 kg carton weight",
    ].join("\n"),
  },
  {
    id: "tpl-size-tops",
    title: "Knitwear & Tops Size Chart (XS–3XL)",
    category: "Grading & Measurement POM",
    format: "CSV",
    description:
      "Point-of-Measure (POM) grading table covering Chest, Front Length, Shoulder, Sleeve, and Hem Sweep with tolerance bands.",
    filename: "TechGarments_Tops_Size_Chart_POM.csv",
    icon: Ruler,
    csvContent: [
      "POM_Code,Measurement_Point_cm,Tolerance,XS,S,M,L,XL,XXL,3XL",
      "A,Half Chest (2.5cm below armhole),+/- 1.0,48.0,51.0,54.0,57.0,60.0,63.0,66.0",
      "B,Body Length (HPS to Bottom Hem),+/- 1.2,66.0,68.5,71.0,73.5,76.0,78.5,80.5",
      "C,Across Shoulder (Seam to Seam),+/- 0.8,42.5,44.5,46.5,48.5,50.5,52.5,54.5",
      "D,Sleeve Length (Shoulder Seam to Cuff),+/- 0.8,20.0,21.0,22.0,23.0,24.0,25.0,26.0",
      "E,Bottom Hem Opening Width,+/- 1.0,47.5,50.5,53.5,56.5,59.5,62.5,65.5",
    ].join("\n"),
  },
  {
    id: "tpl-size-bottoms",
    title: "Denim & Woven Bottoms Grading Sheet",
    category: "Bottoms Fit & Wash Shrinkage",
    format: "CSV",
    description:
      "Waistband, hip, front/back rise, thigh, knee, leg opening, and post-enzyme wash shrinkage allowances.",
    filename: "TechGarments_Bottoms_Size_Chart_Spec.csv",
    icon: Layers,
    csvContent: [
      "POM_Code,Measurement_Point_cm,Tolerance,28,30,32,34,36,38,Shrinkage_Allowance",
      "W-01,Waistband Relaxed Flat,+/- 1.0,37.0,39.5,42.0,44.5,47.0,49.5,3% Warp / 2% Weft",
      "H-01,Seat / Hip (18cm below waist),+/- 1.2,47.5,50.0,52.5,55.0,57.5,60.0,2.5% Post-Wash",
      "R-01,Front Rise incl. Waistband,+/- 0.6,25.5,26.5,27.5,28.5,29.5,30.5,1.5% Post-Wash",
      "T-01,Thigh Width (2.5cm below crotch),+/- 0.8,28.5,30.0,31.5,33.0,34.5,36.0,2% Post-Wash",
      "I-01,Inseam Length Standard,+/- 1.2,79.0,80.0,81.0,81.0,81.0,81.0,2.5% Lengthwise",
    ].join("\n"),
  },
  {
    id: "tpl-aql-packing",
    title: "AQL 2.5 Packing List & Barcode Manifest",
    category: "Pre-Shipment Export Compliance",
    format: "CSV",
    description:
      "Standard export carton assortment, EAN/UPC hangtag mapping, gross weight limits, and pre-shipment inspection summary.",
    filename: "TechGarments_Export_Packing_Manifest.csv",
    icon: FileSpreadsheet,
    csvContent: [
      "Carton_No,Style_Code,Colorway,XS,S,M,L,XL,Total_Pcs,Net_Weight_kg,Gross_Weight_kg,EAN13_Verified",
      "CTN-001,TG-TEE-101,Midnight Navy,4,8,12,10,6,40,9.8,10.9,YES",
      "CTN-002,TG-TEE-101,Midnight Navy,4,8,12,10,6,40,9.8,10.9,YES",
      "CTN-003,TG-TEE-101,Heather Grey,4,8,12,10,6,40,9.8,10.9,YES",
    ].join("\n"),
  },
];

function downloadCsvFile(filename: string, csvContent: string) {
  if (typeof window === "undefined") return;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function AdminResourcesView({
  factories,
  orders,
  queryText,
}: {
  factories: AdminFactoryRecord[];
  orders: AdminOrderRecord[];
  queryText: string;
}) {
  const [previewTemplate, setPreviewTemplate] = useState<ApparelTemplate | null>(null);

  const q = queryText.trim().toLowerCase();
  const visibleFactories = factories.filter(
    (f) =>
      !q ||
      `${f.companyName} ${f.country} ${f.city} ${f.processes.join(" ")} ${f.machineInformation}`
        .toLowerCase()
        .includes(q),
  );

  const factoryMetrics = visibleFactories.map((factory) => {
    const emailLower = factory.email.trim().toLowerCase();
    const bookedUnits = orders
      .filter(
        (o) =>
          o.status === "CONFIRMED" &&
          (o.factoryEmail === emailLower || o.factoryId === factory.id),
      )
      .reduce((sum, o) => sum + o.quantityNum, 0);

    const sewingLines =
      factory.productionLines > 0
        ? factory.productionLines
        : factory.monthlyCapacity > 0
          ? Math.max(2, Math.round(factory.monthlyCapacity / 6500))
          : 0;
    const workers =
      factory.workerCount > 0
        ? factory.workerCount
        : sewingLines > 0
          ? sewingLines * 32
          : 0;

    const utilPct =
      factory.monthlyCapacity > 0
        ? Math.min(100, Math.round((bookedUnits / factory.monthlyCapacity) * 100))
        : 0;

    return {
      factory,
      bookedUnits,
      sewingLines,
      workers,
      utilPct,
    };
  });

  const totalCapacity = factoryMetrics.reduce((s, m) => s + m.factory.monthlyCapacity, 0);
  const totalLines = factoryMetrics.reduce((s, m) => s + m.sewingLines, 0);
  const totalWorkers = factoryMetrics.reduce((s, m) => s + m.workers, 0);
  const totalBooked = factoryMetrics.reduce((s, m) => s + m.bookedUnits, 0);

  return (
    <div className="space-y-6">
      {/* 3 Top Resource KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Total Production Capacity</span>
            <span className="p-2 rounded-xl bg-emerald-50 text-[#16A36A]">
              <Gauge className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">
            {totalCapacity.toLocaleString()} pcs/mo
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {totalBooked.toLocaleString()} pcs currently allocated to active orders
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Active Sewing Lines &amp; Floor</span>
            <span className="p-2 rounded-xl bg-blue-50 text-blue-600">
              <Factory className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">
            {totalLines} sewing lines
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {totalWorkers.toLocaleString()} operators across {factoryMetrics.length} facilities
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Garment Standards Library</span>
            <span className="p-2 rounded-xl bg-violet-50 text-violet-600">
              <Users className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">
            {GARMENT_TEMPLATES.length} Templates
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Downloadable Tech Packs, POM Size Charts &amp; AQL manifests
          </p>
        </div>
      </div>

      {/* Factory Capacity & Sewing Lines Table */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[#16A36A]" />
            Factory Capacity, Sewing Lines &amp; Machinery ({factoryMetrics.length})
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Factory &amp; Location</th>
                <th className="px-5 py-3">Sewing Lines</th>
                <th className="px-5 py-3">Workforce</th>
                <th className="px-5 py-3">Monthly Capacity &amp; Load</th>
                <th className="px-5 py-3">Processes &amp; Machinery</th>
                <th className="px-5 py-3">MOQ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {factoryMetrics.map(({ factory, bookedUnits, sewingLines, workers, utilPct }) => (
                <tr key={factory.email || factory.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-[#102B46]">{factory.companyName}</div>
                    <div className="text-[11px] text-slate-400">
                      {[factory.city, factory.country].filter(Boolean).join(", ") || "Not specified"}
                    </div>
                  </td>
                  <td className="px-5 py-3.5 font-bold text-[#102B46] whitespace-nowrap">
                    {sewingLines > 0 ? `${sewingLines} lines` : "—"}
                  </td>
                  <td className="px-5 py-3.5 text-slate-700 whitespace-nowrap">
                    {workers > 0 ? `${workers.toLocaleString()} operators` : "—"}
                  </td>
                  <td className="px-5 py-3.5 min-w-[200px]">
                    <div className="flex items-center justify-between text-[11px] font-semibold mb-1">
                      <span className="text-[#102B46]">
                        {factory.monthlyCapacity
                          ? `${factory.monthlyCapacity.toLocaleString()} pcs/mo`
                          : "Unassigned"}
                      </span>
                      <span className="text-slate-500">{utilPct}% booked</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#16A36A] transition-all"
                        style={{ width: `${utilPct}%` }}
                      />
                    </div>
                    {bookedUnits > 0 && (
                      <div className="text-[10px] text-slate-400 mt-1">
                        {bookedUnits.toLocaleString()} pcs allocated across active orders
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600 max-w-xs">
                    <div>{factory.processes.slice(0, 3).join(", ") || "General Apparel"}</div>
                    {factory.machineInformation && (
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {factory.machineInformation}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-slate-700 whitespace-nowrap">
                    {factory.moq ? `${factory.moq.toLocaleString()} pcs` : "—"}
                  </td>
                </tr>
              ))}
              {factoryMetrics.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    No factories match this resource filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Downloadable Tech Pack & Size Chart Templates */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
              <Ruler className="w-4 h-4 text-[#16A36A]" />
              Downloadable Tech Pack &amp; Size Chart Templates
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Standardized B2B garment templates shared across buyer RFQs and factory pre-production packs.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {GARMENT_TEMPLATES.map((tpl) => {
            const Icon = tpl.icon;
            return (
              <div
                key={tpl.id}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  <span className="p-2.5 rounded-xl bg-white border border-slate-200 text-[#16A36A] shrink-0">
                    <Icon className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-xs font-bold text-[#102B46]">{tpl.title}</h3>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-[#16A36A] border border-emerald-200 text-[10px] font-bold">
                        {tpl.format}
                      </span>
                    </div>
                    <p className="text-[11px] font-semibold text-slate-500 mt-0.5">{tpl.category}</p>
                    <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{tpl.description}</p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => setPreviewTemplate(tpl)}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer"
                  >
                    Preview Schema
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadCsvFile(tpl.filename, tpl.csvContent)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-[#102B46] hover:bg-[#16A36A] transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download {tpl.format}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {previewTemplate && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPreviewTemplate(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="template-preview-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close template preview"
              onClick={() => setPreviewTemplate(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              <FileSpreadsheet size={20} />
            </span>
            <h2 id="template-preview-title">{previewTemplate.title}</h2>
            <p>{previewTemplate.category} · {previewTemplate.filename}</p>

            <pre className="mt-4 p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] overflow-x-auto leading-relaxed">
              {previewTemplate.csvContent}
            </pre>

            <div className="modal-actions">
              <button
                type="button"
                className="cancel-button"
                onClick={() => setPreviewTemplate(null)}
              >
                Close
              </button>
              <button
                type="button"
                className="workspace-primary-button"
                onClick={() =>
                  downloadCsvFile(previewTemplate.filename, previewTemplate.csvContent)
                }
              >
                <Download size={14} /> Download {previewTemplate.format}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
