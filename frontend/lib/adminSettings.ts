import type { AccountRecord } from "./auth";
import { loadSavedWorkspaceTheme } from "./buyerSettings";
import type {
  AdminCurrency,
  AdminIncoterm,
  AdminPaymentTerm,
  AdminPlatformSettings,
  AdminProfileDetails,
  AdminRole,
  User,
} from "@/types/user";

export const ADMIN_PLATFORM_SETTINGS_KEY = "techgarments_admin_platform_settings";
export const ADMIN_SETTINGS_EVENT = "garmentconnect:admin-settings-updated";
export const ADMIN_SETTINGS_CHANNEL = "garmentconnect-admin-settings";

export const ADMIN_ROLE_OPTIONS: { value: AdminRole; label: string }[] = [
  { value: "SUPER_ADMIN", label: "Super Admin" },
  { value: "VERIFICATION_ADMIN", label: "Verification Admin" },
  { value: "OPERATIONS_ADMIN", label: "Operations Admin" },
  { value: "FINANCE_ADMIN", label: "Finance Admin" },
  { value: "SUPPORT_ADMIN", label: "Support Admin" },
];

export const GARMENT_CERTIFICATION_OPTIONS = [
  "OEKO-TEX Standard 100",
  "GOTS",
  "BSCI / amfori",
  "WRAP",
  "ISO 9001",
  "Accord / RSC Safety",
  "ZDHC",
  "GRS Recycled",
] as const;

export const INCOTERM_OPTIONS: { value: AdminIncoterm; label: string }[] = [
  { value: "FOB", label: "FOB (Free On Board)" },
  { value: "CIF", label: "CIF (Cost, Insurance & Freight)" },
  { value: "EXW", label: "EXW (Ex Works)" },
  { value: "DDP", label: "DDP (Delivered Duty Paid)" },
  { value: "CNF", label: "CNF (Cost & Freight)" },
];

export const CURRENCY_OPTIONS: { value: AdminCurrency; symbol: string; label: string }[] = [
  { value: "USD", symbol: "$", label: "USD — US Dollar ($)" },
  { value: "EUR", symbol: "€", label: "EUR — Euro (€)" },
  { value: "GBP", symbol: "£", label: "GBP — British Pound (£)" },
  { value: "BDT", symbol: "৳", label: "BDT — Bangladeshi Taka (৳)" },
];

export const PAYMENT_TERMS_OPTIONS: { value: AdminPaymentTerm; label: string }[] = [
  { value: "30_70_BL", label: "30% Deposit / 70% Against B/L" },
  { value: "LC_SIGHT", label: "Irrevocable L/C at Sight" },
  { value: "TT_NET_30", label: "100% T/T Net 30 Days" },
  { value: "50_50_PRE_SHIP", label: "50% Deposit / 50% Pre-Shipment" },
];

export const DEFAULT_ADMIN_PLATFORM_SETTINGS: AdminPlatformSettings = {
  minOrderQuantityFloor: 100,
  maxQuotesPerRfq: 8,
  rfqValidityDays: 14,
  requireTechPackOnRfq: false,
  requireVerifiedFactoriesToQuote: false,
  autoCloseExpiredRfqs: true,
  maintenanceBanner: "",

  autoVerifyCompleteFactories: false,
  requireAuditBeforeListing: true,
  verificationSlaHours: 48,
  requiredCertifications: ["OEKO-TEX Standard 100", "BSCI / amfori", "ISO 9001"],

  commissionRate: 5,
  defaultCurrency: "USD",
  supportedIncoterms: ["FOB", "CIF"],
  defaultPaymentTerms: "30_70_BL",
  escrowSampleHoldDays: 7,
  requireEscrowOnFirstOrder: true,
};

export function formatAdminRoleLabel(role?: AdminRole): string {
  const found = ADMIN_ROLE_OPTIONS.find((item) => item.value === role);
  return found ? found.label : "Super Admin";
}

export function getAdminAvatarInitials(name?: string, fallback = "SA"): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  return parts.slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

export function parseGarmentDate(raw?: string): Date | null {
  const text = (raw || "").trim();
  if (!text || text.toLowerCase() === "not specified") return null;

  const isoLike = text.match(/^(\d{4,})-(\d{1,2})-(\d{1,2})(?:$|T)/);
  if (isoLike) {
    let yearStr = isoLike[1];
    if (yearStr.length > 4) {
      const trailingFour = Number(yearStr.slice(-4));
      yearStr =
        trailingFour >= 2020 && trailingFour <= 2099
          ? String(trailingFour)
          : yearStr.slice(0, 4);
    }
    const year = Number(yearStr);
    const month = Number(isoLike[2]);
    const day = Number(isoLike[3]);
    if (year >= 2000 && year <= 2099 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const d = new Date(year, month - 1, day);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }

  const parsed = new Date(text);
  if (
    !Number.isNaN(parsed.getTime()) &&
    parsed.getFullYear() >= 2000 &&
    parsed.getFullYear() <= 2099
  ) {
    return parsed;
  }
  return null;
}

export function formatGarmentDate(raw?: string, fallback = "Not specified"): string {
  const parsed = parseGarmentDate(raw);
  if (!parsed) {
    const trimmed = (raw || "").trim();
    return trimmed || fallback;
  }
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function getCurrencySymbol(currency?: AdminCurrency): string {
  return CURRENCY_OPTIONS.find((c) => c.value === currency)?.symbol ?? "$";
}

export function formatPaymentTermsLabel(term?: AdminPaymentTerm): string {
  return (
    PAYMENT_TERMS_OPTIONS.find((p) => p.value === term)?.label ??
    "30% Deposit / 70% Against B/L"
  );
}

function clampNumber(value: unknown, min: number, max: number, fallback: number, decimals = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) return fallback;
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function normalizeCurrency(value: unknown): AdminCurrency {
  return value === "EUR" || value === "GBP" || value === "BDT" ? value : "USD";
}

function normalizePaymentTerms(value: unknown): AdminPaymentTerm {
  return value === "LC_SIGHT" || value === "TT_NET_30" || value === "50_50_PRE_SHIP"
    ? value
    : "30_70_BL";
}

function normalizeIncoterms(value: unknown): AdminIncoterm[] {
  const validSet = new Set<AdminIncoterm>(["FOB", "CIF", "EXW", "DDP", "CNF"]);
  if (!Array.isArray(value)) return [...DEFAULT_ADMIN_PLATFORM_SETTINGS.supportedIncoterms];
  const filtered = value.filter((item): item is AdminIncoterm =>
    typeof item === "string" && validSet.has(item as AdminIncoterm),
  );
  return filtered.length > 0 ? Array.from(new Set(filtered)) : [...DEFAULT_ADMIN_PLATFORM_SETTINGS.supportedIncoterms];
}

function normalizeCertifications(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_ADMIN_PLATFORM_SETTINGS.requiredCertifications];
  const filtered = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  return Array.from(new Set(filtered));
}

export function loadAdminPlatformSettings(): AdminPlatformSettings {
  if (typeof window === "undefined") return { ...DEFAULT_ADMIN_PLATFORM_SETTINGS };
  try {
    const raw = localStorage.getItem(ADMIN_PLATFORM_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_ADMIN_PLATFORM_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AdminPlatformSettings>;

    return {
      minOrderQuantityFloor: clampNumber(
        parsed.minOrderQuantityFloor,
        1,
        100_000,
        DEFAULT_ADMIN_PLATFORM_SETTINGS.minOrderQuantityFloor,
      ),
      maxQuotesPerRfq: clampNumber(
        parsed.maxQuotesPerRfq,
        1,
        50,
        DEFAULT_ADMIN_PLATFORM_SETTINGS.maxQuotesPerRfq,
      ),
      rfqValidityDays: clampNumber(
        parsed.rfqValidityDays,
        1,
        180,
        DEFAULT_ADMIN_PLATFORM_SETTINGS.rfqValidityDays,
      ),
      requireTechPackOnRfq: Boolean(parsed.requireTechPackOnRfq),
      requireVerifiedFactoriesToQuote: Boolean(parsed.requireVerifiedFactoriesToQuote),
      autoCloseExpiredRfqs:
        typeof parsed.autoCloseExpiredRfqs === "boolean"
          ? parsed.autoCloseExpiredRfqs
          : DEFAULT_ADMIN_PLATFORM_SETTINGS.autoCloseExpiredRfqs,
      maintenanceBanner:
        typeof parsed.maintenanceBanner === "string" ? parsed.maintenanceBanner : "",

      autoVerifyCompleteFactories: Boolean(parsed.autoVerifyCompleteFactories),
      requireAuditBeforeListing:
        typeof parsed.requireAuditBeforeListing === "boolean"
          ? parsed.requireAuditBeforeListing
          : DEFAULT_ADMIN_PLATFORM_SETTINGS.requireAuditBeforeListing,
      verificationSlaHours: clampNumber(
        parsed.verificationSlaHours,
        1,
        336,
        DEFAULT_ADMIN_PLATFORM_SETTINGS.verificationSlaHours,
      ),
      requiredCertifications: normalizeCertifications(parsed.requiredCertifications),

      commissionRate: clampNumber(
        parsed.commissionRate,
        0,
        35,
        DEFAULT_ADMIN_PLATFORM_SETTINGS.commissionRate,
        1,
      ),
      defaultCurrency: normalizeCurrency(parsed.defaultCurrency),
      supportedIncoterms: normalizeIncoterms(parsed.supportedIncoterms),
      defaultPaymentTerms: normalizePaymentTerms(parsed.defaultPaymentTerms),
      escrowSampleHoldDays: clampNumber(
        parsed.escrowSampleHoldDays,
        0,
        60,
        DEFAULT_ADMIN_PLATFORM_SETTINGS.escrowSampleHoldDays,
      ),
      requireEscrowOnFirstOrder:
        typeof parsed.requireEscrowOnFirstOrder === "boolean"
          ? parsed.requireEscrowOnFirstOrder
          : DEFAULT_ADMIN_PLATFORM_SETTINGS.requireEscrowOnFirstOrder,

      ...(typeof parsed.updatedAt === "string" ? { updatedAt: parsed.updatedAt } : {}),
    };
  } catch {
    return { ...DEFAULT_ADMIN_PLATFORM_SETTINGS };
  }
}

export function saveAdminPlatformSettings(
  next: AdminPlatformSettings,
): AdminPlatformSettings {
  const sanitized: AdminPlatformSettings = {
    minOrderQuantityFloor: clampNumber(
      next.minOrderQuantityFloor,
      1,
      100_000,
      DEFAULT_ADMIN_PLATFORM_SETTINGS.minOrderQuantityFloor,
    ),
    maxQuotesPerRfq: clampNumber(
      next.maxQuotesPerRfq,
      1,
      50,
      DEFAULT_ADMIN_PLATFORM_SETTINGS.maxQuotesPerRfq,
    ),
    rfqValidityDays: clampNumber(
      next.rfqValidityDays,
      1,
      180,
      DEFAULT_ADMIN_PLATFORM_SETTINGS.rfqValidityDays,
    ),
    requireTechPackOnRfq: Boolean(next.requireTechPackOnRfq),
    requireVerifiedFactoriesToQuote: Boolean(next.requireVerifiedFactoriesToQuote),
    autoCloseExpiredRfqs: Boolean(next.autoCloseExpiredRfqs),
    maintenanceBanner: next.maintenanceBanner.trim(),

    autoVerifyCompleteFactories: Boolean(next.autoVerifyCompleteFactories),
    requireAuditBeforeListing: Boolean(next.requireAuditBeforeListing),
    verificationSlaHours: clampNumber(
      next.verificationSlaHours,
      1,
      336,
      DEFAULT_ADMIN_PLATFORM_SETTINGS.verificationSlaHours,
    ),
    requiredCertifications: normalizeCertifications(next.requiredCertifications),

    commissionRate: clampNumber(
      next.commissionRate,
      0,
      35,
      DEFAULT_ADMIN_PLATFORM_SETTINGS.commissionRate,
      1,
    ),
    defaultCurrency: normalizeCurrency(next.defaultCurrency),
    supportedIncoterms: normalizeIncoterms(next.supportedIncoterms),
    defaultPaymentTerms: normalizePaymentTerms(next.defaultPaymentTerms),
    escrowSampleHoldDays: clampNumber(
      next.escrowSampleHoldDays,
      0,
      60,
      DEFAULT_ADMIN_PLATFORM_SETTINGS.escrowSampleHoldDays,
    ),
    requireEscrowOnFirstOrder: Boolean(next.requireEscrowOnFirstOrder),

    updatedAt: new Date().toISOString(),
  };

  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(ADMIN_PLATFORM_SETTINGS_KEY, JSON.stringify(sanitized));
    } catch {
      // ignore local storage write failures
    }
    window.dispatchEvent(new Event(ADMIN_SETTINGS_EVENT));
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(ADMIN_SETTINGS_CHANNEL);
      channel.postMessage("updated");
      channel.close();
    }
  }

  return sanitized;
}

export function buildAdminProfile(
  currentUser: User | null,
  account?: AccountRecord,
): AdminProfileDetails {
  const email = (currentUser?.email || account?.email || "admin@techgarments.com")
    .trim()
    .toLowerCase();

  return {
    fullName: currentUser?.fullName || account?.fullName || "Super Administrator",
    email,
    phone: account?.phone || "",
    department: account?.companyName || "TechGarments Executive",
    website: account?.website || "",
    adminRole: currentUser?.adminRole || account?.adminRole || "SUPER_ADMIN",
    photoURL: currentUser?.photoURL || account?.photoURL || "",
    theme: currentUser?.theme || account?.theme || loadSavedWorkspaceTheme("admin", email),
  };
}
