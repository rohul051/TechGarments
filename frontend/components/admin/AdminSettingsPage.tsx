"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BadgeCheck,
  BellOff,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  FileCheck2,
  Globe,
  Mail,
  Palette,
  Percent,
  Phone,
  RotateCcw,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import {
  ADMIN_ROLE_OPTIONS,
  CURRENCY_OPTIONS,
  GARMENT_CERTIFICATION_OPTIONS,
  INCOTERM_OPTIONS,
  PAYMENT_TERMS_OPTIONS,
} from "@/lib/adminSettings";
import { compressProfilePicture, normalizeWebsiteUrl } from "@/lib/buyerSettings";
import type {
  AdminCurrency,
  AdminIncoterm,
  AdminPaymentTerm,
  AdminPlatformSettings,
  AdminProfileDetails,
  AdminRole,
} from "@/types/user";
import {
  AccountSettingsSection,
  getDisplayInitials,
  ThemeSettingsSection,
} from "@/components/dashboard/WorkspaceSettingsSections";
import { useAdminData } from "./AdminDataContext";

type AdminSettingsTabId =
  | "profile-security"
  | "marketplace-rfq"
  | "compliance-verification"
  | "currency-payment"
  | "appearance";

const ADMIN_SETTINGS_TABS: {
  id: AdminSettingsTabId;
  label: string;
  icon: typeof UserRound;
}[] = [
  { id: "profile-security", label: "Profile & Security", icon: UserRound },
  { id: "marketplace-rfq", label: "Marketplace & RFQ Rules", icon: SlidersHorizontal },
  { id: "compliance-verification", label: "Compliance & Verification", icon: ShieldCheck },
  { id: "currency-payment", label: "Currency & Payment Terms", icon: Coins },
  { id: "appearance", label: "Theme Colour", icon: Palette },
];

function resolveTabFromHash(hash: string): AdminSettingsTabId | null {
  switch (hash.replace(/^#/, "").toLowerCase()) {
    case "profile-security":
    case "admin-profile-settings":
    case "admin-account-settings":
      return "profile-security";
    case "marketplace-rfq":
    case "admin-platform-settings":
      return "marketplace-rfq";
    case "compliance-verification":
      return "compliance-verification";
    case "currency-payment":
      return "currency-payment";
    case "appearance":
    case "admin-theme-settings":
      return "appearance";
    default:
      return null;
  }
}

export function AdminSettingsPage() {
  const router = useRouter();
  const {
    adminProfile,
    adminTheme,
    platformSettings,
    saveAdminProfile,
    changeAdminTheme,
    updatePlatformSettings,
    clearVerificationOverrides,
    clearReadNotifications,
    resetAdminAccount,
    deleteAdminAccount,
  } = useAdminData();

  const [activeTab, setActiveTab] = useState<AdminSettingsTabId>("profile-security");

  const [prevProfile, setPrevProfile] = useState(adminProfile);
  const [draft, setDraft] = useState<AdminProfileDetails>(adminProfile);
  if (prevProfile !== adminProfile) {
    setPrevProfile(adminProfile);
    setDraft(adminProfile);
  }

  const [prevPlatform, setPrevPlatform] = useState(platformSettings);
  const [platformDraft, setPlatformDraft] = useState<AdminPlatformSettings>(platformSettings);
  if (prevPlatform !== platformSettings) {
    setPrevPlatform(platformSettings);
    setPlatformDraft(platformSettings);
  }

  const fileInputRef = useRef<HTMLInputElement>(null);

  const [photoBusy, setPhotoBusy] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");

  const [rfqRuleMessage, setRfqRuleMessage] = useState("");
  const [rfqRuleError, setRfqRuleError] = useState("");

  const [complianceMessage, setComplianceMessage] = useState("");
  const [complianceError, setComplianceError] = useState("");
  const [cacheMessage, setCacheMessage] = useState("");

  const [currencyMessage, setCurrencyMessage] = useState("");
  const [currencyError, setCurrencyError] = useState("");

  useEffect(() => {
    const syncHashTab = () => {
      const target = resolveTabFromHash(window.location.hash);
      if (target) setActiveTab(target);
    };
    const timer = window.setTimeout(syncHashTab, 0);
    window.addEventListener("hashchange", syncHashTab);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", syncHashTab);
    };
  }, []);

  const hasPhoto = Boolean(draft.photoURL?.trim());

  function selectTab(nextTab: AdminSettingsTabId) {
    setActiveTab(nextTab);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `#${nextTab}`);
    }
  }

  function updateField<K extends keyof AdminProfileDetails>(
    field: K,
    value: AdminProfileDetails[K],
  ) {
    setDraft((current) => ({ ...current, [field]: value }));
    setProfileMessage("");
    setProfileError("");
  }

  function updatePlatformField<K extends keyof AdminPlatformSettings>(
    field: K,
    value: AdminPlatformSettings[K],
  ) {
    setPlatformDraft((current) => ({ ...current, [field]: value }));
    setRfqRuleMessage("");
    setRfqRuleError("");
    setComplianceMessage("");
    setComplianceError("");
    setCurrencyMessage("");
    setCurrencyError("");
  }

  function toggleCertification(cert: string) {
    const exists = platformDraft.requiredCertifications.includes(cert);
    const next = exists
      ? platformDraft.requiredCertifications.filter((c) => c !== cert)
      : [...platformDraft.requiredCertifications, cert];
    updatePlatformField("requiredCertifications", next);
  }

  function toggleIncoterm(term: AdminIncoterm) {
    const exists = platformDraft.supportedIncoterms.includes(term);
    if (exists && platformDraft.supportedIncoterms.length <= 1) {
      setCurrencyError("Keep at least one supported trade Incoterm selected.");
      return;
    }
    const next = exists
      ? platformDraft.supportedIncoterms.filter((t) => t !== term)
      : [...platformDraft.supportedIncoterms, term];
    updatePlatformField("supportedIncoterms", next);
  }

  async function handlePictureSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || photoBusy) return;

    setPhotoBusy(true);
    setProfileError("");
    setProfileMessage("");
    try {
      const compressedDataUrl = await compressProfilePicture(file);
      const nextProfile: AdminProfileDetails = { ...draft, photoURL: compressedDataUrl };
      setDraft(nextProfile);
      await saveAdminProfile(nextProfile);
      setProfileMessage(
        hasPhoto
          ? "Admin profile picture updated."
          : "Profile picture added to your administrator account.",
      );
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "Could not upload profile picture.");
    } finally {
      setPhotoBusy(false);
    }
  }

  async function handleRemovePicture() {
    if (!hasPhoto || photoBusy) return;
    setPhotoBusy(true);
    setProfileError("");
    setProfileMessage("");
    try {
      const nextProfile: AdminProfileDetails = { ...draft, photoURL: "" };
      setDraft(nextProfile);
      await saveAdminProfile(nextProfile);
      setProfileMessage("Admin profile picture removed.");
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "Could not remove profile picture.");
    } finally {
      setPhotoBusy(false);
    }
  }

  async function handleSaveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (profileSaving) return;

    const cleanName = draft.fullName.trim();
    const cleanDepartment = draft.department.trim() || "TechGarments Executive";
    const cleanPhone = draft.phone.trim();

    if (cleanName.length < 2) {
      setProfileError("Please enter a valid full name (at least 2 characters).");
      return;
    }

    const urlCheck = normalizeWebsiteUrl(draft.website);
    if (!urlCheck.valid) {
      setProfileError(urlCheck.error || "Please enter a valid portal website URL.");
      return;
    }

    setProfileSaving(true);
    setProfileError("");
    setProfileMessage("");
    try {
      const nextProfile: AdminProfileDetails = {
        ...draft,
        fullName: cleanName,
        department: cleanDepartment,
        phone: cleanPhone,
        website: urlCheck.value,
      };
      const resultMessage = await saveAdminProfile(nextProfile);
      setDraft(nextProfile);
      setProfileMessage(resultMessage);
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "Failed to save admin profile.");
    } finally {
      setProfileSaving(false);
    }
  }

  function handleSaveRfqRules(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRfqRuleError("");
    setRfqRuleMessage("");

    const moqFloor = Number(platformDraft.minOrderQuantityFloor);
    const maxQuotes = Number(platformDraft.maxQuotesPerRfq);
    const validityDays = Number(platformDraft.rfqValidityDays);

    if (!Number.isFinite(moqFloor) || moqFloor < 1 || moqFloor > 100_000) {
      setRfqRuleError("Minimum Order Quantity (MOQ) floor must be between 1 and 100,000 pcs.");
      return;
    }
    if (!Number.isFinite(maxQuotes) || maxQuotes < 1 || maxQuotes > 50) {
      setRfqRuleError("Maximum quotes per RFQ must be between 1 and 50.");
      return;
    }
    if (!Number.isFinite(validityDays) || validityDays < 1 || validityDays > 180) {
      setRfqRuleError("RFQ validity window must be between 1 and 180 days.");
      return;
    }

    const saved = updatePlatformSettings({
      ...platformSettings,
      minOrderQuantityFloor: moqFloor,
      maxQuotesPerRfq: maxQuotes,
      rfqValidityDays: validityDays,
      requireTechPackOnRfq: platformDraft.requireTechPackOnRfq,
      requireVerifiedFactoriesToQuote: platformDraft.requireVerifiedFactoriesToQuote,
      autoCloseExpiredRfqs: platformDraft.autoCloseExpiredRfqs,
      maintenanceBanner: platformDraft.maintenanceBanner,
    });
    setPlatformDraft(saved);
    setRfqRuleMessage(
      `Marketplace & RFQ rules saved (${saved.minOrderQuantityFloor.toLocaleString()} pcs MOQ floor · ${saved.maxQuotesPerRfq} quotes/RFQ · ${saved.rfqValidityDays}d window).`,
    );
  }

  function handleSaveComplianceRules(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setComplianceError("");
    setComplianceMessage("");

    const slaHours = Number(platformDraft.verificationSlaHours);
    if (!Number.isFinite(slaHours) || slaHours < 1 || slaHours > 336) {
      setComplianceError("Verification review SLA must be between 1 and 336 hours.");
      return;
    }

    const saved = updatePlatformSettings({
      ...platformSettings,
      autoVerifyCompleteFactories: platformDraft.autoVerifyCompleteFactories,
      requireAuditBeforeListing: platformDraft.requireAuditBeforeListing,
      verificationSlaHours: slaHours,
      requiredCertifications: platformDraft.requiredCertifications,
    });
    setPlatformDraft(saved);
    setComplianceMessage(
      `Compliance & Verification rules saved (${saved.verificationSlaHours}h SLA · ${saved.requiredCertifications.length} required certs).`,
    );
  }

  function handleSaveCurrencyAndPayment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCurrencyError("");
    setCurrencyMessage("");

    const rate = Number(platformDraft.commissionRate);
    const holdDays = Number(platformDraft.escrowSampleHoldDays);

    if (!Number.isFinite(rate) || rate < 0 || rate > 35) {
      setCurrencyError("Platform commission rate must be between 0% and 35%.");
      return;
    }
    if (!Number.isFinite(holdDays) || holdDays < 0 || holdDays > 60) {
      setCurrencyError("Sample inspection escrow hold must be between 0 and 60 days.");
      return;
    }
    if (platformDraft.supportedIncoterms.length === 0) {
      setCurrencyError("Select at least one supported trade Incoterm.");
      return;
    }

    const saved = updatePlatformSettings({
      ...platformSettings,
      commissionRate: rate,
      defaultCurrency: platformDraft.defaultCurrency,
      supportedIncoterms: platformDraft.supportedIncoterms,
      defaultPaymentTerms: platformDraft.defaultPaymentTerms,
      escrowSampleHoldDays: holdDays,
      requireEscrowOnFirstOrder: platformDraft.requireEscrowOnFirstOrder,
    });
    setPlatformDraft(saved);
    setCurrencyMessage(
      `Currency & Payment Terms updated (${saved.defaultCurrency} · ${saved.commissionRate}% commission · ${saved.supportedIncoterms.join(", ")}).`,
    );
  }

  async function handleDeleteAdminAccount(password: string) {
    await deleteAdminAccount(password);
    router.push("/login");
  }

  return (
    <div className="buyer-settings-stack admin-settings-stack">
      <div
        className="buyer-settings-nav admin-settings-tabs"
        role="tablist"
        aria-label="Admin settings sections"
      >
        {ADMIN_SETTINGS_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={isActive}
              aria-controls={`panel-${tab.id}`}
              className={`admin-settings-tab ${isActive ? "admin-settings-tab-active" : ""}`}
              onClick={() => selectTab(tab.id)}
            >
              <Icon size={15} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: PROFILE & SECURITY */}
      {activeTab === "profile-security" && (
        <div
          id="panel-profile-security"
          role="tabpanel"
          aria-labelledby="tab-profile-security"
          className="space-y-5"
        >
          <section id="admin-profile-settings" className="workspace-panel buyer-settings-panel">
            <div className="buyer-settings-panel-header">
              <div>
                <span className="workspace-eyebrow">PROFILE &amp; IDENTITY</span>
                <h3>Administrator Profile</h3>
                <p>
                  Manage your administrator name, profile photo, role designation, contact details, and console preferences.
                </p>
              </div>
            </div>

            <div className="buyer-avatar-editor">
              <div className="buyer-avatar-preview" aria-label="Admin profile picture preview">
                {hasPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={draft.photoURL} alt={draft.fullName || "Administrator"} />
                ) : (
                  <span>{getDisplayInitials(draft.fullName || "Super Admin", "SA")}</span>
                )}
              </div>

              <div className="buyer-avatar-controls">
                <h4>{hasPhoto ? "Administrator profile picture" : "No profile picture added yet"}</h4>
                <p>Displayed in the Admin Portal top bar and sidebar footer (PNG, JPG, or WebP).</p>
                <div className="buyer-avatar-buttons">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only"
                    aria-label={hasPhoto ? "Change profile picture" : "Add profile picture"}
                    onChange={(e) => void handlePictureSelected(e)}
                  />
                  <button
                    type="button"
                    className="workspace-primary-button compact-button"
                    disabled={photoBusy}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Camera size={15} />
                    {photoBusy
                      ? "Uploading..."
                      : hasPhoto
                        ? "Change Profile picture"
                        : "Add profile picture"}
                  </button>
                  {hasPhoto && (
                    <button
                      type="button"
                      className="cancel-button"
                      disabled={photoBusy}
                      onClick={() => void handleRemovePicture()}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <form className="buyer-settings-form" onSubmit={(e) => void handleSaveProfile(e)} noValidate>
              <div className="request-form-grid">
                <label className="workspace-field">
                  <span>Full Name *</span>
                  <div className="buyer-input-icon">
                    <UserRound size={15} />
                    <input
                      type="text"
                      required
                      value={draft.fullName}
                      onChange={(e) => updateField("fullName", e.target.value)}
                      placeholder="e.g. Super Administrator"
                    />
                  </div>
                </label>

                <label className="workspace-field">
                  <span>Phone Number</span>
                  <div className="buyer-input-icon">
                    <Phone size={15} />
                    <input
                      type="tel"
                      value={draft.phone}
                      onChange={(e) => updateField("phone", e.target.value)}
                      placeholder="e.g. +880 1700 000000"
                    />
                  </div>
                </label>

                <label className="workspace-field">
                  <span>Organization / Department *</span>
                  <div className="buyer-input-icon">
                    <Building2 size={15} />
                    <input
                      type="text"
                      required
                      value={draft.department}
                      onChange={(e) => updateField("department", e.target.value)}
                      placeholder="e.g. TechGarments Executive"
                    />
                  </div>
                </label>

                <label className="workspace-field">
                  <span>Admin Role Designation *</span>
                  <div className="buyer-input-icon">
                    <Shield size={15} />
                    <select
                      value={draft.adminRole}
                      onChange={(e) => updateField("adminRole", e.target.value as AdminRole)}
                    >
                      {ADMIN_ROLE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </label>

                <label className="workspace-field field-full">
                  <span>Portal / Support Web URL</span>
                  <div className="buyer-input-icon">
                    <Globe size={15} />
                    <input
                      type="url"
                      value={draft.website}
                      onChange={(e) => updateField("website", e.target.value)}
                      placeholder="https://admin.techgarments.com"
                    />
                  </div>
                </label>
              </div>

              {profileError && (
                <div className="profile-edit-error" role="alert">
                  {profileError}
                </div>
              )}
              {profileMessage && (
                <div className="profile-save-message" role="status">
                  <CheckCircle2 size={16} />
                  <span>{profileMessage}</span>
                </div>
              )}

              <div className="buyer-settings-footer">
                <span className="buyer-readonly-note">
                  <Mail size={14} /> Signed-in Admin Email: <strong>{draft.email}</strong>
                </span>
                <button
                  type="submit"
                  className="workspace-primary-button"
                  disabled={profileSaving}
                >
                  {profileSaving ? "Saving changes..." : <>Save Profile Settings <Check size={15} /></>}
                </button>
              </div>
            </form>
          </section>

          <AccountSettingsSection
            sectionId="admin-account-settings"
            email={draft.email}
            roleLabel="admin"
            stepLabel="SECURITY & ACCOUNT LIFECYCLE"
            resetDescription="Restore your admin profile, theme colour to Default, B2B marketplace defaults (5% commission, USD), and alert/verification caches while keeping your login active."
            resetModalSummary={
              <>
                This restores your administrator settings to clean defaults: sets Theme colour back to{" "}
                <strong>Default</strong>, clears custom avatar, phone, and website, restores{" "}
                <strong>5%</strong> platform commission, <strong>100 pcs</strong> MOQ floor, and resets
                verification/notification local overrides. Your admin login email and password remain active.
              </>
            }
            onResetAccount={resetAdminAccount}
            onDeleteAccount={handleDeleteAdminAccount}
          />
        </div>
      )}

      {/* TAB 2: MARKETPLACE & RFQ RULES */}
      {activeTab === "marketplace-rfq" && (
        <div
          id="panel-marketplace-rfq"
          role="tabpanel"
          aria-labelledby="tab-marketplace-rfq"
        >
          <section id="admin-platform-settings" className="workspace-panel buyer-settings-panel">
            <div className="buyer-settings-panel-header">
              <div>
                <span className="workspace-eyebrow">B2B GARMENT SOURCING RULES</span>
                <h3>Marketplace &amp; RFQ Rules</h3>
                <p>
                  Define minimum order thresholds, quotation caps, RFQ expiry windows, and sourcing workflow enforcement across buyers and factories.
                </p>
              </div>
            </div>

            <form className="buyer-settings-form" onSubmit={handleSaveRfqRules} noValidate>
              <div className="request-form-grid">
                <label className="workspace-field">
                  <span>Minimum Order Quantity (MOQ) Floor (pcs) *</span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={platformDraft.minOrderQuantityFloor}
                    onChange={(e) =>
                      updatePlatformField("minOrderQuantityFloor", Number(e.target.value))
                    }
                  />
                </label>

                <label className="workspace-field">
                  <span>Max Quotations Allowed per RFQ *</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={platformDraft.maxQuotesPerRfq}
                    onChange={(e) =>
                      updatePlatformField("maxQuotesPerRfq", Number(e.target.value))
                    }
                  />
                </label>

                <label className="workspace-field">
                  <span>Default RFQ Validity Window (days) *</span>
                  <div className="buyer-input-icon">
                    <Clock size={15} />
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={platformDraft.rfqValidityDays}
                      onChange={(e) =>
                        updatePlatformField("rfqValidityDays", Number(e.target.value))
                      }
                    />
                  </div>
                </label>

                <label className="workspace-field">
                  <span>Admin Portal Announcement / Maintenance Banner</span>
                  <input
                    type="text"
                    value={platformDraft.maintenanceBanner}
                    onChange={(e) =>
                      updatePlatformField("maintenanceBanner", e.target.value)
                    }
                    placeholder="Optional notice shown across the Admin Portal (leave blank to hide)"
                  />
                </label>
              </div>

              <div className="mt-4 space-y-2.5">
                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer admin-control-toggle">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#16A36A] cursor-pointer"
                    checked={platformDraft.requireTechPackOnRfq}
                    onChange={(e) =>
                      updatePlatformField("requireTechPackOnRfq", e.target.checked)
                    }
                  />
                  <div>
                    <span className="block text-xs font-semibold text-[#102B46] admin-control-title">
                      Require tech pack or spec sheet details on garment RFQs
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Flags RFQs lacking fabric GSM, stitching specs, or reference attachments for pre-quote review.
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer admin-control-toggle">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#16A36A] cursor-pointer"
                    checked={platformDraft.requireVerifiedFactoriesToQuote}
                    onChange={(e) =>
                      updatePlatformField("requireVerifiedFactoriesToQuote", e.target.checked)
                    }
                  />
                  <div>
                    <span className="block text-xs font-semibold text-[#102B46] admin-control-title">
                      Restrict RFQ quoting to verified factories only
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Require factories to pass admin compliance verification before quoting open buyer production requests.
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer admin-control-toggle">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#16A36A] cursor-pointer"
                    checked={platformDraft.autoCloseExpiredRfqs}
                    onChange={(e) =>
                      updatePlatformField("autoCloseExpiredRfqs", e.target.checked)
                    }
                  />
                  <div>
                    <span className="block text-xs font-semibold text-[#102B46] admin-control-title">
                      Auto-close expired open RFQs after validity window
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Automatically archives unquoted RFQs once the {platformDraft.rfqValidityDays}-day bidding window passes.
                    </span>
                  </div>
                </label>
              </div>

              {rfqRuleError && (
                <div className="profile-edit-error" role="alert">
                  {rfqRuleError}
                </div>
              )}
              {rfqRuleMessage && (
                <div className="profile-save-message" role="status">
                  <CheckCircle2 size={16} />
                  <span>{rfqRuleMessage}</span>
                </div>
              )}

              <div className="buyer-settings-footer">
                <span className="buyer-readonly-note">
                  Active across RFQ Management &amp; Live Compliance Flags
                </span>
                <button type="submit" className="workspace-primary-button">
                  Save Marketplace &amp; RFQ Rules <Check size={15} />
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* TAB 3: COMPLIANCE & VERIFICATION */}
      {activeTab === "compliance-verification" && (
        <div
          id="panel-compliance-verification"
          role="tabpanel"
          aria-labelledby="tab-compliance-verification"
        >
          <section className="workspace-panel buyer-settings-panel">
            <div className="buyer-settings-panel-header">
              <div>
                <span className="workspace-eyebrow">FACTORY AUDITS &amp; STANDARDS</span>
                <h3>Compliance &amp; Verification</h3>
                <p>
                  Control factory onboarding verification criteria, required apparel safety/ESG certifications, and SLA targets.
                </p>
              </div>
            </div>

            <form className="buyer-settings-form" onSubmit={handleSaveComplianceRules} noValidate>
              <div className="request-form-grid">
                <label className="workspace-field">
                  <span>Verification Review SLA Target (hours) *</span>
                  <div className="buyer-input-icon">
                    <Clock size={15} />
                    <input
                      type="number"
                      min={1}
                      max={336}
                      value={platformDraft.verificationSlaHours}
                      onChange={(e) =>
                        updatePlatformField("verificationSlaHours", Number(e.target.value))
                      }
                    />
                  </div>
                </label>
              </div>

              <div className="mt-4">
                <span className="block text-xs font-semibold text-slate-700 mb-2">
                  Required Factory Garment Certifications ({platformDraft.requiredCertifications.length} selected)
                </span>
                <div className="flex flex-wrap gap-2">
                  {GARMENT_CERTIFICATION_OPTIONS.map((cert) => {
                    const selected = platformDraft.requiredCertifications.includes(cert);
                    return (
                      <button
                        key={cert}
                        type="button"
                        onClick={() => toggleCertification(cert)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          selected
                            ? "bg-emerald-50 text-[#16A36A] border-[#16A36A]"
                            : "bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        <FileCheck2 size={13} />
                        <span>{cert}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4 space-y-2.5">
                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer admin-control-toggle">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#16A36A] cursor-pointer"
                    checked={platformDraft.autoVerifyCompleteFactories}
                    onChange={(e) =>
                      updatePlatformField("autoVerifyCompleteFactories", e.target.checked)
                    }
                  />
                  <div>
                    <span className="block text-xs font-semibold text-[#102B46] admin-control-title">
                      Auto-verify factories with complete production profiles
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Factories specifying company name, country, monthly capacity, and product categories are marked Verified automatically unless manually overridden.
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer admin-control-toggle">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#16A36A] cursor-pointer"
                    checked={platformDraft.requireAuditBeforeListing}
                    onChange={(e) =>
                      updatePlatformField("requireAuditBeforeListing", e.target.checked)
                    }
                  />
                  <div>
                    <span className="block text-xs font-semibold text-[#102B46] admin-control-title">
                      Require business license &amp; facility audit upload before directory verification
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Flags factory accounts lacking compliance verification files inside the Verification Center queue.
                    </span>
                  </div>
                </label>
              </div>

              {complianceError && (
                <div className="profile-edit-error" role="alert">
                  {complianceError}
                </div>
              )}
              {complianceMessage && (
                <div className="profile-save-message" role="status">
                  <CheckCircle2 size={16} />
                  <span>{complianceMessage}</span>
                </div>
              )}

              <div className="buyer-settings-footer">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="cancel-button"
                    onClick={() => {
                      clearVerificationOverrides();
                      setCacheMessage("Manual factory verification overrides cleared.");
                    }}
                  >
                    <RotateCcw size={13} /> Clear verification overrides
                  </button>
                  <button
                    type="button"
                    className="cancel-button"
                    onClick={() => {
                      clearReadNotifications();
                      setCacheMessage("All Admin notifications marked unread again.");
                    }}
                  >
                    <BellOff size={13} /> Reset unread alerts
                  </button>
                </div>
                <button type="submit" className="workspace-primary-button">
                  Save Compliance Rules <Check size={15} />
                </button>
              </div>

              {cacheMessage && (
                <div className="profile-save-message mt-3" role="status">
                  <CheckCircle2 size={16} />
                  <span>{cacheMessage}</span>
                </div>
              )}
            </form>
          </section>
        </div>
      )}

      {/* TAB 4: CURRENCY & PAYMENT TERMS */}
      {activeTab === "currency-payment" && (
        <div
          id="panel-currency-payment"
          role="tabpanel"
          aria-labelledby="tab-currency-payment"
        >
          <section className="workspace-panel buyer-settings-panel">
            <div className="buyer-settings-panel-header">
              <div>
                <span className="workspace-eyebrow">TRADE FINANCE &amp; SETTLEMENT</span>
                <h3>Currency &amp; Payment Terms</h3>
                <p>
                  Configure platform settlement currency, live commission percentage, B2B apparel payment milestones, and supported Incoterms.
                </p>
              </div>
            </div>

            <form className="buyer-settings-form" onSubmit={handleSaveCurrencyAndPayment} noValidate>
              <div className="request-form-grid">
                <label className="workspace-field">
                  <span>Default Settlement &amp; Reporting Currency *</span>
                  <select
                    value={platformDraft.defaultCurrency}
                    onChange={(e) =>
                      updatePlatformField("defaultCurrency", e.target.value as AdminCurrency)
                    }
                  >
                    {CURRENCY_OPTIONS.map((currency) => (
                      <option key={currency.value} value={currency.value}>
                        {currency.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="workspace-field">
                  <span>Platform Commission Rate (%) *</span>
                  <div className="buyer-input-icon">
                    <Percent size={15} />
                    <input
                      type="number"
                      min={0}
                      max={35}
                      step={0.5}
                      value={platformDraft.commissionRate}
                      onChange={(e) =>
                        updatePlatformField("commissionRate", Number(e.target.value))
                      }
                    />
                  </div>
                </label>

                <label className="workspace-field">
                  <span>Standard B2B Payment Terms *</span>
                  <select
                    value={platformDraft.defaultPaymentTerms}
                    onChange={(e) =>
                      updatePlatformField("defaultPaymentTerms", e.target.value as AdminPaymentTerm)
                    }
                  >
                    {PAYMENT_TERMS_OPTIONS.map((term) => (
                      <option key={term.value} value={term.value}>
                        {term.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="workspace-field">
                  <span>Sample Inspection Escrow Hold (days)</span>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={platformDraft.escrowSampleHoldDays}
                    onChange={(e) =>
                      updatePlatformField("escrowSampleHoldDays", Number(e.target.value))
                    }
                  />
                </label>
              </div>

              <div className="mt-4">
                <span className="block text-xs font-semibold text-slate-700 mb-2">
                  Supported Trade Incoterms ({platformDraft.supportedIncoterms.join(", ")})
                </span>
                <div className="flex flex-wrap gap-2">
                  {INCOTERM_OPTIONS.map((term) => {
                    const selected = platformDraft.supportedIncoterms.includes(term.value);
                    return (
                      <button
                        key={term.value}
                        type="button"
                        onClick={() => toggleIncoterm(term.value)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          selected
                            ? "bg-emerald-50 text-[#16A36A] border-[#16A36A]"
                            : "bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        <BadgeCheck size={13} />
                        <span>{term.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4">
                <label className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer admin-control-toggle">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#16A36A] cursor-pointer"
                    checked={platformDraft.requireEscrowOnFirstOrder}
                    onChange={(e) =>
                      updatePlatformField("requireEscrowOnFirstOrder", e.target.checked)
                    }
                  />
                  <div>
                    <span className="block text-xs font-semibold text-[#102B46] admin-control-title">
                      Require milestone escrow protection on first Buyer-Factory order
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Holds initial deposit release for {platformDraft.escrowSampleHoldDays} days until buyer approves pre-production sample.
                    </span>
                  </div>
                </label>
              </div>

              {currencyError && (
                <div className="profile-edit-error" role="alert">
                  {currencyError}
                </div>
              )}
              {currencyMessage && (
                <div className="profile-save-message" role="status">
                  <CheckCircle2 size={16} />
                  <span>{currencyMessage}</span>
                </div>
              )}

              <div className="buyer-settings-footer">
                <span className="buyer-readonly-note">
                  Commission rate &amp; currency sync live to KPIs and Payment Ledger
                </span>
                <button type="submit" className="workspace-primary-button">
                  Save Currency &amp; Payment Terms <Check size={15} />
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* TAB 5: THEME COLOUR */}
      {activeTab === "appearance" && (
        <div
          id="panel-appearance"
          role="tabpanel"
          aria-labelledby="tab-appearance"
        >
          <ThemeSettingsSection
            sectionId="admin-theme-settings"
            roleTitle="Admin"
            stepLabel="PORTAL APPEARANCE"
            theme={adminTheme}
            onChangeTheme={changeAdminTheme}
          />
        </div>
      )}
    </div>
  );
}
