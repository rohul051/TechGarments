"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BadgeCheck, Building2, CalendarDays, Check, Clock3, Factory, MapPin, Search, Send, ShieldCheck, Trash2, X } from "lucide-react";
import type { FactoryProfileDetails } from "@/types/user";
import {
  factoryCapacityApi,
  type CapacityFactoryProfile,
  type CapacityListing,
  type CapacityRequest,
  type ListingInput,
  type MarketplaceListing,
} from "@/lib/factoryCapacity";

type Props = {
  page: string;
  userId?: string;
  userEmail?: string;
  factoryProfile?: FactoryProfileDetails;
};

type ListingForm = {
  productCategory: string;
  productionType: ListingInput["productionType"];
  totalOfferedCapacity: string;
  availableProductionLines: string;
  availabilityFrom: string;
  availabilityUntil: string;
  pricePerPiece: string;
  factoryLocation: string;
  productionCapabilities: string;
  machineryAndFacilities: string;
  additionalInformation: string;
  contactInformation: string;
};

type CapacityRequestForm = {
  productCategory: string;
  requestedQuantity: string;
  requestedProductionLines: string;
  productionStartDate: string;
  deliveryDeadline: string;
  proposedPricePerPiece: string;
  technicalRequirements: string;
  fabricAndGsmDetails: string;
  sizeAndDesignDetails: string;
  additionalInstructions: string;
};

type NegotiationForm = {
  proposedQuantity: string;
  proposedPricePerPiece: string;
  productionStartDate: string;
  deliveryDeadline: string;
  message: string;
};

const emptyListing: ListingForm = {
  productCategory: "",
  productionType: "Knit",
  totalOfferedCapacity: "",
  availableProductionLines: "",
  availabilityFrom: "",
  availabilityUntil: "",
  pricePerPiece: "",
  factoryLocation: "",
  productionCapabilities: "",
  machineryAndFacilities: "",
  additionalInformation: "",
  contactInformation: "",
};

function toListingInput(form: ListingForm): ListingInput {
  return {
    productCategory: form.productCategory.trim(),
    productionType: form.productionType,
    totalOfferedCapacity: Number(form.totalOfferedCapacity),
    availableProductionLines: Number(form.availableProductionLines),
    availabilityFrom: form.availabilityFrom,
    availabilityUntil: form.availabilityUntil,
    ...(form.pricePerPiece ? { pricePerPiece: Number(form.pricePerPiece) } : {}),
    factoryLocation: form.factoryLocation.trim(),
    productionCapabilities: form.productionCapabilities.trim(),
    machineryAndFacilities: form.machineryAndFacilities.trim(),
    additionalInformation: form.additionalInformation.trim(),
    contactInformation: form.contactInformation.trim(),
    isPublished: true,
  };
}

function fromListing(listing: CapacityListing): ListingForm {
  return {
    productCategory: listing.productCategory,
    productionType: listing.productionType,
    totalOfferedCapacity: String(listing.totalOfferedCapacity),
    availableProductionLines: String(listing.availableProductionLines),
    availabilityFrom: listing.availabilityFrom,
    availabilityUntil: listing.availabilityUntil,
    pricePerPiece: listing.pricePerPiece == null ? "" : String(listing.pricePerPiece),
    factoryLocation: listing.factoryLocation,
    productionCapabilities: listing.productionCapabilities,
    machineryAndFacilities: listing.machineryAndFacilities,
    additionalInformation: listing.additionalInformation,
    contactInformation: listing.contactInformation,
  };
}

function humanize(value: string): string {
  return value.toLowerCase().split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function dateLabel(value: string): string {
  if (!value) return "Not set";
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString();
}

function Field({
  label,
  children,
  required,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className={`capacity-field ${className}`}>
      <span>{label}{required && <b aria-hidden="true"> *</b>}</span>
      {children}
    </label>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`capacity-status capacity-status-${status.toLowerCase().replaceAll("_", "-")}`}>{humanize(status)}</span>;
}

function RequestDetail({ request, onClose }: { request: CapacityRequest; onClose: () => void }) {
  const negotiation = request.negotiationDetails;
  return (
    <div className="capacity-overlay" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="capacity-modal" role="dialog" aria-modal="true" aria-labelledby="capacity-request-detail-title">
        <button className="capacity-modal-close" onClick={onClose} aria-label="Close request details"><X size={18} /></button>
        <span className="capacity-eyebrow">FACTORY COLLABORATION REQUEST</span>
        <h2 id="capacity-request-detail-title">{request.productCategory} request</h2>
        <div className="capacity-detail-grid">
          <span><small>Request status</small><StatusBadge status={request.requestStatus} /></span>
          <span><small>Requested quantity</small><b>{request.requestedQuantity.toLocaleString()} pieces</b></span>
          <span><small>Production lines</small><b>{request.requestedProductionLines}</b></span>
          <span><small>Expected price</small><b>{request.proposedPricePerPiece == null ? "Not provided" : `$${request.proposedPricePerPiece.toFixed(2)} / piece`}</b></span>
          <span><small>Production start</small><b>{dateLabel(request.productionStartDate)}</b></span>
          <span><small>Delivery deadline</small><b>{dateLabel(request.deliveryDeadline)}</b></span>
          <span><small>Request date</small><b>{new Date(request.createdAt).toLocaleString()}</b></span>
        </div>
        {negotiation && <div className="capacity-negotiation-summary">
          <b>Counter proposal</b>
          <p>
            {negotiation.proposedQuantity != null ? `${negotiation.proposedQuantity.toLocaleString()} pieces · ` : ""}
            {negotiation.proposedPricePerPiece != null ? `$${negotiation.proposedPricePerPiece.toFixed(2)} per piece · ` : ""}
            {negotiation.productionStartDate ? `Starts ${dateLabel(negotiation.productionStartDate)} · ` : ""}
            {negotiation.deliveryDeadline ? `Delivery ${dateLabel(negotiation.deliveryDeadline)}` : ""}
          </p>
          {negotiation.message && <p>{negotiation.message}</p>}
        </div>}
        <div className="capacity-detail-block"><b>Technical requirements</b><p>{request.technicalRequirements || "None provided"}</p></div>
        <div className="capacity-detail-block"><b>Fabric and GSM</b><p>{request.fabricAndGsmDetails || "None provided"}</p></div>
        <div className="capacity-detail-block"><b>Size and design</b><p>{request.sizeAndDesignDetails || "None provided"}</p></div>
        <div className="capacity-detail-block"><b>Additional instructions</b><p>{request.additionalInstructions || "None provided"}</p></div>
      </section>
    </div>
  );
}

export function FactoryCapacitySharing({ page, userId, userEmail, factoryProfile }: Props) {
  const [listings, setListings] = useState<CapacityListing[]>([]);
  const [marketplace, setMarketplace] = useState<MarketplaceListing[]>([]);
  const [requests, setRequests] = useState<CapacityRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editingId, setEditingId] = useState("");
  const [listingForm, setListingForm] = useState<ListingForm>({
    ...emptyListing,
    factoryLocation: [factoryProfile?.city, factoryProfile?.country].filter(Boolean).join(", "),
    productionCapabilities: factoryProfile?.processes.join(", ") ?? "",
    machineryAndFacilities: factoryProfile?.machineInformation ?? "",
  });
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [appliedFilters, setAppliedFilters] = useState<Record<string, string>>({});
  const [requestListing, setRequestListing] = useState<MarketplaceListing | null>(null);
  const [requestForm, setRequestForm] = useState<CapacityRequestForm>({
    productCategory: "",
    requestedQuantity: "",
    requestedProductionLines: "",
    productionStartDate: "",
    deliveryDeadline: "",
    proposedPricePerPiece: "",
    technicalRequirements: "",
    fabricAndGsmDetails: "",
    sizeAndDesignDetails: "",
    additionalInstructions: "",
  });
  const [profile, setProfile] = useState<CapacityFactoryProfile | null>(null);
  const [detailRequest, setDetailRequest] = useState<CapacityRequest | null>(null);
  const [negotiationRequest, setNegotiationRequest] = useState<CapacityRequest | null>(null);
  const [negotiationForm, setNegotiationForm] = useState<NegotiationForm>({
    proposedQuantity: "",
    proposedPricePerPiece: "",
    productionStartDate: "",
    deliveryDeadline: "",
    message: "",
  });

  const loadPage = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      setError("Your factory account could not be identified. Sign in again to continue.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      if (page === "Post Available Capacity") {
        setListings(await factoryCapacityApi.ownListings(userEmail));
      } else if (page === "Check Available Capacity") {
        setMarketplace(await factoryCapacityApi.marketplace(appliedFilters, userEmail));
      } else if (page === "My Capacity Requests") {
        setRequests(await factoryCapacityApi.sentRequests(userEmail));
      } else if (page === "Received Capacity Requests") {
        setRequests(await factoryCapacityApi.receivedRequests(userEmail));
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "The capacity data could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [appliedFilters, page, userEmail, userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadPage(), 0);
    return () => window.clearTimeout(timer);
  }, [loadPage]);

  function updateListingField<K extends keyof ListingForm>(key: K, value: ListingForm[K]) {
    setListingForm((current) => ({ ...current, [key]: value }));
  }

  async function submitListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const input = toListingInput(listingForm);
      if (editingId) {
        await factoryCapacityApi.updateListing(editingId, input, userEmail);
        setMessage("Capacity listing updated.");
      } else {
        await factoryCapacityApi.createListing(input, userEmail);
        setMessage("Your capacity is published to the factory marketplace.");
      }
      setEditingId("");
      setListingForm(emptyListing);
      await loadPage();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The capacity listing could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function removeListing(listing: CapacityListing) {
    if (!window.confirm(`Remove the ${listing.productCategory} capacity listing?`)) return;
    setError("");
    setMessage("");
    try {
      await factoryCapacityApi.deleteListing(listing.id, userEmail);
      setMessage("Capacity listing removed.");
      await loadPage();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "The capacity listing could not be removed.");
    }
  }

  function startEditing(listing: CapacityListing) {
    setEditingId(listing.id);
    setListingForm(fromListing(listing));
    setMessage("");
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openCapacityRequest(listing: MarketplaceListing) {
    setRequestListing(listing);
    const today = new Date().toISOString().slice(0, 10);
    setRequestForm({
      productCategory: listing.productCategory,
      requestedQuantity: "",
      requestedProductionLines: "",
      productionStartDate: listing.availabilityFrom > today ? listing.availabilityFrom : today,
      deliveryDeadline: listing.availabilityUntil,
      proposedPricePerPiece: listing.pricePerPiece == null ? "" : String(listing.pricePerPiece),
      technicalRequirements: "",
      fabricAndGsmDetails: "",
      sizeAndDesignDetails: "",
      additionalInstructions: "",
    });
  }

  async function submitCapacityRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!requestListing) return;
    setSaving(true);
    setError("");
    try {
      await factoryCapacityApi.createRequest({
        capacityListingId: requestListing.id,
        productCategory: requestForm.productCategory,
        requestedQuantity: Number(requestForm.requestedQuantity),
        requestedProductionLines: Number(requestForm.requestedProductionLines),
        productionStartDate: requestForm.productionStartDate,
        deliveryDeadline: requestForm.deliveryDeadline,
        ...(requestForm.proposedPricePerPiece ? { proposedPricePerPiece: Number(requestForm.proposedPricePerPiece) } : {}),
        technicalRequirements: requestForm.technicalRequirements,
        fabricAndGsmDetails: requestForm.fabricAndGsmDetails,
        sizeAndDesignDetails: requestForm.sizeAndDesignDetails,
        additionalInstructions: requestForm.additionalInstructions,
      }, userEmail);
      setRequestListing(null);
      setMessage(`Capacity request sent to ${requestListing.factory.companyName}.`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The capacity request could not be sent.");
    } finally {
      setSaving(false);
    }
  }

  async function viewFactoryProfile(factoryId: string) {
    setError("");
    setProfile(null);
    try {
      setProfile(await factoryCapacityApi.factoryProfile(factoryId, userEmail));
    } catch (profileError) {
      setError(profileError instanceof Error ? profileError.message : "Factory profile could not be loaded.");
    }
  }

  async function decide(request: CapacityRequest, action: Parameters<typeof factoryCapacityApi.decide>[1]["action"]) {
    const confirmations: Partial<Record<typeof action, string>> = {
      accept: "Accept this capacity request and reserve the agreed capacity?",
      reject: "Reject this capacity request?",
      cancel: "Cancel this pending capacity request?",
      acceptNegotiation: "Accept the revised terms and reserve the capacity?",
      declineNegotiation: "Decline the proposed terms?",
      cancelCollaboration: "Cancel this collaboration and release its reserved capacity?",
    };
    if (confirmations[action] && !window.confirm(confirmations[action])) return;
    setError("");
    setMessage("");
    setSaving(true);
    try {
      await factoryCapacityApi.decide(request.id, { action }, userEmail);
      const successMessages: Partial<Record<typeof action, string>> = {
        accept: "Request accepted. The agreed capacity is reserved.",
        reject: "Request rejected.",
        cancel: "Pending request cancelled.",
        acceptNegotiation: "Revised terms accepted and capacity reserved.",
        declineNegotiation: "Counter proposal declined.",
        cancelCollaboration: "Collaboration cancelled and reserved capacity released.",
      };
      setMessage(successMessages[action] || "Request updated.");
      await loadPage();
    } catch (decisionError) {
      setError(decisionError instanceof Error ? decisionError.message : "The request could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  async function submitNegotiation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!negotiationRequest) return;
    setSaving(true);
    setError("");
    try {
      await factoryCapacityApi.decide(negotiationRequest.id, {
        action: "negotiate",
        ...(negotiationForm.proposedQuantity ? { proposedQuantity: Number(negotiationForm.proposedQuantity) } : {}),
        ...(negotiationForm.proposedPricePerPiece ? { proposedPricePerPiece: Number(negotiationForm.proposedPricePerPiece) } : {}),
        ...(negotiationForm.productionStartDate ? { productionStartDate: negotiationForm.productionStartDate } : {}),
        ...(negotiationForm.deliveryDeadline ? { deliveryDeadline: negotiationForm.deliveryDeadline } : {}),
        ...(negotiationForm.message ? { message: negotiationForm.message } : {}),
      }, userEmail);
      setNegotiationRequest(null);
      setMessage("Counter proposal sent to the requesting factory.");
      await loadPage();
    } catch (negotiationError) {
      setError(negotiationError instanceof Error ? negotiationError.message : "The counter proposal could not be sent.");
    } finally {
      setSaving(false);
    }
  }

  const isPost = page === "Post Available Capacity";
  const isMarketplace = page === "Check Available Capacity";
  const isSent = page === "My Capacity Requests";

  return (
    <section className="capacity-sharing">
      <header className="capacity-page-header">
        <div>
          <span className="capacity-eyebrow">FACTORY-TO-FACTORY NETWORK</span>
          <h1>{page}</h1>
          <p>
            {isPost
              ? "Publish and manage your unused production capacity."
              : isMarketplace
                ? "Discover verified manufacturing partners with active production availability."
                : isSent
                  ? "Follow the capacity collaborations you have requested."
                  : "Review incoming capacity requests and manage collaboration terms."}
          </p>
        </div>
        {isPost && <span className="capacity-owner"><ShieldCheck size={16} /> Signed in as {factoryProfile?.companyName || userEmail || "your factory"}</span>}
      </header>

      {error && <div className="capacity-alert capacity-alert-error" role="alert">{error}</div>}
      {message && <div className="capacity-alert capacity-alert-success" role="status">{message}</div>}

      {isPost && <>
        <form className="capacity-panel capacity-listing-form" onSubmit={submitListing}>
          <div className="capacity-panel-heading">
            <div><h2>{editingId ? "Edit capacity listing" : "Publish available capacity"}</h2><p>Your factory identity is linked securely to your signed-in account.</p></div>
            {editingId && <button className="capacity-link-button" type="button" onClick={() => { setEditingId(""); setListingForm(emptyListing); }}>Discard edits</button>}
          </div>
          <div className="capacity-form-grid">
            <Field label="Product category" required><input required maxLength={80} placeholder="T-shirt, Polo shirt, Jeans..." value={listingForm.productCategory} onChange={(event) => updateListingField("productCategory", event.target.value)} /></Field>
            <Field label="Production type" required><select required value={listingForm.productionType} onChange={(event) => updateListingField("productionType", event.target.value as ListingForm["productionType"])}>{["Knit", "Woven", "Denim", "Sweater"].map((item) => <option key={item}>{item}</option>)}</select></Field>
            <Field label="Available production lines" required><input required type="number" min="1" step="1" value={listingForm.availableProductionLines} onChange={(event) => updateListingField("availableProductionLines", event.target.value)} /></Field>
            <Field label="Available capacity (pieces)" required><input required type="number" min="1" step="1" value={listingForm.totalOfferedCapacity} onChange={(event) => updateListingField("totalOfferedCapacity", event.target.value)} /></Field>
            <Field label="Available from" required><input required type="date" value={listingForm.availabilityFrom} onChange={(event) => updateListingField("availabilityFrom", event.target.value)} /></Field>
            <Field label="Available until" required><input required type="date" min={listingForm.availabilityFrom} value={listingForm.availabilityUntil} onChange={(event) => updateListingField("availabilityUntil", event.target.value)} /></Field>
            <Field label="Price per piece (optional)"><input type="number" min="0.01" step="0.01" value={listingForm.pricePerPiece} onChange={(event) => updateListingField("pricePerPiece", event.target.value)} /></Field>
            <Field label="Factory location" required><input required maxLength={160} value={listingForm.factoryLocation} onChange={(event) => updateListingField("factoryLocation", event.target.value)} /></Field>
            <Field label="Production capabilities" className="capacity-field-wide"><textarea rows={2} maxLength={3000} placeholder="Processes, certifications, and product expertise" value={listingForm.productionCapabilities} onChange={(event) => updateListingField("productionCapabilities", event.target.value)} /></Field>
            <Field label="Machinery and facilities" className="capacity-field-wide"><textarea rows={2} maxLength={3000} value={listingForm.machineryAndFacilities} onChange={(event) => updateListingField("machineryAndFacilities", event.target.value)} /></Field>
            <Field label="Additional information" className="capacity-field-wide"><textarea rows={2} maxLength={3000} value={listingForm.additionalInformation} onChange={(event) => updateListingField("additionalInformation", event.target.value)} /></Field>
            <Field label="Contact information" className="capacity-field-wide"><textarea rows={2} maxLength={500} placeholder="Contact information you agree to share with registered factories" value={listingForm.contactInformation} onChange={(event) => updateListingField("contactInformation", event.target.value)} /></Field>
          </div>
          <div className="capacity-form-footer"><p>Published listings are visible to other authenticated factory accounts only. Your available capacity is checked by the server against your factory profile.</p><button className="workspace-primary-button" disabled={saving}>{saving ? "Saving..." : editingId ? "Save changes" : <><Send size={15} /> Publish capacity</>}</button></div>
        </form>

        <div className="capacity-list-header"><h2>Your capacity listings</h2><span>{listings.length} listing{listings.length === 1 ? "" : "s"}</span></div>
        {loading ? <div className="capacity-empty"><span className="capacity-spinner" /> Loading your listings…</div> : listings.length === 0 ? <div className="capacity-empty"><Building2 size={26} /><h3>No capacity listings yet</h3><p>Publish your first available production window to connect with other factories.</p></div> : (
          <div className="capacity-own-list">
            {listings.map((listing) => <article className="capacity-own-card" key={listing.id}>
              <div className="capacity-own-main">
                <div className="capacity-card-title"><h3>{listing.productCategory}</h3><StatusBadge status={listing.listingStatus} /></div>
                <p><MapPin size={14} /> {listing.factoryLocation} <span>·</span> {listing.productionType}</p>
                <div className="capacity-metrics"><span><b>{listing.availableCapacity.toLocaleString()}</b> available / {listing.totalOfferedCapacity.toLocaleString()} pieces</span><span><b>{Math.max(0, listing.availableProductionLines - listing.bookedProductionLines)}</b> lines available</span><span><CalendarDays size={14} /> {dateLabel(listing.availabilityFrom)} – {dateLabel(listing.availabilityUntil)}</span></div>
              </div>
              <div className="capacity-card-actions"><button className="capacity-secondary-button" onClick={() => startEditing(listing)}>Edit listing</button><button className="capacity-danger-button" onClick={() => void removeListing(listing)} aria-label={`Delete ${listing.productCategory} listing`}><Trash2 size={15} /> Remove</button></div>
            </article>)}
          </div>
        )}
      </>}

      {isMarketplace && <>
        <form className="capacity-panel capacity-filter-panel" onSubmit={(event) => { event.preventDefault(); setAppliedFilters(filters); }}>
          <div className="capacity-panel-heading"><div><h2>Find available production capacity</h2><p>Search published capacity from other factories. Your own listings are excluded.</p></div></div>
          <div className="capacity-filter-grid">
            <Field label="Factory name"><input placeholder="Factory name" value={filters.factoryName || ""} onChange={(event) => setFilters({ ...filters, factoryName: event.target.value })} /></Field>
            <Field label="Factory location"><input placeholder="City or country" value={filters.factoryLocation || ""} onChange={(event) => setFilters({ ...filters, factoryLocation: event.target.value })} /></Field>
            <Field label="Product category"><input placeholder="T-shirt, Jeans..." value={filters.productCategory || ""} onChange={(event) => setFilters({ ...filters, productCategory: event.target.value })} /></Field>
            <Field label="Production type"><select value={filters.productionType || ""} onChange={(event) => setFilters({ ...filters, productionType: event.target.value })}><option value="">All types</option>{["Knit", "Woven", "Denim", "Sweater"].map((item) => <option key={item}>{item}</option>)}</select></Field>
            <Field label="Minimum available capacity"><input type="number" min="1" value={filters.minimumCapacity || ""} onChange={(event) => setFilters({ ...filters, minimumCapacity: event.target.value })} /></Field>
            <Field label="Minimum production lines"><input type="number" min="1" value={filters.minimumLines || ""} onChange={(event) => setFilters({ ...filters, minimumLines: event.target.value })} /></Field>
            <Field label="Available from"><input type="date" value={filters.availableFrom || ""} onChange={(event) => setFilters({ ...filters, availableFrom: event.target.value })} /></Field>
            <Field label="Available until"><input type="date" value={filters.availableUntil || ""} onChange={(event) => setFilters({ ...filters, availableUntil: event.target.value })} /></Field>
            <Field label="Maximum price per piece"><input type="number" min="0.01" step="0.01" value={filters.maximumPrice || ""} onChange={(event) => setFilters({ ...filters, maximumPrice: event.target.value })} /></Field>
            <Field label="Verification"><select value={filters.verified || ""} onChange={(event) => setFilters({ ...filters, verified: event.target.value })}><option value="">Any status</option><option value="true">Verified</option><option value="false">Not verified</option></select></Field>
          </div>
          <div className="capacity-filter-actions"><button className="workspace-primary-button" disabled={loading}><Search size={15} /> Search capacity</button></div>
        </form>
        <div className="capacity-list-header"><h2>Active factory capacity</h2><span>{marketplace.length} result{marketplace.length === 1 ? "" : "s"}</span></div>
        {loading ? <div className="capacity-empty"><span className="capacity-spinner" /> Searching active listings…</div> : marketplace.length === 0 ? <div className="capacity-empty"><Search size={26} /><h3>No matching capacity found</h3><p>Try changing the filters or check back as factories publish new availability.</p></div> : (
          <div className="capacity-market-grid">{marketplace.map((listing) => <article className="capacity-market-card" key={listing.id}>
            <div className="capacity-market-cover">{listing.factory.photoURL ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={listing.factory.photoURL} alt="" />
            ) : <span><Factory size={30} /></span>}<StatusBadge status={listing.listingStatus} /></div>
            <div className="capacity-market-body">
              <div className="capacity-factory-title"><h3>{listing.factory.companyName}</h3>{listing.factory.verified ? <span className="capacity-verified"><BadgeCheck size={15} /> Verified</span> : <span className="capacity-unverified">Not verified</span>}</div>
              <p className="capacity-location"><MapPin size={14} /> {[listing.factory.city, listing.factory.country].filter(Boolean).join(", ") || listing.factoryLocation}</p>
              <div className="capacity-specialty"><span>{listing.productCategory}</span><span>{listing.productionType}</span></div>
              <div className="capacity-market-facts"><span><b>{listing.availableCapacity.toLocaleString()}</b> pieces available</span><span><b>{Math.max(0, listing.availableProductionLines - listing.bookedProductionLines)}</b> production lines</span><span><CalendarDays size={14} /> {dateLabel(listing.availabilityFrom)} – {dateLabel(listing.availabilityUntil)}</span></div>
              <div className="capacity-price">{listing.pricePerPiece == null ? "Price on request" : `$${listing.pricePerPiece.toFixed(2)} / piece`}</div>
              <p className="capacity-specialization">{listing.factory.products.join(", ") || listing.productCategory}</p>
              <div className="capacity-card-actions"><button className="capacity-secondary-button" onClick={() => void viewFactoryProfile(listing.factoryId)}>View factory profile</button><button className="workspace-primary-button" onClick={() => openCapacityRequest(listing)}><Send size={14} /> Send request</button></div>
            </div>
          </article>)}</div>
        )}
      </>}

      {!isPost && !isMarketplace && <>
        <div className="capacity-request-heading"><div><h2>{isSent ? "Requests you sent" : "Requests received"}</h2><p>{isSent ? "Review responses and counter proposals from partner factories." : "Accept, decline, or negotiate incoming production requests."}</p></div><span className="capacity-request-count">{requests.length}</span></div>
        {loading ? <div className="capacity-empty"><span className="capacity-spinner" /> Loading requests…</div> : requests.length === 0 ? <div className="capacity-empty"><Clock3 size={26} /><h3>{isSent ? "No capacity requests sent" : "No incoming capacity requests"}</h3><p>{isSent ? "Find a partner factory and send a production capacity request." : "New requests from other factories will appear here."}</p></div> : (
          <div className="capacity-request-list">{requests.map((request) => {
            const otherFactory = isSent ? request.receivingFactory : request.requestingFactory;
            const counter = request.negotiationDetails;
            return <article className="capacity-request-card" key={request.id}>
              <div className="capacity-request-top">
                <div><span className="capacity-eyebrow">{isSent ? "RECEIVING FACTORY" : "REQUESTING FACTORY"}</span><h3>{otherFactory?.companyName || "Factory"}</h3><p><MapPin size={13} /> {[otherFactory?.city, otherFactory?.country].filter(Boolean).join(", ") || "Location not provided"}</p></div>
                <StatusBadge status={request.requestStatus} />
              </div>
              <div className="capacity-request-facts">
                <span><small>Product</small><b>{request.productCategory}</b></span>
                <span><small>Quantity</small><b>{request.requestedQuantity.toLocaleString()} pieces</b></span>
                <span><small>Production lines</small><b>{request.requestedProductionLines}</b></span>
                <span><small>Expected price</small><b>{request.proposedPricePerPiece == null ? "Not specified" : `$${request.proposedPricePerPiece.toFixed(2)} / piece`}</b></span>
                <span><small>Production start</small><b>{dateLabel(request.productionStartDate)}</b></span>
                <span><small>Delivery deadline</small><b>{dateLabel(request.deliveryDeadline)}</b></span>
                <span><small>Request date</small><b>{new Date(request.createdAt).toLocaleDateString()}</b></span>
              </div>
              {counter && <div className="capacity-counter-strip"><b>Counter proposal</b><span>{counter.proposedQuantity != null ? `${counter.proposedQuantity.toLocaleString()} pieces` : "Quantity unchanged"}{counter.proposedPricePerPiece != null ? ` · $${counter.proposedPricePerPiece.toFixed(2)} / piece` : ""}</span></div>}
              <div className="capacity-request-actions">
                <button className="capacity-secondary-button" onClick={() => setDetailRequest(request)}>View details</button>
                {isSent && request.requestStatus === "PENDING" && <button className="capacity-danger-button" disabled={saving} onClick={() => void decide(request, "cancel")}>Cancel request</button>}
                {isSent && request.requestStatus === "NEGOTIATION" && <><button className="workspace-primary-button" disabled={saving} onClick={() => void decide(request, "acceptNegotiation")}><Check size={15} /> Accept counter</button><button className="capacity-danger-button" disabled={saving} onClick={() => void decide(request, "declineNegotiation")}>Decline counter</button></>}
                {!isSent && request.requestStatus === "PENDING" && <><button className="workspace-primary-button" disabled={saving} onClick={() => void decide(request, "accept")}><Check size={15} /> Accept & reserve</button><button className="capacity-secondary-button" disabled={saving} onClick={() => setNegotiationRequest(request)}>Negotiate</button><button className="capacity-danger-button" disabled={saving} onClick={() => void decide(request, "reject")}>Reject</button></>}
                {request.requestStatus === "ACCEPTED" && <button className="capacity-danger-button" disabled={saving} onClick={() => void decide(request, "cancelCollaboration")}>Cancel collaboration</button>}
                {!isSent && request.requestStatus === "NEGOTIATION" && <button className="capacity-secondary-button" disabled={saving} onClick={() => setNegotiationRequest(request)}>Revise counter</button>}
              </div>
            </article>;
          })}</div>
        )}
      </>}

      {requestListing && <div className="capacity-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRequestListing(null); }}>
        <form className="capacity-modal capacity-large-modal" onSubmit={submitCapacityRequest} aria-labelledby="capacity-request-form-title">
          <button type="button" className="capacity-modal-close" onClick={() => setRequestListing(null)} aria-label="Close request form"><X size={18} /></button>
          <span className="capacity-eyebrow">FACTORY-TO-FACTORY REQUEST</span><h2 id="capacity-request-form-title">Request capacity from {requestListing.factory.companyName}</h2>
          <p className="capacity-modal-intro">Your requesting factory is automatically identified from your authenticated account{factoryProfile?.companyName ? ` (${factoryProfile.companyName})` : ""}.</p>
          <div className="capacity-form-grid">
            <Field label="Selected factory"><input readOnly value={requestListing.factory.companyName} /></Field>
            <Field label="Product category"><input readOnly value={requestForm.productCategory} /></Field>
            <Field label="Required quantity (pieces)" required><input required type="number" min="1" max={requestListing.availableCapacity} value={requestForm.requestedQuantity} onChange={(event) => setRequestForm({ ...requestForm, requestedQuantity: event.target.value })} /></Field>
            <Field label="Required production lines" required><input required type="number" min="1" max={requestListing.availableProductionLines - requestListing.bookedProductionLines} value={requestForm.requestedProductionLines} onChange={(event) => setRequestForm({ ...requestForm, requestedProductionLines: event.target.value })} /></Field>
            <Field label="Production start date" required><input required type="date" min={requestListing.availabilityFrom} max={requestListing.availabilityUntil} value={requestForm.productionStartDate} onChange={(event) => setRequestForm({ ...requestForm, productionStartDate: event.target.value })} /></Field>
            <Field label="Delivery deadline" required><input required type="date" min={requestForm.productionStartDate || requestListing.availabilityFrom} max={requestListing.availabilityUntil} value={requestForm.deliveryDeadline} onChange={(event) => setRequestForm({ ...requestForm, deliveryDeadline: event.target.value })} /></Field>
            <Field label="Expected price per piece"><input type="number" min="0.01" step="0.01" value={requestForm.proposedPricePerPiece} onChange={(event) => setRequestForm({ ...requestForm, proposedPricePerPiece: event.target.value })} /></Field>
            <Field label="Technical requirements" className="capacity-field-wide"><textarea rows={2} value={requestForm.technicalRequirements} onChange={(event) => setRequestForm({ ...requestForm, technicalRequirements: event.target.value })} /></Field>
            <Field label="Fabric and GSM details"><textarea rows={2} value={requestForm.fabricAndGsmDetails} onChange={(event) => setRequestForm({ ...requestForm, fabricAndGsmDetails: event.target.value })} /></Field>
            <Field label="Size and design details"><textarea rows={2} value={requestForm.sizeAndDesignDetails} onChange={(event) => setRequestForm({ ...requestForm, sizeAndDesignDetails: event.target.value })} /></Field>
            <Field label="Additional instructions" className="capacity-field-wide"><textarea rows={2} value={requestForm.additionalInstructions} onChange={(event) => setRequestForm({ ...requestForm, additionalInstructions: event.target.value })} /></Field>
          </div>
          <div className="capacity-modal-actions"><button type="button" className="capacity-secondary-button" onClick={() => setRequestListing(null)}>Back</button><button className="workspace-primary-button" disabled={saving}>{saving ? "Sending…" : <><Send size={15} /> Send capacity request</>}</button></div>
        </form>
      </div>}

      {negotiationRequest && <div className="capacity-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setNegotiationRequest(null); }}>
        <form className="capacity-modal capacity-large-modal" onSubmit={submitNegotiation} aria-labelledby="capacity-negotiate-title">
          <button type="button" className="capacity-modal-close" onClick={() => setNegotiationRequest(null)} aria-label="Close negotiation"><X size={18} /></button>
          <span className="capacity-eyebrow">PROPOSE REVISED TERMS</span><h2 id="capacity-negotiate-title">Negotiate {negotiationRequest.productCategory} request</h2>
          <p className="capacity-modal-intro">Leave a field blank to keep the requester&apos;s original term. The counter proposal does not reserve capacity until accepted.</p>
          <div className="capacity-form-grid">
            <Field label="Revised quantity (pieces)"><input type="number" min="1" value={negotiationForm.proposedQuantity} onChange={(event) => setNegotiationForm({ ...negotiationForm, proposedQuantity: event.target.value })} /></Field>
            <Field label="Revised price per piece"><input type="number" min="0.01" step="0.01" value={negotiationForm.proposedPricePerPiece} onChange={(event) => setNegotiationForm({ ...negotiationForm, proposedPricePerPiece: event.target.value })} /></Field>
            <Field label="Revised production start"><input type="date" value={negotiationForm.productionStartDate} onChange={(event) => setNegotiationForm({ ...negotiationForm, productionStartDate: event.target.value })} /></Field>
            <Field label="Revised delivery deadline"><input type="date" value={negotiationForm.deliveryDeadline} onChange={(event) => setNegotiationForm({ ...negotiationForm, deliveryDeadline: event.target.value })} /></Field>
            <Field label="Message or instructions" className="capacity-field-wide"><textarea rows={3} value={negotiationForm.message} onChange={(event) => setNegotiationForm({ ...negotiationForm, message: event.target.value })} /></Field>
          </div>
          <div className="capacity-modal-actions"><button type="button" className="capacity-secondary-button" onClick={() => setNegotiationRequest(null)}>Cancel</button><button className="workspace-primary-button" disabled={saving}>{saving ? "Sending…" : "Send counter proposal"}</button></div>
        </form>
      </div>}

      {detailRequest && <RequestDetail request={detailRequest} onClose={() => setDetailRequest(null)} />}

      {profile && <div className="capacity-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setProfile(null); }}>
        <section className="capacity-modal" role="dialog" aria-modal="true" aria-labelledby="capacity-factory-profile-title">
          <button className="capacity-modal-close" onClick={() => setProfile(null)} aria-label="Close factory profile"><X size={18} /></button>
          <span className="capacity-eyebrow">REGISTERED FACTORY PROFILE</span><h2 id="capacity-factory-profile-title">{profile.companyName}</h2>
          <p className="capacity-location"><MapPin size={14} /> {[profile.city, profile.country].filter(Boolean).join(", ") || "Location not provided"}</p>
          <p>{profile.verified ? <span className="capacity-verified"><BadgeCheck size={15} /> Verified factory</span> : "Verification not completed"}</p>
          <div className="capacity-detail-block"><b>Products</b><p>{profile.products.join(", ") || "Not specified"}</p></div>
          <div className="capacity-detail-block"><b>Production capabilities</b><p>{profile.processes.join(", ") || "Not specified"}</p></div>
          <h3 className="capacity-profile-list-title">Published capacity</h3>
          {profile.capacityListings.length ? profile.capacityListings.map((listing) => <div className="capacity-profile-listing" key={listing.id}><b>{listing.productCategory} · {listing.productionType}</b><span>{listing.availableCapacity.toLocaleString()} pieces available · {Math.max(0, listing.availableProductionLines - listing.bookedProductionLines)} lines</span><small>{dateLabel(listing.availabilityFrom)} – {dateLabel(listing.availabilityUntil)}{listing.pricePerPiece != null ? ` · $${listing.pricePerPiece.toFixed(2)} per piece` : ""}</small></div>) : <p>No active published capacity.</p>}
        </section>
      </div>}
    </section>
  );
}
