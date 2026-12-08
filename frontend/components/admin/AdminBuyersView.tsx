"use client";

import { useState } from "react";
import {
  Ban,
  CheckCircle2,
  Eye,
  Globe,
  Mail,
  MapPin,
  Phone,
  ShoppingBag,
  UserCheck,
  X,
} from "lucide-react";
import type {
  AdminBuyerRecord,
  AdminOrderRecord,
  AdminRfqRecord,
} from "./AdminDataContext";

type StatusFilter = "ALL" | "Active" | "Suspended";

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function getSafeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z]+:/i.test(trimmed)) return null;
  return `https://${trimmed}`;
}

function BuyerStatusBadge({ status }: { status: "Active" | "Suspended" }) {
  const isSuspended = status === "Suspended";
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
        isSuspended
          ? "bg-rose-50 text-rose-700 border-rose-200"
          : "bg-emerald-50 text-emerald-700 border-emerald-200"
      }`}
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          isSuspended ? "bg-rose-500" : "bg-emerald-500"
        }`}
      />
      {status}
    </span>
  );
}

export function AdminBuyersView({
  buyers,
  rfqs,
  orders,
  queryText,
  toggleBuyerStatus,
}: {
  buyers: AdminBuyerRecord[];
  rfqs: AdminRfqRecord[];
  orders: AdminOrderRecord[];
  queryText: string;
  toggleBuyerStatus: (buyerKey: string) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [selectedBuyerKey, setSelectedBuyerKey] = useState<string | null>(null);

  const q = queryText.trim().toLowerCase();

  const matchesSearch = buyers.filter(
    (b) =>
      !q ||
      `${b.companyName} ${b.fullName} ${b.email} ${b.country} ${b.buyerType} ${b.status}`
        .toLowerCase()
        .includes(q),
  );

  const activeCount = matchesSearch.filter((b) => b.status === "Active").length;
  const suspendedCount = matchesSearch.filter((b) => b.status === "Suspended").length;

  const visibleBuyers = matchesSearch.filter(
    (b) => statusFilter === "ALL" || b.status === statusFilter,
  );

  const selectedBuyer = selectedBuyerKey
    ? buyers.find((b) => (b.email || b.id) === selectedBuyerKey) ?? null
    : null;

  const selectedBuyerRfqs = selectedBuyer
    ? rfqs.filter(
        (r) =>
          (selectedBuyer.email && r.buyerEmail === selectedBuyer.email) ||
          r.buyerId === selectedBuyer.id,
      )
    : [];

  const selectedBuyerOrders = selectedBuyer
    ? orders.filter(
        (o) =>
          (selectedBuyer.email && o.buyerEmail === selectedBuyer.email) ||
          o.buyerId === selectedBuyer.id,
      )
    : [];

  const selectedBuyerSpend = selectedBuyerOrders
    .filter((o) => o.status !== "CANCELLED")
    .reduce((sum, o) => sum + (o.totalValue || 0), 0);

  const selectedSafeUrl = selectedBuyer ? getSafeExternalUrl(selectedBuyer.website) : null;

  return (
    <>
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-[#102B46] flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#16A36A]" />
            Registered Buyers ({visibleBuyers.length})
          </h2>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "ALL", label: `All (${matchesSearch.length})` },
                { id: "Active", label: `Active (${activeCount})` },
                { id: "Suspended", label: `Suspended (${suspendedCount})` },
              ] as const
            ).map((tab) => {
              const isSelected = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                    isSelected
                      ? "bg-[#102B46] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px]">
              <tr>
                <th className="px-5 py-3">Brand / Buyer</th>
                <th className="px-5 py-3">Contact</th>
                <th className="px-5 py-3">Type</th>
                <th className="px-5 py-3">Country</th>
                <th className="px-5 py-3">RFQs</th>
                <th className="px-5 py-3">Orders</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleBuyers.map((buyer) => {
                const buyerKey = buyer.email || buyer.id;
                const buyerRfqsCount = rfqs.filter(
                  (r) =>
                    (buyer.email && r.buyerEmail === buyer.email) ||
                    r.buyerId === buyer.id,
                ).length;
                const buyerOrdersCount = orders.filter(
                  (o) =>
                    (buyer.email && o.buyerEmail === buyer.email) ||
                    o.buyerId === buyer.id,
                ).length;
                const isSuspended = buyer.status === "Suspended";

                return (
                  <tr key={buyerKey} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-[#102B46]">{buyer.companyName}</div>
                      <div className="text-[11px] text-slate-400">{buyer.email}</div>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="text-slate-700 font-medium">{buyer.fullName}</div>
                      {buyer.phone && (
                        <div className="text-[11px] text-slate-400">{buyer.phone}</div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">{buyer.buyerType}</td>
                    <td className="px-5 py-3.5 text-slate-600">{buyer.country}</td>
                    <td className="px-5 py-3.5 font-semibold text-[#102B46]">
                      {buyerRfqsCount}
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-[#16A36A]">
                      {buyerOrdersCount}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <BuyerStatusBadge status={buyer.status} />
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedBuyerKey(buyerKey)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-[#102B46] hover:bg-slate-200 transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleBuyerStatus(buyerKey)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                            isSuspended
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                              : "bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100"
                          }`}
                        >
                          {isSuspended ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Activate
                            </>
                          ) : (
                            <>
                              <Ban className="w-3.5 h-3.5" />
                              Suspend
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleBuyers.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-slate-500">
                    {buyers.length === 0
                      ? "No buyers registered yet."
                      : "No buyer accounts match the selected filter."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Buyer Account Details Modal */}
      {selectedBuyer && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="buyer-detail-modal-title"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2.5">
                  <h3
                    id="buyer-detail-modal-title"
                    className="text-base font-bold text-[#102B46]"
                  >
                    {selectedBuyer.companyName}
                  </h3>
                  <BuyerStatusBadge status={selectedBuyer.status} />
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedBuyer.buyerType} · Account ID: {selectedBuyer.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBuyerKey(null)}
                aria-label="Close buyer details"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Primary Contact
                  </div>
                  <div className="flex items-center gap-2 text-[#102B46] font-semibold">
                    <UserCheck className="w-3.5 h-3.5 text-[#16A36A]" />
                    {selectedBuyer.fullName}
                  </div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    {selectedBuyer.email || "Not provided"}
                  </div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    {selectedBuyer.phone || "Not provided"}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Company Profile
                  </div>
                  <div className="flex items-center gap-2 text-slate-700 font-medium">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {selectedBuyer.country}
                  </div>
                  <div className="flex items-center gap-2 text-slate-600">
                    <Globe className="w-3.5 h-3.5 text-slate-400" />
                    {selectedSafeUrl ? (
                      <a
                        href={selectedSafeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#16A36A] hover:underline truncate"
                      >
                        {selectedBuyer.website}
                      </a>
                    ) : (
                      <span>{selectedBuyer.website || "No website listed"}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 pt-0.5">
                    Buyer Segment: <span className="font-semibold text-[#102B46]">{selectedBuyer.buyerType}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200/80 bg-white">
                  <div className="text-[11px] text-slate-500">RFQs Submitted</div>
                  <div className="text-lg font-bold text-[#102B46] mt-0.5">
                    {selectedBuyerRfqs.length}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200/80 bg-white">
                  <div className="text-[11px] text-slate-500">Orders Placed</div>
                  <div className="text-lg font-bold text-[#16A36A] mt-0.5">
                    {selectedBuyerOrders.length}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200/80 bg-white">
                  <div className="text-[11px] text-slate-500">Active Spend</div>
                  <div className="text-lg font-bold text-[#102B46] mt-0.5">
                    {formatUsd(selectedBuyerSpend)}
                  </div>
                </div>
              </div>

              {selectedBuyerOrders.length > 0 && (
                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-2">
                    Recent Orders ({selectedBuyerOrders.length})
                  </h4>
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {selectedBuyerOrders.slice(0, 4).map((order) => (
                      <div
                        key={order.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-semibold text-[#102B46]">
                            {order.product} · {order.quantityText}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {order.id} · Factory: {order.factoryName}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-semibold text-[#102B46]">
                            {formatUsd(order.totalValue || 0)}
                          </div>
                          <div className="text-[10px] text-slate-500">{order.status}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setSelectedBuyerKey(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100"
              >
                Close
              </button>

              <button
                type="button"
                onClick={() => toggleBuyerStatus(selectedBuyer.email || selectedBuyer.id)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  selectedBuyer.status === "Suspended"
                    ? "bg-[#16A36A] text-white hover:bg-[#138A58]"
                    : "bg-rose-600 text-white hover:bg-rose-700"
                }`}
              >
                {selectedBuyer.status === "Suspended" ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Reactivate Buyer Account
                  </>
                ) : (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    Suspend Buyer Account
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
