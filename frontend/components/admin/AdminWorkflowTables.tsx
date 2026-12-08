"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  CreditCard,
  DollarSign,
  Download,
  Eye,
  FileSignature,
  FileText,
  Lock,
  MoreHorizontal,
  PackageCheck,
  Printer,
  Receipt,
  ShieldCheck,
  Ship,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import {
  formatGarmentDate,
  formatPaymentTermsLabel,
  getCurrencySymbol,
  parseGarmentDate,
} from "@/lib/adminSettings";
import type { AdminPlatformSettings } from "@/types/user";
import type { AdminOrderRecord } from "./AdminDataContext";

export type OrderPhase =
  | "Awaiting Factory"
  | "Contract Signed"
  | "In Production"
  | "QC Review"
  | "Ready to Ship"
  | "Cancelled";

export type ProductionFloorStage = "Cutting" | "Sewing" | "Finishing" | "Packing";
export type TimelineHealthStatus = "On Track" | "At Risk" | "Delayed";
export type QcInspectionStage = "Fabric Check" | "Inline" | "Final Inspection";
export type QcResultStatus = "Passed" | "Failed" | "Scheduled";
export type ShipmentStatus = "Preparing" | "In Transit" | "At Customs" | "Delivered";

interface OrderWorkflowOverride {
  depositPaid?: boolean;
  phase?: OrderPhase;
  productionStage?: ProductionFloorStage;
  progressPercent?: number;
  qcStage?: QcInspectionStage;
  qcDefectRate?: number;
  qcStatus?: QcResultStatus;
  qcNotes?: string;
  freightCarrier?: string;
  trackingNumber?: string;
  blUploaded?: boolean;
  eta?: string;
  shipmentStatus?: ShipmentStatus;
  balanceReleased?: boolean;
}

type WorkflowOverridesMap = Record<string, OrderWorkflowOverride>;

const WORKFLOW_STORAGE_KEY = "techgarments_admin_workflow_overrides";
const WORKFLOW_EVENT = "garmentconnect:admin-workflow-updated";
const EMPTY_OVERRIDES: WorkflowOverridesMap = {};

let cachedRawOverrides: string | null = null;
let cachedOverrides: WorkflowOverridesMap = EMPTY_OVERRIDES;

function getWorkflowOverridesSnapshot(): WorkflowOverridesMap {
  if (typeof window === "undefined") return EMPTY_OVERRIDES;
  try {
    const raw = localStorage.getItem(WORKFLOW_STORAGE_KEY);
    if (raw === cachedRawOverrides) return cachedOverrides;
    cachedRawOverrides = raw;
    if (!raw) {
      cachedOverrides = EMPTY_OVERRIDES;
      return cachedOverrides;
    }
    const parsed = JSON.parse(raw);
    cachedOverrides =
      parsed && typeof parsed === "object"
        ? (parsed as WorkflowOverridesMap)
        : EMPTY_OVERRIDES;
    return cachedOverrides;
  } catch {
    return EMPTY_OVERRIDES;
  }
}

function getServerWorkflowOverrides(): WorkflowOverridesMap {
  return EMPTY_OVERRIDES;
}

function subscribeWorkflowOverrides(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(WORKFLOW_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(WORKFLOW_EVENT, callback);
  };
}

function saveOrderWorkflowOverride(orderId: string, patch: Partial<OrderWorkflowOverride>) {
  if (typeof window === "undefined") return;
  const current = getWorkflowOverridesSnapshot();
  const next: WorkflowOverridesMap = {
    ...current,
    [orderId]: {
      ...(current[orderId] || {}),
      ...patch,
    },
  };
  try {
    const raw = JSON.stringify(next);
    localStorage.setItem(WORKFLOW_STORAGE_KEY, raw);
    cachedRawOverrides = raw;
    cachedOverrides = next;
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new Event(WORKFLOW_EVENT));
}

function useWorkflowOverrides(): WorkflowOverridesMap {
  return useSyncExternalStore(
    subscribeWorkflowOverrides,
    getWorkflowOverridesSnapshot,
    getServerWorkflowOverrides,
  );
}

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function getOrderSuffix(orderId: string): string {
  const cleaned = orderId.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return cleaned.slice(-6) || "100001";
}

function getStageProgressDefault(stage: ProductionFloorStage): number {
  switch (stage) {
    case "Cutting":
      return 25;
    case "Sewing":
      return 55;
    case "Finishing":
      return 75;
    case "Packing":
      return 92;
  }
}

function getSampleSize(quantityNum: number): number {
  if (quantityNum <= 150) return Math.min(quantityNum || 20, 20);
  if (quantityNum <= 500) return 50;
  if (quantityNum <= 1200) return 80;
  if (quantityNum <= 3200) return 125;
  if (quantityNum <= 10000) return 200;
  return 315;
}

function deriveOrderWorkflow(
  order: AdminOrderRecord,
  override: OrderWorkflowOverride | undefined,
  todayMs: number | null,
  commissionRate = 5,
) {
  const seed = hashSeed(order.id);
  const suffix = getOrderSuffix(order.id);
  const contractId = `CNT-${suffix}`;
  const inspectionId = `INSP-${suffix}`;
  const shipmentId = `SHP-${suffix}`;
  const invoiceId = `INV-${suffix}`;

  // Contract defaults
  const depositPaid =
    override?.depositPaid ?? order.status === "CONFIRMED";
  const signaturesLabel =
    order.status === "CANCELLED"
      ? "Voided (Cancelled)"
      : order.status === "CONFIRMED"
        ? "Buyer Signed · Factory Signed"
        : "Buyer Signed · Factory Pending";

  // Production stage & progress defaults
  const confirmedStages: ProductionFloorStage[] = ["Cutting", "Sewing", "Finishing", "Packing"];
  const defaultStage: ProductionFloorStage =
    order.status === "CONFIRMED" ? confirmedStages[seed % 4] : "Cutting";
  const productionStage = override?.productionStage ?? defaultStage;

  const defaultProgress =
    order.status === "CANCELLED"
      ? 0
      : order.status === "PENDING_FACTORY_CONFIRMATION"
        ? 10
        : getStageProgressDefault(productionStage);
  const progressPercent =
    override?.progressPercent !== undefined
      ? override.progressPercent
      : defaultProgress;

  // Phase defaults aligned with production & QC state
  const defaultPhase: OrderPhase =
    order.status === "CANCELLED"
      ? "Cancelled"
      : order.status === "PENDING_FACTORY_CONFIRMATION"
        ? "Awaiting Factory"
        : productionStage === "Packing"
          ? "Ready to Ship"
          : productionStage === "Finishing"
            ? "QC Review"
            : "In Production";
  const phase = override?.phase ?? defaultPhase;

  // QC defaults
  const defaultQcStage: QcInspectionStage =
    order.status === "PENDING_FACTORY_CONFIRMATION" || order.status === "CANCELLED"
      ? "Fabric Check"
      : productionStage === "Packing"
        ? "Final Inspection"
        : productionStage === "Finishing" || productionStage === "Sewing"
          ? "Inline"
          : "Fabric Check";
  const qcStage = override?.qcStage ?? defaultQcStage;

  const defaultRates = [1.1, 1.6, 1.9, 0.9];
  const qcDefectRate =
    override?.qcDefectRate !== undefined
      ? override.qcDefectRate
      : order.status === "PENDING_FACTORY_CONFIRMATION" || order.status === "CANCELLED"
        ? 0.0
        : defaultRates[seed % defaultRates.length];

  const defaultQcStatus: QcResultStatus =
    order.status === "PENDING_FACTORY_CONFIRMATION" || order.status === "CANCELLED"
      ? "Scheduled"
      : productionStage === "Finishing"
        ? "Scheduled"
        : qcDefectRate <= 2.5
          ? "Passed"
          : "Failed";
  const qcStatus = override?.qcStatus ?? defaultQcStatus;

  // Timeline calculation
  let timelineStatus: TimelineHealthStatus = "On Track";
  const formattedDelivery = formatGarmentDate(order.targetDeliveryDate);
  const dueDate = parseGarmentDate(order.targetDeliveryDate);
  if (order.status === "CANCELLED") {
    timelineStatus = "Delayed";
  } else if (progressPercent >= 90 || phase === "Ready to Ship") {
    timelineStatus = "On Track";
  } else if (dueDate && todayMs !== null) {
    const daysRemaining = Math.ceil((dueDate.getTime() - todayMs) / 86_400_000);
    if (daysRemaining < 0) {
      timelineStatus = "Delayed";
    } else if (daysRemaining <= 7 && progressPercent < 75) {
      timelineStatus = "At Risk";
    } else if (daysRemaining <= 14 && progressPercent < 40) {
      timelineStatus = "At Risk";
    }
  }

  // Shipment & B/L defaults
  const carrierChoices = [
    "Sea Freight - Maersk",
    "Air Freight - DHL Express",
    "Sea Freight - MSC",
    "Sea Freight - CMA CGM",
  ];
  const freightCarrier = override?.freightCarrier ?? carrierChoices[seed % carrierChoices.length];
  const trackingNumber =
    override?.trackingNumber ??
    (freightCarrier.toLowerCase().includes("air freight")
      ? `DHL-${suffix}41`
      : `MSKU-${suffix}82`);

  const readyShipStatuses: ShipmentStatus[] = ["Delivered", "At Customs", "In Transit"];
  const defaultShipmentStatus: ShipmentStatus =
    order.status === "CANCELLED" || order.status === "PENDING_FACTORY_CONFIRMATION"
      ? "Preparing"
      : productionStage === "Packing" || phase === "Ready to Ship"
        ? readyShipStatuses[seed % readyShipStatuses.length]
        : "Preparing";
  const shipmentStatus = override?.shipmentStatus ?? defaultShipmentStatus;
  const blUploaded = override?.blUploaded ?? shipmentStatus !== "Preparing";
  const formattedEta = formatGarmentDate(override?.eta || order.targetDeliveryDate);

  // Payment & Escrow defaults (30% Deposit / 70% Against B/L / 5% Commission)
  const balanceReleased =
    override?.balanceReleased ?? (shipmentStatus === "Delivered" && blUploaded && depositPaid);
  const platformFeeRate = Number.isFinite(commissionRate) ? commissionRate : 5;
  const depositAmount = order.totalValue * 0.3;
  const balanceAmount = order.totalValue * 0.7;
  const platformFeeAmount = order.totalValue * (platformFeeRate / 100);
  const netFactoryPayout = Math.max(0, order.totalValue - platformFeeAmount);

  return {
    contractId,
    inspectionId,
    shipmentId,
    invoiceId,
    depositPaid,
    depositAmount,
    balanceAmount,
    balanceReleased,
    platformFeeRate,
    platformFeeAmount,
    netFactoryPayout,
    signaturesLabel,
    phase,
    productionStage,
    progressPercent,
    formattedDelivery,
    formattedEta,
    freightCarrier,
    trackingNumber,
    blUploaded,
    shipmentStatus,
    timelineStatus,
    qcStage,
    qcDefectRate,
    qcStatus,
    qcNotes:
      override?.qcNotes ??
      (qcStatus === "Passed"
        ? "Garment stitching, GSM weight, and seam tension meet ANSI/ASQ Z1.4 (AQL 2.5) tolerance."
        : qcStatus === "Failed"
          ? "Major defect count exceeded 2.5% AQL threshold. Rework requested before shipment release."
          : "Inspector assigned. Awaiting floor lot readiness for sampling check."),
    sampleSize: getSampleSize(order.quantityNum),
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function openPrintableDocument(title: string, bodyHtml: string) {
  if (typeof window === "undefined") return;
  const popup = window.open("", "_blank", "width=880,height=720");
  if (!popup) {
    window.print();
    return;
  }
  popup.document.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <style>
      body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 36px; line-height: 1.5; }
      h1 { font-size: 20px; color: #102b46; margin: 0 0 4px; }
      .sub { font-size: 12px; color: #475569; margin-bottom: 24px; }
      .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; margin-bottom: 22px; }
      .box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; }
      .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; margin-bottom: 3px; }
      .val { font-size: 13px; font-weight: 700; color: #102b46; }
      table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
      th, td { border: 1px solid #cbd5e1; padding: 9px 12px; text-align: left; }
      th { background: #f8fafc; font-size: 11px; text-transform: uppercase; color: #475569; }
      .footer { margin-top: 32px; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 12px; }
    </style>
  </head>
  <body>${bodyHtml}</body>
</html>`);
  popup.document.close();
  popup.focus();
  popup.print();
}

interface WorkflowViewProps {
  orders: AdminOrderRecord[];
  queryText: string;
  totalOrderValue: number;
  platformSettings: AdminPlatformSettings;
}

// =========================================================================
// 1. CONTRACT MANAGEMENT (/admin/contracts)
// =========================================================================
export function AdminContractsView({
  orders,
  queryText,
  totalOrderValue,
  platformSettings,
}: WorkflowViewProps) {
  const overrides = useWorkflowOverrides();
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const q = queryText.trim().toLowerCase();
  const filtered = orders.filter((o) => {
    const suffix = getOrderSuffix(o.id);
    const contractId = `cnt-${suffix}`;
    return (
      !q ||
      `${contractId} ${o.id} ${o.buyerName} ${o.factoryName} ${o.product}`
        .toLowerCase()
        .includes(q)
    );
  });

  const selectedOrder = selectedOrderId ? orders.find((o) => o.id === selectedOrderId) : null;
  const selectedDerived = selectedOrder
    ? deriveOrderWorkflow(selectedOrder, overrides[selectedOrder.id], null)
    : null;

  const incotermLabel = platformSettings.supportedIncoterms[0] || "FOB";
  const paymentTermsLabel = formatPaymentTermsLabel(platformSettings.defaultPaymentTerms);

  function printContractPdf(order: AdminOrderRecord) {
    const wf = deriveOrderWorkflow(order, overrides[order.id], null);
    openPrintableDocument(
      `${wf.contractId} — Garment Manufacturing Contract`,
      `
        <h1>TECHGARMENTS B2B GARMENT MANUFACTURING CONTRACT</h1>
        <div class="sub">Contract ID: <strong>${escapeHtml(wf.contractId)}</strong> &middot; Linked Order: ${escapeHtml(order.id)} &middot; Created: ${escapeHtml(formatGarmentDate(order.createdAt))}</div>
        <div class="grid">
          <div class="box"><div class="label">Buyer Party</div><div class="val">${escapeHtml(order.buyerName)}</div><div>${escapeHtml(order.buyerEmail || "Verified Buyer")}</div></div>
          <div class="box"><div class="label">Manufacturing Factory</div><div class="val">${escapeHtml(order.factoryName)}</div><div>${escapeHtml(order.factoryEmail || "Verified Partner")}</div></div>
          <div class="box"><div class="label">Production Scope</div><div class="val">${escapeHtml(order.product)} (${escapeHtml(order.quantityText)})</div><div>Target Delivery: ${escapeHtml(wf.formattedDelivery)} &middot; Incoterm: ${escapeHtml(incotermLabel)}</div></div>
          <div class="box"><div class="label">Execution &amp; Signatures</div><div class="val">${escapeHtml(wf.signaturesLabel)}</div><div>30% Deposit Status: ${wf.depositPaid ? "PAID" : "UNPAID"}</div></div>
        </div>
        <table>
          <thead><tr><th>Milestone</th><th>Share</th><th>Amount (${escapeHtml(order.currency)})</th><th>Status / Terms</th></tr></thead>
          <tbody>
            <tr><td>Initial Production Deposit</td><td>30%</td><td>${order.currency} ${wf.depositAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td>${wf.depositPaid ? "Paid" : "Unpaid"}</td></tr>
            <tr><td>Final Balance Settlement</td><td>70%</td><td>${order.currency} ${wf.balanceAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td>${escapeHtml(paymentTermsLabel)}</td></tr>
            <tr><td><strong>Total Contract Value</strong></td><td><strong>100%</strong></td><td><strong>${order.currency} ${order.totalValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></td><td><strong>Platform Fee: ${platformSettings.commissionRate}%</strong></td></tr>
          </tbody>
        </table>
        <div class="footer">Generated by TechGarments Enterprise Administration Console &middot; Standard Sample Hold: ${platformSettings.escrowSampleHoldDays} days.</div>
      `,
    );
  }

  return (
    <>
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <FileSignature className="w-4 h-4 text-[#16A36A]" />
            Active &amp; Pending Contracts ({filtered.length})
          </h2>
          <span className="text-xs font-semibold text-[#16A36A]">
            Total Value: {getCurrencySymbol(platformSettings.defaultCurrency)}
            {totalOrderValue.toLocaleString("en-US", { maximumFractionDigits: 2 })} ·{" "}
            {paymentTermsLabel} · {incotermLabel}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Contract ID</th>
                <th className="px-5 py-3">Buyer &amp; Factory</th>
                <th className="px-5 py-3">Contract Value</th>
                <th className="px-5 py-3">30% Deposit Status</th>
                <th className="px-5 py-3">Signatures</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((order) => {
                const wf = deriveOrderWorkflow(order, overrides[order.id], null);
                return (
                  <tr key={order.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <div className="font-mono text-[11px] font-bold text-[#102B46]">{wf.contractId}</div>
                      <div className="text-[11px] text-slate-400">
                        {order.id} · {formatGarmentDate(order.createdAt)}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-slate-800">
                        {order.buyerName} <span className="text-slate-400 font-normal">→</span> {order.factoryName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {order.product} · {order.quantityText}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-[#102B46]">
                        {order.currency} {order.totalValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        30% ({order.currency} {wf.depositAmount.toLocaleString("en-US", { maximumFractionDigits: 0 })})
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <button
                        type="button"
                        onClick={() =>
                          saveOrderWorkflowOverride(order.id, { depositPaid: !wf.depositPaid })
                        }
                        title="Click to toggle 30% deposit payment status"
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                          wf.depositPaid
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                            : "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                        }`}
                      >
                        {wf.depositPaid ? (
                          <><CheckCircle2 className="w-3 h-3" /> Paid</>
                        ) : (
                          <><Clock3 className="w-3 h-3" /> Unpaid</>
                        )}
                      </button>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          order.status === "CANCELLED"
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : order.status === "CONFIRMED"
                              ? "bg-blue-50 text-blue-700 border border-blue-200"
                              : "bg-slate-100 text-slate-700 border border-slate-200"
                        }`}
                      >
                        {wf.signaturesLabel}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(order.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-[#102B46] hover:bg-[#16A36A] transition-colors cursor-pointer"
                      >
                        <FileSignature className="w-3.5 h-3.5" />
                        <span>View Contract PDF</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    No active or pending contracts match your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedOrder && selectedDerived && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedOrderId(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="contract-pdf-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close contract viewer"
              onClick={() => setSelectedOrderId(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              <FileSignature size={20} />
            </span>
            <h2 id="contract-pdf-title">{selectedDerived.contractId} · Manufacturing Contract</h2>
            <p>
              Linked Order {selectedOrder.id} · Issued {formatGarmentDate(selectedOrder.createdAt)} ·{" "}
              {incotermLabel}
            </p>

            <div className="request-detail-grid">
              <span>
                <small>Buyer Entity</small>
                <b>{selectedOrder.buyerName}</b>
              </span>
              <span>
                <small>Factory Entity</small>
                <b>{selectedOrder.factoryName}</b>
              </span>
              <span>
                <small>Garment Specification</small>
                <b>{selectedOrder.product} · {selectedOrder.quantityText}</b>
              </span>
              <span>
                <small>Delivery Target</small>
                <b>{selectedDerived.formattedDelivery}</b>
              </span>
              <span>
                <small>30% Upfront Deposit</small>
                <b>
                  {selectedOrder.currency}{" "}
                  {selectedDerived.depositAmount.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  ({selectedDerived.depositPaid ? "Paid" : "Unpaid"})
                </b>
              </span>
              <span>
                <small>70% Balance ({paymentTermsLabel})</small>
                <b>
                  {selectedOrder.currency}{" "}
                  {selectedDerived.balanceAmount.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </b>
              </span>
              <span>
                <small>Contract Total Value</small>
                <b>
                  {selectedOrder.currency}{" "}
                  {selectedOrder.totalValue.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </b>
              </span>
              <span>
                <small>Signatures</small>
                <b>{selectedDerived.signaturesLabel}</b>
              </span>
            </div>

            <div className="modal-actions flex-wrap">
              <button
                type="button"
                className="cancel-button"
                onClick={() =>
                  saveOrderWorkflowOverride(selectedOrder.id, {
                    depositPaid: !selectedDerived.depositPaid,
                  })
                }
              >
                {selectedDerived.depositPaid ? "Mark 30% Unpaid" : "Mark 30% Paid"}
              </button>
              <button
                type="button"
                className="workspace-primary-button"
                onClick={() => printContractPdf(selectedOrder)}
              >
                <Download size={14} /> Download / Print PDF
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

// =========================================================================
// 2. ORDER MANAGEMENT (/admin/orders)
// =========================================================================
const ORDER_PHASES: OrderPhase[] = [
  "Contract Signed",
  "In Production",
  "QC Review",
  "Ready to Ship",
];

export function AdminOrdersView({
  orders,
  queryText,
  totalOrderValue,
  platformSettings,
}: WorkflowViewProps) {
  const overrides = useWorkflowOverrides();
  const [openMenuOrderId, setOpenMenuOrderId] = useState<string | null>(null);
  const [detailOrderId, setDetailOrderId] = useState<string | null>(null);

  const q = queryText.trim().toLowerCase();
  const filtered = orders.filter(
    (o) => !q || `${o.id} ${o.buyerName} ${o.factoryName} ${o.product}`.toLowerCase().includes(q),
  );

  const detailOrder = detailOrderId ? orders.find((o) => o.id === detailOrderId) : null;
  const detailWorkflow = detailOrder
    ? deriveOrderWorkflow(detailOrder, overrides[detailOrder.id], null)
    : null;

  return (
    <>
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-visible">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-[#16A36A]" />
            Platform Orders &amp; Value ({filtered.length})
          </h2>
          <span className="text-xs font-semibold text-[#16A36A]">
            Total Active Value: {getCurrencySymbol(platformSettings.defaultCurrency)}
            {totalOrderValue.toLocaleString("en-US", { maximumFractionDigits: 2 })} ({platformSettings.commissionRate}% fee ·{" "}
            {formatPaymentTermsLabel(platformSettings.defaultPaymentTerms)})
          </span>
        </div>

        <div className={`overflow-x-auto ${openMenuOrderId ? "pb-44" : ""}`}>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Order ID</th>
                <th className="px-5 py-3">Buyer</th>
                <th className="px-5 py-3">Factory</th>
                <th className="px-5 py-3">Product &amp; Qty</th>
                <th className="px-5 py-3">Total Value</th>
                <th className="px-5 py-3">Delivery Target</th>
                <th className="px-5 py-3">Current Phase</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((order) => {
                const wf = deriveOrderWorkflow(order, overrides[order.id], null);
                const menuOpen = openMenuOrderId === order.id;

                return (
                  <tr key={order.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <div className="font-mono text-[11px] font-semibold text-[#102B46]">{order.id}</div>
                      <div className="text-[11px] text-slate-400">{order.requestId}</div>
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">{order.buyerName}</td>
                    <td className="px-5 py-3.5 font-semibold text-slate-800">{order.factoryName}</td>
                    <td className="px-5 py-3.5 text-slate-700">
                      {order.product} · {order.quantityText}
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-[#102B46]">
                      {order.currency}{" "}
                      {order.totalValue.toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap">
                      {wf.formattedDelivery}
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${
                          wf.phase === "Ready to Ship"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : wf.phase === "QC Review"
                              ? "bg-violet-50 text-violet-700 border-violet-200"
                              : wf.phase === "In Production"
                                ? "bg-blue-50 text-blue-700 border-blue-200"
                                : wf.phase === "Cancelled"
                                  ? "bg-rose-50 text-rose-700 border-rose-200"
                                  : "bg-slate-100 text-slate-700 border-slate-200"
                        }`}
                      >
                        {wf.phase}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${
                          order.status === "CONFIRMED"
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : order.status === "PENDING_FACTORY_CONFIRMATION"
                              ? "bg-amber-50 text-amber-700 border border-amber-200"
                              : "bg-rose-50 text-rose-700 border border-rose-200"
                        }`}
                      >
                        {order.status === "CONFIRMED" ? (
                          <><CheckCircle2 className="w-3 h-3" /> Confirmed</>
                        ) : order.status === "PENDING_FACTORY_CONFIRMATION" ? (
                          <><Clock3 className="w-3 h-3" /> Awaiting Factory</>
                        ) : (
                          "Cancelled"
                        )}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right relative">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuOrderId(null);
                            setDetailOrderId(order.id);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-[#102B46] bg-slate-100 hover:bg-[#16A36A] hover:text-white transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Details</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Order actions for ${order.id}`}
                          aria-expanded={menuOpen}
                          onClick={() => setOpenMenuOrderId(menuOpen ? null : order.id)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-[#102B46] hover:bg-slate-100 transition-colors cursor-pointer"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>

                      {menuOpen && (
                        <div className="absolute right-5 top-11 z-40 w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 text-left admin-dropdown-menu">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuOrderId(null);
                              setDetailOrderId(order.id);
                            }}
                            className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#16A36A]" />
                            <span>View Full Order Details</span>
                          </button>
                          <div className="my-1 border-t border-slate-100" />
                          <div className="px-3.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Move Current Phase
                          </div>
                          {ORDER_PHASES.map((nextPhase) => (
                            <button
                              key={nextPhase}
                              type="button"
                              onClick={() => {
                                saveOrderWorkflowOverride(order.id, { phase: nextPhase });
                                setOpenMenuOrderId(null);
                              }}
                              className={`w-full text-left px-3.5 py-1.5 text-xs hover:bg-slate-50 cursor-pointer ${
                                wf.phase === nextPhase
                                  ? "font-bold text-[#16A36A]"
                                  : "text-slate-600"
                              }`}
                            >
                              {nextPhase}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-5 py-10 text-center text-slate-500">
                    No orders placed yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {detailOrder && detailWorkflow && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDetailOrderId(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="order-detail-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close order details"
              onClick={() => setDetailOrderId(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              <PackageCheck size={20} />
            </span>
            <h2 id="order-detail-title">Order {detailOrder.id} · Master Details</h2>
            <p>
              {detailOrder.product} ({detailOrder.quantityText}) · Created{" "}
              {formatGarmentDate(detailOrder.createdAt)}
            </p>

            <div className="request-detail-grid">
              <span>
                <small>Buyer Organization</small>
                <b>{detailOrder.buyerName}</b>
              </span>
              <span>
                <small>Manufacturing Factory</small>
                <b>{detailOrder.factoryName}</b>
              </span>
              <span>
                <small>Linked Quote / RFQ</small>
                <b>{detailOrder.quoteId || "—"} / {detailOrder.requestId || "—"}</b>
              </span>
              <span>
                <small>Delivery Target</small>
                <b>{detailWorkflow.formattedDelivery}</b>
              </span>
              <span>
                <small>Unit Rate &amp; Total Value</small>
                <b>
                  {detailOrder.currency} {detailOrder.pricePerUnit.toFixed(2)}/pc ·{" "}
                  {detailOrder.currency}{" "}
                  {detailOrder.totalValue.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </b>
              </span>
              <span>
                <small>Contract &amp; Deposit</small>
                <b>
                  {detailWorkflow.contractId} ·{" "}
                  {detailWorkflow.depositPaid ? "30% Paid" : "30% Unpaid"}
                </b>
              </span>
              <span>
                <small>Floor Progress</small>
                <b>
                  {detailWorkflow.productionStage} ({detailWorkflow.progressPercent}% complete)
                </b>
              </span>
              <span>
                <small>Latest QC Inspection</small>
                <b>
                  {detailWorkflow.qcStage} · {detailWorkflow.qcStatus} ({detailWorkflow.qcDefectRate.toFixed(1)}% AQL)
                </b>
              </span>
            </div>

            <div className="mt-4">
              <label className="workspace-field">
                <span>Current Order Phase</span>
                <select
                  value={detailWorkflow.phase}
                  onChange={(e) =>
                    saveOrderWorkflowOverride(detailOrder.id, {
                      phase: e.target.value as OrderPhase,
                    })
                  }
                >
                  <option value="Awaiting Factory">Awaiting Factory</option>
                  {ORDER_PHASES.map((phase) => (
                    <option key={phase} value={phase}>
                      {phase}
                    </option>
                  ))}
                  <option value="Cancelled">Cancelled</option>
                </select>
              </label>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="workspace-primary-button"
                onClick={() => setDetailOrderId(null)}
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

// =========================================================================
// 3. PRODUCTION MONITORING (/admin/production)
// =========================================================================
const FLOOR_STAGES: ProductionFloorStage[] = ["Cutting", "Sewing", "Finishing", "Packing"];

export function AdminProductionView({ orders, queryText }: WorkflowViewProps) {
  const overrides = useWorkflowOverrides();
  const [todayMs, setTodayMs] = useState<number | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setTodayMs(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const q = queryText.trim().toLowerCase();
  const filtered = orders.filter(
    (o) => !q || `${o.id} ${o.factoryName} ${o.buyerName} ${o.product}`.toLowerCase().includes(q),
  );

  const workflows = filtered.map((order) => ({
    order,
    wf: deriveOrderWorkflow(order, overrides[order.id], todayMs),
  }));
  const avgProgress = workflows.length
    ? Math.round(workflows.reduce((sum, item) => sum + item.wf.progressPercent, 0) / workflows.length)
    : 0;

  return (
    <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#16A36A]" />
          Factory Floor Production Monitoring ({workflows.length})
        </h2>
        <span className="text-xs font-semibold text-[#16A36A]">
          Avg Floor Completion: {avgProgress}% across {workflows.length} production lots
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
            <tr>
              <th className="px-5 py-3">Order &amp; Factory</th>
              <th className="px-5 py-3">Product &amp; Qty</th>
              <th className="px-5 py-3">Production Stage</th>
              <th className="px-5 py-3">Progress</th>
              <th className="px-5 py-3">Delivery Target</th>
              <th className="px-5 py-3">Timeline Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {workflows.map(({ order, wf }) => (
              <tr key={order.id} className="hover:bg-slate-50/70">
                <td className="px-5 py-3.5">
                  <div className="font-mono text-[11px] font-bold text-[#102B46]">{order.id}</div>
                  <div className="font-semibold text-slate-800">{order.factoryName}</div>
                  <div className="text-[11px] text-slate-400">Buyer: {order.buyerName}</div>
                </td>
                <td className="px-5 py-3.5">
                  <div className="font-semibold text-slate-800">{order.product}</div>
                  <div className="text-[11px] text-slate-500">{order.quantityText}</div>
                </td>
                <td className="px-5 py-3.5">
                  <select
                    aria-label={`Production stage for ${order.id}`}
                    value={wf.productionStage}
                    disabled={order.status === "CANCELLED"}
                    onChange={(e) => {
                      const nextStage = e.target.value as ProductionFloorStage;
                      saveOrderWorkflowOverride(order.id, {
                        productionStage: nextStage,
                        progressPercent: getStageProgressDefault(nextStage),
                      });
                    }}
                    className="h-8 px-2.5 text-xs font-semibold text-[#102B46] bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-[#16A36A] cursor-pointer"
                  >
                    {FLOOR_STAGES.map((stage) => (
                      <option key={stage} value={stage}>
                        {stage}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-5 py-3.5 min-w-[190px]">
                  <div className="flex items-center justify-between text-[11px] font-semibold mb-1">
                    <span className="text-slate-700">{wf.progressPercent}% completed</span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        wf.timelineStatus === "Delayed"
                          ? "bg-rose-500"
                          : wf.timelineStatus === "At Risk"
                            ? "bg-amber-500"
                            : "bg-[#16A36A]"
                      }`}
                      style={{ width: `${wf.progressPercent}%` }}
                    />
                  </div>
                </td>
                <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap">
                  {wf.formattedDelivery}
                </td>
                <td className="px-5 py-3.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${
                      wf.timelineStatus === "On Track"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : wf.timelineStatus === "At Risk"
                          ? "bg-amber-50 text-amber-700 border-amber-200"
                          : "bg-rose-50 text-rose-700 border-rose-200"
                    }`}
                  >
                    {wf.timelineStatus === "On Track" ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <AlertTriangle className="w-3 h-3" />
                    )}
                    <span>{wf.timelineStatus}</span>
                  </span>
                </td>
              </tr>
            ))}
            {workflows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                  No production runs scheduled yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// =========================================================================
// 4. QUALITY CONTROL (/admin/quality-control)
// =========================================================================
const QC_STAGES: QcInspectionStage[] = ["Fabric Check", "Inline", "Final Inspection"];
const QC_STATUSES: QcResultStatus[] = ["Passed", "Failed", "Scheduled"];

export function AdminQualityControlView({ orders, queryText }: WorkflowViewProps) {
  const overrides = useWorkflowOverrides();
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const q = queryText.trim().toLowerCase();
  const filtered = orders.filter((o) => {
    const suffix = getOrderSuffix(o.id);
    const inspId = `insp-${suffix}`;
    return (
      !q ||
      `${inspId} ${o.id} ${o.factoryName} ${o.buyerName} ${o.product}`
        .toLowerCase()
        .includes(q)
    );
  });

  const selectedOrder = selectedOrderId ? orders.find((o) => o.id === selectedOrderId) : null;
  const selectedQc = selectedOrder
    ? deriveOrderWorkflow(selectedOrder, overrides[selectedOrder.id], null)
    : null;

  function printQcReport(order: AdminOrderRecord) {
    const wf = deriveOrderWorkflow(order, overrides[order.id], null);
    openPrintableDocument(
      `${wf.inspectionId} — Garment QC Inspection Report`,
      `
        <h1>TECHGARMENTS GARMENT QUALITY CONTROL INSPECTION REPORT</h1>
        <div class="sub">Inspection ID: <strong>${escapeHtml(wf.inspectionId)}</strong> &middot; Order: ${escapeHtml(order.id)} &middot; Standard: ANSI/ASQ Z1.4 Level II (AQL 2.5)</div>
        <div class="grid">
          <div class="box"><div class="label">Manufacturing Factory</div><div class="val">${escapeHtml(order.factoryName)}</div><div>Buyer: ${escapeHtml(order.buyerName)}</div></div>
          <div class="box"><div class="label">Inspected Style &amp; Lot Size</div><div class="val">${escapeHtml(order.product)}</div><div>Lot Size: ${escapeHtml(order.quantityText)} &middot; Sample Checked: ${wf.sampleSize} pcs</div></div>
          <div class="box"><div class="label">Inspection Stage</div><div class="val">${escapeHtml(wf.qcStage)}</div><div>Delivery Target: ${escapeHtml(wf.formattedDelivery)}</div></div>
          <div class="box"><div class="label">AQL Verdict</div><div class="val">${escapeHtml(wf.qcStatus)} (${wf.qcDefectRate.toFixed(1)}% Defect Rate)</div><div>Threshold: &le; 2.5% AQL</div></div>
        </div>
        <div class="box"><div class="label">Inspector Findings &amp; Remarks</div><div>${escapeHtml(wf.qcNotes)}</div></div>
        <div class="footer">Generated by TechGarments Quality Assurance Desk.</div>
      `,
    );
  }

  return (
    <>
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#16A36A]" />
            Garment Quality Control &amp; Inspections ({filtered.length})
          </h2>
          <span className="text-xs text-slate-500">
            ANSI/ASQ Z1.4 · Max Major AQL Threshold: 2.5%
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Inspection ID &amp; Order</th>
                <th className="px-5 py-3">Factory</th>
                <th className="px-5 py-3">Inspection Stage</th>
                <th className="px-5 py-3">AQL Defect Rate %</th>
                <th className="px-5 py-3">QC Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((order) => {
                const wf = deriveOrderWorkflow(order, overrides[order.id], null);
                const overThreshold = wf.qcDefectRate > 2.5;

                return (
                  <tr key={order.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <div className="font-mono text-[11px] font-bold text-[#102B46]">{wf.inspectionId}</div>
                      <div className="text-[11px] text-slate-500">
                        {order.id} · {order.product}
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-slate-800">{order.factoryName}</div>
                      <div className="text-[11px] text-slate-400">
                        Buyer: {order.buyerName} · {wf.sampleSize} pcs sampled
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-[#102B46] border border-slate-200">
                        {wf.qcStage}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div
                        className={`font-bold ${
                          overThreshold ? "text-rose-600" : "text-emerald-700"
                        }`}
                      >
                        {wf.qcDefectRate.toFixed(1)}%
                      </div>
                      <div className="text-[10px] text-slate-400">AQL 2.5 limit</div>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          wf.qcStatus === "Passed"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : wf.qcStatus === "Failed"
                              ? "bg-rose-50 text-rose-700 border-rose-200"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                        }`}
                      >
                        {wf.qcStatus === "Passed" ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : wf.qcStatus === "Failed" ? (
                          <AlertTriangle className="w-3 h-3" />
                        ) : (
                          <Clock3 className="w-3 h-3" />
                        )}
                        <span>{wf.qcStatus}</span>
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(order.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-[#102B46] hover:bg-[#16A36A] transition-colors cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>View QC Report</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    No quality control inspections queued yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedOrder && selectedQc && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedOrderId(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="qc-report-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close QC report"
              onClick={() => setSelectedOrderId(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              <ClipboardCheck size={20} />
            </span>
            <h2 id="qc-report-title">{selectedQc.inspectionId} · QC Inspection Report</h2>
            <p>
              Order {selectedOrder.id} · {selectedOrder.factoryName} · {selectedOrder.product}
            </p>

            <div className="request-detail-grid">
              <span>
                <small>Factory</small>
                <b>{selectedOrder.factoryName}</b>
              </span>
              <span>
                <small>Buyer</small>
                <b>{selectedOrder.buyerName}</b>
              </span>
              <span>
                <small>Lot Qty / Sample Checked</small>
                <b>{selectedOrder.quantityText} / {selectedQc.sampleSize} pcs</b>
              </span>
              <span>
                <small>Delivery Target</small>
                <b>{selectedQc.formattedDelivery}</b>
              </span>
            </div>

            <div className="request-form-grid mt-4">
              <label className="workspace-field">
                <span>Inspection Stage</span>
                <select
                  value={selectedQc.qcStage}
                  onChange={(e) =>
                    saveOrderWorkflowOverride(selectedOrder.id, {
                      qcStage: e.target.value as QcInspectionStage,
                    })
                  }
                >
                  {QC_STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {stage}
                    </option>
                  ))}
                </select>
              </label>

              <label className="workspace-field">
                <span>QC Status</span>
                <select
                  value={selectedQc.qcStatus}
                  onChange={(e) =>
                    saveOrderWorkflowOverride(selectedOrder.id, {
                      qcStatus: e.target.value as QcResultStatus,
                    })
                  }
                >
                  {QC_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </label>

              <label className="workspace-field">
                <span>AQL Defect Rate (%)</span>
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={0.1}
                  value={selectedQc.qcDefectRate}
                  onChange={(e) => {
                    const rate = Math.max(0, Math.min(25, Number(e.target.value) || 0));
                    saveOrderWorkflowOverride(selectedOrder.id, {
                      qcDefectRate: rate,
                      qcStatus: rate > 2.5 ? "Failed" : "Passed",
                    });
                  }}
                />
              </label>

              <label className="workspace-field field-full">
                <span>Inspector Findings &amp; Notes</span>
                <textarea
                  rows={2}
                  value={selectedQc.qcNotes}
                  onChange={(e) =>
                    saveOrderWorkflowOverride(selectedOrder.id, { qcNotes: e.target.value })
                  }
                />
              </label>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="cancel-button"
                onClick={() => setSelectedOrderId(null)}
              >
                Close
              </button>
              <button
                type="button"
                className="workspace-primary-button"
                onClick={() => printQcReport(selectedOrder)}
              >
                <Printer size={14} /> Print QC Report
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

// =========================================================================
// 5. SHIPMENT MANAGEMENT (/admin/shipments)
// =========================================================================
const SHIPMENT_STATUSES: ShipmentStatus[] = [
  "Preparing",
  "In Transit",
  "At Customs",
  "Delivered",
];

const FREIGHT_CARRIER_PRESETS = [
  "Sea Freight - Maersk",
  "Sea Freight - MSC",
  "Sea Freight - CMA CGM",
  "Air Freight - DHL Express",
  "Air Freight - FedEx Cargo",
];

export function AdminShipmentsView({
  orders,
  queryText,
  platformSettings,
}: WorkflowViewProps) {
  const overrides = useWorkflowOverrides();
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const q = queryText.trim().toLowerCase();
  const commissionRate = platformSettings.commissionRate ?? 5;
  const incotermLabel = platformSettings.supportedIncoterms[0] || "FOB";

  const filtered = orders.filter((o) => {
    const suffix = getOrderSuffix(o.id);
    const wf = deriveOrderWorkflow(o, overrides[o.id], null, commissionRate);
    return (
      !q ||
      `shp-${suffix} ${o.id} ${o.buyerName} ${o.factoryName} ${wf.freightCarrier} ${wf.trackingNumber} ${o.product}`
        .toLowerCase()
        .includes(q)
    );
  });

  const rows = filtered.map((order) => ({
    order,
    wf: deriveOrderWorkflow(order, overrides[order.id], null, commissionRate),
  }));

  const uploadedCount = rows.filter((r) => r.wf.blUploaded).length;
  const inTransitCount = rows.filter(
    (r) => r.wf.shipmentStatus === "In Transit" || r.wf.shipmentStatus === "At Customs",
  ).length;

  const selectedOrder = selectedOrderId ? orders.find((o) => o.id === selectedOrderId) : null;
  const selectedShip = selectedOrder
    ? deriveOrderWorkflow(selectedOrder, overrides[selectedOrder.id], null, commissionRate)
    : null;

  function printBillOfLading(order: AdminOrderRecord) {
    const wf = deriveOrderWorkflow(order, overrides[order.id], null, commissionRate);
    openPrintableDocument(
      `${wf.shipmentId} — Bill of Lading (${wf.trackingNumber})`,
      `
        <h1>OCEAN / AIR BILL OF LADING &amp; DISPATCH SUMMARY</h1>
        <div class="sub">Shipment ID: <strong>${escapeHtml(wf.shipmentId)}</strong> &middot; Linked Order: ${escapeHtml(order.id)} &middot; Incoterm: ${escapeHtml(incotermLabel)}</div>
        <div class="grid">
          <div class="box"><div class="label">Shipper (Exporter / Factory)</div><div class="val">${escapeHtml(order.factoryName)}</div><div>${escapeHtml(order.factoryEmail || "Verified Exporter")}</div></div>
          <div class="box"><div class="label">Consignee (Buyer)</div><div class="val">${escapeHtml(order.buyerName)}</div><div>${escapeHtml(order.buyerEmail || "Verified Consignee")}</div></div>
          <div class="box"><div class="label">Freight Carrier &amp; Tracking</div><div class="val">${escapeHtml(wf.freightCarrier)}</div><div>Container / Waybill #: <strong>${escapeHtml(wf.trackingNumber)}</strong></div></div>
          <div class="box"><div class="label">B/L &amp; Transit Status</div><div class="val">${wf.blUploaded ? "ORIGINAL B/L UPLOADED" : "B/L PENDING"}</div><div>Status: ${escapeHtml(wf.shipmentStatus)} &middot; ETA: ${escapeHtml(wf.formattedEta)}</div></div>
        </div>
        <table>
          <thead><tr><th>Cargo Description</th><th>Quantity</th><th>Contract Value</th><th>70% Against B/L Balance</th></tr></thead>
          <tbody>
            <tr><td>${escapeHtml(order.product)}</td><td>${escapeHtml(order.quantityText)}</td><td>${order.currency} ${order.totalValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td>${wf.balanceReleased ? "Released" : "Held in Escrow"} (${order.currency} ${wf.balanceAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</td></tr>
          </tbody>
        </table>
        <div class="footer">Issued via TechGarments Global Logistics &amp; Trade Desk.</div>
      `,
    );
  }

  return (
    <>
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <Truck className="w-4 h-4 text-[#16A36A]" />
            Active Shipments &amp; Logistics ({rows.length})
          </h2>
          <span className="text-xs text-slate-500">
            {uploadedCount} B/Ls uploaded · {inTransitCount} in transit / customs · Term: {incotermLabel}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Shipment ID &amp; Order</th>
                <th className="px-5 py-3">Buyer &amp; Factory</th>
                <th className="px-5 py-3">Freight Method &amp; Carrier</th>
                <th className="px-5 py-3">Container / Tracking #</th>
                <th className="px-5 py-3">Bill of Lading (B/L)</th>
                <th className="px-5 py-3">ETA</th>
                <th className="px-5 py-3">Shipment Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ order, wf }) => (
                <tr key={order.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5">
                    <div className="font-mono text-[11px] font-bold text-[#102B46]">{wf.shipmentId}</div>
                    <div className="text-[11px] text-slate-500">
                      {order.id} · {order.product}
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-slate-800">
                      {order.buyerName} <span className="text-slate-400 font-normal">←</span> {order.factoryName}
                    </div>
                    <div className="text-[11px] text-slate-400">{order.quantityText}</div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-slate-800">{wf.freightCarrier}</div>
                    <div className="text-[11px] text-slate-400">Incoterm: {incotermLabel}</div>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-[11px] font-semibold text-[#102B46] whitespace-nowrap">
                    {wf.trackingNumber}
                  </td>
                  <td className="px-5 py-3.5">
                    <button
                      type="button"
                      onClick={() =>
                        saveOrderWorkflowOverride(order.id, { blUploaded: !wf.blUploaded })
                      }
                      title="Click to toggle Bill of Lading (B/L) upload status"
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                        wf.blUploaded
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                          : "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                      }`}
                    >
                      {wf.blUploaded ? (
                        <><CheckCircle2 className="w-3 h-3" /> Uploaded</>
                      ) : (
                        <><Clock3 className="w-3 h-3" /> Pending</>
                      )}
                    </button>
                  </td>
                  <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap">
                    {wf.formattedEta}
                  </td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${
                        wf.shipmentStatus === "Delivered"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : wf.shipmentStatus === "In Transit"
                            ? "bg-blue-50 text-blue-700 border-blue-200"
                            : wf.shipmentStatus === "At Customs"
                              ? "bg-amber-50 text-amber-700 border-amber-200"
                              : "bg-slate-100 text-slate-700 border-slate-200"
                      }`}
                    >
                      {wf.shipmentStatus}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedOrderId(order.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-[#102B46] hover:bg-[#16A36A] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Ship className="w-3.5 h-3.5" />
                      <span>Track / View B/L</span>
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-slate-500">
                    No active shipments matching your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedOrder && selectedShip && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedOrderId(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shipment-bl-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close shipment tracker"
              onClick={() => setSelectedOrderId(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              <Truck size={20} />
            </span>
            <h2 id="shipment-bl-title">
              {selectedShip.shipmentId} · Shipment Tracking &amp; B/L
            </h2>
            <p>
              Order {selectedOrder.id} · {selectedOrder.product} ({selectedOrder.quantityText})
            </p>

            <div className="request-detail-grid">
              <span>
                <small>Shipper (Factory)</small>
                <b>{selectedOrder.factoryName}</b>
              </span>
              <span>
                <small>Consignee (Buyer)</small>
                <b>{selectedOrder.buyerName}</b>
              </span>
              <span>
                <small>Bill of Lading (B/L)</small>
                <b>{selectedShip.blUploaded ? "Uploaded & Verified" : "Pending Upload"}</b>
              </span>
              <span>
                <small>Estimated Arrival (ETA)</small>
                <b>{selectedShip.formattedEta}</b>
              </span>
            </div>

            <div className="request-form-grid mt-4">
              <label className="workspace-field">
                <span>Freight Method &amp; Carrier</span>
                <select
                  value={selectedShip.freightCarrier}
                  onChange={(e) =>
                    saveOrderWorkflowOverride(selectedOrder.id, {
                      freightCarrier: e.target.value,
                    })
                  }
                >
                  {FREIGHT_CARRIER_PRESETS.map((carrier) => (
                    <option key={carrier} value={carrier}>
                      {carrier}
                    </option>
                  ))}
                </select>
              </label>

              <label className="workspace-field">
                <span>Container / Tracking #</span>
                <input
                  type="text"
                  value={selectedShip.trackingNumber}
                  onChange={(e) =>
                    saveOrderWorkflowOverride(selectedOrder.id, {
                      trackingNumber: e.target.value,
                    })
                  }
                />
              </label>

              <label className="workspace-field">
                <span>Shipment Status</span>
                <select
                  value={selectedShip.shipmentStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value as ShipmentStatus;
                    saveOrderWorkflowOverride(selectedOrder.id, {
                      shipmentStatus: nextStatus,
                      blUploaded: nextStatus !== "Preparing" ? true : selectedShip.blUploaded,
                    });
                  }}
                >
                  {SHIPMENT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>

              <label className="workspace-field">
                <span>Bill of Lading Document</span>
                <button
                  type="button"
                  onClick={() =>
                    saveOrderWorkflowOverride(selectedOrder.id, {
                      blUploaded: !selectedShip.blUploaded,
                    })
                  }
                  className="cancel-button w-full justify-center"
                >
                  <FileText size={14} />{" "}
                  {selectedShip.blUploaded ? "Mark B/L Pending" : "Mark B/L Uploaded"}
                </button>
              </label>
            </div>

            <div className="modal-actions flex-wrap">
              <button
                type="button"
                className="cancel-button"
                onClick={() => setSelectedOrderId(null)}
              >
                Close
              </button>
              <button
                type="button"
                className="workspace-primary-button"
                onClick={() => printBillOfLading(selectedOrder)}
              >
                <Printer size={14} /> Print B/L Document
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

// =========================================================================
// 6. PAYMENT MANAGEMENT (/admin/payments)
// =========================================================================
export function AdminPaymentsView({
  orders,
  queryText,
  platformSettings,
}: WorkflowViewProps) {
  const overrides = useWorkflowOverrides();
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const commissionRate = platformSettings.commissionRate ?? 5;
  const currencySymbol = getCurrencySymbol(platformSettings.defaultCurrency);
  const paymentTermsLabel = formatPaymentTermsLabel(platformSettings.defaultPaymentTerms);

  const q = queryText.trim().toLowerCase();
  const allActiveRows = orders
    .filter((o) => o.status !== "CANCELLED")
    .map((order) => ({
      order,
      wf: deriveOrderWorkflow(order, overrides[order.id], null, commissionRate),
    }));

  const totalEscrowHeld = allActiveRows.reduce((sum, { wf }) => {
    if (wf.balanceReleased) return sum;
    return sum + (wf.depositPaid ? wf.depositAmount : 0) + wf.balanceAmount;
  }, 0);

  const pendingBlReleases = allActiveRows.reduce(
    (sum, { wf }) => (!wf.balanceReleased ? sum + wf.balanceAmount : sum),
    0,
  );
  const pendingBlCount = allActiveRows.filter(({ wf }) => !wf.balanceReleased).length;
  const blUploadedPendingCount = allActiveRows.filter(
    ({ wf }) => !wf.balanceReleased && wf.blUploaded,
  ).length;

  const platformCommissionEarned = allActiveRows.reduce((sum, { order, wf }) => {
    if (wf.balanceReleased || wf.depositPaid || order.status === "CONFIRMED") {
      return sum + wf.platformFeeAmount;
    }
    return sum;
  }, 0);

  const filtered = orders.filter((o) => {
    const suffix = getOrderSuffix(o.id);
    return (
      !q ||
      `inv-${suffix} ${o.id} ${o.buyerName} ${o.factoryName} ${o.product}`
        .toLowerCase()
        .includes(q)
    );
  });

  const rows = filtered.map((order) => ({
    order,
    wf: deriveOrderWorkflow(order, overrides[order.id], null, commissionRate),
  }));

  const selectedOrder = selectedOrderId ? orders.find((o) => o.id === selectedOrderId) : null;
  const selectedPay = selectedOrder
    ? deriveOrderWorkflow(selectedOrder, overrides[selectedOrder.id], null, commissionRate)
    : null;

  function printEscrowReceipt(order: AdminOrderRecord) {
    const wf = deriveOrderWorkflow(order, overrides[order.id], null, commissionRate);
    openPrintableDocument(
      `${wf.invoiceId} — Escrow Settlement Receipt`,
      `
        <h1>TECHGARMENTS B2B ESCROW &amp; MILESTONE SETTLEMENT RECEIPT</h1>
        <div class="sub">Invoice ID: <strong>${escapeHtml(wf.invoiceId)}</strong> &middot; Order: ${escapeHtml(order.id)} &middot; Terms: ${escapeHtml(paymentTermsLabel)}</div>
        <div class="grid">
          <div class="box"><div class="label">Payer (Buyer)</div><div class="val">${escapeHtml(order.buyerName)}</div><div>${escapeHtml(order.buyerEmail || "Buyer Account")}</div></div>
          <div class="box"><div class="label">Beneficiary (Factory)</div><div class="val">${escapeHtml(order.factoryName)}</div><div>${escapeHtml(order.factoryEmail || "Factory Partner")}</div></div>
          <div class="box"><div class="label">Order &amp; Cargo</div><div class="val">${escapeHtml(order.product)} (${escapeHtml(order.quantityText)})</div><div>B/L Status: ${wf.blUploaded ? "Uploaded" : "Pending"} (${escapeHtml(wf.trackingNumber)})</div></div>
          <div class="box"><div class="label">Payout Settlement Status</div><div class="val">${wf.balanceReleased ? "70% BALANCE RELEASED" : "HELD IN ESCROW"}</div><div>30% Deposit: ${wf.depositPaid ? "Paid" : "Unpaid"}</div></div>
        </div>
        <table>
          <thead><tr><th>Milestone / Ledger Item</th><th>Rate</th><th>Amount (${escapeHtml(order.currency)})</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>Gross Order Value</td><td>100%</td><td>${order.currency} ${order.totalValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td>Active</td></tr>
            <tr><td>30% Production Deposit</td><td>30%</td><td>${order.currency} ${wf.depositAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td>${wf.depositPaid ? "Paid" : "Unpaid"}</td></tr>
            <tr><td>70% Balance (Against B/L)</td><td>70%</td><td>${order.currency} ${wf.balanceAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td>${wf.balanceReleased ? "Released" : "Held in Escrow"}</td></tr>
            <tr><td>Platform Commission Fee</td><td>${commissionRate}%</td><td>-${order.currency} ${wf.platformFeeAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td>Assessed</td></tr>
            <tr><td><strong>Net Factory Disbursement</strong></td><td><strong>${100 - commissionRate}%</strong></td><td><strong>${order.currency} ${wf.netFactoryPayout.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></td><td><strong>${wf.balanceReleased ? "Settled" : "Pending Release"}</strong></td></tr>
          </tbody>
        </table>
        <div class="footer">Issued by TechGarments Treasury &amp; Escrow Administration.</div>
      `,
    );
  }

  return (
    <div className="space-y-6">
      {/* 3 Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Total Escrow Held</span>
            <span className="p-2 rounded-xl bg-blue-50 text-blue-600">
              <Lock className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">
            {currencySymbol}
            {totalEscrowHeld.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Across {pendingBlCount} active orders awaiting final settlement
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Pending 70% B/L Releases</span>
            <span className="p-2 rounded-xl bg-amber-50 text-amber-600">
              <Wallet className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#102B46]">
            {currencySymbol}
            {pendingBlReleases.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {pendingBlCount} pending · {blUploadedPendingCount} with B/L uploaded ready
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200/80 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">
              Platform Commission Earned ({commissionRate}%)
            </span>
            <span className="p-2 rounded-xl bg-emerald-50 text-[#16A36A]">
              <DollarSign className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-[#16A36A]">
            {currencySymbol}
            {platformCommissionEarned.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Standard terms: {paymentTermsLabel}
          </p>
        </div>
      </div>

      {/* Main Payments Table */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-[#16A36A]" />
            Escrow &amp; Milestone Payments ({rows.length})
          </h2>
          <span className="text-xs text-slate-500">
            30% Deposit · 70% Against B/L · {commissionRate}% Platform Fee
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Invoice ID &amp; Order</th>
                <th className="px-5 py-3">Buyer &amp; Factory</th>
                <th className="px-5 py-3">Total Value</th>
                <th className="px-5 py-3">30% Deposit</th>
                <th className="px-5 py-3">70% Balance (Against B/L)</th>
                <th className="px-5 py-3">{commissionRate}% Platform Fee</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ order, wf }) => (
                <tr key={order.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5">
                    <div className="font-mono text-[11px] font-bold text-[#102B46]">{wf.invoiceId}</div>
                    <div className="text-[11px] text-slate-500">
                      {order.id} · {order.product}
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-slate-800">
                      {order.buyerName} <span className="text-slate-400 font-normal">→</span> {order.factoryName}
                    </div>
                    <div className="text-[11px] text-slate-400">{order.quantityText}</div>
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-[#102B46] whitespace-nowrap">
                    {order.currency}{" "}
                    {order.totalValue.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="text-xs font-semibold text-slate-700 mb-1 whitespace-nowrap">
                      {order.currency}{" "}
                      {wf.depositAmount.toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        saveOrderWorkflowOverride(order.id, { depositPaid: !wf.depositPaid })
                      }
                      title="Click to toggle 30% deposit payment status"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                        wf.depositPaid
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                          : "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                      }`}
                    >
                      {wf.depositPaid ? "Paid" : "Unpaid"}
                    </button>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="text-xs font-semibold text-slate-700 mb-1 whitespace-nowrap">
                      {order.currency}{" "}
                      {wf.balanceAmount.toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                          wf.balanceReleased
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-blue-50 text-blue-700 border-blue-200"
                        }`}
                      >
                        {wf.balanceReleased ? "Released" : "Held in Escrow"}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        B/L: {wf.blUploaded ? "Uploaded" : "Pending"}
                      </span>
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="font-bold text-[#16A36A] whitespace-nowrap">
                      {order.currency}{" "}
                      {wf.platformFeeAmount.toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <div className="text-[10px] text-slate-400 whitespace-nowrap">
                      Net: {order.currency}{" "}
                      {wf.netFactoryPayout.toLocaleString("en-US", {
                        maximumFractionDigits: 0,
                      })}
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    {order.status === "CANCELLED" ? (
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(order.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        <span>View Receipt</span>
                      </button>
                    ) : wf.balanceReleased ? (
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(order.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-[#102B46] bg-slate-100 hover:bg-slate-200 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Receipt className="w-3.5 h-3.5 text-[#16A36A]" />
                        <span>View Receipt</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(order.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-[#16A36A] hover:bg-[#138a59] transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        <span>Release Payout</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-500">
                    No escrow invoices or milestone payments recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedOrder && selectedPay && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedOrderId(null);
          }}
        >
          <section
            className="workspace-modal request-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-modal-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close escrow settlement dialog"
              onClick={() => setSelectedOrderId(null)}
            >
              <X size={17} />
            </button>
            <span className="modal-icon">
              {selectedPay.balanceReleased ? <Receipt size={20} /> : <Wallet size={20} />}
            </span>
            <h2 id="payment-modal-title">
              {selectedPay.invoiceId} ·{" "}
              {selectedPay.balanceReleased ? "Escrow Settlement Receipt" : "Authorize 70% Payout Release"}
            </h2>
            <p>
              Order {selectedOrder.id} · {selectedOrder.buyerName} → {selectedOrder.factoryName}
            </p>

            <div className="request-detail-grid">
              <span>
                <small>Gross Invoice Value</small>
                <b>
                  {selectedOrder.currency}{" "}
                  {selectedOrder.totalValue.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </b>
              </span>
              <span>
                <small>30% Upfront Deposit</small>
                <b>
                  {selectedOrder.currency}{" "}
                  {selectedPay.depositAmount.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  ({selectedPay.depositPaid ? "Paid" : "Unpaid"})
                </b>
              </span>
              <span>
                <small>70% Balance (Against B/L)</small>
                <b>
                  {selectedOrder.currency}{" "}
                  {selectedPay.balanceAmount.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{" "}
                  ({selectedPay.balanceReleased ? "Released" : "Held in Escrow"})
                </b>
              </span>
              <span>
                <small>{commissionRate}% Platform Commission</small>
                <b>
                  {selectedOrder.currency}{" "}
                  {selectedPay.platformFeeAmount.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </b>
              </span>
              <span>
                <small>Net Payout to Factory</small>
                <b>
                  {selectedOrder.currency}{" "}
                  {selectedPay.netFactoryPayout.toLocaleString("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </b>
              </span>
              <span>
                <small>Bill of Lading (B/L) Check</small>
                <b>
                  {selectedPay.blUploaded ? "Uploaded" : "Pending Upload"} ({selectedPay.trackingNumber})
                </b>
              </span>
            </div>

            {!selectedPay.blUploaded && !selectedPay.balanceReleased && (
              <div className="profile-edit-error mt-4" role="status">
                Bill of Lading (B/L) is currently marked Pending in Shipment Management. Verify shipping documents before releasing the 70% milestone balance.
              </div>
            )}

            <div className="modal-actions flex-wrap">
              <button
                type="button"
                className="cancel-button"
                onClick={() => printEscrowReceipt(selectedOrder)}
              >
                <Printer size={14} /> Print Receipt
              </button>
              {selectedOrder.status !== "CANCELLED" && !selectedPay.balanceReleased && (
                <button
                  type="button"
                  className="workspace-primary-button"
                  onClick={() =>
                    saveOrderWorkflowOverride(selectedOrder.id, {
                      depositPaid: true,
                      balanceReleased: true,
                    })
                  }
                >
                  <CheckCircle2 size={14} /> Confirm &amp; Release Payout
                </button>
              )}
              {selectedPay.balanceReleased && (
                <button
                  type="button"
                  className="workspace-primary-button"
                  onClick={() => setSelectedOrderId(null)}
                >
                  Done
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
